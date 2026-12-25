// Ported from mac/Sources/GeoCore/Camera.swift. Positions are in window points (w x h) from the top left.
// Swift's `glide` property is `_glide` here (the method `glide(...)` keeps its name); argument labels are dropped,
// the order kept. A mutating method changes the object; Swift's value copy (`var c = self`) is `clone()`.
import { Feel } from "./Feel.js";
import { Globe, wrap } from "./Globe.js";

/** A smooth move to a view: eased in and out, zooming out on the way when the two views are further apart than the frame shows. */
export class Glide {
  /** from, to: { lon, lat, s }; slope: { a, b, ls } or null (from rest). */
  /** turn: on a map that pans round, what is added to the end's x to go the short way, across the seam (item 242): 0, or a world. */
  constructor(from, to, dip, duration, slope = null, turn = 0) {
    Object.assign(this, { from, to, dip, duration, slope, turn, elapsed: 0 });
  }

  /** Its coordinates at u (0 to 1): lon and lat (or a flat map's x and y), and log s. */
  coords(u, flat) {
    let a0, b0, a1, b1;
    if (flat) {
      const [p, q] = [flat.xy(this.from.lon, this.from.lat), flat.xy(this.to.lon, this.to.lat)];
      [a0, b0, a1, b1] = [p.x, p.y, q.x + this.turn, q.y];
    } else {
      [a0, b0, a1, b1] = [this.from.lon, this.from.lat, this.from.lon + wrap(this.to.lon - this.from.lon), this.to.lat];
    }
    const [ls0, ls1] = [Math.log(this.from.s), Math.log(this.to.s)];
    const e = Glide.ease(u);
    const dipped = this.dip * Math.sin(Math.PI * e);
    const m = this.slope;
    if (!m) return { a: a0 + (a1 - a0) * e, b: b0 + (b1 - b0) * e, ls: ls0 + (ls1 - ls0) * e - dipped };
    return { a: Glide.carry(a0, a1, m.a, u), b: Glide.carry(b0, b1, m.b, u), ls: Glide.carry(ls0, ls1, m.ls, u) - dipped };
  }

  static ease(u) { return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2; }

  /** From x0 to x1 as u goes 0 to 1, leaving x0 at the speed v (dx/du) and coming to rest at x1. */
  static carry(x0, x1, v, u) {
    const d = x1 - x0;
    if (!(Math.abs(d) > 1e-12)) return x0 + v * u * (1 - u) * (1 - u);
    const m = v / d;
    if (m > 3) return x0 + d * (1 - (1 - u) ** m);
    return x0 + d * ((3 - 2 * u) * u * u + m * u * (1 - u) * (1 - u));
  }

  /** How fast its coordinates change at u, per second. */
  velocity(u, flat) {
    const [u0, u1] = [Math.max(u - 1e-4, 0), Math.min(u + 1e-4, 1)];
    if (!(u1 > u0 && this.duration > 0)) return { a: 0, b: 0, ls: 0 };
    const [p, q] = [this.coords(u0, flat), this.coords(u1, flat)];
    const k = 1 / ((u1 - u0) * this.duration);
    return { a: (q.a - p.a) * k, b: (q.b - p.b) * k, ls: (q.ls - p.ls) * k };
  }
}

export class Camera {
  static start = { lon: (10.0 * Math.PI) / 180, lat: (25.0 * Math.PI) / 180, s: 0.42 };
  static sMin = Feel.globeFurthest;
  static sMaxPx = 60000.0;
  static sMaxDetailPx = 2.0e7;
  static zoomOmega = Feel.zoomOmega;
  static wheelStep = Feel.wheelStep;
  static fineZoom = Feel.fineZoom;
  static clickZoom = Feel.clickZoom;
  static flingWindow = Feel.flingWindow;
  static flingIdle = Feel.flingIdle;
  static flingTau = Feel.flingTau;
  static flingMax = Feel.flingMax;
  static flingStop = Feel.flingStop;

  /** The deepest zoom for what a map shows (Swift's Camera.deepest(streetDetail:imageryMaxZoom:)), points per radian. */
  static deepestFor(streetDetail, imageryMaxZoom = null) {
    let lim = streetDetail ? Camera.sMaxDetailPx : Camera.sMaxPx;
    if (imageryMaxZoom !== null) lim = Math.max(lim, 2 ** (imageryMaxZoom + 1.5) / 0.02457);
    return lim;
  }

  /** flat: a projection from Projections.make, or null for the globe. */
  constructor(lon = Camera.start.lon, lat = Camera.start.lat, s = Camera.start.s, flat = null) {
    Object.assign(this, { lon, lat, s, flat, sTarget: s, reduceMotion: false, zoomVelocity: 0, anchor: null, fling: null,
                          _glide: null, deepest: Camera.sMaxPx, mayPassDeepest: false });
  }

  clone() {
    return Object.assign(Object.create(Camera.prototype), this);
  }

  beginZoomGesture(w, h) { this.mayPassDeepest = this.s * Math.min(w, h) >= this.deepest * (1 - 1e-3); }
  stopAtDeepest() { this.mayPassDeepest = false; }
  goesToDeepest(w, h) { return this.sTarget * Math.min(w, h) >= this.deepest * (1 - 1e-3); }
  isPastDeepest(w, h) { return this.s * Math.min(w, h) > this.deepest * (1 + 1e-6); }
  sCeiling(w, h) {
    return this.mayPassDeepest ? (this.deepest * Feel.pastDeepest) / Math.min(w, h) : Math.max(this.deepest / Math.min(w, h), this.s);
  }

  S(w, h) { return this.s * Math.min(w, h); }
  t(w, h) { return this.flat ? 1 : Globe.blend(this.s, w / h); }
  get isMoving() { return this.fling !== null || this.zoomVelocity !== 0 || this.s !== this.sTarget || this._glide !== null; }
  get isGliding() { return this._glide !== null; }

  /** Where a zoom is going: { lon, lat, s }, or null when it isn't zooming. */
  zoomTarget(w, h) {
    const g = this._glide;
    if (g) {
      if (!this.flat) return g.to;
      const b = this.flat.xy(g.to.lon, g.to.lat);
      const p = this.flat.limit(b.x, b.y, w, h, g.to.s * Math.min(w, h));
      const ll = this.flat.lonLat(p.x, p.y);
      return { lon: ll.lon, lat: ll.lat, s: g.to.s };
    }
    if (this.s === this.sTarget) return null;
    const c = this.clone();
    [c.s, c.zoomVelocity] = [this.sTarget, 0];
    if (this.anchor) {
      const a = this.anchor;
      c.pin(a.lon, a.lat, a.cx, a.cy, w, h);
    } else if (this.flat) {
      const p0 = this.flat.xy(this.lon, this.lat);
      const p = this.flat.limit(p0.x, p0.y, w, h, c.S(w, h));
      ({ lon: c.lon, lat: c.lat } = this.flat.lonLat(p.x, p.y));
    }
    return { lon: wrap(c.lon), lat: Math.min(Math.max(c.lat, -Globe.latLimit), Globe.latLimit), s: this.sTarget };
  }

  /** Glides to a view (radians; s the zoom), as framing does: 0.45 to 1.4 s, by how far it goes. */
  glide(tl, tla, ts, w, h) {
    const sMax = Math.max(this.deepest / Math.min(w, h), this.s);
    const target = { lon: wrap(tl), lat: Math.min(Math.max(tla, -Globe.latLimit), Globe.latLimit),
                     s: Math.min(Math.max(ts, this.sLimit(w, h)), sMax) };
    [this.fling, this.anchor, this.zoomVelocity] = [null, null, 0];
    if (this.reduceMotion) {
      this.set(target.lon, target.lat, target.s);
      return;
    }
    const d = Math.acos(Math.min(Math.max(
      Math.sin(this.lat) * Math.sin(target.lat) + Math.cos(this.lat) * Math.cos(target.lat) * Math.cos(wrap(target.lon - this.lon)), -1), 1));
    const sFit = d > 1e-9 ? 0.45 / d : Infinity;
    // on a map that pans round, the short way, across its seam when that is shorter (item 242: Tokyo to Los Angeles over the
    // Pacific), zoomed out no further than where `limit` holds nothing back; from or to a view further out, straight across
    let [turn, sLeast] = [0, this.sLimit(w, h)];
    if (this.flat?.wraps) {
      const dx = this.flat.xy(target.lon, target.lat).x - this.flat.xy(this.lon, this.lat).x;
      const free = (0.5 * w) / (0.75 * this.flat.xMax) / Math.min(w, h);
      if (Math.abs(dx) > this.flat.xMax && Math.min(this.s, target.s) >= free) [turn, sLeast] = [this.flat.ontoMap(dx) - dx, Math.max(sLeast, free)];
    }
    const dip = Math.max(0, Math.min(Math.log(this.s), Math.log(target.s)) - Math.log(Math.max(sFit, sLeast)));
    const travel = Math.abs(Math.log(target.s / this.s)) + 2 * dip + Math.min(d * this.s * 2, 3);
    const duration = Math.min(Math.max(Feel.glideMin + Feel.glidePerTravel * travel, Feel.glideMin), Feel.glideMax);
    let slope = null;
    if (this._glide) {
      const g = this._glide;
      const v = g.velocity(Math.min(g.elapsed / g.duration, 1), this.flat);
      slope = { a: v.a * duration, b: v.b * duration, ls: v.ls * duration };
    }
    this._glide = new Glide({ lon: this.lon, lat: this.lat, s: this.s }, target, dip, duration, slope, turn);
    this.sTarget = this.s;
  }

  stopGlide() {
    this._glide = null;
    this.sTarget = this.s;
  }

  sLimit(w, h) { return this.flat ? this.flat.sMin(w, h) : Camera.sMin; }

  /** The place at window point (cx, cy) as { lon, lat }, or null off the map. */
  lonLat(cx, cy, w, h) {
    const S = this.S(w, h);
    if (this.flat) {
      const c = this.flat.xy(this.lon, this.lat);
      const x = c.x + (cx - 0.5 * w) / S;
      // (past the seam of a map panned round, the copy's place: item 242)
      const r = this.flat.inverse(this.flat.pansRound((0.5 * w) / S) ? this.flat.ontoMap(x) : x, c.y + (0.5 * h - cy) / S);
      return r.ok ? { lon: wrap(r.lam + this.flat.lonC), lat: r.phi } : null;
    }
    const r = Globe.inverse(cx - 0.5 * w, 0.5 * h - cy, S, this.lat, this.t(w, h));
    return r.ok ? { lon: this.lon + r.dlam, lat: r.phi } : null;
  }

  /** Where a place is in the window (points from the top left). */
  point(pLon, pLat, w, h) {
    const S = this.S(w, h);
    if (this.flat) {
      const [c, p] = [this.flat.xy(this.lon, this.lat), this.flat.xy(pLon, pLat)];
      const dx = this.flat.pansRound((0.5 * w) / S) ? this.flat.ontoMap(p.x - c.x) : p.x - c.x;     // (its copy nearest the middle)
      return { x: 0.5 * w + S * dx, y: 0.5 * h - S * (p.y - c.y) };
    }
    const p = Globe.forward(wrap(pLon - this.lon), pLat, S, this.lat, this.t(w, h));
    return { x: 0.5 * w + p.x, y: 0.5 * h - p.y };
  }

  // ---- moving it

  /** Zoom by a factor about window point (cx, cy): the spring's target moves, and the place there stays put. */
  zoom(factor, cx, cy, w, h) {
    if (this._glide) this.stopGlide();
    this.sTarget = Math.min(Math.max(this.sTarget * factor, Math.min(this.sLimit(w, h), this.s)), this.sCeiling(w, h));
    const ll = this.lonLat(cx, cy, w, h);
    this.anchor = ll ? { lon: ll.lon, lat: ll.lat, cx, cy } : null;
    this.fling = null;
  }

  grab() {
    this.anchor = null;
    this.fling = null;
    if (this._glide) this.stopGlide();
  }

  /** Move the camera so a place is at window point (cx, cy). maxPx caps the camera's travel per call. */
  pin(pLon, pLat, cx, cy, w, h, maxPx = null) {
    const S = this.S(w, h);
    if (this.flat) {
      ({ lon: this.lon, lat: this.lat } = this.flat.place(pLon, pLat, cx, cy, w, h, S));
      return;
    }
    const t = this.t(w, h);
    const cap = Globe.latLimit;
    const start = [this.lon, this.lat];
    let [lon0, lat0] = [this.lon, Math.min(Math.max(this.lat, -cap), cap)];
    const err = (lo, la) => {
      const p = Globe.forward(wrap(pLon - lo), pLat, S, la, t);
      return [0.5 * w + p.x - cx, 0.5 * h - p.y - cy];
    };
    // damped Newton with back-tracking: a step is only taken if it brings the place closer
    let [ex, ey] = err(lon0, lat0);
    let e0 = ex * ex + ey * ey;
    const e = 1e-4;
    for (let iter = 0; iter < 8; iter++) {
      if (!(e0 >= 0.0025)) continue;
      const p1 = err(lon0 + e, lat0), p2 = err(lon0, lat0 + e);
      const [a, b, c, d] = [(p1[0] - ex) / e, (p2[0] - ex) / e, (p1[1] - ey) / e, (p2[1] - ey) / e];
      const det = a * d - b * c;
      if (Math.abs(det) < 1e-9) break;
      let dx = -(d * ex - b * ey) / det, dy = -(-c * ex + a * ey) / det;
      if ((lat0 + dy > cap && dy > 0) || (lat0 + dy < -cap && dy < 0)) {
        dy = (dy > 0 ? cap : -cap) - lat0;
        dx = Math.abs(a) > 1e-9 ? -ex / a : 0;
      }
      const n = Math.hypot(dx, dy);
      if (n > 0.5) [dx, dy] = [(dx * 0.5) / n, (dy * 0.5) / n];
      let k = 1, improved = false;
      for (let j = 0; j < 5; j++) {
        const [lo2, la2] = [lon0 + dx * k, Math.min(Math.max(lat0 + dy * k, -cap), cap)];
        const [ex2, ey2] = err(lo2, la2);
        if (ex2 * ex2 + ey2 * ey2 < e0) {
          [lon0, lat0, ex, ey, e0] = [lo2, la2, ex2, ey2, ex2 * ex2 + ey2 * ey2];
          improved = true;
          break;
        }
        k *= 0.5;
      }
      if (!improved) break;
    }
    if (maxPx !== null) {
      const dl = wrap(lon0 - start[0]);
      const dpx = Math.hypot(dl * S * Math.max(Math.cos(start[1]), 0.15), (lat0 - start[1]) * S);
      if (dpx > maxPx) {
        const k = maxPx / dpx;
        [lon0, lat0] = [start[0] + dl * k, start[1] + (lat0 - start[1]) * k];
      }
    }
    [this.lon, this.lat] = [wrap(lon0), lat0];
  }

  /** Drag the map by (dx, dy) points where no place is under the pointer. */
  pan(dx, dy, w, h) {
    const S = this.S(w, h);
    if (this.flat) {
      ({ lon: this.lon, lat: this.lat } = this.flat.pan(this.lon, this.lat, dx, dy, w, h, S));
      return;
    }
    this.lon = wrap(this.lon - dx / (S * Math.max(Math.cos(this.lat), 0.1)));
    this.lat = Math.min(Math.max(this.lat + dy / S, -Globe.latLimit), Globe.latLimit);
  }

  /** Let the map coast after a drag. trail: [{ time, lon, lat }], newest last. */
  coast(trail, now, w, h) {
    const last = trail[trail.length - 1];
    if (!(trail.length >= 2 && now - last.time <= Camera.flingIdle && !this.reduceMotion)) return;
    const first = trail.filter((p) => p.time <= now - Camera.flingWindow).pop() ?? trail[0];
    const dt = last.time - first.time;
    if (!(dt >= 0.01)) return;
    let v = { lon: wrap(last.lon - first.lon) / dt, lat: (last.lat - first.lat) / dt };
    const speed = this.screenSpeed(v, w, h);
    if (speed > Camera.flingMax) v = { lon: (v.lon * Camera.flingMax) / speed, lat: (v.lat * Camera.flingMax) / speed };
    if (speed > Camera.flingStop) this.fling = v;
  }

  screenSpeed(v, w, h) { return this.S(w, h) * Math.hypot(v.lon * Math.cos(this.lat), v.lat); }

  /** Advance the zoom spring and the coast by dt seconds. Whether it is still moving. */
  step(dt, w, h) {
    let moving = false;
    const g = this._glide;
    if (g) {
      g.elapsed += dt;
      const u = Math.min(g.elapsed / g.duration, 1);
      const c = g.coords(u, this.flat);
      this.s = Math.exp(c.ls);
      if (this.flat) {
        const p = this.flat.limit(c.a, c.b, w, h, this.S(w, h));
        ({ lon: this.lon, lat: this.lat } = this.flat.lonLat(p.x, p.y));
      } else {
        [this.lon, this.lat] = [wrap(c.a), c.b];
      }
      if (u >= 1) {
        this.s = g.to.s;
        if (!this.flat) [this.lon, this.lat] = [g.to.lon, g.to.lat];
      }
      this.sTarget = this.s;
      this._glide = u >= 1 ? null : g;
      return true;
    }
    if (this.fling) {
      let v = { ...this.fling };
      const k = Math.exp(-Math.min(dt, 1.0 / 30) / Camera.flingTau);
      this.lon += v.lon * Camera.flingTau * (1 - k);
      const free = this.lat + v.lat * Camera.flingTau * (1 - k);
      this.lat = Math.min(Math.max(free, -Globe.latLimit), Globe.latLimit);
      if (this.flat) {
        const wanted = this.lon;
        const c = this.flat.xy(this.lon, this.lat);
        const p = this.flat.limit(c.x, c.y, w, h, this.S(w, h));
        ({ lon: this.lon, lat: this.lat } = this.flat.lonLat(p.x, p.y));
        if (Math.abs(wrap(this.lon - wanted)) > 1e-12) v.lon = 0;
      }
      v = { lon: v.lon * k, lat: this.lat === free ? v.lat * k : 0 };
      this.fling = this.screenSpeed(v, w, h) < Camera.flingStop ? null : v;
      moving = true;
    }
    const sMax = Math.max(this.sCeiling(w, h), Math.min(this.s, this.sTarget));
    this.sTarget = Math.min(Math.max(this.sTarget, Math.min(this.sLimit(w, h), Math.max(this.s, this.sTarget))), sMax);
    const d = Math.log(this.s / this.sTarget);
    if (d !== 0 || this.zoomVelocity !== 0) {
      const w0 = Camera.zoomOmega, e = Math.exp(-w0 * dt);
      let nd = (d + (this.zoomVelocity + w0 * d) * dt) * e;
      let nv = (this.zoomVelocity - w0 * (this.zoomVelocity + w0 * d) * dt) * e;
      if ((Math.abs(nd) < 2e-4 && Math.abs(nv) < 2e-3) || this.reduceMotion) [nd, nv] = [0, 0];
      [this.s, this.zoomVelocity] = [this.sTarget * Math.exp(nd), nv];
      if (this.anchor) {
        const a = this.anchor;
        this.pin(a.lon, a.lat, a.cx, a.cy, w, h);
      } else if (this.flat) {
        const c = this.flat.xy(this.lon, this.lat);
        const p = this.flat.limit(c.x, c.y, w, h, this.S(w, h));
        ({ lon: this.lon, lat: this.lat } = this.flat.lonLat(p.x, p.y));
      }
      if (nd === 0) this.anchor = null;
      moving = true;
    }
    this.lat = Math.min(Math.max(this.lat, -Globe.latLimit), Globe.latLimit);
    this.lon = wrap(this.lon);
    return moving;
  }

  /** Jump straight to a view. */
  set(lon, lat, s) {
    Object.assign(this, { lon, lat, s, sTarget: s, zoomVelocity: 0, anchor: null, fling: null, _glide: null });
  }
}
