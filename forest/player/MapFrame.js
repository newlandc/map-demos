// Ported from mac/Sources/Render/MapFrame.swift: everything a frame of the map depends on (view centre, zoom, size,
// flat map), worked out once, and the uniforms the tile pass's shaders read (MapTypes.h's MapUniforms, the parts the
// tile pass and the background use, laid out for WGSL in Shaders.js). And the background's colours from a built-in style
// (mac/Sources/Render/MapStyle.swift: space, ocean, paper, and the glow made from the ocean's colour).
// Not ported: crop (the window's view at actual pixels), looks, effects, moments, the overlay, and the base map's bins.
import { Globe, wrap } from "./Globe.js";
import { Polar, relativeCentre } from "./FlatProjection.js";
import { MapZoom } from "./MapZoom.js";
import { TileView } from "./Cover.js";

/** MapTypes.h's enum MapProjection. */
export const projectionKind = (flat) =>
  ({ platecarree: 1, eqearth: 2, robinson: 3, webmercator: 4, polar_north: 5, polar_south: 6 })[flat?.key] ?? 0;

export class MapFrame {
  /** lon0, lat0 radians; s the zoom (the globe's radius in units of the frame's shorter side); width, height px. */
  constructor(lon0, lat0, s, width, height, flat = null) {
    Object.assign(this, { lon0, lat0, s, width, height, flat });
    this.S = s * Math.min(width, height);
    this.t = flat ? 1 : Globe.blend(s, width / height);
    this.detailZoom = MapZoom.detail(this.S, this.t, lat0, height, flat);
    this.pansRound = !!flat?.pansRound((0.5 * width) / this.S) && this.seamShown;
  }

  /** The web zoom at the view centre as if the frame were 1080 px high (the readout's ZOOM). */
  get webZoom() { return this.detailZoom - 0.35; }

  /** The globe's shading, (1 - t)^1.5; none on a flat map. (The style's Shading switch and a look's curve: not ported.) */
  get shade() { return this.flat ? 0 : (1 - this.t) ** 1.5; }

  get flatCentre() {
    if (!this.flat) return null;
    const lam = wrap(this.lon0 - this.flat.lonC);
    const p = this.flat.forward(lam, this.lat0);
    return { lam, x: p.x, y: p.y };
  }

  /** Whether a flat map's seam can be in the frame. */
  get seamShown() {
    const f = this.flat, c = this.flatCentre;
    if (!f || !f.hasSeam) return false;
    const [hw, hh] = [(0.5 * this.width) / this.S, (0.5 * this.height) / this.S];
    const e = Math.min(...[-2, -1, 0, 1, 2].map((k) => f.edgeY(Math.min(Math.max(c.y + (hh * k) / 2, -f.yMax), f.yMax))));
    return c.x + hw > e || c.x - hw < -e;
  }

  /** The view as the tiles see it. */
  get tileView() { return new TileView(this.lon0, this.lat0, this.S, this.t, this.width, this.height, this.flat, this.webZoom); }

  /** Pixels from the frame's centre (y up) of a place, and whether it is on the visible side. */
  project(lon, lat) {
    const f = this.flat, c = this.flatCentre;
    if (f) {
      const p = f.forward(wrap(lon - f.lonC), lat);
      return { x: this.S * (this.pansRound ? f.ontoMap(p.x - c.x) : p.x - c.x), y: this.S * (p.y - c.y), visible: true };
    }
    const dl = wrap(lon - this.lon0);
    const p = Globe.forward(dl, lat, this.S, this.lat0, this.t);
    return { x: p.x, y: p.y, visible: Globe.visible(dl, lat, this.lat0, this.t) > 0 };
  }

  /** The place at pixels (x, y) from the frame's centre (y up), or null off the map. */
  unproject(x, y) { return this.tileView.unproject(x, y); }

  /** The flat map's outline (MapRenderer.outline): three worlds wide when panned round. */
  outline() { return this.flat.outline(181).map((p) => ({ x: this.pansRound ? 3 * p.x : p.x, y: p.y })); }

  /** The uniforms (Shaders.js's struct U): 52 numbers, 208 bytes. `style` is `styleColours`'. */
  uniforms(style) {
    const b = new ArrayBuffer(UNIFORM_BYTES), f = new Float32Array(b), i = new Int32Array(b);
    const c = this.flatCentre;
    f.set([this.width, this.height, c?.x ?? 0, c?.y ?? 0, this.S, this.t, this.shade]);
    i[7] = projectionKind(this.flat);
    f.set([Math.cos(this.lat0), Math.sin(this.lat0)], 8);
    if (this.flat) {
      const r = relativeCentre(this.flat, this.lon0, this.lat0);
      f.set([r.dlat, this.flat instanceof Polar ? this.flat.k : 0], 10);
      f.set([r.lamC, r.s0, r.c0, r.lat0, ...r.pa, ...r.rb, ...r.rv, ...r.rj], 12);
    }
    f.set([...style.space, style.glowOpacity, ...style.ocean, 0, ...style.glow, 0, ...style.paper, 0, ...style.outline], 32);
    return b;
  }
}

export const UNIFORM_BYTES = 208;

// ---- the background's colours, from a style of mac/Assets/styles.json (MapStyle.init, `glow(forWater:)`, `darkness`)

const smooth = (x) => x * x * (3 - 2 * x);
export const darkness = (land) => 1 - smooth(Math.min(Math.max((0.2126 * land[0] + 0.7152 * land[1] + 0.0722 * land[2] - 0.25) / 0.2, 0), 1));

function hls(h, l, s) {
  if (s === 0) return [l, l, l];
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s, m1 = 2 * l - m2;
  const v = (hue) => {
    hue %= 1;
    if (hue < 0) hue += 1;
    return hue < 1 / 6 ? m1 + (m2 - m1) * hue * 6 : hue < 0.5 ? m2 : hue < 2 / 3 ? m1 + (m2 - m1) * (2 / 3 - hue) * 6 : m1;
  };
  return [v(h + 1 / 3), v(h), v(h - 1 / 3)];
}

/** The globe's glow from the water colour: its hue, more colourful, at a lightness that shows against space. */
export function glowForWater(w, dk) {
  const [mx, mn] = [Math.max(...w), Math.min(...w)];
  const l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l <= 0.5 ? d / (mx + mn) : d / (2 - mx - mn);
    h = w[0] === mx ? (w[1] - w[2]) / d : w[1] === mx ? 2 + (w[2] - w[0]) / d : 4 + (w[0] - w[1]) / d;
    h = (h / 6) % 1;
    if (h < 0) h += 1;
  }
  return hls(h, 0.62 - 0.17 * dk, Math.min(1, s * 1.6));
}

/** What the frame draws from a style: space, ocean, paper, glow (and its opacity at the limb, MapGlobe's 0.55), and the loading outlines' colour. */
export function styleColours(s) {
  const dk = darkness(s.land);
  const outline = [0.1, 0.12, 0.15].map((c) => c + (1 - c) * dk);
  return { space: s.space, ocean: s.ocean, paper: s.paper, glow: s.glow?.length >= 3 ? s.glow : glowForWater(s.ocean, dk),
           glowOpacity: 0.55, outline: [...outline, 0.16] };
}
