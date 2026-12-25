// Tiles by key, in memory, within a cap in bytes. The rules are the app's:
//  - mac/Sources/Render/TileEngine.swift `DetailStore.evict` and `detailBudget` (384 MiB): the least recently drawn
//    go first until the store is within the cap, and never what the current frame draws (`keeping`).
//  - mac/Sources/Tiles/Scheduler.swift `TileScheduler`: one load in flight per tile; a tile that fails is tried again
//    after 1, 5 and 20 seconds, then every minute (`retryAfter`, `retryLater`); one the source does not have (the
//    loader answers null) is never asked for again.
// It is given `load(key) -> Promise<{ data, bytes } | null>` and a clock `now() -> seconds`, and draws nothing.
// shortcut: the app also asks a busy GPU again after 0.5 s and keeps zoom 0 to 2 of imagery for good (TexturePool.keptZoom);
// add either when the drawing pass has a pool that can be full.

export const DETAIL_BUDGET = 384 * 2 ** 20;
export const RETRY_AFTER = [1, 5, 20];
export const RETRIES = 4;
export const RETRY_LATER = 60;

/** Seconds to wait after a tile's `tries`th failure (the Swift's `wait`). */
export const wait = (tries) => (tries >= RETRIES ? RETRY_LATER : RETRY_AFTER[tries - 1]);

export class TileStore {
  constructor(load, { cap = DETAIL_BUDGET, now = () => performance.now() / 1000 } = {}) {
    Object.assign(this, { load, cap, now });
    this.tiles = new Map();         // key -> { data, bytes, used }
    this.bytes = 0;
    this.inFlight = new Map();      // key -> Promise
    this.failed = new Map();        // key -> { tries, at }
    this.absent = new Set();
    this.view = new Set();          // what the current frame draws
    this.clock = 0;
  }

  /** The frame's tiles: marked drawn now, and never evicted until the next call. Returns the loaded ones' data (undefined for the rest). */
  use(keys) {
    this.view = new Set(keys);
    this.clock++;
    return keys.map((k) => { const t = this.tiles.get(k); if (t) t.used = this.clock; return t?.data; });
  }

  /** Whether the source has no such tile (a stand-in is drawn, and it is not asked for again). */
  isAbsent(key) { return this.absent.has(key); }

  /** Asks for a tile: nothing when it is here, loading, absent, or failed lately. Resolves when the attempt is over. */
  request(key) {
    if (this.tiles.has(key) || this.absent.has(key)) return Promise.resolve();
    if (this.inFlight.has(key)) return this.inFlight.get(key);
    const f = this.failed.get(key);
    if (f && this.now() < f.at + wait(f.tries)) return Promise.resolve();
    const p = Promise.resolve().then(() => this.load(key)).then(
      (t) => {
        this.failed.delete(key);
        if (t === null) this.absent.add(key); else this._put(key, t);
      },
      () => this.failed.set(key, { tries: (f?.tries ?? 0) + 1, at: this.now() }),
    ).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  _put(key, { data, bytes }) {
    this.tiles.set(key, { data, bytes, used: this.clock });
    this.bytes += bytes;
    while (this.bytes > this.cap) {
      let old = null;
      for (const [k, t] of this.tiles) if (!this.view.has(k) && (old === null || t.used < this.tiles.get(old).used)) old = k;
      if (old === null) break;        // all of it is on screen: over the cap for now, as the app is
      this.bytes -= this.tiles.get(old).bytes;
      this.tiles.delete(old);
    }
  }
}
