// Ported from mac/Sources/Render/LevelSwap.swift (the user's rule of 8 November): the level settled on changes only once
// the zoom is `margin` past a trigger, and the level drawn runs to it on time over `fade` seconds, never by the zoom. A
// jump of several levels fades only the last. Pure: it holds the level and the clock's steps, and draws nothing.
// And `Feel.tileFade` (mac/Sources/GeoCore/Feel.swift): a tile that arrives fades in over its stand-in.

export const TILE_FADE = 0.4;

/** How far a tile that arrived at `arrivedAt` is through its fade in at `now` (seconds on one clock): 0 to 1. */
export const arrivalShare = (now, arrivedAt) => Math.min(Math.max((now - arrivedAt) / TILE_FADE, 0), 1);

export class LevelSwap {
  /** The quarter to a third of a second: the third. */
  static fade = 1 / 3;
  /** The hysteresis, in the trigger's units (web zoom, or octaves of scale). */
  static margin = 0.1;

  constructor() { this.at = 0; this.target = 0; this.started = false; }   // `at`: the level drawn, between two while fading

  /**
   * Steps `dt` seconds toward the level settled at the zoom: `lo` and `hi` the levels with the zoom moved by the margin
   * toward each side, `mid` at it. The first step, or an infinite `dt` (a frame drawn alone), settles at `mid`.
   */
  step(lo, mid, hi, dt) {
    if (!(this.started && Number.isFinite(dt))) { [this.started, this.target, this.at] = [true, mid, mid]; return; }
    if (lo > this.target) this.target = lo; else if (hi < this.target) this.target = hi;
    this.at = Math.min(Math.max(this.at, this.target - 1), this.target + 1);
    const d = this.target - this.at, s = Math.max(dt, 0) / LevelSwap.fade;
    // (a hair short counts as there: steps summed at 60 fps stop 4e-15 short)
    this.at = Math.abs(d) <= s + 1e-6 ? this.target : this.at + (d > 0 ? s : -s);
  }

  get fading() { return this.at !== this.target; }

  /** The levels the next step at a zoom can draw, whatever its `dt`: what a frame must have loaded before it is drawn. */
  levels(lo, mid, hi) {
    if (!this.started) return [mid, mid];
    const t = lo > this.target ? lo : hi < this.target ? hi : this.target;
    const a = Math.min(Math.max(this.at, t - 1), t + 1);
    return [Math.floor(Math.min(a, t)), Math.ceil(Math.max(a, t))];
  }

  /** What is drawn now: the lower level whole, and the higher over it at its share while fading. */
  drawn() {
    const lower = Math.floor(this.at), share = this.at - lower;
    return share === 0 ? [{ level: lower, alpha: 1 }] : [{ level: lower, alpha: 1 }, { level: lower + 1, alpha: share }];
  }
}
