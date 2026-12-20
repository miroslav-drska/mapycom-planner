/*
 * FastRPC (Seznam's binary RPC, protocol 2.1): what mapy.com's own pages speak to mapy.com/api/*.
 * Just enough to make a call and read the answer. Format: https://github.com/seznam/fastrpc
 */
(function (root) {
  'use strict';

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const HEADER = [0xca, 0x11, 0x02, 0x01];

  /** Little-endian bytes of a non-negative integer, at least one. */
  function le(n) {
    const out = [];
    do { out.push(n % 256); n = Math.floor(n / 256); } while (n > 0);
    return out;
  }
  const sized = (type, n) => { const b = le(n); return [type | (b.length - 1), ...b]; };

  function encodeValue(v, out) {
    if (v === null || v === undefined) out.push(0x60);
    else if (typeof v === 'boolean') out.push(0x10 | (v ? 1 : 0));
    else if (typeof v === 'string') { const b = enc.encode(v); out.push(...sized(0x20, b.length), ...b); }
    else if (typeof v === 'number' && Number.isSafeInteger(v)) out.push(...(v >= 0 ? sized(0x38, v) : sized(0x40, -v)));
    else if (typeof v === 'number') {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, v, true);
      out.push(0x18, ...b);
    } else if (v instanceof Uint8Array) out.push(...sized(0x30, v.length), ...v);
    else if (Array.isArray(v)) { out.push(...sized(0x58, v.length)); v.forEach((x) => encodeValue(x, out)); }
    else if (typeof v === 'object') {
      const keys = Object.keys(v);
      out.push(...sized(0x50, keys.length));
      for (const k of keys) {
        const name = enc.encode(k);
        out.push(name.length, ...name);
        encodeValue(v[k], out);
      }
    } else throw new TypeError(`FastRPC cannot encode ${typeof v}`);
  }

  /** The bytes of a call: method(params…). */
  function encodeCall(method, params) {
    const name = enc.encode(method);
    const out = [...HEADER, 0x68, name.length, ...name];
    params.forEach((p) => encodeValue(p, out));
    return new Uint8Array(out);
  }

  /** An answer → its value (a fault throws); a call → { method, params }. */
  function decode(input) {
    const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (buf[0] !== 0xca || buf[1] !== 0x11) throw new Error('Not a FastRPC message');
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let i = 4;
    const uint = (n) => { let v = 0; for (let k = 0; k < n; k++) v += buf[i + k] * 2 ** (8 * k); i += n; return v; };
    const text = (n) => { const s = dec.decode(buf.subarray(i, i + n)); i += n; return s; };

    function value() {
      const t = buf[i++];
      const type = t >> 3, add = t & 7;
      switch (type) {
        case 2: return (add & 1) === 1;
        case 3: { const v = view.getFloat64(i, true); i += 8; return v; }
        case 4: return text(uint(add + 1));
        case 5: { i += 10; return null; } // datetime: not needed here
        case 6: { const n = uint(add + 1); const b = buf.slice(i, i + n); i += n; return b; }
        case 7: return uint(add + 1);
        case 8: return -uint(add + 1);
        case 10: {
          const n = uint(add + 1), o = {};
          for (let k = 0; k < n; k++) { const key = text(buf[i++]); o[key] = value(); }
          return o;
        }
        case 11: { const n = uint(add + 1), a = []; for (let k = 0; k < n; k++) a.push(value()); return a; }
        case 12: return null;
        default: throw new Error(`Unknown FastRPC type ${type} at byte ${i - 1}`);
      }
    }

    const kind = buf[i++];
    if (kind === 0x70) return value();
    if (kind === 0x78) { const code = value(); throw new Error(`FastRPC fault ${code}: ${value()}`); }
    if (kind === 0x68) {
      const method = text(buf[i++]);
      const params = [];
      while (i < buf.length) params.push(value());
      return { method, params };
    }
    throw new Error(`Unknown FastRPC message ${kind}`);
  }

  root.FRPC = { encodeCall, decode };
})(typeof globalThis !== 'undefined' ? globalThis : this);
