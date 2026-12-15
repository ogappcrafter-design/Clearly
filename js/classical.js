/* ============================================================================
   Clearly — classical enhancement engine (no AI, instant, runs anywhere)
   Pure DOM/Canvas. Exports processClassical() + individual ops for the editor.
   ========================================================================== */

export const MAXEDGE_4K = 4096;
export const MAXEDGE_8K = 8192;

const yield_ = () => new Promise(r => setTimeout(r, 0));

/* ---- separable gaussian over RGB (alpha preserved) -> Float32Array ---- */
function gaussKernel(radius) {
  const sigma = Math.max(radius / 2, 0.6), size = radius * 2 + 1, k = new Float32Array(size);
  let sum = 0;
  for (let i = 0; i < size; i++) { const dx = i - radius; k[i] = Math.exp(-(dx * dx) / (2 * sigma * sigma)); sum += k[i]; }
  for (let i = 0; i < size; i++) k[i] /= sum;
  return k;
}
function blurRGB(data, w, h, radius) {
  const r = Math.max(1, Math.round(radius)), k = gaussKernel(r);
  const tmp = new Float32Array(data.length), out = new Float32Array(data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, b = 0, c = 0;
    for (let i = -r; i <= r; i++) { let xx = x + i; if (xx < 0) xx = 0; else if (xx >= w) xx = w - 1;
      const idx = (y * w + xx) * 4, kv = k[i + r]; a += data[idx] * kv; b += data[idx + 1] * kv; c += data[idx + 2] * kv; }
    const o = (y * w + x) * 4; tmp[o] = a; tmp[o + 1] = b; tmp[o + 2] = c;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, b = 0, c = 0;
    for (let i = -r; i <= r; i++) { let yy = y + i; if (yy < 0) yy = 0; else if (yy >= h) yy = h - 1;
      const idx = (yy * w + x) * 4, kv = k[i + r]; a += tmp[idx] * kv; b += tmp[idx + 1] * kv; c += tmp[idx + 2] * kv; }
    const o = (y * w + x) * 4; out[o] = a; out[o + 1] = b; out[o + 2] = c; out[o + 3] = data[o + 3];
  }
  return out;
}

export function unsharp(data, w, h, amount, radius) {
  if (amount <= 0) return;
  const blur = blurRGB(data, w, h, radius);
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) {
    const v = data[i + c], nv = v + amount * (v - blur[i + c]);
    data[i + c] = nv < 0 ? 0 : nv > 255 ? 255 : nv;
  }
}

/* edge-preserving denoise (selective gaussian) */
export function denoise(data, w, h, radius, threshold) {
  if (threshold <= 0) return;
  const r = Math.max(1, Math.round(radius)), k = gaussKernel(r), src = Uint8ClampedArray.from(data);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) {
      const ctr = src[o + c]; let acc = 0, ws = 0;
      for (let j = -r; j <= r; j++) { let yy = y + j; if (yy < 0) yy = 0; else if (yy >= h) yy = h - 1;
        for (let i = -r; i <= r; i++) { let xx = x + i; if (xx < 0) xx = 0; else if (xx >= w) xx = w - 1;
          const s = src[(yy * w + xx) * 4 + c];
          if (Math.abs(s - ctr) <= threshold) { const kw = k[i + r] * k[j + r]; acc += s * kw; ws += kw; } } }
      data[o + c] = ws > 0 ? acc / ws : ctr;
    }
  }
}

export function adjust(data, { brightness = 0, contrast = 0, saturation = 0 }) {
  if (!brightness && !contrast && !saturation) return;
  const C = contrast * 2.55, f = (259 * (C + 255)) / (255 * (259 - C)), bb = brightness * 1.2, sat = 1 + saturation / 100;
  for (let i = 0; i < data.length; i += 4) {
    let r = f * (data[i] - 128) + 128 + bb, g = f * (data[i + 1] - 128) + 128 + bb, b = f * (data[i + 2] - 128) + 128 + bb;
    const L = 0.299 * r + 0.587 * g + 0.114 * b;
    r = L + sat * (r - L); g = L + sat * (g - L); b = L + sat * (b - L);
    data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

export function targetDims(w, h, scale, maxEdge) {
  let tw = Math.round(w * scale), th = Math.round(h * scale), lo = Math.max(tw, th);
  if (lo > maxEdge) { const f = maxEdge / lo; tw = Math.max(1, Math.round(tw * f)); th = Math.max(1, Math.round(th * f)); }
  return { w: tw, h: th };
}

export function upscaleCanvas(base, tw, th) {
  let cur = base, cw = base.width, ch = base.height;
  while (cw * 2 <= tw && ch * 2 <= th) {
    const c = document.createElement('canvas'); c.width = cw * 2; c.height = ch * 2;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, c.width, c.height); cur = c; cw = c.width; ch = c.height;
  }
  const out = document.createElement('canvas'); out.width = tw; out.height = th;
  const ox = out.getContext('2d'); ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high';
  ox.drawImage(cur, 0, 0, tw, th);
  return out;
}

/* Full classical pipeline. `base` is a canvas; returns a new canvas. */
export async function processClassical(base, s, onStep) {
  const { w, h } = targetDims(base.width, base.height, s.scale, s.maxEdge);
  onStep && onStep('Upscaling', 0.12);
  const cv = upscaleCanvas(base, w, h);
  const ctx = cv.getContext('2d');
  const imgd = ctx.getImageData(0, 0, w, h), d = imgd.data;
  await yield_();
  if (s.denoise > 0) { onStep && onStep('Reducing noise', 0.38); denoise(d, w, h, 2, s.denoise); await yield_(); }
  if (s.sharpen > 0) { onStep && onStep('Sharpening edges', 0.62); unsharp(d, w, h, s.sharpen / 100, 1.1); await yield_(); }
  if (s.clarity > 0) { onStep && onStep('Adding clarity', 0.8); unsharp(d, w, h, s.clarity / 100 * 0.55, Math.max(5, Math.min(16, Math.round(Math.min(w, h) / 160)))); await yield_(); }
  if (s.brightness || s.contrast || s.saturation) { onStep && onStep('Grading color', 0.92); adjust(d, s); await yield_(); }
  ctx.putImageData(imgd, 0, 0);
  onStep && onStep('Done', 1);
  return cv;
}

/* Apply ONLY the finishing ops (no upscale) to an existing canvas — used to
   polish an AI result, and for the live editor. Mutates/returns a new canvas. */
export async function finishPass(base, s, onStep) {
  const w = base.width, h = base.height;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'); ctx.drawImage(base, 0, 0);
  const imgd = ctx.getImageData(0, 0, w, h), d = imgd.data;
  if (s.denoise > 0) { onStep && onStep('Reducing noise', 0.3); denoise(d, w, h, 2, s.denoise); await yield_(); }
  if (s.sharpen > 0) { onStep && onStep('Sharpening', 0.55); unsharp(d, w, h, s.sharpen / 100, 1.1); await yield_(); }
  if (s.clarity > 0) { onStep && onStep('Clarity', 0.75); unsharp(d, w, h, s.clarity / 100 * 0.55, Math.max(5, Math.min(16, Math.round(Math.min(w, h) / 160)))); await yield_(); }
  if (s.brightness || s.contrast || s.saturation) { onStep && onStep('Color', 0.9); adjust(d, s); }
  ctx.putImageData(imgd, 0, 0);
  return cv;
}
