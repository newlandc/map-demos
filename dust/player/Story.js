// The camera's story and its player. `Story.viewAt` is mac/Sources/Model/Timeline.swift's `Animator.view(at:)` (the shots
// flown with CameraPath and Easing, as the timeline plays them). `Player` is the web player's own (the app has no
// "take hold and let go"): it steps a clock, and a viewer's hand takes the camera from the story and gives it back.
import { CameraPath } from "./CameraPath.js";
import { Easing } from "./Easing.js";

export class Story {
  /** shots: { start, end, from, to, easing } by time, never overlapping; from and to are { lon, lat, s } in radians. */
  constructor(shots, flat = null) {
    this.shots = [...shots].sort((a, b) => a.start - b.start);
    this.flat = flat;
    this.lastTime = this.shots.reduce((t, s) => Math.max(t, s.end), 0);
  }

  /** The index of the last shot that has started at time t, -1 before the first: the shot whose caption is on. */
  indexAt(t) { return this.shots.reduce((i, s, k) => (s.start <= t ? k : i), -1); }

  /**
   * The camera's view at a time, null without shots: before the first shot its first view, between shots the last one's
   * end. cut (Reduce Motion): a shot is its end view from the moment it starts, no flight.
   */
  viewAt(t, cut = false) {
    const shots = this.shots;
    if (!shots.length) return null;
    if (t < shots[0].start) return shots[0].from;
    let i = shots.length - 1;
    while (shots[i].start > t) i--; // the last shot that has started
    const s = shots[i];
    if (t >= s.end || cut) return s.to;
    const u = (t - s.start) / Math.max(s.end - s.start, 1e-9);
    return CameraPath.view(s.from, s.to, (s.easing ?? Easing.standard()).value(u), this.flat);
  }
}

/**
 * A story's player. hand: the Hand over the camera. mode: "story" (the camera follows it), "held" (the viewer has the
 * map; the story waits) or "returning" (let go: the camera glides back to the story's, then it carries on).
 */
export class Player {
  constructor(story, hand) {
    Object.assign(this, { story, hand, time: 0, playing: false, mode: "story", resume: false });
    hand.onHand = () => this.takeHold();
    this.show();
  }

  get camera() { return this.hand.camera; }

  show() {
    const v = this.story.viewAt(this.time, this.camera.reduceMotion);
    if (v) this.camera.set(v.lon, v.lat, v.s);
  }

  /** From the start when it has played to the end. */
  play() {
    if (this.time >= this.story.lastTime) this.time = 0;
    if (this.mode === "story") {
      this.playing = true;
      this.show();
    } else this.resume = true; // asked while the viewer has the map: it plays on once they let go
  }

  pause() { this.playing = this.resume = false; }

  seek(t) {
    this.time = Math.min(Math.max(t, 0), this.story.lastTime);
    if (this.mode === "story") this.show();
  }

  /** The start of the next shot, or the end. */
  next() { this.seek(this.story.shots.find((s) => s.start > this.time + 1e-9)?.start ?? this.story.lastTime); }

  /** The start of the shot it is in if more than a second into it (a media player's habit), else of the one before. */
  back() {
    const started = this.story.shots.filter((s) => s.start < this.time - 1e-9);
    const here = started[started.length - 1];
    if (!here) this.seek(0);
    else this.seek(this.time - here.start > 1 || started.length < 2 ? here.start : started[started.length - 2].start);
  }

  /** The viewer moves the map: the story waits where it is. */
  takeHold() {
    if (this.mode === "held") return;
    if (this.mode === "story") this.resume = this.playing;
    this.mode = "held";
    this.playing = false;
  }

  /** The viewer lets go: the camera glides back to the story's, which then carries on. */
  letGo() {
    if (this.mode !== "held") return;
    const v = this.story.viewAt(this.time, this.camera.reduceMotion);
    this.mode = "returning";
    if (v) this.camera.glide(v.lon, v.lat, v.s, this.hand.w, this.hand.h);
    if (!this.camera.isGliding) this.finishReturn(); // (Reduce Motion: a cut)
  }

  finishReturn() {
    this.mode = "story";
    this.playing = this.resume;
    this.show();
  }

  /** One frame of dt seconds. Whether anything moved. */
  step(dt) {
    if (this.mode === "story") {
      if (!this.playing) return false;
      this.time = Math.min(this.time + dt, this.story.lastTime);
      if (this.time >= this.story.lastTime) this.playing = false;
      this.show();
      return true;
    }
    const moving = this.hand.step(dt);
    if (this.mode === "returning" && !this.camera.isGliding) this.finishReturn();
    return moving;
  }
}
