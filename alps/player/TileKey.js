// Ported from mac/Sources/Tiles/TileKey.swift. A box is { w, s, e, n } in degrees.

/** A tile: zoom, column and row (row 0 at the top). */
export class TileKey {
  constructor(z, x, y) { Object.assign(this, { z, x, y }); }

  /** Swift's `<`, as a sort comparator: by z, then x, then y. */
  static compare(a, b) { return a.z - b.z || a.x - b.x || a.y - b.y; }
  toString() { return `${this.z}/${this.x}/${this.y}`; }

  ancestor(dz) { return new TileKey(this.z - dz, this.x >> dz, this.y >> dz); }
  /** Its child i (0 to 3: NW, NE, SW, SE). */
  child(i) { return new TileKey(this.z + 1, 2 * this.x + (i & 1), 2 * this.y + (i >> 1)); }
  get children() { return [0, 1, 2, 3].map((i) => this.child(i)); }
}

/** The largest double below x (x positive and finite). */
function nextDown(x) {
  const f = new Float64Array([x]);
  const b = new BigUint64Array(f.buffer);
  b[0] -= 1n;
  return f[0];
}

export const TileMath = {
  latMax: Math.atan(Math.sinh(Math.PI)),

  /** West edge of column x. */
  lon: (x, z) => (x / 2 ** z) * 2 * Math.PI - Math.PI,
  /** North edge of row y (fractional rows give the latitudes between). */
  lat: (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))),
  mercatorLat: (fy) => Math.atan(Math.sinh(Math.PI * (1 - 2 * fy))),

  /** Fractional tile coordinates of a place; the row is always a row's. */
  tile(lon, lat, z) {
    const n = 2 ** z;
    const l = Math.min(Math.max(lat, -TileMath.latMax), TileMath.latMax);
    return { x: ((lon + Math.PI) / (2 * Math.PI)) * n, y: Math.min(Math.max((1 - Math.asinh(Math.tan(l)) / Math.PI) / 2 * n, 0), nextDown(n)) };
  },

  /** A tile's reference point and its rectangle from it. */
  reference(k, geo = false) {
    if (geo) {
      const n = 2 ** k.z;
      const [w, e] = [(k.x / n) * Math.PI - Math.PI, ((k.x + 1) / n) * Math.PI - Math.PI];
      const [nn, s] = [0.5 * Math.PI - (k.y / n) * Math.PI, 0.5 * Math.PI - ((k.y + 1) / n) * Math.PI];
      const [rl, rp] = [0.5 * (w + e), 0.5 * Math.PI - ((k.y + 0.5) / n) * Math.PI];
      return { lon: rl, lat: rp, west: w - rl, east: e - rl, south: s - rp, north: nn - rp };
    }
    const [w, e] = [TileMath.lon(k.x, k.z), TileMath.lon(k.x + 1, k.z)];
    const [nn, s] = [TileMath.lat(k.y, k.z), TileMath.lat(k.y + 1, k.z)];
    const rl = 0.5 * (w + e);
    const rp = TileMath.lat(k.y + 0.5, k.z);
    return { lon: rl, lat: rp, west: w - rl, east: e - rl, south: s - rp, north: nn - rp };
  },

  /** The latitudes of a tile's grid rows (count + 1 of them, north first) less its reference latitude. */
  rows(k, geo = false, count = 16) {
    const rp = TileMath.reference(k, geo).lat;
    const n = 2 ** k.z;
    return Array.from({ length: count + 1 }, (_, i) => {
      const f = i / count;
      return (geo ? 0.5 * Math.PI - ((k.y + f) / n) * Math.PI : TileMath.mercatorLat((k.y + f) / n)) - rp;
    });
  },

  /** (west, south, east, north) of a tile, degrees. */
  bounds(k, geo = false) {
    const n = 2 ** k.z;
    const d = 180 / Math.PI;
    if (geo) return { w: (k.x / n) * 180 - 180, s: 90 - ((k.y + 1) / n) * 180, e: ((k.x + 1) / n) * 180 - 180, n: 90 - (k.y / n) * 180 };
    return { w: (k.x / n) * 360 - 180, s: TileMath.lat(k.y + 1, k.z) * d, e: ((k.x + 1) / n) * 360 - 180, n: TileMath.lat(k.y, k.z) * d };
  },

  /** The tiles of zoom z over a box (W, S, E, N degrees), row by row. */
  tiles(box, z) {
    const r = Math.PI / 180;
    const a = TileMath.tile(box.w * r, box.n * r, z), b = TileMath.tile(box.e * r, box.s * r, z);
    const m = 2 ** z - 1;
    const out = [];
    for (let y = Math.max(0, Math.trunc(a.y)); y <= Math.min(m, Math.trunc(b.y)); y++) {
      for (let x = Math.max(0, Math.trunc(a.x)); x <= Math.min(m, Math.trunc(b.x)); x++) out.push(new TileKey(z, x, y));
    }
    return out;
  },
};
