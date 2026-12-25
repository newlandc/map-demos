// The map moved by hand, as the app's MapNSView moves it (mac/Sources/Render/MapView.swift: mouseDown, mouseDragged,
// mouseUp, scroll, magnify, keyDown, zoom, zoomStep), over the Camera. Plain numbers in, no events: the page will call
// these from its own pointer, wheel and key events. Positions are window points from the top left; time is seconds.
// Not ported: which scrolls are fingers and which a wheel (AppKit phases and touch counts; a browser says it differently).
import { Camera } from "./Camera.js";
import { Feel } from "./Feel.js";
import { wrap } from "./Globe.js";
import { MapZoom } from "./MapZoom.js";

export class Hand {
  /**
   * limits (a web output's, all optional; nothing of the app's): deepest (points per radian, the camera's `deepest`),
   * minS (the furthest out, as the camera's zoom s), bounds ({ west, east, south, north } radians the view's centre may
   * not leave) and soft (radians the centre may be dragged past a bound before it stops; it eases back when let go).
   * onHand: called when the viewer moves the map (the story's "take hold").
   */
  constructor(camera, w, h, { limits = {}, onHand = null } = {}) {
    Object.assign(this, { camera, w, h, limits, onHand, lastWheel: -Infinity, _drag: null });
    if (limits.deepest) camera.deepest = limits.deepest;
  }

  /** Moves the camera; by hand (a drag, a zoom) it tells onHand. A press or a let-go alone doesn't. */
  change(body, byHand = true) {
    body(this.camera, this.w, this.h);
    if (byHand) this.onHand?.();
  }

  press(x, y, time, clickCount = 1) {
    if (clickCount === 2) {
      this.change((c, w, h) => { c.stopAtDeepest(); c.zoom(Feel.clickZoom, x, y, w, h); });
      this._drag = null;
      return;
    }
    let place = null, start = null;
    this.change((c, w, h) => { c.grab(); place = c.lonLat(x, y, w, h); start = { lon: c.lon, lat: c.lat }; }, false);
    this._drag = { place, last: { x, y }, trail: [{ time, ...start }] };
    this.onHand?.(); // (the app's press isn't by hand; here a grab takes hold of the story at once)
  }

  /** Time is the clock of the pointer's events, as the trail wants it. */
  move(x, y, time) {
    const d = this._drag;
    if (!d) return;
    const travelled = Math.hypot(x - d.last.x, y - d.last.y);
    this.change((c, w, h) => {
      if (d.place) c.pin(d.place.lon, d.place.lat, x, y, w, h, Math.max(10, 2.5 * travelled));
      else c.pan(x - d.last.x, y - d.last.y, w, h); // pressed off the map: the map follows the pointer
      d.trail.push({ time, lon: c.lon, lat: c.lat });
    });
    d.last = { x, y };
    if (d.trail.length > 12) d.trail.splice(0, d.trail.length - 12);
    this.confine(0, true);
  }

  release(time) {
    const d = this._drag;
    this._drag = null;
    if (d) this.change((c, w, h) => c.coast(d.trail, time, w, h), false);
  }

  /** Two fingers' scroll, by points: the map follows the fingers. */
  scrollPan(dx, dy) {
    if (dx === 0 && dy === 0) return;
    this.change((c, w, h) => { c.grab(); c.pan(dx, dy, w, h); });
    this.confine(0, true);
  }

  /** A mouse wheel tilted sideways by dx notches moves the map. */
  tilt(dx) { this.scrollPan(dx * Feel.wheelSideways, 0); }

  /** A new scroll or pinch, or a press of =: it may pass the deepest zoom, if it starts there. */
  beginZoomGesture() {
    if (!this.limits.deepest) this.camera.beginZoomGesture(this.w, this.h); // (an output's deepest is never passed)
  }

  /** A scroll of dy at (x, y): a wheel's notches or a trackpad's points (a tenth of a notch each); fine is the Command key. */
  wheel(raw, precise, fine, x, y, time) {
    const dy = precise ? raw * Feel.trackpadNotchPerPoint : raw;
    if (!precise && dy !== 0 && time - this.lastWheel > Feel.wheelPause) this.beginZoomGesture();
    if (dy === 0) return;
    if (!precise) this.lastWheel = time;
    const factor = Camera.wheelStep ** ((fine ? Camera.fineZoom : 1) * Math.min(Math.max(dy, -Feel.maxNotches), Feel.maxNotches));
    this.zoomAbout(factor, x, y);
  }

  /** A pinch's step: event.magnification of the app's. began starts a gesture. */
  pinch(magnification, x, y, began = false) {
    if (began) this.beginZoomGesture();
    this.zoomAbout(Math.max(1 + magnification, 0.05), x, y);
  }

  zoomAbout(factor, x, y) {
    this.change((c, w, h) => c.zoom(factor, x, y, w, h));
    this.floor();
  }

  /** = or - (and + and _): a step on the readout's half levels, or with fine a small fixed one. Whether the key was one of them. The four arrows pan by a quarter of the view (not with Alt or Shift). */
  key(char, { fine = false, shift = false, repeat = false } = {}) {
    const arrow = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[char];
    if (arrow) {             // a quarter of the view a press, the way the map follows the fingers (so Right moves the view east)
      if (fine || shift) return false;
      this.scrollPan(arrow[0] * 0.25 * this.w, arrow[1] * 0.25 * this.h);
      return true;
    }
    const inward = { "=": true, "+": true, "-": false, "_": false }[char];
    if (inward === undefined || shift) return false;
    if (fine) this.zoomBy(Feel.keyZoom ** ((inward ? 1 : -1) * Camera.fineZoom), repeat);
    else this.zoomStep(inward, repeat);
    return true;
  }

  /** To the next of the readout's half levels from where the zoom is going, as the menu's Zoom In and Out do. */
  zoomStep(inward, keyRepeat = null) {
    const c = this.camera, [w, h] = [this.w, this.h];
    const now = { lon: c.lon, lat: c.lat, s: c.s };
    const at = c.isGliding ? now : c.zoomTarget(w, h) ?? now; // (a press stops a glide where it is)
    const level = MapZoom.level(at.s, at.lat, w, h, c.flat);
    const to = MapZoom.s(MapZoom.keyLevel(level, inward), at.lat, w, h, c.flat);
    this.zoomBy(to / at.s, keyRepeat);
  }

  /** Zooms about the middle by a factor. keyRepeat: from the keyboard, whether it is a held key's repeat (null: the menu, which stops at the deepest zoom). */
  zoomBy(factor, keyRepeat = null) {
    const c = this.camera, inward = factor > 1;
    if (inward && keyRepeat === true && c.goesToDeepest(this.w, this.h)) return;
    if (inward && keyRepeat === false) this.beginZoomGesture();
    else c.stopAtDeepest();
    this.zoomAbout(factor, 0.5 * this.w, 0.5 * this.h);
  }

  /** The furthest out of the output: the zoom spring eases into it, so it is soft already. */
  floor() {
    const m = this.limits.minS, c = this.camera;
    if (m && c.sTarget < m) c.sTarget = m;
  }

  /** Keeps the centre inside the output's bounds: held (a hand on the map) it may pass them by `soft`; let go it eases back. */
  confine(dt, held) {
    const b = this.limits.bounds, c = this.camera;
    if (!b || c.isGliding) return;
    const soft = this.limits.soft ?? 0.02;
    const mid = 0.5 * (b.west + b.east), half = 0.5 * wrap(b.east - b.west);
    const out = (v, lo, hi) => (v < lo ? v - lo : v > hi ? v - hi : 0);
    const full = b.east - b.west >= 2 * Math.PI - 1e-9;            // (a whole-world area: nowhere to stop sideways; wrap would call its width 0)
    const ex = full ? 0 : out(wrap(c.lon - mid), -half, half), ey = out(c.lat, b.south, b.north);
    if (ex === 0 && ey === 0) return;
    const k = held ? 1 : this.camera.reduceMotion ? 0 : Math.exp(-Feel.zoomOmega * dt);
    const ease = (e) => (Math.abs(e) < 1e-9 ? 0 : Math.max(-soft, Math.min(soft, e)) * (held ? 1 : k));
    const [nx, ny] = [ease(ex), ease(ey)];
    c.lon = wrap(c.lon - ex + nx);
    c.lat = c.lat - ey + ny;
    if (nx !== ex || ny !== ey) c.fling = null; // a drag or coast that runs into the soft stop ends there
  }

  /** One frame: the camera's spring and coast, then the limits. Whether it is still moving. */
  step(dt) {
    this.floor();
    let moving = this.camera.step(dt, this.w, this.h);
    const [lon, lat] = [this.camera.lon, this.camera.lat];
    this.confine(dt, this._drag !== null);
    if (this.camera.lon !== lon || this.camera.lat !== lat) moving = true;
    return moving;
  }
}
