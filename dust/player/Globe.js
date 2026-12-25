// Ported from mac/Sources/GeoCore/Globe.swift. Results are small objects where Swift has tuples.

/** Longitudes into [-pi, pi). */
export function wrap(a) {
  const x = (a + Math.PI) % (2 * Math.PI); // % keeps the dividend's sign, as Swift's truncatingRemainder
  return (x < 0 ? x + 2 * Math.PI : x) - Math.PI;
}

export const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);

export const Globe = {
  phiMax: 2 * Math.atan(Math.exp(Math.PI)) - 0.5 * Math.PI,
  latLimit: (89.99 * Math.PI) / 180,
  blendFrom: 0.95,
  blendTo: 6.0,

  merc(phi) {
    return Math.log(Math.tan(0.25 * Math.PI + 0.5 * clamp(phi, -Globe.phiMax, Globe.phiMax)));
  },

  rotate(dlam, phi, lat0) {
    const [c0, s0] = [Math.cos(lat0), Math.sin(lat0)];
    const [cp, sp] = [Math.cos(phi), Math.sin(phi)];
    const [x, y] = [cp * Math.cos(dlam), cp * Math.sin(dlam)];
    return { x: c0 * x + s0 * sp, y, z: -s0 * x + c0 * sp };
  },

  /** Pixels from the screen centre (y up). */
  forward(dlam, phi, S, lat0, t) {
    const r = Globe.rotate(dlam, phi, lat0);
    const lp = Math.atan2(r.y, r.x);
    const pp = Math.asin(clamp(r.z, -1, 1));
    return { x: S * ((1 - t) * r.y + t * lp), y: S * ((1 - t) * r.z + t * Globe.merc(pp)) };
  },

  visible(dlam, phi, lat0, t) {
    return (1 - t) * (Math.sin(lat0) * Math.sin(phi) + Math.cos(lat0) * Math.cos(phi) * Math.cos(dlam)) + t;
  },

  limbFade(g) {
    const x = clamp((g - 0.06) / 0.24, 0, 1);
    return x * x * (3 - 2 * x);
  },

  /** Safeguarded Newton for an increasing function on [lo, hi] (rtsafe). */
  solveIncreasing(f, df, target, lo, hi, iterations = 100) {
    if (f(lo) - target >= 0) return lo;
    if (f(hi) - target <= 0) return hi;
    let x = 0.5 * (lo + hi);
    let [dxOld, dx] = [hi - lo, hi - lo];
    let fx = f(x) - target;
    let d = df(x);
    for (let i = 0; i < iterations; i++) {
      if (((x - hi) * d - fx) * ((x - lo) * d - fx) > 0 || Math.abs(2 * fx) > Math.abs(dxOld * d)) {
        dxOld = dx;
        dx = 0.5 * (hi - lo);
        x = lo + dx;
      } else {
        dxOld = dx;
        dx = fx / d;
        x -= dx;
      }
      if (Math.abs(dx) < 1e-13) return x;
      fx = f(x) - target;
      d = df(x);
      if (fx < 0) lo = x;
      else hi = x;
    }
    return x;
  },

  /** Screen offset (px, y up) to {dlam, phi, ok}. */
  inverse(X, Y, S, lat0, t) {
    const [xs, ys] = [X / S, Y / S];
    const top = 1 - t + t * Globe.merc(Globe.phiMax);
    let ok = Math.abs(ys) <= top;
    const pp = Globe.solveIncreasing(
      (p) => (1 - t) * Math.sin(p) + t * Globe.merc(p),
      (p) => (1 - t) * Math.cos(p) + t * (Math.abs(p) < Globe.phiMax ? 1 / Math.max(Math.cos(p), 1e-9) : 0),
      clamp(ys, -top, top), -0.5 * Math.PI, 0.5 * Math.PI);
    const cpp = Math.cos(pp);
    const k = (1 - t) * cpp > 1e-12 ? -t / Math.max((1 - t) * cpp, 1e-12) : -2;
    const lmax = k <= -1 ? Math.PI : Math.acos(clamp(k, -1, 1));
    const fx = (l) => (1 - t) * cpp * Math.sin(l) + t * l;
    const xmax = fx(lmax);
    ok = ok && Math.abs(xs) <= xmax;
    const lp = Globe.solveIncreasing(fx, (l) => (1 - t) * cpp * Math.cos(l) + t, clamp(xs, -xmax, xmax), -lmax, lmax);
    const [xr, yr, zr] = [cpp * Math.cos(lp), cpp * Math.sin(lp), Math.sin(pp)];
    const [c0, s0] = [Math.cos(lat0), Math.sin(lat0)];
    const [x, z] = [c0 * xr - s0 * zr, s0 * xr + c0 * zr];
    ok = ok && (1 - t) * xr + t > 0;
    return { dlam: Math.atan2(yr, x), phi: Math.asin(clamp(z, -1, 1)), ok };
  },

  smootherstep(e0, e1, x) {
    const y = clamp((x - e0) / (e1 - e0), 0, 1);
    return y * y * y * (y * (y * 6 - 15) + 10);
  },

  /** Swift's blend(forZoom:aspect:). */
  blend(s, aspect = 1) {
    return Globe.smootherstep(Math.log(Globe.blendFrom), Math.log(Globe.blendTo), Math.log(Math.max(s * Math.min(1, aspect), 1e-6)));
  },

  webZoom(S, lat0, t = 1) {
    const c = Math.max(Math.cos(lat0), 0.2);
    let g = Math.log(1 - t + t * c);
    const w = Math.min(Math.max((0.45 - c) / 0.25, 0), 1);
    if (w > 0) g = (1 - w) * g + w * Globe.unsmoothed(t) * Math.log(c);
    return Math.log2(Math.max(0.02457 * S * Math.exp(g), 1e-6));
  },

  /** Swift's S(webZoom:): the S whose webZoom is z at the equator, on the globe. */
  S(z) {
    return 2 ** z / 0.02457;
  },

  unsmoothed(t) {
    if (!(t > 0)) return 0;
    if (!(t < 1)) return 1;
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 44; i++) {
      const m = 0.5 * (lo + hi);
      if (Globe.smootherstep(0, 1, m) < t) lo = m;
      else hi = m;
    }
    return 0.5 * (lo + hi);
  },
};
