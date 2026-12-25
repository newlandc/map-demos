// Ported from mac/Sources/Render/TilePasses.swift: what a frame of imagery draws, as instances of a 16 x 16 grid per tile
// (MapTypes.h's TileInstance, laid out for WGSL in Shaders.js). `emit` places a tile from its reference point's offsets
// from the view centre (in double here, so float32 stays sharp), widened by under a pixel so neighbours overlap, with a
// second copy across a world map's seam; `prepare` is the imagery part of TilePasses.prepare in the window (live): a tile
// fading in over its stand-in (an ancestor's part, or its four children), stand-ins for tiles still loading, their faint
// outlines, and the polar caps. Pure sums: the drawing is Renderer.js's.
// Not ported: street detail, relief's bakes, several layers and their weights, a layer's look (brightness, contrast,
// saturation, tint, nodata, Keep water), and whether imagery covers the base map (there is no base map here).
import { wrap } from "./Globe.js";
import { Polar } from "./FlatProjection.js";
import { TileMath } from "./TileKey.js";
import { arrivalShare } from "./LevelSwap.js";

export const TILE_CAPS = 0x80000000;
/** A tile's class among its neighbours: who keeps a sample two tiles overlap on (the determinism fix). 14 classes. */
export const owner = (k) => (k.x & 1) | ((k.y & 1) << 1) | ((k.z % 3) << 2);

/** A tile's reference point, edges from it and grid rows (TilePasses.tileGeometry). */
export function tileGeometry(k, geo = false) {
  const r = TileMath.reference(k, geo);
  return { rl: r.lon, rp: r.lat, w: r.west, e: r.east, rows: TileMath.rows(k, geo) };
}

/** The polar caps as 36 x 2 pieces of 10 degrees, from each pole to the Mercator limit, each a part of its cap's picture. */
export function capPieces() {
  const out = [], lim = TileMath.latMax;
  for (const north of [true, false]) {
    const lats = Array.from({ length: 17 }, (_, i) => (north ? 0.5 * Math.PI - (i / 16) * (0.5 * Math.PI - lim) : -lim - (i / 16) * (0.5 * Math.PI - lim)));
    const rp = 0.5 * (lats[0] + lats[16]);
    for (let k = 0; k < 36; k++) {
      const w = ((-180 + 10 * k) * Math.PI) / 180, rl = w + (5 * Math.PI) / 180;
      out.push({ north, g: { rl, rp, w: w - rl, e: w + (10 * Math.PI) / 180 - rl, rows: lats.map((l) => l - rp) }, tex: [k / 36, (k + 1) / 36, 0, 1] });
    }
  }
  return out;
}

/** Whether each polar cap can be in the frame. */
export function capsShown(frame) {
  const lim = TileMath.latMax, out = { north: false, south: false };
  const [hw, hh] = [0.75 * frame.width + 64, 0.75 * frame.height + 64];
  const near = (lon, lat) => { const p = frame.project(lon, lat); return p.visible && Math.abs(p.x) <= hw && Math.abs(p.y) <= hh; };
  for (const [i, j] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
    const ll = frame.unproject(frame.width * i, frame.height * j);
    if (ll && ll.lat >= lim - 0.01) out.north = true;
    if (ll && ll.lat <= -lim + 0.01) out.south = true;
  }
  for (let k = 0; k < 36 && !(out.north && out.south); k++) {
    const lon = ((-180 + 10 * k) * Math.PI) / 180;
    if (!out.north && (near(lon, lim) || near(lon, 0.5 * Math.PI))) out.north = true;
    if (!out.south && (near(lon, -lim) || near(lon, -0.5 * Math.PI))) out.south = true;
  }
  return out;
}

/** Radians of longitude per radian of the map's scale at a latitude, east-west: what widens a tile by a part of a pixel. */
export function overlap(flat, phi) {
  if (!flat) return 1 / Math.max(Math.cos(phi), 0.05);
  if (flat instanceof Polar) {
    const rho = flat.k * Math.tan(0.25 * Math.PI - 0.5 * Math.max(flat.sign * phi, (-60 * Math.PI) / 180));
    return Math.min(1 / Math.max(rho, 1e-9), 20);
  }
  return flat.xMax / Math.max(flat.edge(phi), 1e-9);
}

/** A tile (or a cap's piece) as instances into `out`. */
export function emit(g, frame, eps, { tex = [0, 1, 0, 1], slot = 0, fallTex = [0, 0, 0, 0], fall = [0, 0, 0, 0], fallKind = 0, fade = 1,
                                      outline = false, owner = 0 } = {}, out) {
  const dl = wrap(g.rl - frame.lon0);
  const ex = eps * overlap(frame.flat, g.rp);
  const span = Math.max(Math.abs(g.rows[0] - g.rows[16]), 1e-12), width = Math.max(g.e - g.w, 1e-12);
  const [du, dv] = [((tex[1] - tex[0]) * ex) / width, ((tex[3] - tex[2]) * eps) / span];
  const [fdu, fdv] = [((fallTex[1] - fallTex[0]) * ex) / width, ((fallTex[3] - fallTex[2]) * eps) / span];
  const t = {
    off: [dl, g.rp - frame.lat0], lon: [g.w - ex, g.e + ex],
    tex: [tex[0] - du, tex[1] + du, tex[2] - dv, tex[3] + dv],
    fallTex: [fallTex[0] - fdu, fallTex[1] + fdu, fallTex[2] - fdv, fallTex[3] + fdv],
    fall, slot, fallKind, fade, outline: outline ? 1 : 0, owner, win: 0,
    rows: g.rows.map((r, i) => r + (i === 0 ? eps : i === 16 ? -eps : 0)),
  };
  const flat = frame.flat;
  if (!flat || !flat.hasSeam) { out.push(t); return; }
  const lam = wrap(frame.lon0 - flat.lonC) + dl;
  t.win = lam;
  out.push(t);
  if (!(-Math.PI <= lam + g.w - ex && lam + g.e + ex < Math.PI)) out.push({ ...t, win: lam > 0 ? lam - 2 * Math.PI : lam + 2 * Math.PI });
}

/**
 * The instances of one imagery layer for a frame. `plan`: the view's tiles (TileKeys, Cover.tiles' order); `found(k)`:
 * { slot, arrived } for a tile on the GPU, else undefined; `gone(k)`: the source has no such tile; `now`: seconds on the
 * clock `arrived` is on; `caps`: whether the polar caps' picture is loaded (a Web Mercator source's beyond 85 degrees).
 * Returns { tiles, outlines, animating, drawn, loading }: `tiles` in drawing order (the view's, stand-ins, caps).
 */
export function prepare(frame, plan, { found, gone = () => false, now, minZoom = 0, geo = false, caps = false }) {
  const eps = 0.75 / frame.S;
  const tiles = [], standIns = [], outlines = [];
  let animating = false, drawn = 0, loading = 0;
  const ancestor = (k) => {
    for (let dz = 1; dz <= k.z && k.z - dz >= minZoom; dz++) {
      const a = k.ancestor(dz), s = found(a);
      if (s) {
        const n = 2 ** dz, [u0, v0] = [(k.x - a.x * n) / n, (k.y - a.y * n) / n];
        return { slot: s.slot, tex: [u0, u0 + 1 / n, v0, v0 + 1 / n] };
      }
    }
    return null;
  };
  const children = (k) => {
    const c = k.children.map((ch) => found(ch)?.slot);
    return c.includes(undefined) ? null : c;
  };
  for (const k of plan) {
    const g = tileGeometry(k, geo), s = found(k);
    if (s) {
      drawn += 1;
      const fade = arrivalShare(now, s.arrived);
      if (fade < 1) {
        animating = true;
        const a = ancestor(k), c = a ? null : children(k);
        if (a) emit(g, frame, eps, { slot: s.slot, fallTex: a.tex, fall: [a.slot, 0, 0, 0], fallKind: 1, fade, owner: owner(k) }, tiles);
        else if (c) emit(g, frame, eps, { slot: s.slot, fall: c, fallKind: 2, fade, owner: owner(k) }, tiles);
        else emit(g, frame, eps, { slot: s.slot, fade, owner: owner(k) }, tiles);
      } else {
        emit(g, frame, eps, { slot: s.slot, owner: owner(k) }, tiles);
      }
      continue;
    }
    const lost = gone(k);
    if (!lost) { loading += 1; emit(g, frame, 0, { outline: true }, outlines); }
    const c = lost ? null : children(k), a = c ? null : ancestor(k);
    if (c) k.children.forEach((ch, i) => emit(tileGeometry(ch, geo), frame, eps, { slot: c[i], owner: owner(ch) }, standIns));
    else if (a) emit(g, frame, eps, { tex: a.tex, slot: a.slot, owner: owner(k) }, standIns);
  }
  tiles.push(...standIns);
  if (caps && !geo) {
    const shown = capsShown(frame);
    for (const c of CAP_PIECES) {
      if (c.north ? shown.north : shown.south) emit(c.g, frame, eps, { tex: c.tex, slot: (TILE_CAPS | (c.north ? 0 : 1)) >>> 0, owner: c.north ? 12 : 13 }, tiles);
    }
  }
  return { tiles, outlines, animating, drawn, loading };
}

const CAP_PIECES = capPieces();

/**
 * How many tiles the GPU keeps, by a tile's side in pixels (a frame needs as many whatever their pixels: the split rule is by size
 * on the screen): 256 of 256 px (89 MB with their mipmaps), 128 of 512 (179 MB) or 44 of 1024 (246 MB). A phone or tablet
 * (`touch`) has a smaller screen and less memory: 128 (45 MB), 64 (89 MB) or 32 (179 MB).
 * shortcut: one texture array, within WebGPU's and WebGL 2's least limit of 256 layers; a view needing more wants the app's pages.
 */
export const slotsFor = (tile, touch) => (touch ? (tile > 512 ? 32 : tile > 256 ? 64 : 128) : tile > 512 ? 44 : tile > 256 ? 128 : 256);

/** A tile's 16 x 16 squares as triangles of its 17 x 17 vertices. */
export const GRID = [];
for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) { const a = r * 17 + c; GRID.push(a, a + 1, a + 17, a + 1, a + 18, a + 17); }

/** A flat map's outline as a fan of triangles from its middle (MapRenderer.outlineFan): x, y, x, y… */
export function outlineFan(frame) {
  const ring = frame.outline();
  return ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length]; return [0, 0, a.x, a.y, b.x, b.y]; });
}

/** An instance's size in the storage buffer (Shaders.js's struct Tile): 44 four-byte words. */
export const TILE_WORDS = 44;

/** Instances into one buffer, as Shaders.js's struct Tile lays them out. */
export function pack(list) {
  const b = new ArrayBuffer(Math.max(list.length, 1) * TILE_WORDS * 4), f = new Float32Array(b), u = new Uint32Array(b);
  list.forEach((t, n) => {
    const o = n * TILE_WORDS;
    f.set([...t.off, ...t.lon, ...t.tex, ...t.fallTex], o);
    u.set(t.fall.map((x) => x >>> 0), o + 12);
    u[o + 16] = t.slot >>> 0;
    u[o + 17] = t.fallKind;
    f[o + 18] = t.fade;
    f[o + 19] = t.win;
    f[o + 20] = t.outline;
    u[o + 21] = t.owner;
    f.set(t.rows, o + 24);
  });
  return b;
}
