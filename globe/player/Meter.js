// The player's own frame meter (web plan, step A3): over a move, the time between frames drawn one after another (what
// the viewer sees), the time the page spent making each, and the time from handing a frame to the GPU until it was done.
// A frame after an idle spell starts a new run: the wait while nothing moved is not a frame time. Milliseconds throughout.

/** Count, median, 95th percentile, slowest and mean of a list of times. */
export function summary(list) {
  const s = [...list].sort((a, b) => a - b), n = s.length;
  const at = (q) => (n ? s[Math.min(n - 1, Math.ceil(q * n) - 1)] : null);
  const r = (x) => (x === null ? null : Math.round(x * 100) / 100);
  return { frames: n, median: r(at(0.5)), p95: r(at(0.95)), max: r(n ? s[n - 1] : null), mean: r(n ? s.reduce((a, b) => a + b, 0) / n : null) };
}

export class Meter {
  constructor() { this.start(); this.on = false; }

  /** Starts a new recording. */
  start() { Object.assign(this, { on: true, last: null, intervals: [], work: [], gpu: [] }); }

  /** A frame drawn at `timestamp` (the animation frame's), its page work and, when known, its GPU time. */
  frame(timestamp, work) {
    if (!this.on) return;
    if (this.last !== null) this.intervals.push(timestamp - this.last);
    this.last = timestamp;
    this.work.push(work);
  }

  gpuDone(ms) { if (this.on) this.gpu.push(ms); }

  /** Nothing more to draw: the next frame starts a new run. */
  idle() { this.last = null; }

  /** Stops, and says what was recorded. */
  stop() {
    this.on = false;
    return { interval: summary(this.intervals), work: summary(this.work), gpu: summary(this.gpu) };
  }
}
