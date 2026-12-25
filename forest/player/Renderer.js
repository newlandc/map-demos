// The tile pass on WebGPU (browser only; RendererGL.js is the same on WebGL 2, and `makeRenderer` chooses): the frame's order is MapRenderer's for imagery alone (the background, a flat
// map's outline filled with the ocean, then each tile once a sample by its owner class, then the loading outlines), with
// four samples a pixel, as the app's offscreen frames. And `ImageryPool`, the GPU's tiles (TexturePool's part for one
// layer): tiles' bytes from a TileStore, decoded with their mipmaps and put in slots of one texture array, the least
// recently drawn given up first.
import { readableRefine } from "./Cover.js";
import { onTouch } from "./Embed.js";
import { capLevels, tileLevels } from "./Levels.js";
import { RendererGL } from "./RendererGL.js";
import { SHADERS } from "./Shaders.js";
import { UNIFORM_BYTES } from "./MapFrame.js";
import { GRID, TILE_WORDS, outlineFan, pack, slotsFor } from "./TilePass.js";
import { TileKey } from "./TileKey.js";
import { TileStore, wait } from "./TileStore.js";

const SAMPLES = 4;
const DEPTH = "depth24plus-stencil8";

/**
 * What draws the map: WebGPU, else WebGL 2 (`gl`: WebGL 2 at once). WebGL draws on a new canvas in the given one's place, since a
 * canvas that has given one kind of context, or lost one, gives no other: the renderer's `canvas` is the one to use.
 */
export async function makeRenderer(canvas, tile, gl = false) {
  if (!gl) {
    try { return await Renderer.create(canvas, tile); } catch (e) { console.info(`Drawing with WebGL 2: ${e.message}`); }
  }
  const fresh = canvas.cloneNode();
  canvas.replaceWith(fresh);
  return RendererGL.create(fresh, tile);
}

export class Renderer {
  /** `tile`: the pixels of a tile's side in the source (256 or 512). */
  static async create(canvas, tile = 256) {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error("This browser has no WebGPU.");
    const device = await adapter.requestDevice(), kinds = ["validation", "out-of-memory", "internal"];
    kinds.forEach((k) => device.pushErrorScope(k));         // (WebGPU reports a pipeline or texture it could not make only here: without this the map stays blank)
    try {
      const made = new Renderer(canvas, device, tile);
      const error = (await Promise.all(kinds.map(() => device.popErrorScope()))).find(Boolean);
      if (error) throw new Error(error.message);
      made.context = canvas.getContext("webgpu");
      made.context.configure({ device, format: made.format, alphaMode: "opaque" });
      return made;
    } catch (e) {
      device.destroy();
      throw e;
    }
  }

  constructor(canvas, device, tile = 256) {
    Object.assign(this, { canvas, device, tile, slotCount: slotsFor(tile, onTouch()), format: navigator.gpu.getPreferredCanvasFormat(), size: [0, 0], fans: new Map() });
    /** Resolves when the device is gone (its `reason` "destroyed" when `destroy` did it) or fails at its work: the map must be drawn another way. */
    this.lost = new Promise((ok) => {
      device.lost.then(ok);
      device.addEventListener("uncapturederror", (e) => { console.error("WebGPU:", e.error.message); ok({ reason: "error" }); });
    });
    const { VERTEX, FRAGMENT } = GPUShaderStage;
    const module = device.createShaderModule({ code: SHADERS });
    this.layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: VERTEX | FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: FRAGMENT, texture: { viewDimension: "2d-array" } },
      { binding: 3, visibility: FRAGMENT, texture: { viewDimension: "2d-array" } },
      { binding: 4, visibility: FRAGMENT, sampler: {} },
      { binding: 5, visibility: FRAGMENT, sampler: {} },
    ] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const face = (compare, passOp) => ({ compare, passOp, failOp: "keep", depthFailOp: "keep" });
    const pipe = (vs, fs, { buffers = [], blend, writeMask = 0xf, depthCompare = "always", depthWriteEnabled = false, stencil = "equal", passOp = "keep" } = {}) =>
      device.createRenderPipeline({
        layout, vertex: { module, entryPoint: vs, buffers },
        fragment: { module, entryPoint: fs, targets: [{ format: this.format, blend, writeMask }] },
        depthStencil: { format: DEPTH, depthCompare, depthWriteEnabled, stencilFront: face(stencil, passOp), stencilBack: face(stencil, passOp) },
        multisample: { count: SAMPLES },
      });
    const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };   // premultiplied
    this.background = pipe("background_vertex", "background_fragment", { stencil: "always" });
    this.outlineFill = pipe("outline_vertex", "outline_fragment", {
      buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] }], stencil: "always", passOp: "replace" });
    // the determinism fix: the greatest owner class over each sample, then the colour from that owner alone
    this.tileMark = pipe("tile_vertex", "tile_mark_fragment", { writeMask: 0, depthCompare: "greater", depthWriteEnabled: true });
    this.tileColour = pipe("tile_vertex", "tile_fragment", { blend: { color: over, alpha: over }, depthCompare: "equal" });
    this.tileOutline = pipe("tile_vertex", "tile_fragment", { blend: { color: over, alpha: over } });

    this.uniform = device.createBuffer({ size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.grid = device.createBuffer({ size: GRID.length * 2, usage: GPUBufferUsage.INDEX, mappedAtCreation: true });
    new Uint16Array(this.grid.getMappedRange()).set(GRID);
    this.grid.unmap();
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
    this.pages = device.createTexture({ size: [tile, tile, this.slotCount], mipLevelCount: Math.log2(tile) + 1, format: "rgba8unorm", usage });
    this.caps = device.createTexture({ size: [1, 1, 2], format: "rgba8unorm", usage });
    this.hasCaps = false;
    const s = { magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", maxAnisotropy: 8 };
    this.tileSampler = device.createSampler(s);
    this.capSampler = device.createSampler({ ...s, addressModeU: "repeat" });
    this.instances = null;
  }

  /** Gives the GPU back: the canvas lets go of the device, and the device and everything it made (textures, buffers) is destroyed. */
  destroy() {
    this.context.unconfigure();
    this.device.destroy();
  }

  /** The bind group, made again when the instance buffer or the caps' texture changes. */
  group() {
    return (this._group ??= this.device.createBindGroup({ layout: this.layout, entries: [
      { binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: { buffer: this.instances } },
      { binding: 2, resource: this.pages.createView({ dimension: "2d-array" }) },
      { binding: 3, resource: this.caps.createView({ dimension: "2d-array" }) },
      { binding: 4, resource: this.tileSampler }, { binding: 5, resource: this.capSampler },
    ] }));
  }

  /** A tile's mip levels (ImageBitmaps, the largest first) into a slot. */
  upload(slot, levels) {
    levels.forEach((b, l) => this.device.queue.copyExternalImageToTexture({ source: b }, { texture: this.pages, mipLevel: l, origin: [0, 0, slot] }, [b.width, b.height]));
  }

  /** The polar caps' picture (the north cap over the south, as bluemarble_caps.jpg), with its mipmaps. */
  async loadCaps(url, signal) {
    const caps = await capLevels(url, signal);
    if (!caps) return;      // (the element left the page meanwhile: its device is gone)
    const tex = this.device.createTexture({ size: [caps[0][0].width, caps[0][0].height, 2], mipLevelCount: caps[0].length, format: "rgba8unorm",
                                            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    caps.forEach((levels, cap) => levels.forEach((b, l) => {
      this.device.queue.copyExternalImageToTexture({ source: b }, { texture: tex, mipLevel: l, origin: [0, 0, cap] }, [b.width, b.height]);
      b.close();
    }));
    [this.caps, this.hasCaps, this._group] = [tex, true, null];
  }

  /** The frame's multisampled targets, at its size. */
  targets(w, h) {
    if (this.size[0] === w && this.size[1] === h) return;
    this.msaa?.destroy();
    this.depth?.destroy();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT;
    this.msaa = this.device.createTexture({ size: [w, h], sampleCount: SAMPLES, format: this.format, usage });
    this.depth = this.device.createTexture({ size: [w, h], sampleCount: SAMPLES, format: DEPTH, usage });
    this.size = [w, h];
  }

  /** A flat map's outline as a fan of triangles from its middle (MapRenderer.outlineFan), kept per map. */
  fan(frame) {
    const key = `${frame.flat.key} ${frame.flat.lonC} ${frame.pansRound}`;
    let f = this.fans.get(key);
    if (!f) {
      const xy = outlineFan(frame);
      const buffer = this.device.createBuffer({ size: xy.length * 4, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true });
      new Float32Array(buffer.getMappedRange()).set(xy);
      buffer.unmap();
      this.fans.set(key, (f = { buffer, count: xy.length / 2 }));
    }
    return f;
  }

  /**
   * Draws a frame (MapFrame.js) with a style's colours and `prepare`'s instances, into the canvas or `view` (a texture
   * view of the frame's size and the canvas's format). Returns a promise of the GPU's time, ms from submit to done.
   */
  render(frame, style, { tiles, outlines }, view = null) {
    const d = this.device, [w, h] = [frame.width, frame.height];
    this.targets(w, h);
    d.queue.writeBuffer(this.uniform, 0, frame.uniforms(style));
    const n = tiles.length + outlines.length;
    if (!this.instances || this.instances.size < n * TILE_WORDS * 4) {
      this.instances?.destroy();
      this.instances = d.createBuffer({ size: Math.max(n, 64) * 2 * TILE_WORDS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      this._group = null;
    }
    if (n) d.queue.writeBuffer(this.instances, 0, pack(tiles.concat(outlines)));
    const enc = d.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.msaa.createView(), resolveTarget: view ?? this.context.getCurrentTexture().createView(),
                           loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "discard" }],
      depthStencilAttachment: { view: this.depth.createView(), depthLoadOp: "clear", depthClearValue: 0, depthStoreOp: "discard",
                                stencilLoadOp: "clear", stencilClearValue: 0, stencilStoreOp: "discard" },
    });
    pass.setBindGroup(0, this.group());
    pass.setPipeline(this.background);
    pass.draw(3);
    if (frame.flat) {                       // the stencil: 1 inside the outline, where the tiles are drawn (0 all over the globe)
      const f = this.fan(frame);
      pass.setStencilReference(1);
      pass.setPipeline(this.outlineFill);
      pass.setVertexBuffer(0, f.buffer);
      pass.draw(f.count);
    }
    pass.setIndexBuffer(this.grid, "uint16");
    if (tiles.length) {
      pass.setPipeline(this.tileMark);
      pass.drawIndexed(GRID.length, tiles.length);
      pass.setPipeline(this.tileColour);
      pass.drawIndexed(GRID.length, tiles.length);
    }
    if (outlines.length) {
      pass.setPipeline(this.tileOutline);
      pass.drawIndexed(GRID.length, outlines.length, 0, 0, tiles.length);
    }
    pass.end();
    const t0 = performance.now();
    d.queue.submit([enc.finish()]);
    return d.queue.onSubmittedWorkDone().then(() => performance.now() - t0);
  }

  /** The frame drawn offscreen and read back: RGBA bytes, row by row from the top. */
  async pixels(frame, style, prepared) {
    const [w, h] = [frame.width, frame.height], row = Math.ceil((w * 4) / 256) * 256;
    const tex = this.device.createTexture({ size: [w, h], format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    await this.render(frame, style, prepared, tex.createView());
    const buf = this.device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: row }, [w, h]);
    this.device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange()), out = new Uint8Array(w * h * 4);
    const bgra = this.format === "bgra8unorm";
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [i, o] = [y * row + x * 4, (y * w + x) * 4];
        [out[o], out[o + 1], out[o + 2], out[o + 3]] = bgra ? [src[i + 2], src[i + 1], src[i], src[i + 3]] : [src[i], src[i + 1], src[i + 2], src[i + 3]];
      }
    }
    buf.unmap();
    [buf, tex].forEach((x) => x.destroy());
    return out;
  }
}

export class ImageryPool {
  /**
   * `archive`: a PMTiles reader; `onChange`: called when a tile is ready to draw; `box`: the area the source covers ({ w, s, e, n }
   * degrees) so no tile outside it is planned; `scale`: how many tile pixels the bake drew for one point of the map (1 or 2): given, the level
   * drawn is the one whose tiles come nearest one tile pixel (over the scale) to one CSS pixel, so names keep a readable size; left out, the
   * app's own rule (the test page's).
   */
  constructor(renderer, archive, onChange, { box = null, scale = null } = {}) {
    Object.assign(this, { renderer, onChange, clock: 0, slots: new Map(), free: [...Array(renderer.slotCount).keys()].reverse(), box, scale, decoding: new Set(), retries: new Map(), stopped: false });
    const [minZoom, maxZoom] = [archive.header.minZoom, archive.header.maxZoom];
    Object.assign(this, { minZoom, maxZoom });
    this.store = new TileStore(async (key) => {
      const [z, x, y] = key.split("/").map(Number);
      const b = await archive.tile(new TileKey(z, x, y));
      return b ? { data: b, bytes: b.length } : null;
    });
    // (arrow functions: `prepare` is handed them)
    this.found = (k) => { const e = this.slots.get(String(k)); if (e) e.used = this.clock; return e; };
    this.gone = (k) => this.store.isAbsent(String(k));
  }

  /** The size on the screen (device pixels) a tile is split above, for Cover.tiles: undefined is the app's rule. */
  refinePx(canvas) { return this.scale ? readableRefine(this.renderer.tile, this.scale, canvas.width / (canvas.clientWidth || canvas.width)) : undefined; }

  /** Ends the pool: nothing more is asked for, and a tile still decoding is dropped when it arrives (the device it was for is gone). */
  stop() {
    this.stopped = true;
    this.retries.forEach(clearTimeout);
  }

  /** A new frame: what it drew last is no longer kept from eviction unless asked for or found again. */
  frame() { this.clock += 1; }

  /** Asks for tiles (most wanted first): those on the GPU are kept, the rest loaded and decoded. */
  want(keys) {
    if (this.stopped) return;
    for (const k of keys) {
      const s = String(k);
      if (this.found(k) || this.decoding.has(s)) continue;
      const bytes = this.store.tiles.get(s)?.data;
      if (bytes) this.decode(s, bytes);
      else this.store.request(s).then(() => { if (this.store.tiles.has(s)) this.onChange(); else this.retryLater(s); });
    }
  }

  /** A still map draws no frame, so nothing would ask for a failed tile again: one is asked for when the store's wait is over. */
  retryLater(s) {
    const f = this.store.failed.get(s);
    if (!f || this.stopped || this.retries.has(s)) return;
    this.retries.set(s, setTimeout(() => { this.retries.delete(s); this.onChange(); }, (f.at + wait(f.tries) - this.store.now()) * 1000));
  }

  decode(s, bytes) {
    this.decoding.add(s);
    tileLevels(bytes, this.renderer.tile).then((levels) => {
      const slot = this.stopped ? null : this.slot();
      if (slot !== null) {
        this.renderer.upload(slot, levels);
        this.slots.set(s, { slot, arrived: performance.now() / 1000, used: this.clock });
        this.onChange();
      }
      levels.forEach((b) => b.close());
    }, (e) => { console.error(`tile ${s}:`, e); this.store.absent.add(s); }).finally(() => this.decoding.delete(s));   // (a tile that won't decode: never asked for again)
  }

  /** A free slot, or the least recently drawn one not drawn this frame; null when every slot is in use. */
  slot() {
    if (this.free.length) return this.free.pop();
    let old = null;
    for (const [k, e] of this.slots) if (e.used < this.clock && (old === null || e.used < this.slots.get(old).used)) old = k;
    if (old === null) return null;
    const { slot } = this.slots.get(old);
    this.slots.delete(old);
    return slot;
  }
}
