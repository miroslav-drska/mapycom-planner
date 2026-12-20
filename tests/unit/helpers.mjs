// Loads the extension's classic-script parser into Node and reads saved Google responses.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);

await import(new URL('extension/lib/gparse.js', root));

/** The GParse object the extension sees (set on globalThis by gparse.js). */
export const G = globalThis.GParse;

/** Text of tests/fixtures/<name>. */
export const fixture = (name) => readFileSync(fileURLToPath(new URL(`tests/fixtures/${name}`, root)), 'utf8');
