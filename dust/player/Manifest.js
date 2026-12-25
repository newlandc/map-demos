// The reader for viewer.json, the package's manifest. Its rules are web/schema/viewer.schema.json's, written by hand (the
// project carries no JSON Schema library); web/test/manifest.test.js holds the two to the same fields. Step A4's reader:
// the element, poster and credits are not here.

/** The newest manifest version this player understands. */
export const VERSION = 1;

const num = (min, max) => ({ type: "number", min, max });
const str = { type: "string", min: 1 };
const url = { type: "string", pattern: /^https?:\/\//, hint: "a web address starting with http:// or https://" };
const colour = { type: "colour" };
const obj = (props, req = []) => ({ type: "object", props, req });
const easing = obj({ shape: num(0, 3), mode: { type: "enum", of: ["in", "out", "inout"] } });
const transition = obj({ length: num(0, Infinity), easing, kind: { type: "enum", of: ["fade", "pop"] } }, ["length"]);
const any = { type: "number" };
const share = num(0, 1);
const track = obj({
  start: any, end: any, intro: transition, outro: transition,
  events: {
    type: "array",
    items: obj({
      start: any, end: any, from: share, to: share, parts: { type: "array", items: { type: "enum", of: ["fill", "casing"] } }, easing,
      window: { type: "array", min: 2, max: 2, items: share },
    }, ["start", "end", "from", "to", "parts"]),
  },
}, ["start", "end"]);
const view = obj({ lon: num(-180, 180), lat: num(-90, 90), zoom: num(-5, 30) }, ["lon", "lat", "zoom"]);

/** The manifest's fields. `req` is each object's required list (the test holds it to the schema's). */
export const SPEC = obj({
  version: { type: "integer", min: 1 },
  generator: { type: "string" },
  title: str,
  description: { type: "string" },
  language: { type: "string", min: 2 },
  moment: { type: "string", min: 4 },
  date: str,
  time: num(0, Infinity),
  projection: { type: "enum", of: ["globe", "platecarree", "eqearth", "robinson", "webmercator", "polar_north", "polar_south"] },
  centralMeridian: num(-180, 180),
  look: obj({ space: colour, ocean: colour, paper: colour, glow: colour }, ["space", "ocean", "paper"]),
  area: obj({ w: num(-180, 180), s: num(-90, 90), e: num(-180, 180), n: num(-90, 90) }, ["w", "s", "e", "n"]),
  tiles: obj({
    file: str, format: { type: "enum", of: ["png", "jpeg", "webp", "avif"] }, tileSize: { type: "enum", of: [256, 512, 1024] }, scale: { type: "enum", of: [1, 2] },
    minZoom: { type: "integer", min: 0, max: 24 }, maxZoom: { type: "integer", min: 0, max: 24 },
  }, ["file", "format", "tileSize", "minZoom", "maxZoom"]),
  caps: str,
  poster: str,
  zoom: obj({ min: num(-5, 30), max: num(-5, 30) }, ["min", "max"]),
  interactive: { type: "boolean" },
  shots: {
    type: "array",
    items: obj({
      start: num(0, Infinity), end: num(0, Infinity), from: view, to: view,
      easing: obj({ shape: num(0, 3), mode: { type: "enum", of: ["in", "out", "inout"] } }),
      caption: { type: "string" },
    }, ["start", "end", "from", "to"]),
  },
  markers: {
    type: "array",
    items: obj({
      id: str, lon: num(-180, 180), lat: num(-90, 90), label: str, shape: { type: "string" }, colour, link: url, track,
    }, ["id", "lon", "lat", "label"]),
  },
  routes: {
    type: "array",
    items: obj({
      id: str, label: { type: "string" }, colour, width: { type: "number", above: 0 },
      points: { type: "array", min: 2, items: { type: "array", min: 2, max: 2, items: num(-Infinity, Infinity) } }, track,
    }, ["id", "points"]),
  },
  credits: { type: "array", min: 1, items: obj({ text: str, licence: { type: "string" }, licenceUrl: url, url }, ["text"]) },
  creditsFile: str,
  content: str,
}, ["version", "title", "projection", "look", "area", "tiles", "poster", "zoom", "credits", "content"]);

const say = (v) => (typeof v === "string" ? `"${v}"` : JSON.stringify(v) ?? String(v));
const range = (n) => (Number.isFinite(n.min) && Number.isFinite(n.max) ? ` from ${n.min} to ${n.max}` : Number.isFinite(n.min) ? ` of at least ${n.min}` : "");

/** What is wrong with `v` against node `n`, appended to `errs` as sentences naming the field at `path`. */
function check(n, v, path, errs) {
  const bad = (expected) => errs.push(`${path}: expected ${expected}, got ${say(v)}`);
  switch (n.type) {
    case "object":
      if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("an object");
      for (const k of n.req) if (v[k] === undefined) errs.push(`${path ? path + "." : ""}${k}: missing, and it is required`);
      for (const [k, sub] of Object.entries(n.props)) if (v[k] !== undefined) check(sub, v[k], path ? `${path}.${k}` : k, errs);
      return;
    case "array":
      if (!Array.isArray(v)) return bad("a list");
      if (v.length < (n.min ?? 0)) return bad(`a list of at least ${n.min}`);
      if (n.max !== undefined && v.length > n.max) return bad(`a list of at most ${n.max}`);
      return v.forEach((x, i) => check(n.items, x, `${path}[${i}]`, errs));
    case "colour":
      return v?.length === 3 && v.every((c) => typeof c === "number" && c >= 0 && c <= 1) ? undefined : bad("three numbers from 0 to 1 (red, green, blue)");
    case "enum": return n.of.includes(v) ? undefined : bad(`one of ${n.of.map(say).join(", ")}`);
    case "boolean": return typeof v === "boolean" ? undefined : bad("true or false");
    case "string":
      if (typeof v !== "string") return bad("text");
      if (v.length < (n.min ?? 0)) return bad("text that is not empty");
      return n.pattern && !n.pattern.test(v) ? bad(n.hint) : undefined;
    default: { // number or integer
      const what = `a ${n.type === "integer" ? "whole " : ""}number${n.above !== undefined ? ` above ${n.above}` : range(n)}`;
      if (typeof v !== "number" || !Number.isFinite(v) || (n.type === "integer" && !Number.isInteger(v))) return bad(what);
      if (v < (n.min ?? -Infinity) || v > (n.max ?? Infinity) || v <= (n.above ?? -Infinity)) bad(what);
    }
  }
}

/** What the schema cannot say: one field against another. Only runs on a manifest whose fields are each fine. */
function relations(m, errs) {
  const less = (a, b, what) => { if (!(a < b)) errs.push(what); };
  const atMost = (a, b, what) => { if (!(a <= b)) errs.push(what); };
  const { area: a, tiles: t, zoom: z } = m;
  less(a.w, a.e, `area: the west edge (${a.w}) must be less than the east edge (${a.e})`);
  less(a.s, a.n, `area: the south edge (${a.s}) must be less than the north edge (${a.n})`);
  atMost(t.minZoom, t.maxZoom, `tiles: minZoom (${t.minZoom}) must be at most maxZoom (${t.maxZoom})`);
  atMost(z.min, z.max, `zoom: min (${z.min}) must be at most max (${z.max})`);
  for (const [i, s] of (m.shots ?? []).entries()) less(s.start, s.end, `shots[${i}]: start (${s.start}) must be before end (${s.end})`);
  const shots = [...(m.shots ?? [])].sort((p, q) => p.start - q.start);
  shots.slice(1).forEach((s, i) => atMost(shots[i].end, s.start, `shots: the move starting at ${shots[i].start} seconds overlaps the next`));
  for (const k of ["markers", "routes"]) {
    const ids = (m[k] ?? []).map((x) => x.id);
    ids.forEach((id, i) => { if (ids.indexOf(id) !== i) errs.push(`${k}[${i}].id: "${id}" is used twice`); });
    (m[k] ?? []).forEach((x, i) => {
      if (!x.track) return;
      atMost(x.track.start, x.track.end, `${k}[${i}].track: start (${x.track.start}) must be at most end (${x.track.end})`);
      const ev = x.track.events ?? [];
      ev.forEach((e, j) => {
        less(e.start, e.end, `${k}[${i}].track.events[${j}]: start (${e.start}) must be before end (${e.end})`);
        if (j && !(ev[j - 1].end <= e.start)) errs.push(`${k}[${i}].track.events[${j}]: overlaps the event before it`);
      });
    });
  }
}

/**
 * Reads a parsed viewer.json. Returns { ok: true, manifest } (the same fields, with what was left out filled in: no shots,
 * markers or routes as empty lists, interactive true, optional text as null) or { ok: false, errors } with a plain-words
 * sentence for each thing wrong (which field, what was expected). A manifest newer than this player's version gets one
 * sentence a visitor can read, and nothing else is checked: its fields may mean other things.
 */
export function readManifest(json) {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return { ok: false, errors: ["The file isn’t a map."] };
  if (Number.isInteger(json.version) && json.version > VERSION) {
    return { ok: false, errors: [`This map needs a newer player (format ${json.version}, not ${VERSION}). Ask the map’s owner to export the web map again.`] };
  }
  const errors = [];
  check(SPEC, json, "", errors);
  if (!errors.length) relations(json, errors);
  if (errors.length) return { ok: false, errors };
  const m = JSON.parse(JSON.stringify(json));
  return {
    ok: true,
    manifest: {
      ...m, tiles: { ...m.tiles, scale: m.tiles.scale ?? 1 }, interactive: m.interactive ?? true, shots: m.shots ?? [], markers: m.markers ?? [], routes: m.routes ?? [],
      caps: m.caps ?? null, creditsFile: m.creditsFile ?? null, description: m.description ?? null, language: m.language ?? null,
      moment: m.moment ?? null, date: m.date ?? null, time: m.time ?? 0, centralMeridian: m.centralMeridian ?? 0,
    },
  };
}
