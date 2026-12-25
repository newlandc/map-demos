// Ported from mac/Sources/GeoCore/FlatProjection.swift. Swift's overloads edge(_:) and edge(y:) are edge(phi) and edgeY(y).
// A projection is an object with key, name, lonC, hasSeam, yMax, xMax; forward gives {x, y}, inverse {lam, phi, ok}.
import { Globe, clamp, wrap } from "./Globe.js";

/** The shared part of the six maps: the camera as a pan over the plane. */
export class FlatProjection {
  hasSeam = true;
  /** A world map that pans round past its seam (item 242): its edge straight (Plate carrée, Web Mercator); a curved edge's copy would be sheared, so those stop at it. */
  wraps = false;
  viewLatitude(lat0) { return lat0; }
  edge(phi) { return this.forward(Math.PI, phi).x; }
  edgeY(y) { return this.edge(this.inverse(0, y).phi); }
  inside(x, y) { return Math.abs(y) <= this.yMax && Math.abs(x) <= this.edgeY(y); }

  outline(n = 181) {
    const right = [];
    for (let i = 0; i < n; i++) right.push(this.forward(Math.PI, -0.5 * Math.PI + (Math.PI * i) / (n - 1)));
    return right.concat(right.slice().reverse().map((p) => ({ x: -p.x, y: p.y })));
  }

  xy(lon, lat) { return this.forward(wrap(lon - this.lonC), lat); }

  lonLat(x, y) {
    const r = this.inverse(x, y);
    return { lon: wrap(r.lam + this.lonC), lat: clamp(r.phi, -Globe.latLimit, Globe.latLimit) };
  }

  sMin(w, h, margin = 0.03) {
    return Math.min((w * (1 - 2 * margin)) / (2 * this.xMax), (h * (1 - 2 * margin)) / (2 * this.yMax)) / Math.min(w, h);
  }

  /** Whether a frame hw projected units across each way from its middle pans round past the seam: a map that wraps, the frame narrower than the world. */
  pansRound(hw) { return this.wraps && hw < this.xMax; }

  /** A projected x taken a whole world over onto the map, into [-xMax, xMax): on a map that wraps, the same place. */
  ontoMap(x) { return x - 2 * this.xMax * Math.floor((x + this.xMax) / (2 * this.xMax)); }

  /** One that pans round is free past the seam, but from three quarters of the world across to all of it is held ever nearer the middle, so a zoom out comes to the whole map in its middle without a jump. */
  limit(x, y, w, h, S) {
    const [hw, hh] = [(0.5 * w) / S, (0.5 * h) / S];
    y = hh < this.yMax ? clamp(y, -this.yMax + hh, this.yMax - hh) : 0;
    const e = this.edgeY(y);
    if (this.pansRound(hw)) {
      const r = Math.min(e, 4 * (e - hw));
      return { x: clamp(this.ontoMap(x), -r, r), y };
    }
    return { x: hw < e ? clamp(x, -e + hw, e - hw) : 0, y };
  }

  sCentring(lon, lat, w, h) {
    const p = this.xy(lon, lat);
    const S = Math.max((0.5 * w) / Math.max(this.edgeY(p.y) - Math.abs(p.x), 0), (0.5 * h) / Math.max(this.yMax - Math.abs(p.y), 0));
    return S / Math.min(w, h);
  }

  pan(lon0, lat0, dx, dy, w, h, S) {
    const c = this.xy(lon0, lat0);
    const p = this.limit(c.x - dx / S, c.y + dy / S, w, h, S);
    return this.lonLat(p.x, p.y);
  }

  place(lon, lat, cx, cy, w, h, S) {
    const p = this.xy(lon, lat);
    const c = this.limit(p.x - (cx - 0.5 * w) / S, p.y - (0.5 * h - cy) / S, w, h, S);
    return this.lonLat(c.x, c.y);
  }

  /** (lon, lat) a fraction f of the way from a to b, straight across the plane, never across the seam. */
  between(a, b, f) {
    const [pa, pb] = [this.xy(a.lon, a.lat), this.xy(b.lon, b.lat)];
    return this.lonLat(pa.x + (pb.x - pa.x) * f, pa.y + (pb.y - pa.y) * f);
  }
}

/** Longitude and latitude as x and y (equirectangular). */
export class PlateCarree extends FlatProjection {
  key = "platecarree";
  wraps = true;
  name = "Plate carrée";
  yMax = 0.5 * Math.PI;
  xMax = Math.PI;
  constructor(lonC = 0) { super(); this.lonC = lonC; }
  forward(lam, phi) { return { x: lam, y: phi }; }
  inverse(x, y) {
    return { lam: clamp(x, -Math.PI, Math.PI), phi: clamp(y, -0.5 * Math.PI, 0.5 * Math.PI),
             ok: Math.abs(x) <= Math.PI + 1e-12 && Math.abs(y) <= 0.5 * Math.PI + 1e-12 };
  }
  edge() { return Math.PI; }
  edgeY() { return Math.PI; }
}

const [EA1, EA2, EA3, EA4] = [1.340264, -0.081106, 0.000893, 0.003796];
const EA_M = Math.sqrt(3) / 2;
const EA_THETA_MAX = Math.PI / 3;
const eaY = (t) => { const t2 = t * t, t6 = t2 * t2 * t2; return t * (EA1 + EA2 * t2 + t6 * (EA3 + EA4 * t2)); };
const eaD = (t) => { const t2 = t * t, t6 = t2 * t2 * t2; return EA1 + 3 * EA2 * t2 + t6 * (7 * EA3 + 9 * EA4 * t2); };

/** Equal Earth, as PROJ's eqearth on the sphere. */
export class EqualEarth extends FlatProjection {
  key = "eqearth";
  name = "Equal Earth";
  yMax = eaY(EA_THETA_MAX);
  xMax = Math.PI / (EA_M * EA1);
  constructor(lonC = 0) { super(); this.lonC = lonC; }

  forward(lam, phi) {
    const t = Math.asin(EA_M * Math.sin(phi));
    return { x: (lam * Math.cos(t)) / (EA_M * eaD(t)), y: eaY(t) };
  }

  theta(y) {
    y = clamp(y, -this.yMax, this.yMax);
    let t = y;
    for (let i = 0; i < 12; i++) {
      const step = (eaY(t) - y) / eaD(t);
      t = clamp(t - step, -EA_THETA_MAX, EA_THETA_MAX);
      if (Math.abs(step) < 1e-15) break;
    }
    return t;
  }

  inverse(x, y) {
    const t = this.theta(y);
    const lam = (EA_M * x * eaD(t)) / Math.cos(t);
    return { lam: clamp(lam, -Math.PI, Math.PI), phi: Math.asin(clamp(Math.sin(t) / EA_M, -1, 1)),
             ok: Math.abs(y) <= this.yMax + 1e-12 && Math.abs(lam) <= Math.PI + 1e-9 };
  }

  edge(phi) {
    const t = Math.asin(EA_M * Math.sin(phi));
    return (Math.PI * Math.cos(t)) / (EA_M * eaD(t));
  }

  edgeY(y) {
    const t = this.theta(y);
    return (Math.PI * Math.cos(t)) / (EA_M * eaD(t));
  }
}

const [R_FXC, R_FYC] = [0.8487, 1.3523];
const R_ROWS_PER_RADIAN = 11.45915590261646417544;
const R_RADIANS_PER_ROW = 0.08726646259971647884;
const R_NODES = 18;
const R_R2D = 57.295779513082321;
const [R_ONE_EPS, R_EPS, R_ITERATIONS] = [1.000001, 1e-10, 100];
// PROJ keeps these as C floats, so they are rounded to float32 as Swift does.
const f32 = (rows) => rows.map((r) => r.map(Math.fround));
const R_TABLE_X = f32([
  [1.0, 2.2199e-17, -7.15515e-05, 3.1103e-06], [0.9986, -0.000482243, -2.4897e-05, -1.3309e-06],
  [0.9954, -0.00083103, -4.48605e-05, -9.86701e-07], [0.99, -0.00135364, -5.9661e-05, 3.6777e-06],
  [0.9822, -0.00167442, -4.49547e-06, -5.72411e-06], [0.973, -0.00214868, -9.03571e-05, 1.8736e-08],
  [0.96, -0.00305085, -9.00761e-05, 1.64917e-06], [0.9427, -0.00382792, -6.53386e-05, -2.6154e-06],
  [0.9216, -0.00467746, -0.00010457, 4.81243e-06], [0.8962, -0.00536223, -3.23831e-05, -5.43432e-06],
  [0.8679, -0.00609363, -0.000113898, 3.32484e-06], [0.835, -0.00698325, -6.40253e-05, 9.34959e-07],
  [0.7986, -0.00755338, -5.00009e-05, 9.35324e-07], [0.7597, -0.00798324, -3.5971e-05, -2.27626e-06],
  [0.7186, -0.00851367, -7.01149e-05, -8.6303e-06], [0.6732, -0.00986209, -0.000199569, 1.91974e-05],
  [0.6213, -0.010418, 8.83923e-05, 6.24051e-06], [0.5722, -0.00906601, 0.000182, 6.24051e-06],
  [0.5322, -0.00677797, 0.000275608, 6.24051e-06],
]);
const R_TABLE_Y = f32([
  [-5.20417e-18, 0.0124, 1.21431e-18, -8.45284e-11], [0.062, 0.0124, -1.26793e-09, 4.22642e-10],
  [0.124, 0.0124, 5.07171e-09, -1.60604e-09], [0.186, 0.0123999, -1.90189e-08, 6.00152e-09],
  [0.248, 0.0124002, 7.10039e-08, -2.24e-08], [0.31, 0.0123992, -2.64997e-07, 8.35986e-08],
  [0.372, 0.0124029, 9.88983e-07, -3.11994e-07], [0.434, 0.0123893, -3.69093e-06, -4.35621e-07],
  [0.4958, 0.0123198, -1.02252e-05, -3.45523e-07], [0.5571, 0.0121916, -1.54081e-05, -5.82288e-07],
  [0.6176, 0.0119938, -2.41424e-05, -5.25327e-07], [0.6769, 0.011713, -3.20223e-05, -5.16405e-07],
  [0.7346, 0.0113541, -3.97684e-05, -6.09052e-07], [0.7903, 0.0109107, -4.89042e-05, -1.04739e-06],
  [0.8435, 0.0103431, -6.4615e-05, -1.40374e-09], [0.8936, 0.00969686, -6.4636e-05, -8.547e-06],
  [0.9394, 0.00840947, -0.000192841, -4.2106e-06], [0.9761, 0.00616527, -0.000256, -4.2106e-06],
  [1.0, 0.00328947, -0.000319159, -4.2106e-06],
]);
const rV = (c, i, t) => { const r = c[i]; return r[0] + t * (r[1] + t * (r[2] + t * r[3])); };
const rDV = (c, i, t) => { const r = c[i]; return r[1] + 2 * t * r[2] + t * t * 3 * r[3]; };
function rRow(phi) {
  const a = Math.abs(phi);
  const i = Math.min(Math.floor(a * R_ROWS_PER_RADIAN + 1e-15), R_NODES);
  return { i, t: R_R2D * (a - R_RADIANS_PER_ROW * i) };
}

/** Robinson, as PROJ's robin.cpp (spherical). */
export class Robinson extends FlatProjection {
  key = "robinson";
  name = "Robinson";
  yMax = R_FYC * R_TABLE_Y[R_NODES][0];
  xMax = R_FXC * Math.PI * R_TABLE_X[0][0];
  constructor(lonC = 0) { super(); this.lonC = lonC; }

  forward(lam, phi) {
    const { i, t } = rRow(phi);
    const y = rV(R_TABLE_Y, i, t) * R_FYC;
    return { x: rV(R_TABLE_X, i, t) * R_FXC * lam, y: phi < 0 ? -y : y };
  }

  latitude(y) {
    const p = Math.abs(y / R_FYC);
    const ok = p <= R_ONE_EPS;
    if (p >= 1) return { phi: y < 0 ? -0.5 * Math.PI : 0.5 * Math.PI, i: R_NODES, t: 0, ok };
    let i = Math.min(Math.max(Math.floor(p * R_NODES), 0), R_NODES - 1);
    for (let k = 0; k <= R_NODES; k++) {
      if (R_TABLE_Y[i][0] > p) i -= 1;
      else if (R_TABLE_Y[i + 1][0] <= p) i += 1;
    }
    let t = (5 * (p - R_TABLE_Y[i][0])) / (R_TABLE_Y[i + 1][0] - R_TABLE_Y[i][0]);
    for (let k = 0; k < R_ITERATIONS; k++) {
      const step = (rV(R_TABLE_Y, i, t) - p) / rDV(R_TABLE_Y, i, t);
      t -= step;
      if (Math.abs(step) < R_EPS) break;
    }
    const phi = (5 * i + t) / R_R2D;
    return { phi: y < 0 ? -phi : phi, i, t, ok };
  }

  inverse(x, y) {
    const l = this.latitude(y);
    const lam = x / R_FXC / rV(R_TABLE_X, l.i, l.t);
    return { lam: clamp(lam, -Math.PI, Math.PI), phi: l.phi, ok: l.ok && Math.abs(lam) <= Math.PI + 1e-9 };
  }

  edge(phi) {
    const { i, t } = rRow(phi);
    return rV(R_TABLE_X, i, t) * R_FXC * Math.PI;
  }

  edgeY(y) {
    const l = this.latitude(clamp(y, -this.yMax, this.yMax));
    return rV(R_TABLE_X, l.i, l.t) * R_FXC * Math.PI;
  }
}

/** Web Mercator, cut where y = pi. */
export class WebMercator extends FlatProjection {
  static latLimit = 2 * Math.atan(Math.exp(Math.PI)) - 0.5 * Math.PI;
  key = "webmercator";
  wraps = true;
  name = "Web Mercator";
  yMax = Math.PI;
  xMax = Math.PI;
  constructor(lonC = 0) { super(); this.lonC = lonC; }
  forward(lam, phi) { return { x: lam, y: Math.atanh(Math.sin(clamp(phi, -WebMercator.latLimit, WebMercator.latLimit))) }; }
  inverse(x, y) {
    return { lam: clamp(x, -Math.PI, Math.PI), phi: Math.atan(Math.sinh(clamp(y, -Math.PI, Math.PI))),
             ok: Math.abs(x) <= Math.PI + 1e-12 && Math.abs(y) <= Math.PI + 1e-12 };
  }
  edge() { return Math.PI; }
  edgeY() { return Math.PI; }
  viewLatitude(lat0) { return clamp(lat0, -WebMercator.latLimit, WebMercator.latLimit); }
}

const POLAR_FAR = (-60.0 * Math.PI) / 180;
const POLAR_BOUND = 45.0;

/** Polar stereographic, as PROJ's stere with lat_0 = +-90 (spherical). */
export class Polar extends FlatProjection {
  name = "Polar stereographic";
  hasSeam = false;
  constructor(north, lonC = 0) {
    super();
    this.key = north ? "polar_north" : "polar_south";
    this.sign = north ? 1 : -1;
    this.lonC = lonC;
    this.k = 1 + Math.sin(((north ? 70.0 : 71.0) * Math.PI) / 180);
    this.rMax = this.k * Math.tan(0.25 * Math.PI - (0.5 * POLAR_BOUND * Math.PI) / 180);
    this.xMax = this.yMax = this.rMax;
  }
  a(phi) { return 0.25 * Math.PI - 0.5 * Math.max(this.sign * phi, POLAR_FAR); }
  forward(lam, phi) {
    const rho = this.k * Math.tan(this.a(phi));
    return { x: rho * Math.sin(lam), y: -this.sign * rho * Math.cos(lam) };
  }
  inverse(x, y) {
    const rho = Math.hypot(x, y);
    return { lam: Math.atan2(x, -this.sign * y), phi: this.sign * (0.5 * Math.PI - 2 * Math.atan(rho / this.k)),
             ok: rho <= this.rMax * (1 + 1e-12) };
  }
  edge() { return this.rMax; }
  edgeY(y) { return Math.sqrt(Math.max(this.rMax * this.rMax - y * y, 0)); }
  inside(x, y) { return Math.hypot(x, y) <= this.rMax; }
  outline(n = 181) {
    const out = [];
    for (let i = 0; i < 2 * n; i++) {
      const a = -Math.PI + (2 * Math.PI * i) / (2 * n - 1);
      out.push({ x: this.rMax * Math.cos(a), y: this.rMax * Math.sin(a) });
    }
    return out;
  }
  viewLatitude(lat0) { return this.sign * Math.max(this.sign * lat0, POLAR_FAR); }
}

/**
 * The relative forms' view centre for a view centred at (lon0, lat0) (mac/Sources/GeoCore/RelativeCentre.swift): what the
 * tile shader's pj_rel works each map's change from the view centre out from, in double here so float32 only adds small
 * changes. { lamC, s0, c0, lat0, dlat, pa, rb, rv, rj, k }, the four-number ones as arrays.
 */
export function relativeCentre(flat, lon0, lat0) {
  const lat = flat.viewLatitude(lat0);
  const r = { lamC: wrap(lon0 - flat.lonC), s0: Math.sin(lat), c0: Math.cos(lat), lat0: lat, dlat: lat0 - lat,
              pa: [0, 0, 0, 0], rb: [0, 0, 0, 0], rv: [0, 0, 0, 0], rj: [0, 0, 0, 0], k: 0 };
  if (flat instanceof EqualEarth) {
    const t = Math.asin(EA_M * Math.sin(lat)), d = eaD(t);
    r.pa = [t, Math.cos(t), d, Math.cos(t) / d];
  } else if (flat instanceof Robinson) {
    let { i, t } = rRow(lat);
    if (i === R_NODES) [i, t] = [R_NODES - 1, 5]; // the GPU's rows: the last runs to the pole
    const [vx, vy] = [rV(R_TABLE_X, i, t), rV(R_TABLE_Y, i, t)];
    const up = i < R_NODES - 1 ? [rV(R_TABLE_X, i + 1, 0) - vx, rV(R_TABLE_Y, i + 1, 0) - vy] : [0, 0];
    const dn = i > 0 ? [rV(R_TABLE_X, i - 1, 5) - vx, rV(R_TABLE_Y, i - 1, 5) - vy] : [0, 0];
    r.rb = [5 * i + t, t, i, lat < 0 ? -1 : 1];
    r.rv = [vx, vy, 5 - t, -t];
    r.rj = [up[0], up[1], dn[0], dn[1]];
  } else if (flat instanceof WebMercator) {
    r.pa = [Math.atanh(Math.sin(lat)), 0, 0, 0];
  } else if (flat instanceof Polar) {
    const a0 = flat.a(lat);
    r.pa = [Math.sin(r.lamC), Math.cos(r.lamC), Math.sin(a0), Math.cos(a0)];
    r.k = flat.k;
  }
  return r;
}

export const Projections = {
  keys: ["platecarree", "eqearth", "robinson", "webmercator", "polar_north", "polar_south"],

  /** A flat projection with lon0 degrees in the middle, or null for the globe or a key not known. */
  make(key, lon0Degrees = 0) {
    const c = wrap((lon0Degrees * Math.PI) / 180);
    switch (key) {
      case "platecarree": return new PlateCarree(c);
      case "eqearth": return new EqualEarth(c);
      case "robinson": return new Robinson(c);
      case "webmercator": return new WebMercator(c);
      case "polar_north": return new Polar(true, c);
      case "polar_south": return new Polar(false, c);
      default: return null;
    }
  },

  presets: [
    { name: "World", key: "robinson", lon0Degrees: 0 }, { name: "World, equal area", key: "eqearth", lon0Degrees: 0 },
    { name: "World, Pacific", key: "eqearth", lon0Degrees: 150 }, { name: "World, Americas", key: "eqearth", lon0Degrees: -90 },
    { name: "Arctic", key: "polar_north", lon0Degrees: -45 }, { name: "Antarctic", key: "polar_south", lon0Degrees: 0 },
    { name: "Web map", key: "webmercator", lon0Degrees: 0 }, { name: "Longitude and latitude", key: "platecarree", lon0Degrees: 0 },
  ],
};
