// The few Node.js functions that the tools use, on files in memory. The page has no access to a real file system.
const files = new Map(), folders = new Set(['/']);
const decoder = new TextDecoder(), encoder = new TextEncoder();
const clean = path => {
  const parts = [];
  for (const p of String(path).split('/')) if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p);
  return '/' + parts.join('/');
};
const found = path => {
  const bytes = files.get(clean(path));
  if (!bytes) throw Error('No such file: ' + path);
  return bytes instanceof Buffer ? bytes : new Buffer(bytes.buffer, bytes.byteOffset, bytes.length);
};
export function clear() { files.clear(); folders.clear(); folders.add('/'); }
export const remove = path => files.delete(clean(path));

export class Buffer extends Uint8Array {
  static alloc(n) { return new Buffer(n); }
  static from(x, encoding) {
    if (typeof x !== 'string') return new Buffer(x);
    return new Buffer(encoding === 'latin1' ? Uint8Array.from({ length: x.length }, (_, i) => x.charCodeAt(i)) : encoder.encode(x));
  }
  static concat(list) {
    const out = new Buffer(list.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of list) { out.set(b, at); at += b.length; }
    return out;
  }
  toString(encoding = 'utf8', start = 0, end = this.length) {
    const part = super.subarray(start, end);
    if (encoding !== 'latin1') return decoder.decode(part);
    let text = '';
    for (let i = 0; i < part.length; i += 8192) text += String.fromCharCode.apply(null, part.subarray(i, i + 8192));
    return text;
  }
  get #view() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
  readUInt16LE(i = 0) { return this.#view.getUint16(i, true); }
  readUInt16BE(i = 0) { return this.#view.getUint16(i); }
  readUInt32LE(i = 0) { return this.#view.getUint32(i, true); }
  readUInt32BE(i = 0) { return this.#view.getUint32(i); }
  readBigInt64LE(i = 0) { return this.#view.getBigInt64(i, true); }
  readBigInt64BE(i = 0) { return this.#view.getBigInt64(i); }
  writeUInt16LE(v, i = 0) { this.#view.setUint16(i, v, true); return i + 2; }
  writeUInt32LE(v, i = 0) { this.#view.setUint32(i, v, true); return i + 4; }
  writeUInt16BE(v, i = 0) { this.#view.setUint16(i, v); return i + 2; }
  writeUInt32BE(v, i = 0) { this.#view.setUint32(i, v); return i + 4; }
}

// node:fs
const open = new Map();
let next = 3;
export const existsSync = path => files.has(clean(path)) || folders.has(clean(path));
export const realpathSync = clean;
export function mkdirSync(path) { for (let p = clean(path); p !== '/'; p = dirname(p)) folders.add(p); }
export const statSync = path => ({ isDirectory: () => folders.has(clean(path)), size: folders.has(clean(path)) ? 0 : found(path).length });
export function readdirSync(path, options) {
  const inside = clean(path) + '/', names = [...files.keys()].filter(k => k.startsWith(inside) && !k.slice(inside.length).includes('/')).map(k => k.slice(inside.length));
  return options ? names.map(name => ({ name, isFile: () => true })) : names;
}
export const readFileSync = found;
export function writeFileSync(path, data, options) {
  if (options?.flag === 'wx' && files.has(clean(path))) throw Error('The file exists: ' + path);
  mkdirSync(dirname(clean(path)));
  files.set(clean(path), typeof data === 'string' ? Buffer.from(data) : data);
}
export const appendFileSync = (path, data) => writeFileSync(path, Buffer.concat([found(path), Buffer.from(data)]));
export function openSync(path) { open.set(next, { bytes: found(path), at: 0 }); return next++; }
export const closeSync = fd => open.delete(fd);
export function readSync(fd, target, offset = 0, length = target.length - offset, position = null) {
  const f = open.get(fd), from = position ?? f.at, part = f.bytes.subarray(from, from + length);
  target.set(part, offset);
  if (position === null) f.at += part.length;
  return part.length;
}

// node:path and node:url
export const sep = '/';
export const join = (...parts) => clean(parts.join('/'));
export const resolve = join;
export const basename = path => clean(path).slice(clean(path).lastIndexOf('/') + 1);
export const dirname = path => clean(path).slice(0, clean(path).lastIndexOf('/')) || '/';
export const fileURLToPath = () => '/program/tools/tool.mjs';
export const pathToFileURL = path => ({ href: 'file://' + path });

// node:crypto. SHA-256 (FIPS 180-4), because the tools need it in small steps.
const primes = Array.from({ length: 312 }, (_, i) => i).filter(n => n > 1 && !Array.from({ length: n }, (_, d) => d).some(d => d > 1 && n % d === 0));
const fraction = (n, root) => {                                   // first 32 bits of the fractional part of a root
  let low = 0n, high = 1n << 40n;
  const target = BigInt(n) << BigInt(32 * root);
  while (high - low > 1n) { const mid = (low + high) >> 1n; if (mid ** BigInt(root) <= target) low = mid; else high = mid; }
  return Number(low & 0xffffffffn);
};
const K = Int32Array.from(primes.slice(0, 64), n => fraction(n, 3)), H = Int32Array.from(primes.slice(0, 8), n => fraction(n, 2));
// MD5 (RFC 1321), only to read the list of digests in the export of a voyage data recorder.
const SINES = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32)), TURNS = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
function md5(bytes) {
  const end = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64), view = new DataView(end.buffer), h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  end.set(bytes);
  end[bytes.length] = 128;
  view.setBigUint64(end.length - 8, BigInt(bytes.length) * 8n, true);
  for (let at = 0; at < end.length; at += 64) {
    let [a, b, c, d] = h;
    for (let i = 0; i < 64; i++) {
      const round = i >> 4, f = [b & c | ~b & d, b & d | c & ~d, b ^ c ^ d, c ^ (b | ~d)][round], word = [i, 5 * i + 1, 3 * i + 5, 7 * i][round] % 16;
      const x = a + f + SINES[i] + view.getInt32(at + word * 4, true) | 0, n = TURNS[round][i % 4];
      [a, d, c, b] = [d, c, b, b + (x << n | x >>> 32 - n) | 0];
    }
    [a, b, c, d].forEach((x, i) => { h[i] = h[i] + x | 0; });
  }
  const out = new DataView(new ArrayBuffer(16));
  h.forEach((x, i) => out.setInt32(i * 4, x, true));
  return Array.from(new Uint8Array(out.buffer), b => b.toString(16).padStart(2, '0')).join('');
}
export function createHash(name) {
  if (name === 'md5') {
    let all = new Uint8Array();
    const hash = { update(bytes) { all = all.length ? Buffer.concat([all, bytes]) : bytes; return hash; }, digest: () => md5(all) };
    return hash;
  }
  if (name !== 'sha256') throw Error('Unknown digest.');
  const h = H.slice(), w = new Int32Array(64), rest = new Uint8Array(64);
  let held = 0, total = 0;
  const block = (b, at) => {
    for (let i = 0; i < 16; i++) w[i] = b[at + i * 4] << 24 | b[at + i * 4 + 1] << 16 | b[at + i * 4 + 2] << 8 | b[at + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + w[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10) | 0;
    }
    let [a, b1, c, d, e, f, g, z] = h;
    for (let i = 0; i < 64; i++) {
      const t = z + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + w[i] | 0;
      const u = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b1 ^ a & c ^ b1 & c) | 0;
      z = g; g = f; f = e; e = d + t | 0; d = c; c = b1; b1 = a; a = t + u | 0;
    }
    h[0] += a; h[1] += b1; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += z;
  };
  const hash = {
    update(bytes) {
      let at = 0;
      total += bytes.length;
      if (held) {
        at = Math.min(64 - held, bytes.length);
        rest.set(bytes.subarray(0, at), held);
        held += at;
        if (held < 64) return hash;
        block(rest, 0);
      }
      for (; at + 64 <= bytes.length; at += 64) block(bytes, at);
      rest.set(bytes.subarray(at));
      held = bytes.length - at;
      return hash;
    },
    digest() {
      const end = new Uint8Array(held < 56 ? 64 : 128);
      end.set(rest.subarray(0, held));
      end[held] = 128;
      new DataView(end.buffer).setBigUint64(end.length - 8, BigInt(total) * 8n);
      for (let at = 0; at < end.length; at += 64) block(end, at);
      return Array.from(h, x => (x >>> 0).toString(16).padStart(8, '0')).join('');
    }
  };
  return hash;
}
