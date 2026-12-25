// The tile pass on WebGL 2, for a browser without WebGPU (an iPhone's before iOS 26, and any whose WebGPU fails): the same
// members as Renderer.js's `Renderer`, the same frame order, uniforms and instances, so the same picture. The canvas's own
// buffer is the multisampled target (four samples in every browser seen), its depth the owner class, its stencil a flat map's outline.
import { onTouch } from "./Embed.js";
import { capLevels } from "./Levels.js";
import { UNIFORM_BYTES } from "./MapFrame.js";
import { SHADERS_GL } from "./ShadersGL.js";
import { GRID, TILE_WORDS, outlineFan, pack, slotsFor } from "./TilePass.js";

/** The tile program's attributes in `pack`'s words: [location, how many, first word, whether whole numbers]. */
const ATTRIBUTES = [[0, 4, 0], [1, 4, 4], [2, 4, 8], [3, 4, 12, true], [4, 2, 16, true], [5, 3, 18], [6, 1, 21, true], [7, 4, 24], [8, 4, 28], [9, 4, 32], [10, 4, 36], [11, 4, 40]];

export class RendererGL {
  static async create(canvas, tile = 256) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: true, stencil: true });
    if (!gl) throw new Error("This browser has no WebGL 2.");
    return new RendererGL(canvas, gl, tile);
  }

  constructor(canvas, gl, tile) {
    Object.assign(this, { canvas, gl, tile, slotCount: slotsFor(tile, onTouch()), fans: new Map(), hasCaps: false, destroyed: false });
    /** Resolves when the browser takes the context away (a phone does, from a tab in the background), or `destroy` gives it back. */
    this.lost = new Promise((ok) => canvas.addEventListener("webglcontextlost", () => ok({ reason: this.destroyed ? "destroyed" : "unknown" }), { once: true }));
    this.programs = Object.fromEntries(Object.entries(SHADERS_GL).map(([name, sources]) => [name, this.program(sources)]));
    const p = this.programs.tile;
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, "pages"), 0);
    gl.uniform1i(gl.getUniformLocation(p, "caps"), 1);
    this.mark = gl.getUniformLocation(p, "mark");

    this.uniform = gl.createBuffer();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.uniform);
    gl.bufferData(gl.UNIFORM_BUFFER, UNIFORM_BYTES, gl.DYNAMIC_DRAW);
    this.empty = gl.createVertexArray();       // (the background's triangle has no attributes)
    this.grid = gl.createVertexArray();
    gl.bindVertexArray(this.grid);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(GRID), gl.STATIC_DRAW);
    this.instances = gl.createBuffer();
    for (const [at] of ATTRIBUTES) { gl.enableVertexAttribArray(at); gl.vertexAttribDivisor(at, 1); }

    this.anisotropy = gl.getExtension("EXT_texture_filter_anisotropic");
    this.pages = this.texture(0, tile, tile, this.slotCount, Math.log2(tile) + 1);
    this.caps = this.texture(1, 1, 1, 2, 1);
    const error = gl.getError();
    if (error) throw new Error(`WebGL 2 could not make the tiles' store (${error}).`);
  }

  program([vertex, fragment]) {
    const { gl } = this, p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`WebGL 2: ${gl.getProgramInfoLog(p)} ${gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join(" ")}`);
    }
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, "U"), 0);
    return p;
  }

  /** A texture array of `layers`, bound to `unit` for good. */
  texture(unit, w, h, layers, levels) {
    const { gl, anisotropy: a } = this, tex = gl.createTexture(), T = gl.TEXTURE_2D_ARRAY;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(T, tex);
    gl.texStorage3D(T, levels, gl.RGBA8, w, h, layers);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, unit === 1 ? gl.REPEAT : gl.CLAMP_TO_EDGE);      // (the caps go round the pole)
    gl.texParameteri(T, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (a) gl.texParameterf(T, a.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(a.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return tex;
  }

  put(unit, layer, levels) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    levels.forEach((b, l) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, b.width, b.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, b));
  }

  /** Gives the GPU back at once: a context left to the garbage collector keeps its memory, and a phone allows few. */
  destroy() {
    this.destroyed = true;
    if (!this.gl.isContextLost()) this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  /** A tile's mip levels (ImageBitmaps, the largest first) into a slot. */
  upload(slot, levels) { this.put(0, slot, levels); }

  /** The polar caps' picture (the north cap over the south, as bluemarble_caps.jpg), with its mipmaps. */
  async loadCaps(url, signal) {
    const caps = await capLevels(url, signal);
    if (!caps) return;      // (the element left the page meanwhile: its context is gone)
    this.gl.deleteTexture(this.caps);
    this.caps = this.texture(1, caps[0][0].width, caps[0][0].height, 2, caps[0].length);
    caps.forEach((levels, cap) => { this.put(1, cap, levels); levels.forEach((b) => b.close()); });
    this.hasCaps = true;
  }

  /** A flat map's outline as a fan of triangles from its middle, kept per map. */
  fan(frame) {
    const { gl } = this, key = `${frame.flat.key} ${frame.flat.lonC} ${frame.pansRound}`;
    let f = this.fans.get(key);
    if (!f) {
      const xy = outlineFan(frame), array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(xy), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.fans.set(key, (f = { array, count: xy.length / 2 }));
    }
    return f;
  }

  /** The grid drawn `count` times, from the instance `first` on (WebGL 2 has no first instance: the attributes are pointed at it). */
  drawTiles(first, count) {
    const { gl } = this, stride = TILE_WORDS * 4;
    for (const [at, size, word, whole] of ATTRIBUTES) {
      if (whole) gl.vertexAttribIPointer(at, size, gl.UNSIGNED_INT, stride, first * stride + word * 4);
      else gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, first * stride + word * 4);
    }
    gl.drawElementsInstanced(gl.TRIANGLES, GRID.length, gl.UNSIGNED_SHORT, 0, count);
  }

  /** Draws a frame (MapFrame.js) with a style's colours and `prepare`'s instances into the canvas. The promise has no time in it: WebGL does not say when the GPU is done. */
  render(frame, style, { tiles, outlines }) {
    const { gl, programs } = this;
    gl.viewport(0, 0, frame.width, frame.height);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, frame.uniforms(style));
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1);
    gl.clearDepth(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    for (const off of [gl.DEPTH_TEST, gl.STENCIL_TEST, gl.BLEND]) gl.disable(off);

    gl.useProgram(programs.background);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (frame.flat) {                       // the stencil: 1 inside the outline, where the tiles are drawn (off over the globe)
      const f = this.fan(frame);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.useProgram(programs.outline);
      gl.bindVertexArray(f.array);
      gl.drawArrays(gl.TRIANGLES, 0, f.count);
      gl.stencilFunc(gl.EQUAL, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    }
    gl.useProgram(programs.tile);
    gl.bindVertexArray(this.grid);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, pack(tiles.concat(outlines)), gl.DYNAMIC_DRAW);
    gl.enable(gl.DEPTH_TEST);
    if (tiles.length) {                     // the greatest owner class over each sample, then the colour from that owner alone
      gl.uniform1i(this.mark, 1);
      gl.colorMask(false, false, false, false);
      gl.depthFunc(gl.GREATER);
      this.drawTiles(0, tiles.length);
      gl.colorMask(true, true, true, true);
    }
    gl.uniform1i(this.mark, 0);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);        // premultiplied
    if (tiles.length) {
      gl.depthFunc(gl.EQUAL);
      this.drawTiles(0, tiles.length);
    }
    if (outlines.length) {
      gl.depthFunc(gl.ALWAYS);
      this.drawTiles(tiles.length, outlines.length);
    }
    return Promise.resolve();
  }

  /** The frame drawn and read back: RGBA bytes, row by row from the top. */
  async pixels(frame, style, prepared) {
    const { gl } = this, [w, h] = [frame.width, frame.height], row = w * 4, up = new Uint8Array(row * h), out = new Uint8Array(row * h);
    this.render(frame, style, prepared);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, up);
    for (let y = 0; y < h; y++) out.set(up.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    return out;
  }
}
