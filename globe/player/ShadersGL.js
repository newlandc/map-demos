// The tile pass in GLSL ES 3.00, for a browser without WebGPU: Shaders.js line for line, with the same names, so the two read
// side by side (what each part is ported from, and what is left out, is said there). `test/webgl.test.js` holds the two to one picture.
// What differs from the WGSL: a tile's instance comes as attributes (WebGL 2 has no storage buffer); clip z runs from -1; and
// gl_FragCoord counts from the bottom, so `position()` turns it to WebGPU's.
import { ROBINSON_X, ROBINSON_Y } from "./Shaders.js";

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;

layout(std140) uniform U {        // (MapFrame.uniforms' bytes, as they are)
  vec2 res, centre;
  float S, t, shade; int projection;
  float c0, s0, dlat, polarK;
  vec4 vc, pa, rb, rv, rj;
  vec4 space, ocean, glow, paper, outline;
} u;

vec4 clip_of(vec2 p, float depth) { return vec4(p * u.S / (0.5 * u.res), 2.0 * depth - 1.0, 1.0); }
`;

const PROJECTION = `
const float PJ_PI = 3.14159265358979323846;
const float PJ_TWO_PI = 6.28318530717958647692;
const float PJ_SIN_PHI_MAX = 0.9962720762207499;

struct PJPoint { float x, y, g, cc, lp; };

float pj_sin(float x) {
  if (abs(x) > 0.25) return sin(x);
  float x2 = x * x;
  return x * (1.0 - x2 / 6.0 * (1.0 - x2 / 20.0 * (1.0 - x2 / 42.0 * (1.0 - x2 / 72.0))));
}

float pj_atanh(float z0) {
  float z = clamp(z0, -PJ_SIN_PHI_MAX, PJ_SIN_PHI_MAX);
  if (abs(z) > 0.125) return 0.5 * log((1.0 + z) / (1.0 - z));
  float z2 = z * z;
  return z * (1.0 + z2 * (1.0 / 3.0 + z2 * (0.2 + z2 * (1.0 / 7.0 + z2 * (1.0 / 9.0 + z2 / 11.0)))));
}

PJPoint pj_globe(float dlon, float dlat, float c0, float s0, float t) {
  float sdp = pj_sin(dlat);
  float sh = pj_sin(0.5 * dlat);
  float cdp = 1.0 - 2.0 * sh * sh;
  float cp = c0 * cdp - s0 * sdp;
  float sl = pj_sin(0.5 * dlon);
  float h = 2.0 * sl * sl;
  float y = cp * pj_sin(dlon);
  float xr = cdp - c0 * cp * h;
  float zr = sdp + s0 * cp * h;
  PJPoint p;
  p.lp = atan(y, xr);
  p.cc = xr;
  p.g = (1.0 - t) * xr + t;
  p.x = (1.0 - t) * y + t * p.lp;
  p.y = (1.0 - t) * zr + t * pj_atanh(zr);
  return p;
}

const float EQ_A1 = 1.340264;
const float EQ_A2 = -0.081106;
const float EQ_A3 = 0.000893;
const float EQ_A4 = 0.003796;
const float EQ_M = 0.8660254037844386;

float pj_atan(float y, float x) {
  if (x <= 0.0 || abs(y) > 0.125 * x) return atan(y, x);
  float w = y / x;
  float w2 = w * w;
  return w * (1.0 - w2 * (1.0 / 3.0 - w2 * (0.2 - w2 * (1.0 / 7.0 - w2 / 9.0))));
}

vec3 pj_eq_step(float dt) {
  float h = 0.5 * dt;
  float m = u.pa.x + h;
  float m2 = m * m, h2 = h * h, m4 = m2 * m2, h4 = h2 * h2;
  float ddy = EQ_A1 + EQ_A2 * (3.0 * m2 + h2) + EQ_A3 * (7.0 * m4 * m2 + 35.0 * m4 * h2 + 21.0 * m2 * h4 + h4 * h2)
            + EQ_A4 * (9.0 * m4 * m4 + 84.0 * m4 * m2 * h2 + 126.0 * m4 * h4 + 36.0 * m2 * h4 * h2 + h4 * h4);
  float ddd = 6.0 * EQ_A2 * m + 7.0 * EQ_A3 * m * (6.0 * m4 + 20.0 * m2 * h2 + 6.0 * h4)
            + 9.0 * EQ_A4 * m * (8.0 * m4 * m2 + 56.0 * m4 * h2 + 56.0 * m2 * h4 + 8.0 * h4 * h2);
  float s = pj_sin(0.5 * h);
  float sm = EQ_M * u.vc.y * (1.0 - 2.0 * s * s) + u.pa.y * pj_sin(h);
  return vec3(dt * ddy, dt * ddd, -2.0 * sm * pj_sin(h));
}

vec2 pj_rel_eqearth(float dx, float dy) {
  float h = 0.5 * dy;
  float s = pj_sin(0.5 * h);
  float cm = u.vc.z * (1.0 - 2.0 * s * s) - u.vc.y * pj_sin(h);
  float da = 2.0 * EQ_M * cm * pj_sin(h);
  float a0 = EQ_M * u.vc.y;
  float c0 = u.pa.y;
  float a1 = a0 + da;
  float c1 = sqrt(max(1.0 - a1 * a1, 0.0));
  float dt = pj_atan(da * (c0 + a0 * (a1 + a0) / (c0 + c1)), c0 * c1 + a0 * a1);
  vec3 st = pj_eq_step(dt);
  float d0 = u.pa.z;
  float df = (d0 * st.z - u.pa.y * st.y) / (d0 * (d0 + st.y));
  return vec2((dx * (u.pa.w + df) + u.vc.x * df) / EQ_M, st.x);
}

const float RB_FXC = 0.8487;
const float RB_FYC = 1.3523;
const float RB_R2D = 57.295779513082321;
const vec4 RB_X[19] = vec4[19](${ROBINSON_X.replace(/vec4f/g, "vec4")});
const vec4 RB_Y[19] = vec4[19](${ROBINSON_Y.replace(/vec4f/g, "vec4")});

vec4 pj_rb_row(int table, int i) { return table != 0 ? RB_Y[i] : RB_X[i]; }

float pj_rb_v(int table, int i, float t) {
  vec4 c = pj_rb_row(table, i);
  return c.x + t * (c.y + t * (c.z + t * c.w));
}

float pj_rb_dd(int table, int i, float t, float e) {
  vec4 c = pj_rb_row(table, i);
  return e * (c.y + c.z * (2.0 * t + e) + c.w * (3.0 * t * t + e * (3.0 * t + e)));
}

vec2 pj_rb_dv(float du) {
  int i0 = int(u.rb.z);
  if ((du < u.rv.z || i0 == 17) && du >= u.rv.w) return vec2(pj_rb_dd(0, i0, u.rb.y, du), pj_rb_dd(1, i0, u.rb.y, du));
  if (du >= u.rv.z && du < u.rv.z + 5.0) {
    float e = du - u.rv.z;
    return vec2(u.rj.x + pj_rb_dd(0, i0 + 1, 0.0, e), u.rj.y + pj_rb_dd(1, i0 + 1, 0.0, e));
  }
  if (i0 > 0 && du < u.rv.w && du >= u.rv.w - 5.0) {
    float e = du - u.rv.w;
    return vec2(u.rj.z + pj_rb_dd(0, i0 - 1, 5.0, e), u.rj.w + pj_rb_dd(1, i0 - 1, 5.0, e));
  }
  float u1 = max(u.rb.x + du, 0.0);
  int i1 = min(int(u1 / 5.0), 17);
  float t1 = u1 - 5.0 * float(i1);
  return vec2(pj_rb_v(0, i1, t1) - u.rv.x, pj_rb_v(1, i1, t1) - u.rv.y);
}

vec2 pj_rb_step(float dl) {
  float s0 = u.rb.w;
  bool flip = (u.vc.w + dl) * s0 < 0.0;
  float du = (flip ? -s0 * (2.0 * u.vc.w + dl) : s0 * dl) * RB_R2D;
  vec2 d = pj_rb_dv(du);
  return vec2(d.x, flip ? -s0 * (2.0 * u.rv.y + d.y) : s0 * d.y);
}

vec2 pj_rel_robinson(float dx, float dy) {
  vec2 st = pj_rb_step(dy);
  return vec2(RB_FXC * (dx * (u.rv.x + st.x) + u.vc.x * st.x), RB_FYC * st.y);
}

const float WM_LIM = 1.4844222297453324;

float pj_wm_atanh(float w) {
  if (abs(w) > 0.25) return 0.5 * log((1.0 + w) / (1.0 - w));
  float w2 = w * w;
  return w * (1.0 + w2 * (1.0 / 3.0 + w2 * (0.2 + w2 * (1.0 / 7.0 + w2 * (1.0 / 9.0 + w2 * (1.0 / 11.0 + w2 / 13.0))))));
}

vec2 pj_rel_webmercator(float dx, float dy) {
  if (u.vc.w + dy > WM_LIM) dy = WM_LIM - u.vc.w; else if (u.vc.w + dy < -WM_LIM) dy = -WM_LIM - u.vc.w;
  float h = 0.5 * dy;
  float s = pj_sin(0.5 * h);
  float ds = 2.0 * (u.vc.z * (1.0 - 2.0 * s * s) - u.vc.y * pj_sin(h)) * pj_sin(h);
  float w = ds / (u.vc.z * u.vc.z - u.vc.y * ds);
  if (abs(w) > 0.25) return vec2(dx, log(tan(0.25 * PJ_PI + 0.5 * (u.vc.w + dy))) - u.pa.x);
  return vec2(dx, pj_wm_atanh(w));
}

const float PL_FAR = -1.0471975511965976;

vec2 pj_rel_polar(float dx, float dy, float side) {
  if (side * (u.vc.w + dy) < PL_FAR) dy = side * PL_FAR - u.vc.w;
  float da = -0.5 * side * dy;
  float sa = pj_sin(da);
  float s2 = pj_sin(0.5 * da);
  float ca1 = u.pa.w * (1.0 - 2.0 * s2 * s2) - u.pa.z * sa;
  float rho0 = u.polarK * u.pa.z / u.pa.w;
  float drho = u.polarK * sa / (u.pa.w * ca1);
  float h = 0.5 * dx;
  float sh = pj_sin(h);
  float sq = pj_sin(0.5 * h);
  float ch = 1.0 - 2.0 * sq * sq;
  float cm = u.pa.y * ch - u.pa.x * sh;
  float sm = u.pa.x * ch + u.pa.y * sh;
  float dsin = 2.0 * cm * sh;
  float dcos = -2.0 * sm * sh;
  return vec2(rho0 * dsin + drho * (u.pa.x + dsin), -side * (rho0 * dcos + drho * (u.pa.y + dcos)));
}

vec2 pj_rel(int projection, float dx, float dy) {
  switch (projection) {
    case 2: return pj_rel_eqearth(dx, dy);
    case 3: return pj_rel_robinson(dx, dy);
    case 4: return pj_rel_webmercator(dx, dy);
    case 5: return pj_rel_polar(dx, dy, 1.0);
    case 6: return pj_rel_polar(dx, dy, -1.0);
    default: return vec2(dx, dy);
  }
}

PJPoint pj_tile(float dx, float dy0, float win) {
  if (u.projection == 0) return pj_globe(dx, dy0, u.c0, u.s0, u.t);
  float dy = dy0 + u.dlat;
  float lp = 0.0;
  if (u.projection < 5) {
    float k = floor((u.vc.x + dx - win) / PJ_TWO_PI + 0.5);
    dx -= PJ_TWO_PI * k;
    lp = u.vc.x + dx;
  }
  vec2 q = pj_rel(u.projection, dx, dy);
  return PJPoint(q.x, q.y, 1.0, 1.0, lp);
}
`;

const SHADE = `
out vec4 colour;

vec2 position() { return vec2(gl_FragCoord.x, u.res.y - gl_FragCoord.y); }

float map_dither(vec2 position) {
  vec2 origin = vec2(-0.5 * u.res.x, 0.5 * u.res.y);
  vec2 q = floor(position * vec2(1.0, -1.0) + origin + 0.25);
  float n = fract(52.9829189 * fract(dot(q, vec2(0.06711056, 0.00583715))));
  return (n < 0.5 ? sqrt(2.0 * n) - 1.0 : 1.0 - sqrt(2.0 - 2.0 * n)) / 255.0;
}
`;

/** The programs' sources: { background, outline, tile }, each [vertex, fragment]. */
export const SHADERS_GL = {
  background: [`${HEAD}
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`, `${HEAD}${SHADE}
void main() {
  vec2 q = (position() - 0.5 * u.res) * vec2(1.0, -1.0);
  if (u.projection != 0) { colour = vec4(u.paper.rgb, 1.0); return; }
  float rho = length(q / u.S);
  float fade = 1.0 - smoothstep(0.0, 0.04, u.t);
  float glow = rho > 1.0 ? u.space.w * exp(-(rho - 1.0) / 0.04) * fade : 0.0;
  vec3 bg = mix(u.space.rgb, u.ocean.rgb, smoothstep(0.6, 0.95, u.t));
  vec3 g = glow * u.glow.rgb;
  colour = vec4(bg + g + (max(g.r, max(g.g, g.b)) > 0.002 ? map_dither(position()) : 0.0), 1.0);
}`],

  outline: [`${HEAD}
layout(location = 0) in vec2 xy;
void main() { gl_Position = clip_of(xy - u.centre, 0.0); }`, `${HEAD}
out vec4 colour;
void main() { colour = vec4(u.ocean.rgb, 1.0); }`],

  // (RendererGL.js's ATTRIBUTES give these their places in TilePass.pack's words)
  tile: [`${HEAD}${PROJECTION}
layout(location = 0) in vec4 a_place;        // off, lon
layout(location = 1) in vec4 a_tex;
layout(location = 2) in vec4 a_fallTex;
layout(location = 3) in uvec4 a_fall;
layout(location = 4) in uvec2 a_slot;        // slot, fallKind
layout(location = 5) in vec3 a_fade;         // fade, win, outline
layout(location = 6) in uint a_owner;
layout(location = 7) in vec4 a_rows0;
layout(location = 8) in vec4 a_rows1;
layout(location = 9) in vec4 a_rows2;
layout(location = 10) in vec4 a_rows3;
layout(location = 11) in vec4 a_rows4;

out vec2 uv;
out vec2 fuv;
out float g;
out float lp;
out vec2 cs;
out float cc;
flat out uint slot;
flat out uvec4 fall;
flat out uint fallKind;
flat out float fade;
flat out float outline;

void main() {
  int col = gl_VertexID % 17;
  int row = gl_VertexID / 17;
  float fu = float(col) / 16.0;
  float fv = float(row) / 16.0;
  vec4 rows = row < 4 ? a_rows0 : row < 8 ? a_rows1 : row < 12 ? a_rows2 : row < 16 ? a_rows3 : a_rows4;
  PJPoint p = pj_tile(a_place.x + mix(a_place.z, a_place.w, fu), a_place.y + rows[row % 4], a_fade.y);
  gl_Position = clip_of(vec2(p.x, p.y), float(a_owner + 1u) / 16.0);   // the owner class as depth
  uv = vec2(mix(a_tex.x, a_tex.y, fu), mix(a_tex.z, a_tex.w, fv));
  fuv = vec2(mix(a_fallTex.x, a_fallTex.y, fu), mix(a_fallTex.z, a_fallTex.w, fv));
  g = p.g; lp = p.lp; cs = vec2(cos(p.lp), sin(p.lp)); cc = p.cc;
  slot = a_slot.x; fall = a_fall; fallKind = a_slot.y; fade = a_fade.x; outline = a_fade.z;
}`, `${HEAD}${SHADE}
uniform sampler2DArray pages;
uniform sampler2DArray caps;
uniform bool mark;                           // the first pass: only the owner's depth (one program, so both passes' depths are equal)

in vec2 uv;
in vec2 fuv;
in float g;
in float lp;
in vec2 cs;
in float cc;
flat in uint slot;
flat in uvec4 fall;
flat in uint fallKind;
flat in float fade;
flat in float outline;

vec3 globe_shaded(vec3 rgb, float cc, float amount, vec2 position) {
  float shade = mix(1.0, 0.42 + 0.58 * sqrt(clamp(cc, 0.0, 1.0)), amount);
  return rgb * shade + (amount > 0.01 ? map_dither(position) : 0.0);
}

vec4 tile_fetch(uint slot, vec2 uv, vec2 gx, vec2 gy) {
  if ((slot & 0x80000000u) != 0u) return textureGrad(caps, vec3(uv, float(slot & 1u)), gx, gy);
  return textureGrad(pages, vec3(uv, float(slot & 0xffffu)), gx, gy);
}

float tile_cover(float fg) {
  if (u.t > 0.0005 && dot(vec2(cos(lp), sin(lp)), cs) < 0.9) return 0.0;
  return clamp(g / max(fg, 1e-4) + 0.5, 0.0, 1.0);
}

void main() {
  vec2 gx = dFdx(uv), gy = dFdy(uv);
  vec2 fgx = dFdx(fuv), fgy = dFdy(fuv);
  float fg = fwidth(g);
  vec2 fw = fwidth(uv);
  float a = tile_cover(fg);
  if (a <= 0.002) discard;
  if (mark) { colour = vec4(0.0); return; }
  if (outline > 0.5) {
    vec2 d = min(uv, 1.0 - uv) / max(fw, vec2(1e-6));
    float e = clamp(1.25 - min(d.x, d.y), 0.0, 1.0) * u.outline.w * a;
    if (e <= 0.002) discard;
    colour = vec4(u.outline.rgb * e, e);
    return;
  }
  vec4 c = tile_fetch(slot, uv, gx, gy);
  if (fallKind == 1u) {
    c = mix(tile_fetch(fall.x, fuv, fgx, fgy), c, fade);
  } else if (fallKind == 2u) {
    uint q = (uv.x >= 0.5 ? 1u : 0u) + (uv.y >= 0.5 ? 2u : 0u);
    vec2 cuv = uv * 2.0 - vec2(float(q & 1u), float(q >> 1u));
    c = mix(tile_fetch(fall[q], cuv, 2.0 * gx, 2.0 * gy), c, fade);
  } else {
    c *= fade;
  }
  a *= c.a;
  if (a <= 0.002) discard;
  vec3 rgb = clamp(c.rgb / c.a, 0.0, 1.0);
  colour = vec4(globe_shaded(rgb, cc, u.shade, position()) * a, a);
}`],
};
