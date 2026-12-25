// Ported from mac/Sources/Model/Timeline.swift (Track.visible, introProgress, outroProgress, value, RouteEvent.eased,
// TrackTransition.popScale and Animator.look for a marker and for a route): when a marker or a route is on screen, and how
// far it has come. Held to the app's own answers by test/tracks.test.js, which reads mac/Fixtures/web-tracks.json.
import { Easing } from "./Easing.js";
import { Feel } from "./Feel.js";

const ease = (e) => new Easing(e?.shape, e?.mode);

/** A pop's size at its eased progress p, 0 to 1: the "back out" curve, from nothing to a little past full size and back. */
export const popScale = (p) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;

/** How far an event has eased at u (0 to 1 across it): its window of the curve, run 0 to 1. */
function eased(e, u) {
  const easing = ease(e.easing);
  if (!e.window) return easing.value(u);
  const [lo, hi] = e.window, [a, b] = [easing.value(lo), easing.value(hi)];
  const x = Math.min(Math.max(u, 0), 1);
  return b - a > 1e-15 ? (easing.value(lo + (hi - lo) * x) - a) / (b - a) : x;
}

/** A part's value ("fill" or "casing") at time t from the route's events, null with none (it is whole). */
function value(track, part, t) {
  let held = null;
  for (const e of track.events ?? []) {
    if (!e.parts.includes(part)) continue;
    if (t < e.start) return held ?? e.from;
    if (t < e.end) return e.from + (e.to - e.from) * eased(e, (t - e.start) / Math.max(e.end - e.start, 1e-9));
    held = e.to;
  }
  return held;
}

/** Whether the track has the object on screen at t (both of its end frames shown). */
export const visible = (track, t) => track.start - 1e-9 <= t && t <= track.end + 1e-9;

/**
 * The look of a marker or a route (`kind`) at time t: { opacity, scale, drawn, fill }. `drawn` is the share of a route's line
 * drawn (1 for a marker); `fill` is the share the line's fill is drawn when its events draw it apart from its casing, else null.
 * An object with no track is whole all the time.
 */
export function trackLook(track, kind, t) {
  if (!track) return { opacity: 1, scale: 1, drawn: 1, fill: null };
  if (!visible(track, t)) return { opacity: 0, scale: 1, drawn: kind === "marker" ? 1 : 0, fill: null };
  const { intro, outro } = track;
  const pi = intro ? ease(intro.easing).value((t - track.start) / Math.max(intro.length, 1e-9)) : 1;
  const po = outro ? ease(outro.easing).value((t - (track.end - outro.length)) / Math.max(outro.length, 1e-9)) : 0;
  const out = 1 - po;
  if (kind === "route") {
    const s = { opacity: out, scale: 1, drawn: pi, fill: null };
    if (track.events?.length) {
      const casing = value(track, "casing", t), fill = value(track, "fill", t);
      s.drawn = Math.min(pi, casing ?? 1);
      s.fill = fill !== null ? Math.min(pi, fill) : casing !== null ? pi : null;
    }
    return s;
  }
  if (intro?.kind === "pop") return { opacity: Math.min(1, 4 * pi) * out, scale: popScale(pi), drawn: 1, fill: null };
  return { opacity: pi * out, scale: Feel.markerGrowFrom + (1 - Feel.markerGrowFrom) * pi, drawn: 1, fill: null };
}
