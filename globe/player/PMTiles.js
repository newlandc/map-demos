// Ported from mac/Sources/Tiles/PMTiles.swift: a PMTiles v3 archive (header, root and leaf directories along the
// Hilbert curve, tiles). It is given two functions and imports nothing, so one reader serves a file in Node and byte
// ranges over HTTP in a browser:
//   read(offset, length) -> Promise<Uint8Array>   the bytes [offset, offset + length), fewer past the end
//   gunzip(bytes)        -> Promise<Uint8Array>   Node's zlib, or a browser's DecompressionStream("gzip")
// A tile is `{ z, x, y }` (a TileKey).

export const Kind = { unknown: 0, mvt: 1, png: 2, jpeg: 3, webp: 4, avif: 5 };

/** What the Swift's `TileError` cases are: `.name` says which. */
export class TileError extends Error {
  constructor(name, message) { super(`${name}: ${message}`); this.name = name; }
}

const MAX_SIZE = 2 ** 50;          // no file's: a damaged header or directory, never a trap later
const KEPT_DIRECTORIES = 64;       // besides the root, which is never forgotten
const HEAD = 16384;                // the first read: the header and, usually, the root directory and the metadata

/** The header from the archive's first 127 bytes. */
export function readHeader(b) {
  if (b.length < 127 || String.fromCharCode(...b.subarray(0, 7)) !== "PMTiles") throw new TileError("notPMTiles", "no PMTiles header");
  if (b[7] !== 3) throw new TileError("unsupported", `PMTiles version ${b[7]}`);
  const v = new DataView(b.buffer, b.byteOffset, 127);
  // (a 64-bit little-endian word as a number: past 2^50 is refused below, so the high word only needs to be small)
  const u64 = (i) => v.getUint32(i + 4, true) * 2 ** 32 + v.getUint32(i, true);
  const deg = (i) => v.getInt32(i, true) / 1e7;
  const h = {
    rootOffset: u64(8), rootLength: u64(16), metadataOffset: u64(24), metadataLength: u64(32),
    leafOffset: u64(40), leafLength: u64(48), dataOffset: u64(56), dataLength: u64(64),
    addressed: u64(72), entries: u64(80), contents: u64(88),
    clustered: b[96] === 1, internalCompression: b[97], tileCompression: b[98], kind: b[99] <= 5 ? b[99] : Kind.unknown,
    minZoom: b[100], maxZoom: b[101], bounds: { w: deg(102), s: deg(106), e: deg(110), n: deg(114) },
  };
  for (const k of ["rootOffset", "rootLength", "metadataOffset", "metadataLength", "leafOffset", "leafLength", "dataOffset", "dataLength"]) {
    if (!(h[k] >= 0 && h[k] < MAX_SIZE)) throw new TileError("corrupt", "PMTiles header");
  }
  return h;
}

/** The tiles of every zoom before z. */
const before = (z) => (4 ** z - 1) / 3;

/** A tile's id: the tiles of every zoom before it, then its place along zoom z's Hilbert curve. */
export function tileID({ z, x, y }) {
  // BigInt for the curve: exact to any zoom (the ids pass 2^32 from zoom 16)
  let acc = 0n;
  let [bx, by] = [BigInt(x), BigInt(y)];
  for (let a = z - 1; a >= 0; a--) {
    const s = 1n << BigInt(a), rx = s & bx, ry = s & by;
    acc += ((3n * rx) ^ ry) << BigInt(a);
    if (ry === 0n) {
      if (rx !== 0n) [bx, by] = [s - 1n - bx, s - 1n - by];
      [bx, by] = [by, bx];
    }
  }
  return before(z) + Number(acc);
}

/** The tile at a place along zoom z's Hilbert curve: `tileID`'s inverse, less the tiles before zoom z. */
export function keyAt(z, d) {
  let [x, y, t, s] = [0n, 0n, BigInt(d), 1n];
  while (s < 1n << BigInt(z)) {
    const rx = 1n & (t / 2n), ry = 1n & (t ^ rx);
    if (ry === 0n) {
      if (rx === 1n) [x, y] = [s - 1n - x, s - 1n - y];
      [x, y] = [y, x];
    }
    [x, y, t, s] = [x + s * rx, y + s * ry, t / 4n, s * 2n];
  }
  return { z, x: Number(x), y: Number(y) };
}

/** The entry for a tile id in a sorted directory: the tile's own, a run holding it, or the leaf that may. */
export function find(entries, id) {
  let [m, n] = [0, entries.length - 1];
  while (m <= n) {
    const k = (n + m) >> 1;
    if (id > entries[k].tileID) m = k + 1; else if (id < entries[k].tileID) n = k - 1; else return entries[k];
  }
  if (n >= 0) {
    if (entries[n].runLength === 0) return entries[n];
    if (id - entries[n].tileID < entries[n].runLength) return entries[n];
  }
  return null;
}

/** PMTiles' unsigned varints. */
class VarintReader {
  constructor(b) { this.b = b; this.i = 0; }
  next() {
    let r = 0, s = 0;
    while (this.i < this.b.length) {
      const c = this.b[this.i++];
      r += (c & 0x7f) * 2 ** s;
      if (c < 0x80) {
        if (!Number.isSafeInteger(r)) throw new TileError("corrupt", "varint past 2^53");     // (the Swift's limit is 2^64)
        return r;
      }
      s += 7;
      if (s > 63) throw new TileError("corrupt", "varint");
    }
    throw new TileError("corrupt", "varint past the end");
  }

  /** A count, length or offset: under 2^50, so sums of them never overflow. */
  size() {
    const v = this.next();
    if (v >= MAX_SIZE) throw new TileError("corrupt", `size ${v}`);
    return v;
  }
}

/** A directory's entries from its (decompressed) bytes: { tileID, offset, length, runLength }; runLength 0 is a leaf. */
export function entries(d) {
  const r = new VarintReader(d);
  const n = r.size();
  if (n >= 10_000_000) throw new TileError("corrupt", `directory of ${n} entries`);
  if (n * 4 > d.length) throw new TileError("corrupt", `directory of ${n} entries in ${d.length} bytes`);     // (each entry is four varints at least: no objects made for a count the bytes cannot hold)
  const out = Array.from({ length: n }, () => ({ tileID: 0, offset: 0, length: 0, runLength: 0 }));
  let last = 0;
  for (const e of out) { last += r.next(); if (!Number.isSafeInteger(last)) throw new TileError("corrupt", "tile id"); e.tileID = last; }
  for (const e of out) e.runLength = r.size();
  for (const e of out) e.length = r.size();
  out.forEach((e, i) => {
    const v = r.size();
    if (i === 0 && v === 0) throw new TileError("corrupt", "directory's first offset");
    e.offset = i > 0 && v === 0 ? out[i - 1].offset + out[i - 1].length : v - 1;
  });
  return out;
}

export class PMTiles {
  /** Opens an archive: one read of its first 16 KiB (the header, and in practice the root directory and the metadata). */
  static async open(read, gunzip) {
    return new PMTiles(read, gunzip, await read(0, HEAD));
  }

  constructor(read, gunzip, head) {
    Object.assign(this, { _read: read, _gunzip: gunzip, head });
    this.header = readHeader(head);
    if (this.header.internalCompression > 2) throw new TileError("unsupported", `directories compressed with ${this.header.internalCompression}`);
    this._dirs = new Map();        // offset -> { dir, used }, `used` a clock
    this._clock = 0;
    this._reading = new Map();     // offset -> Promise: a second asking for a directory waits for the first's read
  }

  get minZoom() { return this.header.minZoom; }
  get maxZoom() { return this.header.maxZoom; }

  async _bytes(offset, length) {
    if (offset + length <= this.head.length) return this.head.subarray(offset, offset + length);
    return this._read(offset, length);
  }

  async _uncompress(d, c) {
    if (c === 0 || c === 1) return d;
    if (c === 2) return this._gunzip(d);
    throw new TileError("unsupported", `compression ${c}`);
  }

  async _directory(offset, length) {
    const hit = this._dirs.get(offset);
    if (hit) { hit.used = ++this._clock; return hit.dir; }
    let p = this._reading.get(offset);
    if (!p) {
      p = this._bytes(offset, length).then((raw) => this._uncompress(raw, this.header.internalCompression)).then(entries);
      this._reading.set(offset, p);
    }
    try {
      const dir = await p;
      this._dirs.set(offset, { dir, used: ++this._clock });
      while (this._dirs.size > KEPT_DIRECTORIES + 1) {
        let old = null;
        for (const [k, v] of this._dirs) if (k !== this.header.rootOffset && (old === null || v.used < this._dirs.get(old).used)) old = k;
        this._dirs.delete(old);
      }
      return dir;
    } finally { this._reading.delete(offset); }
  }

  /** Every tile the archive holds at a zoom, its directories walked whole. */
  async keys(z) {
    const [lo, hi] = [before(z), before(z + 1)];
    const out = [], dirs = [[this.header.rootOffset, this.header.rootLength]];
    for (let d; (d = dirs.pop());) {
      for (const e of await this._directory(...d)) {
        if (e.runLength === 0) { dirs.push([this.header.leafOffset + e.offset, e.length]); continue; }
        // (only the ids of this zoom: a run's own length is a directory's figure, up to 2^50, and is not looped over)
        for (let id = Math.max(e.tileID, lo); id < Math.min(e.tileID + e.runLength, hi); id++) out.push(keyAt(z, id - lo));
      }
    }
    return out;
  }

  /** Where a tile's bytes are in the archive, or null when it has no such tile. */
  async locate(k) {
    const h = this.header;
    if (k.z < h.minZoom || k.z > h.maxZoom || k.x < 0 || k.y < 0 || k.x >= 2 ** k.z || k.y >= 2 ** k.z) return null;
    const id = tileID(k);
    let [off, len] = [h.rootOffset, h.rootLength];
    for (let i = 0; i < 4; i++) {
      const e = find(await this._directory(off, len), id);
      if (!e) return null;
      if (e.runLength === 0) [off, len] = [h.leafOffset + e.offset, e.length];
      else return { offset: h.dataOffset + e.offset, length: e.length };
    }
    return null;
  }

  /** A tile's bytes, uncompressed, or null when the archive has no such tile. */
  async tile(k) {
    const loc = await this.locate(k);
    if (!loc) return null;
    return this._uncompress(await this._bytes(loc.offset, loc.length), this.header.tileCompression);
  }

  /** The archive's metadata (JSON). */
  async metadata() {
    const raw = await this._bytes(this.header.metadataOffset, this.header.metadataLength);
    return JSON.parse(new TextDecoder().decode(await this._uncompress(raw, this.header.internalCompression)));
  }
}
