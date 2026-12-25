// Pictures as their mip levels (ImageBitmaps, the largest first), made by the browser's own resizing: what both renderers put on
// the GPU, so the two draw from the same pixels. Whoever is given the bitmaps closes them.

/** A tile's bytes (a JPEG or PNG) as its mip levels, `side` px down to 1. */
export async function tileLevels(bytes, side) {
  const top = await createImageBitmap(new Blob([bytes]));
  const levels = [top];
  try {
    if (top.width !== side || top.height !== side) throw new Error(`a tile of ${top.width} x ${top.height} px: the pool takes ${side}`);
    for (let s = side >> 1; s >= 1; s >>= 1) levels.push(await createImageBitmap(top, { resizeWidth: s, resizeHeight: s, resizeQuality: "high" }));
  } catch (e) {
    levels.forEach((b) => b.close());      // (a refused tile's bitmaps would wait for garbage collection)
    throw e;
  }
  return levels;
}

/** The polar caps' picture (the north cap over the south, as bluemarble_caps.jpg) as [north, south], each its mip levels; null if `signal` ended meanwhile. */
export async function capLevels(url, signal) {
  const img = await createImageBitmap(await (await fetch(url, { signal })).blob());
  const [w, h] = [img.width, img.height / 2], count = Math.floor(Math.log2(Math.max(w, h))) + 1, caps = [[], []];
  for (let cap = 0; cap < 2; cap++) {
    for (let l = 0; l < count; l++) {
      caps[cap].push(await createImageBitmap(img, 0, cap * h, w, h, { resizeWidth: Math.max(w >> l, 1), resizeHeight: Math.max(h >> l, 1), resizeQuality: "high" }));
    }
  }
  img.close();
  if (!signal?.aborted) return caps;
  caps.flat().forEach((b) => b.close());
  return null;
}
