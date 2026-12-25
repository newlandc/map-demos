// What the element lays over the map, as plain numbers: where a marker's button goes in a frame, and the polylines of a
// route. The same sums the tiles use (MapFrame.project), so both stay in step with the map while it moves.
// A frame is MapFrame's, at the canvas's own pixels; places come out in the element's CSS pixels (from the top left) for a
// marker, and in the canvas's own pixels for a route.
import { wrap } from "./Globe.js";

const r = Math.PI / 180;

/** What a marker or route with none of its own is drawn in: the app's plain route line is 4 points at a 1080-pixel frame
 *  (`OverlayMetrics.routeLine`); the red is the player's own, for a hand-made manifest (the app's bake always writes a colour). */
export const ROUTE_WIDTH = 4, FALLBACK_COLOUR = [0.85, 0.2, 0.15];

/** A colour of three 0 to 1 numbers as CSS. */
export const css = (c) => `rgb(${(c ?? FALLBACK_COLOUR).map((v) => Math.round(255 * v)).join(",")})`;

/** A marker's place in CSS pixels, and whether it shows: on the visible side of the globe and inside the frame (a small margin). */
export function markerPlace(frame, marker, dpr = 1, margin = 12) {
  const p = frame.project(marker.lon * r, marker.lat * r);
  const [x, y] = [(0.5 * frame.width + p.x) / dpr, (0.5 * frame.height - p.y) / dpr];
  const show = p.visible && x >= -margin && y >= -margin && x <= frame.width / dpr + margin && y <= frame.height / dpr + margin;
  return { x, y, show };
}

/**
 * A route's polylines in canvas pixels: its points joined by great circles on the globe, and by straight lines in longitude
 * and latitude (the short way round) on a flat map, a step of at most `step` degrees, then projected. A line breaks where the
 * far side of the globe begins and where a flat map's seam is crossed, so nothing is drawn across the picture. `upTo`, 0 to 1,
 * is the share of the route's length drawn from its first point (the app's draw-on, Tracks.js); none at 0.
 */
export function routeLines(frame, points, step = 1, upTo = 1) {
  const lines = [];
  let line = null;
  let prev = null;
  const world = frame.flat ? frame.flat.xMax * frame.S : Infinity;         // (half a flat map's width, in pixels)
  const put = (lon, lat) => {
    const p = frame.project(lon * r, lat * r);
    const pt = [0.5 * frame.width + p.x, 0.5 * frame.height - p.y];
    if (!p.visible || (prev && Math.abs(pt[0] - prev[0]) > world)) line = null;
    if (p.visible) {
      if (!line) lines.push((line = []));
      line.push(pt);
    }
    prev = p.visible ? pt : null;
  };
  // (the drawn share runs along the route as the app measures it, by each leg's great circle on every map: on a flat map the leg is
  // drawn straight in longitude and latitude, but it takes the share of the draw-on that its great circle does, so the legs come on
  // at the app's times, a leg at a high latitude no longer taking longer than its length on the Earth)
  const legs = points.slice(1).map(([lon, lat], i) => greatCircle(points[i][0], points[i][1], lon, lat) / r);
  const target = Math.min(Math.max(upTo, 0), 1) * legs.reduce((a, b) => a + b, 0);
  if (!(upTo > 0)) return [];
  let done = 0;
  put(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const [lon0, lat0] = points[i - 1], [lon, lat] = points[i];
    // (no leg of the world is longer than 180 degrees, so more than 360 / step steps is a point off the map: a damaged manifest's latitude
    // of 1e7 would otherwise make ten million of them a frame)
    const n = Math.max(1, Math.min(Math.ceil(360 / step), Math.ceil(frame.flat ? Math.max(Math.abs(wrap(lon * r - lon0 * r)) / r, Math.abs(lat - lat0)) / step : greatCircle(lon0, lat0, lon, lat) / r / step)));
    const leg = legs[i - 1], last = upTo < 1 && done + leg >= target;           // (the leg the drawn share ends in)
    const to = last ? (leg > 0 ? (target - done) / leg : 0) : 1;                // (how far along that leg it ends)
    const m = last ? Math.max(1, Math.ceil(n * to)) : n;
    for (let k = 1; k <= m; k++) {
      const f = last ? to * (k / m) : k / n;
      put(...(frame.flat ? flatBetween(lon0, lat0, lon, lat, f) : circleBetween(lon0, lat0, lon, lat, f)));
    }
    if (last) break;
    done += leg;
  }
  return lines.filter((l) => l.length > 1);
}

const flatBetween = (lon0, lat0, lon, lat, f) => [lon0 + (wrap((lon - lon0) * r) / r) * f, lat0 + (lat - lat0) * f];

const unit = (lon, lat) => [Math.cos(lat * r) * Math.cos(lon * r), Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r)];
const greatCircle = (lon0, lat0, lon, lat) => {
  const [a, b] = [unit(lon0, lat0), unit(lon, lat)];
  return Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
};

/** The point a fraction f along the great circle between two places, in degrees. */
export function circleBetween(lon0, lat0, lon, lat, f) {
  const [a, b] = [unit(lon0, lat0), unit(lon, lat)], d = greatCircle(lon0, lat0, lon, lat);
  if (d < 1e-9) return [lon, lat];
  const [wa, wb] = [Math.sin((1 - f) * d) / Math.sin(d), Math.sin(f * d) / Math.sin(d)];
  const v = a.map((x, i) => wa * x + wb * b[i]);
  return [Math.atan2(v[1], v[0]) / r, Math.atan2(v[2], Math.hypot(v[0], v[1])) / r];
}
