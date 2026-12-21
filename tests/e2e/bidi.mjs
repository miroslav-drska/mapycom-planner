// Minimal WebDriver BiDi driver for a throwaway Firefox profile (no dependencies: Node's WebSocket).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const FIREFOX = process.env.FIREFOX_BIN || '/Applications/Firefox.app/Contents/MacOS/firefox';

export class Browser {
  constructor({ port = 9333 + Math.floor(Math.random() * 500), headless = !process.env.HEADED } = {}) {
    this.port = port;
    this.headless = headless;
    this.nextId = 0;
    this.pending = new Map();
    this.events = [];
  }

  async start() {
    this.profile = mkdtempSync(join(tmpdir(), 'ffprof-'));
    writeFileSync(join(this.profile, 'user.js'), [
      'user_pref("intl.accept_languages", "cs,en");',
      'user_pref("browser.shell.checkDefaultBrowser", false);',
    ].join('\n'));
    const args = ['--profile', this.profile, '--no-remote', `--remote-debugging-port=${this.port}`,
      '--remote-allow-system-access', '--window-size=1400,900'];
    if (this.headless) args.push('--headless');
    this.proc = spawn(FIREFOX, args, { stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
    for (let i = 0; ; i++) {
      try {
        this.ws = await connect(`ws://127.0.0.1:${this.port}/session`);
        break;
      } catch (e) {
        if (this.proc.exitCode != null) throw new Error(`Firefox exited early (code ${this.proc.exitCode})`);
        if (i > 150) throw new Error(`could not connect to Firefox on port ${this.port}: ${e.message}`);
        await sleep(200);
      }
    }
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id != null && this.pending.has(m.id)) {
        this.pending.get(m.id)(m);
        this.pending.delete(m.id);
      } else if (m.type === 'event') {
        this.events.push(m);
      }
    });
    await this.cmd('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true, unhandledPromptBehavior: { default: 'ignore' } } } });
    const tree = await this.cmd('browsingContext.getTree', {});
    this.ctx = tree.contexts[0].context;
    await this.cmd('session.subscribe', { events: ['log.entryAdded'] });
  }

  cmd(method, params, timeoutMs = 60000) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: timeout`)); }, timeoutMs);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        if (m.type === 'error') reject(new Error(`${method}: ${m.error} ${m.message}`));
        else resolve(m.result);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  goto(url) {
    return this.cmd('browsingContext.navigate', { context: this.ctx, url, wait: 'complete' });
  }

  /** Evaluate an expression in the page and return its JSON-ish value. */
  async js(expression) {
    const r = await this.cmd('script.evaluate', { expression, target: { context: this.ctx }, awaitPromise: true });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return unwrap(r.result);
  }

  /** Poll an expression until it returns a truthy value. */
  async waitFor(expression, { timeoutMs = 30000, what = expression } = {}) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = await this.js(expression);
      if (v) return v;
      await sleep(250);
    }
    throw new Error(`timeout waiting for ${what}`);
  }

  async screenshot(path) {
    const r = await this.cmd('browsingContext.captureScreenshot', { context: this.ctx });
    writeFileSync(path, Buffer.from(r.data, 'base64'));
  }

  setCookie(name, value, domain) {
    return this.cmd('storage.setCookie', { cookie: { name, value: { type: 'string', value }, domain, path: '/', secure: true } });
  }

  installExtension(path) {
    const type = path.endsWith('.xpi') || path.endsWith('.zip') ? 'archivePath' : 'path';
    return this.cmd('webExtension.install', { extensionData: { type, path } });
  }

  click(x, y) {
    return this.cmd('input.performActions', { context: this.ctx, actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  }

  async close() {
    try { await this.cmd('browser.close', {}, 10000); } catch { /* already gone */ }
    try { this.ws?.close(); } catch { /* ignore */ }
    if (!this.proc) return;
    if (this.proc && this.proc.exitCode == null) {
      this.proc.kill('SIGTERM');
      await Promise.race([new Promise((r) => this.proc.once('exit', r)), sleep(10000)]);
      if (this.proc.exitCode == null) this.proc.kill('SIGKILL');
    }
    if (this.profile) rmSync(this.profile, { recursive: true, force: true });
  }
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => reject(new Error('connect failed')), { once: true });
  });
}

function unwrap(v) {
  switch (v.type) {
    case 'string': case 'number': case 'boolean': return v.value;
    case 'null': case 'undefined': return null;
    case 'array': return (v.value || []).map(unwrap);
    case 'object': return Object.fromEntries((v.value || []).map(([k, x]) => [typeof k === 'string' ? k : unwrap(k), unwrap(x)]));
    default: return `<${v.type}>`;
  }
}
