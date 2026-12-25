// What the map-viewer element decides, kept apart from the page so Node can test it: where a package's files are (and
// that none is outside its folder), the manifest read with a sentence for each way it can fail, the credit list with safe
// links, whether the browser can draw, and the hand's limits from the manifest.
import { Easing } from "./Easing.js";
import { inflateGzip } from "./Inflate.js";
import { MapFrame } from "./MapFrame.js";
import { MapZoom } from "./MapZoom.js";
import { readManifest, VERSION } from "./Manifest.js";

const r = Math.PI / 180;

/** The package's folder as an address ending in "/", from the element's `src` against the page's address; null if there is none. */
export function packageUrl(src, base) {
  if (!src) return null;
  const u = new URL(src, base);
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  u.search = u.hash = "";
  return u;
}

/** A file the manifest names, as an address inside the package's folder; null if it points anywhere else. */
export function within(folder, file) {
  const u = new URL(file, folder);
  return u.origin === folder.origin && u.href.startsWith(folder.href) ? u : null;
}

/** A credit's link if it is a web address (http or https), else null: nothing else (javascript:, data:) is ever made a link. */
export function safeHref(url) {
  try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.href : null; } catch { return null; }
}

/**
 * What a wheel turn over the map does (B283, Google Maps' "cooperative"): where the map is in a page (one that can scroll, or a
 * frame), it zooms only with Ctrl (a trackpad's pinch too) or Command, and otherwise the page scrolls. A map that is the whole
 * page zooms.
 */
export const gesture = (inPage, ctrl, meta) => (!inPage || ctrl || meta ? "zoom" : "scroll");

/** Whether an element in this window is in a page: inside a frame, or in a document taller than the window. */
export const inPage = (win = window) => win !== win.top || win.document.documentElement.scrollHeight > win.document.documentElement.clientHeight;

/** The line over the map when a turn of the wheel, or one finger's drag, went to the page instead. */
export const gestureHint = (touch, platform) =>
  touch ? "Use two fingers to move the map" : `Use ${/Mac/.test(platform) ? "⌘" : "Ctrl"} + scroll to zoom the map`;

/** The credits as the element shows them: text, licence or null, link or null; and the licence's own link where the package has one. */
export const creditItems = (credits) => credits.map((c) => ({ text: c.text, licence: c.licence ?? null, href: safeHref(c.url),
  ...(c.licenceUrl === undefined ? {} : { licenceHref: safeHref(c.licenceUrl) }) }));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The manifest's `moment` (ISO 8601, UTC: the date and time the bake drew the map's layers at) as the sentence shown with the
 * credits: "Drawn at 8 Dec 2026, 06:00 UTC" (the time left out of a day alone); null with none, or one it cannot read.
 */
export function momentLine(moment) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(moment ?? "");
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
  return `Shows ${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}${m[4] ? `, ${m[4]}:${m[5]} UTC` : ""}`;
}

/** The one line that is always on screen. */
export const creditLine = (items) => items.map((i) => i.text).join(" · ");

/**
 * The story's clock, in seconds, that the markers and routes are judged by: the player's when the map has shots to play, else the
 * manifest's `time` (the second of the video the bake drew, as the app shows its marks then; 0 when it says none).
 */
export const storyClock = (player, m) => player?.time ?? m.time ?? 0;

/** Whether this browser will be asked to draw: it has WebGPU or WebGL 2, and the embedder has not asked for the still picture (the `no-webgpu` attribute). */
export const canDraw = (win, switchedOff) => !switchedOff && !!(win.navigator?.gpu || win.WebGL2RenderingContext);

/** Whether the visitor's main pointer is a finger: a phone or a tablet, which has less memory for the map. */
export const onTouch = () => matchMedia("(pointer: coarse)").matches;

export const NO_GPU = "This browser can’t show the moving map, so this is a still picture. Try a newer browser.";
export const NO_TILES = "This map’s pictures couldn’t be loaded. Check that the whole folder was uploaded, including tiles.pmtiles.";

/**
 * The package's manifest and the addresses of its files: { ok: true, manifest, urls: { tiles, poster, caps } }, or
 * { ok: false, message } with one sentence a visitor can read. `get` is fetch.
 */
export async function loadManifest(get, folder) {
  const no = (message) => ({ ok: false, message });
  let res;
  try { res = await get(new URL("viewer.json", folder)); } catch { return no("This map couldn’t be loaded. Check your internet connection, then reload the page."); }
  if (!res.ok) return no(`This map couldn’t be loaded. The file viewer.json wasn’t found (error ${res.status}).`);
  let bytes, json;
  try { bytes = await readBody(res, MAX_MANIFEST); } catch (e) {
    if (e instanceof TooBig) return no(`This map can’t be shown. The file viewer.json is larger than ${MAX_MANIFEST / 2 ** 20} MB.`);
    return no("This map couldn’t be loaded. Check your internet connection, then reload the page.");
  }
  try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { return no("This map can’t be shown. The file viewer.json is damaged."); }
  const read = readManifest(json);
  if (!read.ok) {
    if (json?.version > VERSION) return no(read.errors[0]);
    const more = read.errors.length > 1 ? ` (and ${read.errors.length - 1} more)` : "";
    return no(`This map can’t be shown. The file viewer.json has a fault. ${read.errors[0]}${more}`);
  }
  const m = read.manifest, urls = {};
  for (const [k, field, file] of [["tiles", "tiles.file", m.tiles.file], ["poster", "poster", m.poster], ["caps", "caps", m.caps]]) {
    if (file === null) { urls[k] = null; continue; }
    urls[k] = within(folder, file);
    if (!urls[k]) return no(`This map can’t be shown. ${field} names a file outside the map’s folder.`);
  }
  return { ok: true, manifest: m, urls };
}

/**
 * The view a map with no shots opens on: the largest zoom at which the whole area is inside a w by h view (checked along its
 * edges, in the manifest's projection; on the globe a place on the far side counts where it projects, so a whole-world area opens on the whole globe), held between the nearest and deepest `limits`. Centred on the area's middle.
 * Step A5: when a manifest has shots, the first shot's start decides the opening view instead.
 */
export function startView(m, w, h, flat, limits) {
  const a = m.area, lon = 0.5 * (a.w + a.e) * r, lat = 0.5 * (a.s + a.n) * r, side = Math.min(w, h);
  const edge = [];
  for (let i = 0; i <= 8; i++) {
    const [x, y] = [a.w + ((a.e - a.w) * i) / 8, a.s + ((a.n - a.s) * i) / 8];
    edge.push([x, a.s], [x, a.n], [a.w, y], [a.e, y]);
  }
  const fits = (s) => {
    const f = new MapFrame(lon, lat, s, w, h, flat);
    return edge.every(([x, y]) => { const p = f.project(x * r, y * r); return Math.abs(p.x) <= 0.5 * w && Math.abs(p.y) <= 0.5 * h; });
  };
  const deepest = Math.max(limits.deepest / side, limits.minS);
  let [lo, hi] = [limits.minS, deepest];
  if (!fits(hi)) for (let i = 0; i < 40; i++) { const mid = Math.sqrt(lo * hi); if (fits(mid)) lo = mid; else hi = mid; }
  else lo = hi;
  return { lon, lat, s: lo };
}

/**
 * The hand's limits from the manifest at a view of w by h points: the area is the bounds, `zoom` the nearest and deepest
 * (the readout's levels, taken at the area's middle latitude). Worked out again when the view's size changes.
 */
export function limitsFor(m, w, h, flat) {
  const lat = 0.5 * (m.area.s + m.area.n) * r, a = m.area;
  return {
    minS: Math.max(MapZoom.s(m.zoom.min, lat, w, h, flat), flat ? flat.sMin(w, h) : 0),
    deepest: MapZoom.s(m.zoom.max, lat, w, h, flat) * Math.min(w, h),
    bounds: { west: a.w * r, east: a.e * r, south: a.s * r, north: a.n * r },
    soft: 0.02,
  };
}

/** The most `viewer.json` may be: 8 MiB. The sample's is 2 KB, and one with 73 credits, a hundred markers and ten routes of a thousand points is under 1 MB. */
export const MAX_MANIFEST = 8 * 2 ** 20;
/** The most a host that ignores `Range` may send in answer to one: 256 MiB, nearly five times the largest baked file on record (54 MB). */
export const MAX_WHOLE_FILE = 256 * 2 ** 20;

/** An answer longer than the most it may be. */
export class TooBig extends Error {}

/** The bytes a reader gives, refused past `max` (`what` starts the sentence: "a gzip that"). */
async function collect(reader, max, what) {
  const parts = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > max) { reader.cancel().catch(() => {}); throw new TooBig(`${what} grows past ${max} bytes`); }
    parts.push(part.value);
  }
  const out = new Uint8Array(size);
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
}

/** A response's body as bytes, refused past `max`: by its stated length first, then by what arrives (a host can state one thing and send another). */
export async function readBody(res, max) {
  if (Number(res.headers.get("content-length")) > max) { res.body?.cancel().catch(() => {}); throw new TooBig(`an answer longer than ${max} bytes`); }
  return collect(res.body.getReader(), max, "an answer that");
}

/** A file's bytes [offset, offset + length) by a range request; an answer longer than the range asked for is refused. `signal` ends the request. */
export const rangeReader = (url, signal, get = fetch) => {
  let whole = null;                                              // (a server without ranges sends it all: kept, and read from after that)
  return async (offset, length) => {
    if (whole) return whole.subarray(offset, offset + length);
    const res = await get(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    if (res.status === 206) return readBody(res, length);
    whole = await readBody(res, MAX_WHOLE_FILE);
    return whole.subarray(offset, offset + length);
  };
};

/** The bytes of a gzip, refused past `max` (the largest real directory or tile is far under it: a few hundred bytes of gzip can be gigabytes). */
export async function gunzip(b, max = 64 * 2 ** 20) {
  if (!globalThis.DecompressionStream) return inflateGzip(b, max, () => { throw new TooBig(`a gzip that grows past ${max} bytes`); });
  return collect(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip")).getReader(), max, "a gzip that");
}

/** Everything a started element holds, put down together: `add(fn)`, then `end()` runs each (the last added first), once, and ends `signal` (every fetch is given it). */
export class Lifetime {
  constructor() { this.over = false; this.undo = []; this.abort = new AbortController(); }
  get signal() { return this.abort.signal; }
  /** Runs `fn` when the lifetime ends (at once if it already has). */
  add(fn) { if (this.over) fn(); else this.undo.push(fn); }
  end() {
    if (this.over) return;
    this.over = true;
    this.abort.abort();
    while (this.undo.length) { try { this.undo.pop()(); } catch (e) { console.warn(e); } }
  }
}

/** Calls `onLost` when a renderer's GPU is lost, taken away or fails; not when it was destroyed on purpose (the element's own teardown). */
export function watchLost(renderer, onLost) {
  renderer.lost.then((info) => { if (info?.reason !== "destroyed") onLost(info); });
}

/**
 * The manifest's shots as the story flies them (Story.js, with the app's CameraPath and Easing): degrees to radians, and a
 * view's `zoom` (the Zoom readout's level) to the camera's s at a view of w by h, as the limits are. A level is the same
 * apparent scale at any height, so it is exact at the size a shot was made for and keeps its scale at another. An easing
 * with a field left out takes the app's standard one for it. The caption goes along.
 */
export function storyShots(m, w, h, flat) {
  const view = (v) => ({ lon: v.lon * r, lat: v.lat * r, s: MapZoom.s(v.zoom, v.lat * r, w, h, flat) });
  const std = Easing.standard();
  return m.shots.map((s) => ({
    start: s.start, end: s.end, from: view(s.from), to: view(s.to), caption: s.caption ?? "",
    easing: s.easing ? new Easing(s.easing.shape ?? std.shape, s.easing.mode ?? std.mode) : std,
  }));
}
