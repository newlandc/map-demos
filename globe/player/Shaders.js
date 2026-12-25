/** Robinson's X table, one row for each 5 degrees (ShadersGL.js reads it too). */
export const ROBINSON_X = `
  vec4f(1.0, 2.2199e-17, -7.15515e-05, 3.1103e-06), vec4f(0.9986, -0.000482243, -2.4897e-05, -1.3309e-06),
  vec4f(0.9954, -0.00083103, -4.48605e-05, -9.86701e-07), vec4f(0.99, -0.00135364, -5.9661e-05, 3.6777e-06),
  vec4f(0.9822, -0.00167442, -4.49547e-06, -5.72411e-06), vec4f(0.973, -0.00214868, -9.03571e-05, 1.8736e-08),
  vec4f(0.96, -0.00305085, -9.00761e-05, 1.64917e-06), vec4f(0.9427, -0.00382792, -6.53386e-05, -2.6154e-06),
  vec4f(0.9216, -0.00467746, -0.00010457, 4.81243e-06), vec4f(0.8962, -0.00536223, -3.23831e-05, -5.43432e-06),
  vec4f(0.8679, -0.00609363, -0.000113898, 3.32484e-06), vec4f(0.835, -0.00698325, -6.40253e-05, 9.34959e-07),
  vec4f(0.7986, -0.00755338, -5.00009e-05, 9.35324e-07), vec4f(0.7597, -0.00798324, -3.5971e-05, -2.27626e-06),
  vec4f(0.7186, -0.00851367, -7.01149e-05, -8.6303e-06), vec4f(0.6732, -0.00986209, -0.000199569, 1.91974e-05),
  vec4f(0.6213, -0.010418, 8.83923e-05, 6.24051e-06), vec4f(0.5722, -0.00906601, 0.000182, 6.24051e-06),
  vec4f(0.5322, -0.00677797, 0.000275608, 6.24051e-06)`;

/** Robinson's Y table, one row for each 5 degrees (ShadersGL.js reads it too). */
export const ROBINSON_Y = `
  vec4f(-5.20417e-18, 0.0124, 1.21431e-18, -8.45284e-11), vec4f(0.062, 0.0124, -1.26793e-09, 4.22642e-10),
  vec4f(0.124, 0.0124, 5.07171e-09, -1.60604e-09), vec4f(0.186, 0.0123999, -1.90189e-08, 6.00152e-09),
  vec4f(0.248, 0.0124002, 7.10039e-08, -2.24e-08), vec4f(0.31, 0.0123992, -2.64997e-07, 8.35986e-08),
  vec4f(0.372, 0.0124029, 9.88983e-07, -3.11994e-07), vec4f(0.434, 0.0123893, -3.69093e-06, -4.35621e-07),
  vec4f(0.4958, 0.0123198, -1.02252e-05, -3.45523e-07), vec4f(0.5571, 0.0121916, -1.54081e-05, -5.82288e-07),
  vec4f(0.6176, 0.0119938, -2.41424e-05, -5.25327e-07), vec4f(0.6769, 0.011713, -3.20223e-05, -5.16405e-07),
  vec4f(0.7346, 0.0113541, -3.97684e-05, -6.09052e-07), vec4f(0.7903, 0.0109107, -4.89042e-05, -1.04739e-06),
  vec4f(0.8435, 0.0103431, -6.4615e-05, -1.40374e-09), vec4f(0.8936, 0.00969686, -6.4636e-05, -8.547e-06),
  vec4f(0.9394, 0.00840947, -0.000192841, -4.2106e-06), vec4f(0.9761, 0.00616527, -0.000256, -4.2106e-06),
  vec4f(1.0, 0.00328947, -0.000319159, -4.2106e-06)`;

// The tile pass in WGSL, ported from the app's Metal: mac/Sources/GeoShared/include/Projection.h (pj_globe, the flat maps'
// relative forms pj_rel, pj_tile), mac/Sources/Render/Shaders/Map.metal (clip_of, map_dither, globe_shaded,
// background_fragment, outline_vertex) and Tiles.metal (tile_vertex, tile_colour, tile_mark_fragment). The names are the
// Metal's, so the two read side by side. Proved in a browser, not by Node.
// What differs: WGSL has no stencil export, so the determinism fix's owner class is the tile's depth (the mark pass keeps
// the greatest, the colour pass draws where it is equal); the uniforms are one struct (MapFrame.js packs it); the
// imagery's own look (brightness, contrast, saturation, tint, nodata, opacity, Keep water) is left out, as at its defaults
// it changes nothing; the background has no stars and the glow's one fall (a look's).
export const SHADERS = /* wgsl */ `
struct U {
  res: vec2f, centre: vec2f,
  S: f32, t: f32, shade: f32, projection: i32,
  c0: f32, s0: f32, dlat: f32, polarK: f32,
  vc: vec4f, pa: vec4f, rb: vec4f, rv: vec4f, rj: vec4f,
  space: vec4f,   // rgb, and the glow's opacity at the limb
  ocean: vec4f, glow: vec4f, paper: vec4f,
  outline: vec4f, // the loading outlines' colour and strength
}

struct Tile {
  off: vec2f, lon: vec2f,
  tex: vec4f, fallTex: vec4f,
  fall: vec4u,
  slot: u32, fallKind: u32, fade: f32, win: f32,
  outline: f32, owner: u32,
  rows: array<vec4f, 5>,
}

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> tiles: array<Tile>;
@group(0) @binding(2) var pages: texture_2d_array<f32>;
@group(0) @binding(3) var caps: texture_2d_array<f32>;
@group(0) @binding(4) var tileSampler: sampler;
@group(0) @binding(5) var capSampler: sampler;

// ---- Projection.h

const PJ_PI = 3.14159265358979323846;
const PJ_TWO_PI = 6.28318530717958647692;
const PJ_SIN_PHI_MAX = 0.9962720762207499;

struct PJPoint { x: f32, y: f32, g: f32, cc: f32, lp: f32 }

fn pj_sin(x: f32) -> f32 {
  if (abs(x) > 0.25) { return sin(x); }
  let x2 = x * x;
  return x * (1.0 - x2 / 6.0 * (1.0 - x2 / 20.0 * (1.0 - x2 / 42.0 * (1.0 - x2 / 72.0))));
}

fn pj_atanh(z0: f32) -> f32 {
  let z = clamp(z0, -PJ_SIN_PHI_MAX, PJ_SIN_PHI_MAX);
  if (abs(z) > 0.125) { return 0.5 * log((1.0 + z) / (1.0 - z)); }
  let z2 = z * z;
  return z * (1.0 + z2 * (1.0 / 3.0 + z2 * (0.2 + z2 * (1.0 / 7.0 + z2 * (1.0 / 9.0 + z2 / 11.0)))));
}

fn pj_globe(dlon: f32, dlat: f32, c0: f32, s0: f32, t: f32) -> PJPoint {
  let sdp = pj_sin(dlat);
  let sh = pj_sin(0.5 * dlat);
  let cdp = 1.0 - 2.0 * sh * sh;
  let cp = c0 * cdp - s0 * sdp;
  let sl = pj_sin(0.5 * dlon);
  let h = 2.0 * sl * sl;
  let y = cp * pj_sin(dlon);
  let xr = cdp - c0 * cp * h;
  let zr = sdp + s0 * cp * h;
  var p: PJPoint;
  p.lp = atan2(y, xr);
  p.cc = xr;
  p.g = (1.0 - t) * xr + t;
  p.x = (1.0 - t) * y + t * p.lp;
  p.y = (1.0 - t) * zr + t * pj_atanh(zr);
  return p;
}

const EQ_A1 = 1.340264;
const EQ_A2 = -0.081106;
const EQ_A3 = 0.000893;
const EQ_A4 = 0.003796;
const EQ_M = 0.8660254037844386;

fn pj_atan(y: f32, x: f32) -> f32 {
  if (x <= 0.0 || abs(y) > 0.125 * x) { return atan2(y, x); }
  let w = y / x;
  let w2 = w * w;
  return w * (1.0 - w2 * (1.0 / 3.0 - w2 * (0.2 - w2 * (1.0 / 7.0 - w2 / 9.0))));
}

// the changes in y, in D and in cos(theta) from the view centre's theta (u.pa.x) to theta + dt
fn pj_eq_step(dt: f32) -> vec3f {
  let h = 0.5 * dt;
  let m = u.pa.x + h;
  let m2 = m * m; let h2 = h * h; let m4 = m2 * m2; let h4 = h2 * h2;
  let ddy = EQ_A1 + EQ_A2 * (3.0 * m2 + h2) + EQ_A3 * (7.0 * m4 * m2 + 35.0 * m4 * h2 + 21.0 * m2 * h4 + h4 * h2)
          + EQ_A4 * (9.0 * m4 * m4 + 84.0 * m4 * m2 * h2 + 126.0 * m4 * h4 + 36.0 * m2 * h4 * h2 + h4 * h4);
  let ddd = 6.0 * EQ_A2 * m + 7.0 * EQ_A3 * m * (6.0 * m4 + 20.0 * m2 * h2 + 6.0 * h4)
          + 9.0 * EQ_A4 * m * (8.0 * m4 * m2 + 56.0 * m4 * h2 + 56.0 * m2 * h4 + 8.0 * h4 * h2);
  let s = pj_sin(0.5 * h);
  let sm = EQ_M * u.vc.y * (1.0 - 2.0 * s * s) + u.pa.y * pj_sin(h);
  return vec3f(dt * ddy, dt * ddd, -2.0 * sm * pj_sin(h));
}

fn pj_rel_eqearth(dx: f32, dy: f32) -> vec2f {
  let h = 0.5 * dy;
  let s = pj_sin(0.5 * h);
  let cm = u.vc.z * (1.0 - 2.0 * s * s) - u.vc.y * pj_sin(h);
  let da = 2.0 * EQ_M * cm * pj_sin(h);
  let a0 = EQ_M * u.vc.y;
  let c0 = u.pa.y;
  let a1 = a0 + da;
  let c1 = sqrt(select(0.0, 1.0 - a1 * a1, a1 * a1 < 1.0));
  let dt = pj_atan(da * (c0 + a0 * (a1 + a0) / (c0 + c1)), c0 * c1 + a0 * a1);
  let st = pj_eq_step(dt);
  let d0 = u.pa.z;
  let df = (d0 * st.z - u.pa.y * st.y) / (d0 * (d0 + st.y));
  return vec2f((dx * (u.pa.w + df) + u.vc.x * df) / EQ_M, st.x);
}

const RB_FXC = 0.8487;
const RB_FYC = 1.3523;
const RB_R2D = 57.295779513082321;
var<private> RB_X: array<vec4f, 19> = array<vec4f, 19>(${ROBINSON_X});
var<private> RB_Y: array<vec4f, 19> = array<vec4f, 19>(${ROBINSON_Y});

fn pj_rb_row(table: i32, i: i32) -> vec4f { if (table != 0) { return RB_Y[i]; } return RB_X[i]; }

fn pj_rb_v(table: i32, i: i32, t: f32) -> f32 {
  let c = pj_rb_row(table, i);
  return c.x + t * (c.y + t * (c.z + t * c.w));
}

// rb_v(row, t + e) - rb_v(row, t)
fn pj_rb_dd(table: i32, i: i32, t: f32, e: f32) -> f32 {
  let c = pj_rb_row(table, i);
  return e * (c.y + c.z * (2.0 * t + e) + c.w * (3.0 * t * t + e * (3.0 * t + e)));
}

// the changes in X and Y from the view centre to |lat| = u0 + du (degrees)
fn pj_rb_dv(du: f32) -> vec2f {
  let i0 = i32(u.rb.z);
  if ((du < u.rv.z || i0 == 17) && du >= u.rv.w) {
    return vec2f(pj_rb_dd(0, i0, u.rb.y, du), pj_rb_dd(1, i0, u.rb.y, du));
  }
  if (du >= u.rv.z && du < u.rv.z + 5.0) {
    let e = du - u.rv.z;
    return vec2f(u.rj.x + pj_rb_dd(0, i0 + 1, 0.0, e), u.rj.y + pj_rb_dd(1, i0 + 1, 0.0, e));
  }
  if (i0 > 0 && du < u.rv.w && du >= u.rv.w - 5.0) {
    let e = du - u.rv.w;
    return vec2f(u.rj.z + pj_rb_dd(0, i0 - 1, 5.0, e), u.rj.w + pj_rb_dd(1, i0 - 1, 5.0, e));
  }
  let u1 = max(u.rb.x + du, 0.0);
  let i1 = min(i32(u1 / 5.0), 17);
  let t1 = u1 - 5.0 * f32(i1);
  return vec2f(pj_rb_v(0, i1, t1) - u.rv.x, pj_rb_v(1, i1, t1) - u.rv.y);
}

// from the view centre to lat0 + dl (radians): the change in X, and in y / FYC
fn pj_rb_step(dl: f32) -> vec2f {
  let s0 = u.rb.w;
  let flip = (u.vc.w + dl) * s0 < 0.0;
  let du = select(s0 * dl, -s0 * (2.0 * u.vc.w + dl), flip) * RB_R2D;
  let d = pj_rb_dv(du);
  return vec2f(d.x, select(s0 * d.y, -s0 * (2.0 * u.rv.y + d.y), flip));
}

fn pj_rel_robinson(dx: f32, dy: f32) -> vec2f {
  let st = pj_rb_step(dy);
  return vec2f(RB_FXC * (dx * (u.rv.x + st.x) + u.vc.x * st.x), RB_FYC * st.y);
}

const WM_LIM = 1.4844222297453324;

fn pj_wm_atanh(w: f32) -> f32 {
  if (abs(w) > 0.25) { return 0.5 * log((1.0 + w) / (1.0 - w)); }
  let w2 = w * w;
  return w * (1.0 + w2 * (1.0 / 3.0 + w2 * (0.2 + w2 * (1.0 / 7.0 + w2 * (1.0 / 9.0 + w2 * (1.0 / 11.0 + w2 / 13.0))))));
}

fn pj_rel_webmercator(dx: f32, dy0: f32) -> vec2f {
  var dy = dy0;
  if (u.vc.w + dy > WM_LIM) { dy = WM_LIM - u.vc.w; } else if (u.vc.w + dy < -WM_LIM) { dy = -WM_LIM - u.vc.w; }
  let h = 0.5 * dy;
  let s = pj_sin(0.5 * h);
  let ds = 2.0 * (u.vc.z * (1.0 - 2.0 * s * s) - u.vc.y * pj_sin(h)) * pj_sin(h);
  let w = ds / (u.vc.z * u.vc.z - u.vc.y * ds);
  if (abs(w) > 0.25) { return vec2f(dx, log(tan(0.25 * PJ_PI + 0.5 * (u.vc.w + dy))) - u.pa.x); }
  return vec2f(dx, pj_wm_atanh(w));
}

const PL_FAR = -1.0471975511965976;

fn pj_rel_polar(dx: f32, dy0: f32, sign: f32) -> vec2f {
  var dy = dy0;
  if (sign * (u.vc.w + dy) < PL_FAR) { dy = sign * PL_FAR - u.vc.w; }
  let da = -0.5 * sign * dy;
  let sa = pj_sin(da);
  let s2 = pj_sin(0.5 * da);
  let ca1 = u.pa.w * (1.0 - 2.0 * s2 * s2) - u.pa.z * sa;
  let rho0 = u.polarK * u.pa.z / u.pa.w;
  let drho = u.polarK * sa / (u.pa.w * ca1);
  let h = 0.5 * dx;
  let sh = pj_sin(h);
  let sq = pj_sin(0.5 * h);
  let ch = 1.0 - 2.0 * sq * sq;
  let cm = u.pa.y * ch - u.pa.x * sh;
  let sm = u.pa.x * ch + u.pa.y * sh;
  let dsin = 2.0 * cm * sh;
  let dcos = -2.0 * sm * sh;
  return vec2f(rho0 * dsin + drho * (u.pa.x + dsin), -sign * (rho0 * dcos + drho * (u.pa.y + dcos)));
}

fn pj_rel(projection: i32, dx: f32, dy: f32) -> vec2f {
  switch (projection) {
    case 2: { return pj_rel_eqearth(dx, dy); }
    case 3: { return pj_rel_robinson(dx, dy); }
    case 4: { return pj_rel_webmercator(dx, dy); }
    case 5: { return pj_rel_polar(dx, dy, 1.0); }
    case 6: { return pj_rel_polar(dx, dy, -1.0); }
    default: { return vec2f(dx, dy); }
  }
}

// a point of a tile from offsets (dx, dy) from the view centre; win: on a world map, the copy drawn
fn pj_tile(dx0: f32, dy0: f32, win: f32) -> PJPoint {
  if (u.projection == 0) { return pj_globe(dx0, dy0, u.c0, u.s0, u.t); }
  var dx = dx0;
  let dy = dy0 + u.dlat;
  var lp = 0.0;
  if (u.projection < 5) {
    let k = floor((u.vc.x + dx - win) / PJ_TWO_PI + 0.5);
    dx -= PJ_TWO_PI * k;
    lp = u.vc.x + dx;
  }
  let q = pj_rel(u.projection, dx, dy);
  return PJPoint(q.x, q.y, 1.0, 1.0, lp);
}

// ---- Map.metal

fn clip_of(p: vec2f, z: f32) -> vec4f { return vec4f(p * u.S / (0.5 * u.res), z, 1.0); }

fn map_dither(position: vec2f) -> f32 {
  let origin = vec2f(-0.5 * u.res.x, 0.5 * u.res.y);
  let q = floor(position * vec2f(1.0, -1.0) + origin + 0.25);
  let n = fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715))));
  return select(1.0 - sqrt(2.0 - 2.0 * n), sqrt(2.0 * n) - 1.0, n < 0.5) / 255.0;
}

fn globe_shaded(rgb: vec3f, cc: f32, amount: f32, position: vec2f) -> vec3f {
  let shade = mix(1.0, 0.42 + 0.58 * sqrt(clamp(cc, 0.0, 1.0)), amount);
  return rgb * shade + select(0.0, map_dither(position), amount > 0.01);
}

@vertex fn background_vertex(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((vid << 1u) & 2u), f32(vid & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment fn background_fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let q = (position.xy - 0.5 * u.res) * vec2f(1.0, -1.0);
  if (u.projection != 0) { return vec4f(u.paper.rgb, 1.0); }
  let rho = length(q / u.S);
  let fade = 1.0 - smoothstep(0.0, 0.04, u.t);
  var glow = 0.0;
  if (rho > 1.0) { glow = u.space.w * exp(-(rho - 1.0) / 0.04) * fade; }
  let bg = mix(u.space.rgb, u.ocean.rgb, smoothstep(0.6, 0.95, u.t));
  let g = glow * u.glow.rgb;
  return vec4f(bg + g + select(0.0, map_dither(position.xy), max(g.r, max(g.g, g.b)) > 0.002), 1.0);
}

// a flat map's outline, filled with the ocean (and marking the stencil the tiles are drawn inside)
@vertex fn outline_vertex(@location(0) xy: vec2f) -> @builtin(position) vec4f { return clip_of(xy - u.centre, 0.0); }

@fragment fn outline_fragment() -> @location(0) vec4f { return vec4f(u.ocean.rgb, 1.0); }

// ---- Tiles.metal: a 17 x 17 grid of vertices per tile, one instance per tile

struct TileOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) fuv: vec2f,
  @location(2) g: f32,
  @location(3) lp: f32,
  @location(4) cs: vec2f,
  @location(5) cc: f32,
  @location(6) @interpolate(flat) slot: u32,
  @location(7) @interpolate(flat) fall: vec4u,
  @location(8) @interpolate(flat) fallKind: u32,
  @location(9) @interpolate(flat) fade: f32,
  @location(10) @interpolate(flat) outline: f32,
}

@vertex fn tile_vertex(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> TileOut {
  let T = &tiles[iid];   // (a reference: the rows are indexed by the vertex)
  let col = vid % 17u;
  let row = vid / 17u;
  let fu = f32(col) / 16.0;
  let fv = f32(row) / 16.0;
  let p = pj_tile(T.off.x + mix(T.lon.x, T.lon.y, fu), T.off.y + T.rows[row / 4u][row % 4u], T.win);
  var o: TileOut;
  o.position = clip_of(vec2f(p.x, p.y), f32(T.owner + 1u) / 16.0);   // the owner class as depth (see the header)
  o.uv = vec2f(mix(T.tex.x, T.tex.y, fu), mix(T.tex.z, T.tex.w, fv));
  o.fuv = vec2f(mix(T.fallTex.x, T.fallTex.y, fu), mix(T.fallTex.z, T.fallTex.w, fv));
  o.g = p.g; o.lp = p.lp; o.cs = vec2f(cos(p.lp), sin(p.lp)); o.cc = p.cc;
  o.slot = T.slot; o.fall = T.fall; o.fallKind = T.fallKind; o.fade = T.fade; o.outline = T.outline;
  return o;
}

fn tile_fetch(slot: u32, uv: vec2f, gx: vec2f, gy: vec2f) -> vec4f {
  if ((slot & 0x80000000u) != 0u) { return textureSampleGrad(caps, capSampler, uv, slot & 1u, gx, gy); }
  return textureSampleGrad(pages, tileSampler, uv, slot & 0xffffu, gx, gy);
}

// a triangle across the far side's seam (dropped once the map starts to flatten), and the limb, antialiased
fn tile_cover(v: TileOut, fg: f32) -> f32 {
  if (u.t > 0.0005 && dot(vec2f(cos(v.lp), sin(v.lp)), v.cs) < 0.9) { return 0.0; }
  return clamp(v.g / max(fg, 1e-4) + 0.5, 0.0, 1.0);
}

@fragment fn tile_fragment(v: TileOut) -> @location(0) vec4f {
  // (every derivative first, where the whole quad still runs)
  let gx = dpdx(v.uv); let gy = dpdy(v.uv);
  let fgx = dpdx(v.fuv); let fgy = dpdy(v.fuv);
  let fg = fwidth(v.g);
  let fw = fwidth(v.uv);
  var a = tile_cover(v, fg);
  if (a <= 0.002) { discard; }
  if (v.outline > 0.5) {                      // a tile on its way: a hairline round it
    let d = min(v.uv, 1.0 - v.uv) / max(fw, vec2f(1e-6));
    let e = clamp(1.25 - min(d.x, d.y), 0.0, 1.0) * u.outline.w * a;
    if (e <= 0.002) { discard; }
    return vec4f(u.outline.rgb * e, e);
  }
  var c = tile_fetch(v.slot, v.uv, gx, gy);
  if (v.fallKind == 1u) {
    c = mix(tile_fetch(v.fall.x, v.fuv, fgx, fgy), c, v.fade);
  } else if (v.fallKind == 2u) {              // its four children (zooming out): the one under this pixel
    let q = select(0u, 1u, v.uv.x >= 0.5) + select(0u, 2u, v.uv.y >= 0.5);
    let cuv = v.uv * 2.0 - vec2f(f32(q & 1u), f32(q >> 1u));
    c = mix(tile_fetch(v.fall[q], cuv, 2.0 * gx, 2.0 * gy), c, v.fade);
  } else {
    c *= v.fade;
  }
  a *= c.a;
  let rgb = clamp(select(vec3f(0.0), c.rgb / c.a, c.a > 0.0), vec3f(0.0), vec3f(1.0));
  if (a <= 0.002) { discard; }
  return vec4f(globe_shaded(rgb, v.cc, u.shade, v.position.xy) * a, a);   // premultiplied
}

// the first pass: only the mark (the owner's depth), where the tile is on the globe
@fragment fn tile_mark_fragment(v: TileOut) -> @location(0) vec4f {
  let fg = fwidth(v.g);
  if (tile_cover(v, fg) <= 0.002) { discard; }
  return vec4f(0.0);
}
`;
