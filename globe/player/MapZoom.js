// Ported from mac/Sources/GeoCore/ZoomRange.swift (`MapZoom`): the Zoom readout's level of a view, and the zoom for a level.
import { Feel } from "./Feel.js";
import { Globe } from "./Globe.js";
import { Polar } from "./FlatProjection.js";

export const MapZoom = {
  /** The level of detail from a frame's scale S (pixels per radian), the globe's blend t, and the view's latitude. */
  detail(S, t, lat0, height, flat) {
    const sRef = S / (height / 1080);
    if (flat instanceof Polar) {
      const k = flat.k / (1 + Math.sin(Math.abs(flat.viewLatitude(lat0))));
      return Math.log2(Math.max(0.02457 * sRef * k * Math.max(Math.cos(lat0), 0.5), 1e-6)) + 0.35;
    }
    return Globe.webZoom(sRef, lat0, t) + 0.35;
  },

  /** The Zoom readout's level of zoom s on a frame width x height: `detail` without Natural Earth's bias. */
  level(s, lat0, width, height, flat) {
    const t = flat ? 1 : Globe.blend(s, width / height);
    return MapZoom.detail(s * Math.min(width, height), t, lat0, height, flat) - 0.35;
  },

  /** The level a press of = (inward) or - goes to from `level`: the next multiple of keyLevels at least keyLevelsLeast beyond it. */
  keyLevel(level, inward) {
    const [step, least] = [Feel.keyLevels, Feel.keyLevelsLeast];
    return inward ? Math.ceil((level + least) / step) * step : Math.floor((level - least) / step) * step;
  },

  /** The zoom s whose readout is `level`, to within a millionth of a level. */
  s(level, lat0, width, height, flat) {
    let [lo, hi] = [-12, 30];
    for (let i = 0; i < 64; i++) {
      const m = 0.5 * (lo + hi);
      if (MapZoom.level(Math.exp(m), lat0, width, height, flat) < level) lo = m;
      else hi = m;
    }
    return Math.exp(0.5 * (lo + hi));
  },
};
