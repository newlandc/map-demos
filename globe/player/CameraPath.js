// Ported from mac/Sources/GeoCore/CameraPath.swift. A view is { lon, lat, s }.
import { wrap } from "./Globe.js";

export const CameraPath = {
  /** The view at eased progress e (0 at a, 1 at b; both ends exactly). flat: a projection or null for the globe. */
  view(a, b, e, flat) {
    if (e <= 0) return a;
    if (e >= 1) return b;
    const [la, lb] = [Math.log(Math.max(a.s, 1e-9)), Math.log(Math.max(b.s, 1e-9))];
    const s = Math.exp(la + (lb - la) * e);
    const w = Math.abs(lb - la) > 1e-4 ? (1 / s - 1 / a.s) / (1 / b.s - 1 / a.s) : e;
    if (flat) {
      const p = flat.between(a, b, w);
      return { lon: p.lon, lat: p.lat, s };
    }
    return { lon: wrap(a.lon + wrap(b.lon - a.lon) * w), lat: a.lat + (b.lat - a.lat) * w, s };
  },
};
