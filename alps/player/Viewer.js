// The map-viewer element: <map-viewer src="https://example.org/my-map/"></map-viewer>. `src` is a package's
// folder. It reads viewer.json, shows the poster at once, then the map: the app's renderer and hand, held to the manifest's
// area and zoom, in its projection and colours. No request goes to any address but the package's own folder.
// It draws with WebGPU, or with WebGL 2 where there is none (`?gl=2` in the page's address: WebGL 2 at once, for testing).
// Attributes: `no-webgpu` (the still picture, as a browser with neither has), `interactive="false"` (a still map, whatever the manifest says).
// A manifest's shots play with Play, Pause, Next and Back (Space, PageDown and PageUp on the map); a hand on the map takes hold of
// it and "Back to the story" gives it back. Markers are buttons over the map; routes are drawn on a canvas over it.
import { Camera } from "./Camera.js";
import { canDraw, creditItems, creditLine, gestureHint, gunzip, inPage, Lifetime, limitsFor, loadManifest, momentLine, NO_GPU, NO_TILES, packageUrl, rangeReader, safeHref, startView, storyClock, storyShots, watchLost } from "./Embed.js";
import { Projections } from "./FlatProjection.js";
import { Hand } from "./Hand.js";
import { styleColours } from "./MapFrame.js";
import { MapView } from "./MapView.js";
import { Meter } from "./Meter.js";
import { css, markerPlace, ROUTE_WIDTH, routeLines } from "./Overlay.js";
import { trackLook } from "./Tracks.js";
import { PMTiles } from "./PMTiles.js";
import { ImageryPool, makeRenderer } from "./Renderer.js";
import { Player, Story } from "./Story.js";

const CSS = `
:host { --low: 0px; display: block; position: relative; aspect-ratio: 16 / 9; overflow: hidden; background: #0a1018; color: #f2f2f2; font: 13px/1.4 system-ui, sans-serif; }
[hidden] { display: none !important; }
img, canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
img { object-fit: contain; }
canvas { opacity: 0; touch-action: none; outline: none; }
canvas, .bar, .markers { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
.bar, .markers, .credits { touch-action: manipulation; }      /* (two quick taps on Next don't zoom the page) */
canvas.on { opacity: 1; transition: opacity 0.25s; }
canvas:focus-visible { outline: 3px solid #c6ff3d; outline-offset: -3px; }
.note { position: absolute; left: 8px; right: 8px; top: 8px; margin: 0; padding: 8px 10px; background: rgba(10, 16, 24, 0.85); border-radius: 4px; }
.note:empty { display: none; }
.hint { position: absolute; left: 50%; top: 50%; translate: -50% -50%; width: max-content; max-width: calc(100% - 32px); margin: 0; padding: 8px 10px; background: rgba(10, 16, 24, 0.85); border-radius: 4px; font-size: 15px; text-align: center; pointer-events: none; opacity: 0; transition: opacity 0.3s; }
.hint.on { opacity: 1; transition: opacity 0.15s; }
.credits { position: absolute; left: 0; right: 0; bottom: 0; display: flex; gap: 12px; align-items: baseline; padding: 4px 8px calc(4px + var(--low)); background: rgba(10, 16, 24, 0.7); font-size: 12px; }
.line { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
summary { cursor: pointer; white-space: nowrap; }
summary:focus-visible, a:focus-visible { outline: 2px solid #c6ff3d; outline-offset: 2px; }
details[open] ul { position: absolute; left: 0; right: 0; bottom: 100%; margin: 0; padding: 8px 8px 8px 28px; background: rgba(10, 16, 24, 0.92); overflow: auto; }
a { color: #c6ff3d; }
canvas.routes { opacity: 1; pointer-events: none; }
.markers { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.mk { position: absolute; left: 0; top: 0; pointer-events: none; }
.mk > button { pointer-events: auto; position: absolute; left: -11px; top: -11px; width: 22px; height: 22px; padding: 0; border-radius: 50%; border: 2px solid #fff; background: var(--c); cursor: pointer; }
.mk > button.pin { left: -10px; top: -24px; width: 20px; height: 20px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); }
.mk > button:focus-visible, .bar button:focus-visible { outline: 3px solid #c6ff3d; outline-offset: 2px; }
.info { position: absolute; left: 16px; top: -14px; pointer-events: auto; white-space: nowrap; padding: 6px 10px; border-radius: 4px; background: rgba(10, 16, 24, 0.92); }
.date { position: absolute; left: 8px; bottom: calc(34px + var(--low)); margin: 0; text-shadow: 0 1px 3px #000; font-size: 20px; pointer-events: none; }
.bar:not([hidden]) ~ .date { bottom: calc(96px + var(--low)); }      /* (over the story's buttons and caption) */
.bar { position: absolute; left: 8px; bottom: calc(34px + var(--low)); display: flex; gap: 6px; }
.bar button { font: inherit; color: inherit; padding: 4px 10px; border: 1px solid #5a6572; border-radius: 4px; background: rgba(10, 16, 24, 0.85); cursor: pointer; }
.caption { position: absolute; left: 8px; right: 8px; bottom: calc(70px + var(--low)); margin: 0; padding: 0; text-shadow: 0 1px 3px #000; font-size: 15px; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { canvas.on, .hint { transition: none; } }
`;

class MapViewer extends HTMLElement {
  connectedCallback() {
    if (this.life && !this.life.over) return;      // (a move within the page is a disconnect and a connect in one go: nothing was put down)
    const life = this.life = new Lifetime();       // (what the element holds while it is on the page: ended by `stop`, started again here)
    this.timing = {};
    this.setAttribute("role", this.getAttribute("role") ?? "group");
    this.setAttribute("aria-roledescription", "map");
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><img alt="" hidden><canvas hidden></canvas><canvas class="routes" aria-hidden="true" hidden></canvas>
      <div class="bar" hidden><button class="prev" type="button">Previous</button><button class="play" type="button">Play</button><button class="next" type="button">Next</button><button class="resume" type="button" hidden>Resume</button></div>
      <div class="markers"></div><p class="hint" aria-hidden="true"></p><p class="caption" aria-live="polite"></p><p class="date" hidden></p><p class="note" role="status"></p>
      <div class="credits" hidden><span class="line"></span><details><summary>Credits</summary><ul></ul></details></div>`;
    [this.poster, this.canvas, this.note, this.credits, this.date] = ["img", "canvas", ".note", ".credits", ".date"].map((s) => root.querySelector(s));
    this.start(life).catch((e) => { if (life.over) return; console.error(e); this.note.textContent = "This map can’t be shown. Reload the page."; });
  }

  disconnectedCallback() {
    // (waits until the call that moved it is over: a moved element is back on the page by then and keeps what it has)
    queueMicrotask(() => { if (!this.isConnected) this.stop(); });
  }

  /** Puts everything down: the frame loop, listeners, fetches under way, the tile pool and the GPU's device. Connecting again starts afresh. */
  stop() {
    this.life?.end();
    this.view = null;
  }

  async start(life) {
    const t0 = performance.now();
    const folder = packageUrl(this.getAttribute("src"), document.baseURI);
    if (!folder) { this.note.textContent = "This map’s address is missing. In the page, set src to the map’s folder."; return; }
    const got = await loadManifest((u) => fetch(u, { signal: life.signal }), folder);
    if (life.over) return;
    if (!got.ok) { this.note.textContent = got.message; return; }
    const m = got.manifest;
    this.manifest = m;
    this.setAttribute("aria-label", m.title);
    this.showCredits(creditItems(m.credits), m.moment);
    [this.date.textContent, this.date.hidden] = [m.date ?? "", !m.date];      // (the page's Date, as the app wrote it for the moment drawn)
    this.poster.alt = m.description ? `${m.title}. ${m.description}` : m.title;
    this.poster.hidden = false;
    this.poster.onload = () => { this.timing.poster = performance.now() - t0; };   // (a poster that will not load leaves the map to draw)
    this.poster.src = got.urls.poster;
    if (!canDraw(globalThis, this.hasAttribute("no-webgpu"))) { this.note.textContent = NO_GPU; return; }
    await this.draw(m, got.urls, m.interactive && this.getAttribute("interactive") !== "false", t0, life);
  }

  async draw(m, urls, interactive, t0, life) {
    const gl = new URLSearchParams(document.location?.search).get("gl") === "2";
    const [made, opened] = await Promise.allSettled([makeRenderer(this.canvas, m.tiles.tileSize, gl), PMTiles.open(rangeReader(urls.tiles, life.signal), gunzip)]);
    if (made.status === "fulfilled") life.add(() => made.value.destroy());      // (put down last, and at once if the element left meanwhile)
    if (life.over) return;
    const failed = made.status === "rejected" ? [NO_GPU, made.reason] : opened.status === "rejected" ? [NO_TILES, opened.reason] : null;
    if (failed) { console.warn(failed[1]); this.note.textContent = failed[0]; return; }      // (anything else that goes wrong: `start`'s caller)
    const canvas = this.canvas = made.value.canvas;      // (a later one, after a loss, is a copy of it: these attributes and all)
    const flat = Projections.make(m.projection, m.centralMeridian);
    const label = `${m.title}. Map.${interactive ? " Drag or use the arrow keys to move. Press plus or minus to zoom." : ""}${m.shots.length && interactive ? " Press Space to play or pause. Press Page Down for the next camera move, or Page Up for the one before." : ""}`;
    canvas.setAttribute("aria-label", label);
    canvas.setAttribute("role", interactive ? "application" : "img");
    canvas.setAttribute("aria-roledescription", "map");
    if (interactive) canvas.tabIndex = 0;
    canvas.hidden = false;
    let moved = false, hand = null, player = null;     // (until the visitor first moves the map, a resize frames the area again)
    const fresh = (w, h) => {
      const limits = limitsFor(m, w, h, flat), at = startView(m, w, h, flat, limits);
      hand = new Hand(new Camera(at.lon, at.lat, at.s, flat), w, h, { limits });
      // a map with shots opens on the first shot's start (the Player shows it); the hand's first move takes hold of the story
      player = m.shots.length ? new Player(new Story(storyShots(m, w, h, flat), flat), hand) : null;
      const take = hand.onHand;
      hand.onHand = () => { moved = true; take?.(); };
      return hand;
    };
    const fit = () => {                   // (the limits and the shots' zoom are the manifest's at the view's size, so they follow it)
      const { clientWidth: w, clientHeight: h } = this.canvas, old = this.view?.hand;
      if (!old || !w || !h) return;
      if (!moved && !player) return this.view.setHand(fresh(w, h));
      old.limits = limitsFor(m, w, h, flat);
      old.camera.deepest = old.limits.deepest;
      if (player) { player.story = new Story(storyShots(m, w, h, flat), flat); if (player.mode === "story") player.show(); }
    };
    const ui = this.storyControls(m, () => player, () => this.view.redraw());
    const overlay = this.overlay(m);
    this.meter = new Meter();
    // (in a page, one finger and a plain wheel scroll the page, and the map says how to move it: B283)
    const hint = this.shadowRoot.querySelector(".hint");
    let hide = 0;
    const page = {
      within: () => inPage(),
      blocked: (touch) => {
        hint.textContent = gestureHint(touch, navigator.platform);
        hint.classList.add("on");
        clearTimeout(hide);
        hide = setTimeout(() => hint.classList.remove("on"), 1500);
      },
    };
    life.add(() => clearTimeout(hide));
    const touch = () => { this.canvas.style.touchAction = !interactive ? "auto" : inPage() ? "pan-x pan-y" : "none"; };
    // (two fingers on a button or a marker pinch no page: WebKit's own event, which touch-action on the canvas alone does not cover)
    if (interactive) this.addEventListener("gesturestart", (e) => e.preventDefault(), { signal: life.signal });
    // (where the map is the whole page, its buttons and credits stand above a phone's own bars: what they cover of the element, or the safe area)
    const bars = () => {
      const v = window.visualViewport, under = v && v.scale === 1 ? Math.max(0, this.getBoundingClientRect().bottom - v.offsetTop - v.height) : 0;
      this.style.setProperty("--low", inPage() ? "0px" : `max(${under.toFixed(1)}px, env(safe-area-inset-bottom, 0px))`);
    };
    for (const type of ["resize", "scroll"]) window.visualViewport?.addEventListener(type, bars, { signal: life.signal });
    const begin = (renderer) => {         // the map on `renderer`'s canvas: at the start, and again after the graphics were lost
      const turn = new Lifetime(), canvas = this.canvas = renderer.canvas;
      life.add(() => turn.end());
      turn.add(() => renderer.destroy());
      const pool = new ImageryPool(renderer, opened.value, () => this.view?.redraw(), { box: m.area, scale: m.tiles.scale });
      turn.add(() => pool.stop());
      if (urls.caps) renderer.loadCaps(urls.caps, turn.signal).then(() => this.view?.redraw()).catch((e) => { if (!turn.over) console.warn("the polar caps:", e); });
      let shown = false;
      const view = this.view = new MapView(canvas, renderer, pool, {
        style: styleColours({ ...m.look, land: m.look.paper }), interactive, onResize: () => { touch(); bars(); fit(); }, meter: this.meter, page,
        onFrame: (f, p) => {
          overlay(f, storyClock(player, m));
          ui.update();
          if (shown || (!p.drawn && p.loading)) return;     // (the poster stays until some tiles are drawn)
          shown = true;
          this.timing.map ??= performance.now() - t0;
          canvas.classList.add("on");
          this.poster.setAttribute("aria-hidden", "true");
        },
      });
      turn.add(() => view.stop());
      touch();
      view.setHand(hand ?? fresh(canvas.clientWidth, canvas.clientHeight), player);
      view.resize();
      view.redraw();
      watchLost(renderer, () => { if (!turn.over) again(turn).catch((e) => { if (!life.over) { console.warn(e); still(); } }); });
    };
    // The browser took the graphics away (a phone does while the tab is in the background) or WebGPU failed at its work: the poster,
    // and once the page is seen the same map, where it was, drawn anew by WebGL 2. Lost over and over, it stays the poster.
    let losses = 0;
    const still = () => {
      this.canvas.hidden = true;
      this.note.textContent = "This is a still picture. To move the map again, reload the page.";
    };
    const again = async (turn) => {
      const old = this.canvas, held = this.shadowRoot.activeElement === old;
      turn.end();
      old.classList.remove("on");
      this.poster.removeAttribute("aria-hidden");
      losses += 1;
      setTimeout(() => { losses -= 1; }, 60000);
      if (losses > 3) return still();
      while (document.hidden) await new Promise((ok) => document.addEventListener("visibilitychange", ok, { once: true }));
      if (life.over) return;
      const renderer = await makeRenderer(old, m.tiles.tileSize, true);
      if (life.over) return renderer.destroy();
      begin(renderer);
      if (held) this.canvas.focus({ preventScroll: true });
    };
    // (a page that comes back to the front may have an empty canvas, though its graphics were kept)
    document.addEventListener("visibilitychange", () => this.view?.redraw(), { signal: life.signal });
    begin(made.value);
    ui.show();
  }

  /** Markers as buttons over the map, and the routes on a canvas over it: a function that places them for a frame. */
  overlay(m) {
    const layer = this.shadowRoot.querySelector(".markers"), routes = this.shadowRoot.querySelector("canvas.routes");
    const ctx = routes.getContext("2d");
    routes.hidden = !m.routes.length;
    const close = (except) => { for (const x of layer.querySelectorAll(".info")) if (x.parentNode !== except) { x.hidden = true; x.previousSibling.setAttribute("aria-expanded", "false"); } };
    const els = m.markers.map((k) => {
      const box = layer.appendChild(Object.assign(document.createElement("div"), { className: "mk", hidden: true }));
      const b = box.appendChild(Object.assign(document.createElement("button"), { type: "button", className: k.shape === "pin" ? "pin" : "" }));
      b.setAttribute("aria-label", k.label);
      b.setAttribute("aria-expanded", "false");
      b.style.setProperty("--c", css(k.colour));
      const info = box.appendChild(Object.assign(document.createElement("div"), { className: "info", hidden: true }));
      info.append(k.label);
      const href = k.link ? safeHref(k.link) : null;
      if (href) info.append(" ", Object.assign(document.createElement("a"), { href, rel: "noopener noreferrer", target: "_blank", textContent: "Open Link" }));
      b.addEventListener("click", () => { close(box); info.hidden = !info.hidden; b.setAttribute("aria-expanded", String(!info.hidden)); });
      box.addEventListener("keydown", (e) => { if (e.key === "Escape" && !info.hidden) { info.hidden = true; b.setAttribute("aria-expanded", "false"); b.focus(); e.stopPropagation(); } });
      return box;
    });
    // (`time`: the story's clock; a marker or route with a track is on at its times, as in the app: faded and grown in, a route
    // drawn on. With no story the clock stays at 0)
    return (f, time = 0) => {
      const dpr = f.width / this.canvas.clientWidth;
      m.markers.forEach((k, i) => {
        const p = markerPlace(f, k, dpr), look = trackLook(k.track, "marker", time);
        const show = p.show && look.opacity > 0;
        if (els[i].hidden === show) els[i].hidden = !show;
        if (!show) return;
        els[i].style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)` + (look.scale === 1 ? "" : ` scale(${look.scale.toFixed(3)})`);
        els[i].style.opacity = look.opacity === 1 ? "" : look.opacity.toFixed(3);
      });
      if (!m.routes.length) return;
      if (routes.width !== f.width || routes.height !== f.height) [routes.width, routes.height] = [f.width, f.height];
      ctx.clearRect(0, 0, f.width, f.height);
      ctx.lineJoin = ctx.lineCap = "round";
      for (const r of m.routes) {
        const look = trackLook(r.track, "route", time), share = look.fill ?? look.drawn;
        if (look.opacity <= 0 || share <= 0) continue;
        ctx.globalAlpha = look.opacity;
        ctx.strokeStyle = css(r.colour);
        ctx.lineWidth = (r.width ?? ROUTE_WIDTH) * dpr;
        for (const line of routeLines(f, r.points, 1, share)) {
          ctx.beginPath();
          line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.stroke();
        }
      }
    };
  }

  /**
   * The story's controls (shown only for a manifest with shots): real buttons, Space (on the map), Page Down and Page Up (on the
   * map or a control), the shot's caption in a polite live region that changes once per shot. { show, update }.
   */
  storyControls(m, getPlayer, redraw) {
    const root = this.shadowRoot, q = (s) => root.querySelector(s);
    const [bar, play, prev, next, resume, caption] = [".bar", ".play", ".prev", ".next", ".resume", ".caption"].map(q);
    let shown = null, shot = -2;
    const on = () => getPlayer().playing || getPlayer().resume;
    const go = (fn) => () => { const p = getPlayer(); fn(p); redraw(); ui.update(); };
    const start = (p) => { p.play(); if (p.mode === "held") p.letGo(); };
    const toggle = go((p) => (on() ? p.pause() : start(p)));
    const step = (to) => (p) => { to(p); if (p.mode === "held") p.letGo(); };
    play.addEventListener("click", toggle);
    next.addEventListener("click", go(step((p) => p.next())));
    prev.addEventListener("click", go(step((p) => p.back())));
    resume.addEventListener("click", go((p) => p.letGo()));
    root.addEventListener("keydown", (e) => {
      if (!getPlayer() || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const onMap = e.target === this.canvas;
      if (!onMap && !bar.contains(e.target)) return;
      if (e.key === " " && onMap) toggle();
      else if (e.key === "PageDown") next.click();
      else if (e.key === "PageUp") prev.click();
      else return;
      e.preventDefault();
    }, { signal: this.life.signal });          // (the shadow root outlives a stop, so this listener must not)
    const ui = {
      show() { bar.hidden = !getPlayer(); },
      /** Called each frame: cheap unless the state or the shot changed. */
      update() {
        const p = getPlayer();
        if (!p) return;
        const state = `${p.mode} ${on()}`;
        if (state !== shown) {
          shown = state;
          play.textContent = on() ? "Pause" : "Play";
          resume.hidden = p.mode === "story";
        }
        const i = p.story.indexAt(p.time);
        if (i !== shot) { shot = i; caption.textContent = p.story.shots[i]?.caption ?? ""; }
      },
    };
    return ui;
  }

  showCredits(items, moment = null) {
    this.credits.hidden = false;
    this.credits.querySelector(".line").textContent = creditLine(items);
    const list = this.credits.querySelector("ul"), details = this.credits.querySelector("details");
    const drawn = momentLine(moment);          // (the moment the bake drew its dated layers at, first in the list)
    if (drawn) list.appendChild(document.createElement("li")).textContent = drawn;
    for (const i of items) {
      const li = list.appendChild(document.createElement("li"));
      const link = (href, textContent) => Object.assign(document.createElement("a"), { href, rel: "noopener noreferrer", target: "_blank", textContent });
      li.append(i.text);
      if (i.licence) li.append(" (", i.licenceHref ? link(i.licenceHref, i.licence) : i.licence, ")");
      if (i.href) li.append(link(i.href, " " + i.href));
    }
    details.addEventListener("toggle", () => { list.style.maxHeight = `${Math.max(80, this.clientHeight - 80)}px`; });   // (a long list scrolls inside the element, not inside the credit bar)
    details.addEventListener("keydown", (e) => { if (e.key === "Escape" && details.open) { details.open = false; details.querySelector("summary").focus(); } });
  }
}

customElements.define("map-viewer", MapViewer);
