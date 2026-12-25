// Ported from mac/Sources/Tiles/Cover.swift. A box is { w, s, e, n } in degrees; a flat projection is FlatProjection.js's.
import { Globe, wrap } from "./Globe.js";
import { TileKey, TileMath } from "./TileKey.js";

/** A view, as the tiles see it: centre, pixels per radian S, the globe's blend t (1 on a flat map), the frame's size in pixels. */
export class TileView {
  constructor(lon0, lat0, S, t, width, height, flat = null, webZoom = null) {
    Object.assign(this, { lon0, lat0, S, t, width, height, flat });
    this.webZoom = webZoom ?? Globe.webZoom(S, lat0, t);
  }

  enlarged(factor) {
    const v = Object.assign(Object.create(TileView.prototype), this);
    [v.width, v.height] = [this.width * factor, this.height * factor];
    return v;
  }

  same(o) {
    return this.lon0 === o.lon0 && this.lat0 === o.lat0 && this.S === o.S && this.t === o.t && this.width === o.width
      && this.height === o.height && this.webZoom === o.webZoom && this.flat?.key === o.flat?.key && this.flat?.lonC === o.flat?.lonC;
  }

  /** How far, at most, anything in the frame moved from another view's frame, in pixels; null when no bound holds. */
  shift(o) {
    if (!(this.t === o.t && this.width === o.width && this.height === o.height && this.flat?.key === o.flat?.key
      && this.flat?.lonC === o.flat?.lonC)) return null;
    const half = 0.5 * Math.hypot(this.width, this.height), zoom = Math.abs(Math.log(this.S / o.S)) * half;
    const [c, d] = [this.flatCentre, o.flatCentre];
    if (c && d) return zoom + Math.max(this.S, o.S) * Math.hypot(c.x - d.x, c.y - d.y);
    const dl = wrap(this.lon0 - o.lon0);
    const h = Math.sin(0.5 * (this.lat0 - o.lat0)) ** 2 + Math.cos(this.lat0) * Math.cos(o.lat0) * Math.sin(0.5 * dl) ** 2;
    return zoom + Math.max(this.S, o.S) * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
      + Math.abs(dl) * Math.max(Math.abs(Math.sin(this.lat0)), Math.abs(Math.sin(o.lat0))) * half;
  }

  /** The flat map's view centre: its longitude on the map and projected; null on the globe. */
  get flatCentre() {
    if (!this.flat) return null;
    const lam = wrap(this.lon0 - this.flat.lonC);
    const p = this.flat.forward(lam, this.lat0);
    return { lam, x: p.x, y: p.y };
  }

  /** The place at pixels (x, y) from the frame's centre (y up) as { lon, lat }, or null off the map. */
  unproject(x, y) {
    const c = this.flatCentre;
    if (c) {
      const px = c.x + x / this.S;
      const r = this.flat.inverse(this.flat.pansRound((0.5 * this.width) / this.S) ? this.flat.ontoMap(px) : px, c.y + y / this.S);
      return r.ok ? { lon: wrap(r.lam + this.flat.lonC), lat: r.phi } : null;
    }
    const r = Globe.inverse(x, y, this.S, this.lat0, this.t);
    return r.ok ? { lon: wrap(this.lon0 + r.dlam), lat: r.phi } : null;
  }
}

const SAMPLES = 5;
const newShot = () => ({ on: false, size: 0, mid: 1e9, across: false });

/** Each tile's 5 x 5 grid of samples, projected: how each shows (on screen, size, distance from the centre, across the seam). */
function screen(v, z, tiles, geo, fw, fh) {
  const n = 2 ** z;
  const ns = SAMPLES;
  if (v.flat) return screenFlat(v, v.flat, z, tiles, geo, fw, fh);
  const u = Array.from({ length: ns }, (_, i) => i / (ns - 1));
  let span = (2 * Math.PI) / (geo ? 2 * n : n) / (ns - 1);
  for (const t of tiles) {
    const a = geo ? 0.5 * Math.PI - (t.y / n) * Math.PI : TileMath.mercatorLat(t.y / n);
    const b = geo ? 0.5 * Math.PI - ((t.y + 1) / n) * Math.PI : TileMath.mercatorLat((t.y + 1) / n);
    span = Math.max(span, Math.abs(a - b) / (ns - 1));
  }
  const limit = -(1 - v.t) * Math.sin(Math.min(0.5 * span, 0.5 * Math.PI)) - 1e-6;
  const [c0, s0] = [Math.cos(v.lat0), Math.sin(v.lat0)];
  const out = tiles.map(newShot);
  const px = new Array(ns * ns).fill(0), py = px.slice(), lp = px.slice(), vis = new Array(ns * ns).fill(false);
  const [cps, sps, cls, sls] = [0, 1, 2, 3].map(() => new Array(ns).fill(0));
  tiles.forEach((t, k) => {
    for (let i = 0; i < ns; i++) {
      const fy = (t.y + u[i]) / n;
      const lat = geo ? 0.5 * Math.PI - fy * Math.PI : TileMath.mercatorLat(fy);
      const lon = ((t.x + u[i]) / (geo ? 2 * n : n)) * 2 * Math.PI - Math.PI;
      const dl = wrap(lon - v.lon0);
      [cps[i], sps[i], cls[i], sls[i]] = [Math.cos(lat), Math.sin(lat), Math.cos(dl), Math.sin(dl)];
    }
    let anyVis = false;
    for (let i = 0; i < ns; i++) {
      const [cp, sp] = [cps[i], sps[i]];
      for (let j = 0; j < ns; j++) {
        const [cl, sl] = [cls[j], sls[j]];
        const [x, y] = [cp * cl, cp * sl];
        const xr = c0 * x + s0 * sp, zr = -s0 * x + c0 * sp;
        const g = (1 - v.t) * xr + v.t;
        const l = Math.atan2(y, xr);
        const p = v.t === 0 ? [y, zr] : [(1 - v.t) * y + v.t * l, (1 - v.t) * zr + v.t * Globe.merc(Math.asin(Math.max(-1, Math.min(1, zr))))];
        const s = i * ns + j;
        [px[s], py[s], lp[s]] = [v.S * p[0], v.S * p[1], l];
        vis[s] = g > limit;
        anyVis = anyVis || vis[s];
      }
    }
    if (!anyVis) return;
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    let [l0, l1] = [Infinity, -Infinity];
    let size = 0, seg = 0, across = false;
    for (let s = 0; s < ns * ns; s++) {
      if (!vis[s]) continue;
      [x0, x1, y0, y1] = [Math.min(x0, px[s]), Math.max(x1, px[s]), Math.min(y0, py[s]), Math.max(y1, py[s])];
      [l0, l1] = [Math.min(l0, lp[s]), Math.max(l1, lp[s])];
      if (Math.abs(px[s]) <= 0.5 * fw && Math.abs(py[s]) <= 0.5 * fh) across = true;
    }
    for (let i = 0; i < ns; i++) {
      let row = 0, col = 0;
      for (let j = 0; j < ns - 1; j++) {
        const [a, b] = [i * ns + j, i * ns + j + 1];
        if (vis[a] && vis[b]) {
          const d = Math.hypot(px[b] - px[a], py[b] - py[a]);
          row += d;
          seg = Math.max(seg, d);
        }
        const [c, e] = [j * ns + i, (j + 1) * ns + i];
        if (vis[c] && vis[e]) {
          const d = Math.hypot(px[e] - px[c], py[e] - py[c]);
          col += d;
          seg = Math.max(seg, d);
        }
      }
      size = Math.max(size, row, col);
    }
    const seam = v.t > 0.0005 && l1 - l0 > Math.PI;
    [x0, x1, y0, y1] = [x0 - seg, x1 + seg, y0 - seg, y1 + seg];
    const shot = newShot();
    shot.on = !seam && x1 >= -0.5 * fw && x0 <= 0.5 * fw && y1 >= -0.5 * fh && y0 <= 0.5 * fh;
    shot.across = seam && across;
    shot.size = shot.on ? size : 0;
    shot.mid = shot.on ? Math.hypot(0.5 * (x0 + x1), 0.5 * (y0 + y1)) : 1e9;
    out[k] = shot;
  });
  return out;
}

/** On a flat map: every sample is on the map, and a tile is laid out whole from its first corner's longitude. */
function screenFlat(v, flat, z, tiles, geo, fw, fh) {
  const n = 2 ** z;
  const ns = SAMPLES;
  const c = v.flatCentre;
  const shifts = flat.hasSeam ? [0.0, 2 * Math.PI, -2 * Math.PI] : [0.0];
  const out = tiles.map(newShot);
  const px = new Array(ns * ns).fill(0), py = px.slice();
  tiles.forEach((t, k) => {
    const lon00 = (t.x / (geo ? 2 * n : n)) * 2 * Math.PI - Math.PI;
    const lam0 = wrap(c.lam + (lon00 - v.lon0));
    const shot = newShot();
    shifts.forEach((shift, si) => {
      for (let i = 0; i < ns; i++) {
        const fy = (t.y + i / (ns - 1)) / n;
        const lat = geo ? 0.5 * Math.PI - fy * Math.PI : TileMath.mercatorLat(fy);
        for (let j = 0; j < ns; j++) {
          const lam = lam0 + (j / (ns - 1)) * 2 * Math.PI / (geo ? 2 * n : n) + shift;
          const p = flat.forward(lam, lat);
          [px[i * ns + j], py[i * ns + j]] = [v.S * (p.x - c.x), v.S * (p.y - c.y)];
        }
      }
      let seg = 0, size = 0;
      for (let i = 0; i < ns; i++) {
        let row = 0, col = 0;
        for (let j = 0; j < ns - 1; j++) {
          const d = Math.hypot(px[i * ns + j + 1] - px[i * ns + j], py[i * ns + j + 1] - py[i * ns + j]);
          const e = Math.hypot(px[(j + 1) * ns + i] - px[j * ns + i], py[(j + 1) * ns + i] - py[j * ns + i]);
          [row, col, seg] = [row + d, col + e, Math.max(seg, d, e)];
        }
        size = Math.max(size, row, col);
      }
      const x0 = Math.min(...px) - seg, x1 = Math.max(...px) + seg, y0 = Math.min(...py) - seg, y1 = Math.max(...py) + seg;
      const on = x1 >= -0.5 * fw && x0 <= 0.5 * fw && y1 >= -0.5 * fh && y0 <= 0.5 * fh;
      if (si === 0) shot.size = size;
      if (on) {
        shot.on = true;
        shot.mid = Math.min(shot.mid, Math.hypot(0.5 * (x0 + x1), 0.5 * (y0 + y1)));
      }
    });
    if (!shot.on) shot.size = 0;
    out[k] = shot;
  });
  return out;
}

/**
 * The size on the screen, in device pixels, above which a tile is split, when names are to keep a readable size: the level drawn is the one
 * whose tiles come nearest one tile pixel (a tile is tileSize pixels, `scale` of them to one point of the map) to one CSS pixel, so a
 * tile is shown between tileSize / scale / sqrt(2) and tileSize / scale x sqrt(2) CSS pixels wide, on any element and any display density.
 */
export const readableRefine = (tileSize, scale, dpr) => (tileSize / scale) * Math.SQRT2 * dpr;

export const Cover = {
  refinePx: 256 * Math.SQRT2,
  maxTiles: 320,

  /**
   * The tiles (nearest the centre first) that draw the view, as [{ key, distance, size }], for a source of zooms
   * minZoom to maxZoom, in latitude/longitude tiles (geo), inside box if it has one.
   */
  tiles(v, minZoom, maxZoom, geo = false, box = null, cap = Cover.maxTiles, refine = Cover.refinePx) {
    const [fw, fh] = [v.width, v.height];
    let z = Math.min(2, maxZoom);
    let n = 2 ** z;
    const cols = geo ? 2 * n : n;
    let level = [];
    for (let x = 0; x < cols; x++) for (let y = 0; y < n; y++) level.push({ x, y });
    const out = [];
    const r = Math.PI / 180;
    while (level.length > 0) {
      n = 2 ** z;
      const shots = screen(v, z, level, geo, fw, fh);
      const keep = [];
      level.forEach((t, i) => {
        const s = { ...shots[i] };
        s.across = s.across && z < maxZoom;
        let on = s.on || s.across;
        if (on && box) {
          const nn = geo ? 2 * n : n;
          const west = (t.x / nn) * 2 * Math.PI - Math.PI, east = ((t.x + 1) / nn) * 2 * Math.PI - Math.PI;
          const north = geo ? 0.5 * Math.PI - (t.y / n) * Math.PI : TileMath.mercatorLat(t.y / n);
          const south = geo ? 0.5 * Math.PI - ((t.y + 1) / n) * Math.PI : TileMath.mercatorLat((t.y + 1) / n);
          on = east >= box.w * r && west <= box.e * r && north >= box.s * r && south <= box.n * r;
        }
        if (on) keep.push({ x: t.x, y: t.y, shot: s });
      });
      const split = keep.map((k) => (k.shot.size > refine || k.shot.across || z === minZoom - 1) && z < maxZoom);
      const room = Math.floor((cap - out.length - keep.length) / 3); // each split adds three
      if (split.filter(Boolean).length > Math.max(room, 0)) {
        // the largest are split first (those across the seam before any), the rest stay whole
        const rank = (i) => (keep[i].shot.across ? Infinity : split[i] ? keep[i].shot.size : -1);
        const order = keep.map((_, i) => i).sort((a, b) => {
          const [ra, rb] = [rank(a), rank(b)];
          return ra !== rb ? (ra > rb ? -1 : 1) : a - b;
        });
        const allowed = new Array(keep.length).fill(false);
        for (const i of order.slice(0, Math.max(room, 0))) allowed[i] = true;
        for (let i = 0; i < split.length; i++) split[i] = split[i] && allowed[i];
      }
      keep.forEach((t, i) => {
        if (!split[i] && !t.shot.across && z >= minZoom) out.push({ d: t.shot.mid, z, x: t.x, y: t.y, size: t.shot.size });
      });
      if (!split.includes(true)) break;
      // the children as today's: every tile's first child, then every second, ...
      const parents = keep.filter((_, i) => split[i]);
      const next = [];
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) for (const p of parents) next.push({ x: 2 * p.x + dx, y: 2 * p.y + dy });
      level = next;
      z += 1;
    }
    out.sort((a, b) => a.d - b.d || a.z - b.z || a.x - b.x || a.y - b.y);
    return out.map((o) => ({ key: new TileKey(o.z, o.x, o.y), distance: o.d, size: o.size }));
  },

  needZoom(v) {
    return Math.log2(Math.max((v.S * Math.max(Math.cos(v.lat0), 0.05) * 2 * Math.PI) / 256, 1e-9));
  },

  // ---- street detail
  detailFrom: 6.0,
  detailTo: 8.0,
  get detailTrigger() { return 0.5 * (Cover.detailFrom + Cover.detailTo); },
  get detailQueriedFrom() { return Cover.detailTrigger; },
  groundTrigger: 8.0,
  maxDetailTiles: 48,

  detailAlpha(v) {
    return Math.min(Math.max((v.webZoom - Cover.detailFrom) / (Cover.detailTo - Cover.detailFrom), 0), 1);
  },

  /** The street-detail tiles over a view (nearest the centre first) and their zoom, { zoom, tiles }, or null. */
  detailTiles(v, minZoom, maxZoom, cap = Cover.maxDetailTiles) {
    const lams = [], phis = [];
    const m = 1.1;
    const xs = Array.from({ length: 33 }, (_, i) => (i / 32 - 0.5) * m * v.width);
    const ys = Array.from({ length: 21 }, (_, i) => (i / 20 - 0.5) * m * v.height);
    const border = xs.flatMap((x) => [[x, ys[0]], [x, ys[20]]]).concat(ys.flatMap((y) => [[xs[0], y], [xs[32], y]]));
    const c = v.flatCentre;
    for (const [x, y] of border) {
      if (v.flat && c) { // a flat map: brought onto its outline
        const py = Math.min(Math.max(c.y + y / v.S, -v.flat.yMax), v.flat.yMax);
        const e = v.flat.edgeY(py), px = c.x + x / v.S;
        // (panned round, past the seam: the copy's place, its turns kept, item 242)
        const round = v.flat.pansRound((0.5 * v.width) / v.S);
        const q = round ? v.flat.ontoMap(px) : Math.min(Math.max(px, -e), e);
        const r = v.flat.inverse(q, py);
        lams.push(v.flat.hasSeam ? r.lam + (round ? px - q : 0) - c.lam : wrap(r.lam - c.lam));
        phis.push(r.phi);
        continue;
      }
      const p = v.unproject(x, y);
      if (!p) return null;
      lams.push(wrap(p.lon - v.lon0));
      phis.push(p.lat);
    }
    const [dmin, dmax] = [Math.min(...lams), Math.max(...lams)];
    if (!(dmax - dmin <= Math.PI)) return null;
    const [pmin, pmax] = [Math.min(...phis), Math.max(...phis)];
    const [mx, my] = [0.02 * (dmax - dmin), 0.02 * (pmax - pmin)];
    if (!(pmin - my < TileMath.latMax && pmax + my > -TileMath.latMax)) return null;
    let zt = minZoom === maxZoom ? minZoom : Math.min(Math.floor(v.webZoom - 1), maxZoom);
    while (zt >= minZoom) {
      const n = 2 ** zt;
      const a = TileMath.tile(v.lon0 + dmin - mx, pmax + my, zt);
      const b = TileMath.tile(v.lon0 + dmax + mx, pmin - my, zt);
      const [xLo, xHi] = [Math.floor(a.x), Math.floor(b.x)];
      const [yLo, yHi] = [Math.max(0, Math.floor(a.y)), Math.min(n - 1, Math.floor(b.y))];
      const [nx, ny] = [xHi - xLo + 1, yHi - yLo + 1];
      if (nx * ny <= cap) {
        if (nx > n) return null;
        const ct = TileMath.tile(v.lon0, v.lat0, zt);
        const d = (k) => {
          const dx = Math.abs(k.x + 0.5 - ct.x);
          return Math.min(dx, n - dx) ** 2 + (k.y + 0.5 - ct.y) ** 2;
        };
        const keys = [];
        for (let x = xLo; x <= xHi; x++) for (let y = yLo; y <= yHi; y++) keys.push(new TileKey(zt, (((x % n) + n) % n), y));
        return { zoom: zt, tiles: keys.sort((p, q) => d(p) - d(q) || TileKey.compare(p, q)) };
      }
      zt -= 1;
    }
    return null;
  },
};
