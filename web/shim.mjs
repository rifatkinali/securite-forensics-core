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
  const inside = clean(path) + '/', own = list => [...list].filter(k => k.startsWith(inside) && k !== inside && !k.slice(inside.length).includes('/')).map(k => k.slice(inside.length));
  const names = own(files.keys()), below = own(folders);
  return options?.withFileTypes ? [...names.map(name => ({ name, isFile: () => true, isDirectory: () => false })), ...below.map(name => ({ name, isFile: () => false, isDirectory: () => true }))] : [...names, ...below];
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

// node:zlib. GZIP (RFC 1952) with DEFLATE (RFC 1951), because the tools need it in one step and browsers offer it only in the background.
const CRC = Int32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? n >>> 1 ^ 0xedb88320 : n >>> 1; return n; });
const ladder = (first, step, count) => { const base = [first], extra = [0]; for (let i = 1; i < count; i++) { base.push(base[i - 1] + (1 << extra[i - 1])); extra.push(i < 2 * step ? 0 : (i >> Math.log2(step)) - 1); } return [base, extra]; };
const [LENGTH, LENGTH_BITS] = ladder(3, 4, 28), [AWAY, AWAY_BITS] = ladder(1, 2, 30), ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
LENGTH.push(258); LENGTH_BITS.push(0);
// A table that turns the next 15 bits into the symbol and the number of its bits.
function codeTable(sizes) {
  const table = new Uint16Array(32768), next = new Uint16Array(17), counts = new Uint16Array(16);
  for (const s of sizes) counts[s]++;
  counts[0] = 0;
  let room = 32768;
  for (let s = 1; s < 16; s++) { next[s + 1] = next[s] + counts[s] << 1; room -= counts[s] << 15 - s; }
  if (room < 0) throw Error('Invalid code.');
  sizes.forEach((s, symbol) => {
    if (!s) return;
    let code = next[s]++, turned = 0;
    for (let i = 0; i < s; i++) { turned = turned << 1 | code & 1; code >>= 1; }
    for (let i = turned; i < 32768; i += 1 << s) table[i] = symbol << 4 | s;
  });
  return table;
}
let usual;
const check = (bytes, from, to) => { let crc = -1; for (let i = from; i < to; i++) crc = CRC[(crc ^ bytes[i]) & 255] ^ crc >>> 8; return ~crc; };
export function gunzipSync(bytes, { maxOutputLength = Infinity } = {}) {
  let at = 0, hold = 0, count = 0, out = new Buffer(Math.min(Math.max(bytes.length * 4, 65536), maxOutputLength)), size = 0;
  const byte = () => { if (at >= bytes.length) throw Error('unexpected end of file'); return bytes[at++]; };
  const take = n => { while (count < n) { hold |= byte() << count; count += 8; } const x = hold & (1 << n) - 1; hold >>>= n; count -= n; return x; };
  // Near the end fewer than 15 bits may be left. The missing ones are read as zero, and using them is an error.
  const symbol = table => {
    while (count < 15 && at < bytes.length) { hold |= bytes[at++] << count; count += 8; }
    const x = table[hold & 32767], n = x & 15;
    if (!n || n > count) throw Error('Invalid data.');
    hold >>>= n; count -= n;
    return x >> 4;
  };
  const room = n => {
    if (size + n > maxOutputLength) throw Error('The file is too large.');
    if (size + n > out.length) { const more = new Buffer(Math.min(Math.max(out.length * 2, size + n), maxOutputLength)); more.set(out.subarray(0, size)); out = more; }
  };
  do {
    const head = at;
    if (byte() !== 31 || byte() !== 139 || byte() !== 8) throw Error('incorrect header check');
    const flags = byte(), begin = size;
    if (flags & 224) throw Error('unknown header flags set');
    for (let i = 0; i < 6; i++) byte();
    if (flags & 4) for (let n = byte() | byte() << 8; n > 0; n--) byte();
    for (const f of [8, 16]) if (flags & f) while (byte());
    if (flags & 2) { const own = check(bytes, head, at) & 65535; if ((byte() | byte() << 8) !== own) throw Error('header crc mismatch'); }
    for (let last = 0; !last;) {
      last = take(1);
      const kind = take(2);
      if (kind === 0) {
        at -= count >> 3; hold = count = 0;                        // go back to the first whole byte that was not used
        const n = byte() | byte() << 8;
        if ((byte() | byte() << 8) !== (n ^ 65535) || at + n > bytes.length) throw Error('Invalid data.');
        room(n); out.set(bytes.subarray(at, at + n), size); size += n; at += n;
        continue;
      }
      let letters, ways;
      if (kind === 1) [letters, ways] = usual ??= [codeTable(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), codeTable(Array(30).fill(5))];
      else if (kind === 2) {
        const many = take(5) + 257, far = take(5) + 1, few = take(4) + 4, first = Array(19).fill(0), sizes = [];
        for (let i = 0; i < few; i++) first[ORDER[i]] = take(3);
        const table = codeTable(first);
        while (sizes.length < many + far) {
          const s = symbol(table);
          if (s < 16) { sizes.push(s); continue; }
          if (s === 16 && !sizes.length) throw Error('Invalid data.');
          const value = s === 16 ? sizes.at(-1) : 0;
          for (let n = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7); n > 0; n--) sizes.push(value);
        }
        if (sizes.length > many + far || !sizes[256]) throw Error('Invalid data.');
        letters = codeTable(sizes.slice(0, many)); ways = codeTable(sizes.slice(many));
      } else throw Error('Invalid data.');
      for (;;) {
        const s = symbol(letters);
        if (s < 256) { if (size === out.length) room(1); out[size++] = s; continue; }
        if (s === 256) break;
        if (s > 285) throw Error('Invalid data.');
        const n = LENGTH[s - 257] + take(LENGTH_BITS[s - 257]), way = symbol(ways);
        if (way > 29) throw Error('Invalid data.');
        const back = AWAY[way] + take(AWAY_BITS[way]);
        if (back > size - begin) throw Error('Invalid data.');
        room(n);
        for (let i = 0; i < n; i++, size++) out[size] = out[size - back];
      }
    }
    at -= count >> 3; hold = count = 0;
    const word = () => byte() | byte() << 8 | byte() << 16 | byte() << 24;
    if (word() !== check(out, begin, size)) throw Error('incorrect data check');
    if (word() !== (size - begin | 0)) throw Error('incorrect length check');
  } while (at < bytes.length && bytes[at] !== 0);                  // as Node.js: zero bytes may follow, anything else must be a further member
  return out.subarray(0, size);
}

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
