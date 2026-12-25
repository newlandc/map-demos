// A canvas that shows the map and is moved by hand: the frame loop and the pointer, wheel and key wiring, shared by the test
// page (Page.js) and the map-viewer element. A frame is drawn only when something changes (a hand on the map, the
// camera's spring or coast, a tile arriving or fading in): an idle map draws nothing.
import { Cover } from "./Cover.js";
import { gesture, onTouch } from "./Embed.js";
import { Feel } from "./Feel.js";
import { MapFrame } from "./MapFrame.js";
import { TileKey } from "./TileKey.js";
import { prepare } from "./TilePass.js";

/** The most pixels a phone's or tablet's canvas has: every iPhone's whole screen (3.8 million on the largest), at 32 bytes each with its four samples. */
const TOUCH_PIXELS = 4e6;

/** The canvas's pixels to a CSS pixel, for a view of w by h: the display's own density, less where a touch screen would pass `TOUCH_PIXELS`. */
export const density = (w, h, dpr, touch) => (touch ? Math.min(dpr, Math.sqrt(TOUCH_PIXELS / (w * h))) : dpr);

export class MapView {
  /**
   * `pool`: the ImageryPool, whose onChange must call `redraw`. `style`: the colours (`styleColours`'). `meter`: a Meter, or
   * none. `onFrame(f, p, ms)`: after each frame is drawn. `onResize()`: after the canvas changed size. `interactive`: false
   * leaves the map still, with no pointer, wheel or key handling. `page`: for a map that may sit in a page, { within():
   * whether it does now, blocked(touch): a gesture went to the page instead } (B283); none, the map takes every gesture.
   */
  constructor(canvas, renderer, pool, { style, meter = null, onFrame = null, onResize = null, interactive = true, page = null } = {}) {
    Object.assign(this, { canvas, renderer, pool, style, meter, onFrame, onResize, page, hand: null, driver: null, fixed: null, pending: false, last: null, planned: null, stopped: false, raf: 0 });
    this.listeners = new AbortController();     // (every listener added here and by `listen` goes with `stop`)
    this.motion = matchMedia("(prefers-reduced-motion: reduce)");
    this.motion.addEventListener("change", () => { if (this.hand) this.hand.camera.reduceMotion = this.motion.matches; }, { signal: this.listeners.signal });
    this.observer = new ResizeObserver(() => { if (!this.fixed) { this.resize(); this.redraw(); } });
    this.observer.observe(canvas);
    if (interactive) this.listen();
  }

  /** Ends the view: no more frames, no listener, no observer. (The renderer's device is the owner's to destroy.) */
  stop() {
    this.stopped = true;
    this.listeners.abort();
    this.observer.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.pending = false;
  }

  /** The hand to move the map with (its camera follows the browser's Reduce Motion); `driver` (a story's Player) steps it each frame instead. */
  setHand(hand, driver = null) {
    hand.camera.reduceMotion = this.motion.matches;
    this.hand = hand;
    this.driver = driver;
    this.planned = null;
  }

  /** The canvas's own pixels: `fixed` ([w, h]) or the element's size at the display's density. */
  resize() {
    const { canvas, fixed } = this;
    if (fixed) {
      [canvas.width, canvas.height] = fixed;
      Object.assign(canvas.style, { width: `${fixed[0] / devicePixelRatio}px`, height: `${fixed[1] / devicePixelRatio}px` });
    } else {
      Object.assign(canvas.style, { width: "", height: "" });
      const [w, h] = [canvas.clientWidth, canvas.clientHeight], dpr = density(w, h, devicePixelRatio, onTouch());
      [canvas.width, canvas.height] = [Math.round(w * dpr), Math.round(h * dpr)];
    }
    if (this.hand) [this.hand.w, this.hand.h] = [canvas.clientWidth, canvas.clientHeight];
    this.onResize?.();
  }

  redraw() {
    if (this.hand && !this.pending && !this.stopped) { this.pending = true; this.raf = requestAnimationFrame((ts) => this.frame(ts)); }
  }

  /** The frame as the camera has it now, at the canvas's own pixels, its tiles planned and asked for. */
  current() {
    const { canvas, pool, renderer } = this, c = this.hand.camera;
    const f = new MapFrame(c.lon, c.lat, c.s, canvas.width, canvas.height, c.flat);
    const v = f.tileView;
    if (!this.planned?.view.same(v)) {
      // (the window's plan covers a frame a little larger, so a pan's leading edge is never bare)
      const tiles = Cover.tiles(v.enlarged(1.1), pool.minZoom, pool.maxZoom, false, pool.box, undefined, pool.refinePx(canvas)).map((t) => t.key);
      const back = tiles.filter((k) => k.z - 3 >= pool.minZoom).map((k) => k.ancestor(3));
      // the world's coarsest tiles, so a place the view comes to always has a stand-in (fewer where the store is small)
      const world = [], coarse = Math.min(renderer.slotCount < 40 ? 1 : 2, pool.maxZoom);
      for (let z = pool.minZoom; z <= coarse; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) world.push(new TileKey(z, x, y));
      this.planned = { view: v, tiles, wanted: [...new Map([...world, ...back, ...tiles].map((k) => [String(k), k])).values()] };
    }
    pool.frame();
    pool.want(this.planned.wanted);
    const p = prepare(f, this.planned.tiles, { found: pool.found, gone: pool.gone, now: performance.now() / 1000, minZoom: pool.minZoom, caps: renderer.hasCaps });
    return { f, p };
  }

  frame(ts) {
    this.pending = false;
    if (this.stopped || !this.canvas.width || !this.canvas.height) return;   // (hidden or not laid out yet: the resize observer asks again)
    const t0 = performance.now();
    const moving = (this.driver ?? this.hand).step(this.last === null ? 1 / 60 : Math.min(Math.max((ts - this.last) / 1000, 0), 0.1));
    const { f, p } = this.current();
    this.renderer.render(f, this.style, p).then((ms) => { if (ms !== undefined) this.meter?.gpuDone(ms); });
    this.onFrame?.(f, p, performance.now() - t0);
    this.meter?.frame(ts, performance.now() - t0);   // (the page's work counts what onFrame lays over the map)
    if (moving || p.animating) { this.last = ts; this.redraw(); } else { this.last = null; this.meter?.idle(); }
  }

  // ---- the hand: pointer (mouse and touch), wheel, pinch, double-click and keys, as plain numbers into Hand

  listen() {
    const { canvas } = this, redraw = () => this.redraw(), hand = () => this.hand, signal = this.listeners.signal;
    const at = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const secs = (e) => e.timeStamp / 1000;
    const fingers = new Map();
    let lastPress = { time: -Infinity, x: 0, y: 0 }, two = null, lastPinch = -Infinity;
    const pair = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };

    canvas.addEventListener("pointerdown", (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer already gone: the map still follows it while over the canvas */ }
      canvas.focus({ preventScroll: true, focusVisible: false });      // (a press shows no keyboard ring, where the browser knows the option)
      fingers.set(e.pointerId, at(e));
      const [x, y] = at(e), time = secs(e);
      if (fingers.size === 1) {
        // (a second press soon and near is a double-click, as AppKit's click count)
        const double = time - lastPress.time < Feel.doublePress && Math.hypot(x - lastPress.x, y - lastPress.y) < 6;
        lastPress = double ? { time: -Infinity, x, y } : { time, x, y };
        hand().press(x, y, time, double ? 2 : 1);
      } else if (fingers.size === 2) {
        hand().release(Infinity);              // (the drag ends without a throw)
        two = pair();
        hand().beginZoomGesture();
      }
      redraw();
    }, { signal });

    canvas.addEventListener("pointermove", (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, at(e));
      // (in a page, one finger's drag is the page's: the map stays, and says how to move it)
      if (fingers.size === 1 && e.pointerType === "touch" && this.page?.within()) this.page.blocked(true);
      else if (fingers.size === 1) hand().move(...at(e), secs(e));
      else if (fingers.size === 2 && two) {
        const now = pair();
        // (the pan first: it grabs the map, which drops a zoom's anchor; the zoom then holds the place under the fingers)
        hand().scrollPan(now.x - two.x, now.y - two.y);
        hand().pinch(now.d / Math.max(two.d, 1) - 1, now.x, now.y);
        two = now;
      }
      redraw();
    }, { signal });

    const lift = (e) => {
      if (!fingers.delete(e.pointerId)) return;
      if (fingers.size === 0) hand().release(secs(e));
      else if (fingers.size === 1) { two = null; hand().press(...fingers.values().next().value, secs(e)); }   // the finger left goes on dragging
      redraw();
    };
    canvas.addEventListener("pointerup", lift, { signal });
    canvas.addEventListener("pointercancel", lift, { signal });

    // (two fingers on a map in a page move the map, not the page; on a map that is the whole page one finger does too)
    canvas.addEventListener("touchmove", (e) => { if (e.cancelable && (e.touches.length > 1 || !this.page?.within())) e.preventDefault(); }, { passive: false, signal });

    canvas.addEventListener("wheel", (e) => {
      const within = this.page?.within() ?? false;
      if (gesture(within, e.ctrlKey, e.metaKey) === "scroll") return this.page.blocked(false);   // (not prevented: the page scrolls)
      e.preventDefault();
      const [x, y] = at(e), time = secs(e);
      // shortcut: a mouse wheel's notch is told from a trackpad by its whole steps of 50 px or more (or lines); a browser
      // says no more. Upgrade if a trackpad's fast scrolls zoom in notches.
      const notch = e.deltaMode === 1 || (e.deltaMode === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
      if (e.ctrlKey && !notch) {             // a trackpad's pinch, as browsers send it (a wheel's notch with Ctrl is a notch)
        hand().pinch(-e.deltaY * 0.01, x, y, time - lastPinch > Feel.wheelPause);
        lastPinch = time;
      } else {
        const raw = e.deltaMode === 1 ? -e.deltaY : notch ? -e.deltaY / 100 : -e.deltaY;
        hand().wheel(raw, !notch, e.metaKey && !within, x, y, time);   // (in a page Command is what zooms, not the fine step)
      }
      redraw();
    }, { passive: false, signal });

    canvas.addEventListener("keydown", (e) => {   // (only the keys the hand takes are held back: Tab is never trapped)
      if (!e.ctrlKey && !e.metaKey && hand().key(e.key, { fine: e.altKey, repeat: e.repeat })) { e.preventDefault(); redraw(); }
    }, { signal });
  }
}
