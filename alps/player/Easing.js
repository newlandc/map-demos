// Ported from mac/Sources/Model/Easing.swift (value, ease, label; not the Codable form, shortLabel or the Mode titles' use in the UI).
import { Feel } from "./Feel.js";

const CURVES = ["Linear", "Sine", "Cubic", "Expo"];
const MAX_SHAPE = CURVES.length - 1;
const SNAP = 1e-6;
const MODE_TITLE = { in: "In", out: "Out", inout: "In/Out" };

/** The In curve, exactly 0 at 0 and 1 at 1. */
function easeIn(curve, u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  switch (curve) {
    case 1: return 1 - Math.cos(0.5 * Math.PI * u);
    case 2: return u * u * u;
    case 3: return (2 ** (10 * u) - 1) / (1024 - 1);
    default: return u;
  }
}

export class Easing {
  static curves = CURVES;
  static maxShape = MAX_SHAPE;

  /** shape: 0 (Linear) to 3 (Expo); mode: "in", "out" or "inout". */
  constructor(shape = Feel.easingShape, mode = "inout") {
    this.shape = Math.min(Math.max(Number.isFinite(shape) ? shape : Feel.easingShape, 0), MAX_SHAPE);
    this.mode = mode;
  }

  static standard() { return new Easing(); }
  static linear() { return new Easing(0); }

  /** The curve it is, at a whole number of the slider; null between two. */
  get curve() {
    const k = Math.round(this.shape);
    return Math.abs(this.shape - k) < SNAP ? k : null;
  }

  value(u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    const c = this.curve;
    if (c !== null) return Easing.ease(c, this.mode, u);
    const lo = Math.min(Math.floor(this.shape), MAX_SHAPE - 1);
    const w = this.shape - lo;
    return (1 - w) * Easing.ease(lo, this.mode, u) + w * Easing.ease(lo + 1, this.mode, u);
  }

  static ease(curve, mode, u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    if (curve === 0) return u;
    switch (mode) {
      case "in": return easeIn(curve, u);
      case "out": return 1 - easeIn(curve, 1 - u);
      default: return u < 0.5 ? 0.5 * easeIn(curve, 2 * u) : 1 - 0.5 * easeIn(curve, 2 - 2 * u);
    }
  }

  get label() {
    const c = this.curve;
    if (c !== null) return c === 0 ? "Linear" : `${CURVES[c]} ${MODE_TITLE[this.mode]}`;
    const lo = Math.min(Math.floor(this.shape), MAX_SHAPE - 1);
    const pct = Math.round((this.shape - lo) * 100);
    return `${CURVES[lo]}–${CURVES[lo + 1]} ${pct}% ${MODE_TITLE[this.mode]}`;
  }
}
