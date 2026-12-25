// A gzip's bytes without DecompressionStream, which iOS Safari has only from 16.4 (RFC 1952 and 1951). It reads a bit at a time:
// a tile file's directories are a few hundred bytes to a few hundred kilobytes, and nothing else in a package is compressed.

const LENGTH = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const FAR = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const FAR_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A Huffman code from its symbols' lengths: how many codes of each length, and the symbols in their order. */
function huffman(lengths) {
  const count = new Array(16).fill(0), symbols = [];
  for (const n of lengths) count[n]++;
  for (let n = 1; n < 16; n++) lengths.forEach((l, s) => { if (l === n) symbols.push(s); });
  return { count, symbols };
}

const FIXED = [huffman(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), huffman(new Array(30).fill(5))];

/** The bytes of the gzip `b`; `past(size)` is called before the output grows past `max` bytes, and is to throw. */
export function inflateGzip(b, max, past) {
  const bad = (what) => { throw new Error(`a damaged gzip: ${what}`); };
  if (b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) bad("no gzip header");
  let at = 10, bit = 0;
  if (b[3] & 4) at += 2 + b[at] + 256 * b[at + 1];
  for (const flag of [8, 16]) if (b[3] & flag) while (b[at++]);      // (a name, a comment: each ends in a 0)
  if (b[3] & 2) at += 2;

  let out = new Uint8Array(Math.min(Math.max(4 * b.length, 1024), max)), size = 0;
  const room = (n) => {
    if (size + n > max) past();
    if (size + n <= out.length) return;
    const bigger = new Uint8Array(Math.min(Math.max(2 * out.length, size + n), max));
    bigger.set(out);
    out = bigger;
  };
  const bits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      if (at >= b.length) bad("it ends early");
      v |= ((b[at] >> bit) & 1) << i;
      if (++bit === 8) [bit, at] = [0, at + 1];
    }
    return v;
  };
  const symbol = ({ count, symbols }) => {
    let code = 0, first = 0, index = 0;
    for (let n = 1; n < 16; n++) {
      code |= bits(1);
      if (code - count[n] < first) return symbols[index + (code - first)];
      index += count[n];
      first = (first + count[n]) << 1;
      code <<= 1;
    }
    return bad("no such code");
  };
  const tables = () => {
    const [nl, nd, nc] = [bits(5) + 257, bits(5) + 1, bits(4) + 4], lengths = new Array(19).fill(0), all = [];
    for (let i = 0; i < nc; i++) lengths[ORDER[i]] = bits(3);
    const code = huffman(lengths);
    while (all.length < nl + nd) {
      const s = symbol(code);
      if (s < 16) { all.push(s); continue; }
      if (s === 16 && !all.length) bad("a repeat of nothing");
      const [value, n] = s === 16 ? [all[all.length - 1], 3 + bits(2)] : [0, s === 17 ? 3 + bits(3) : 11 + bits(7)];
      for (let i = 0; i < n; i++) all.push(value);
    }
    return [huffman(all.slice(0, nl)), huffman(all.slice(nl, nl + nd))];
  };

  for (let last = 0; !last;) {
    last = bits(1);
    const kind = bits(2);
    if (kind === 3) bad("no such block");
    if (kind === 0) {
      if (bit) [bit, at] = [0, at + 1];
      const n = b[at] + 256 * b[at + 1];
      if (!(at + 4 + n <= b.length)) bad("it ends early");
      room(n);
      out.set(b.subarray(at + 4, at + 4 + n), size);
      [at, size] = [at + 4 + n, size + n];
      continue;
    }
    const [literals, distances] = kind === 1 ? FIXED : tables();
    for (let s = symbol(literals); s !== 256; s = symbol(literals)) {
      if (s < 256) { room(1); out[size++] = s; continue; }
      const n = LENGTH[s - 257] + bits(LENGTH_BITS[s - 257]), d = symbol(distances), back = FAR[d] + bits(FAR_BITS[d]);
      if (!(n && back <= size)) bad("a copy from before its start");
      room(n);
      for (let i = 0; i < n; i++, size++) out[size] = out[size - back];
    }
  }
  return out.slice(0, size);
}
