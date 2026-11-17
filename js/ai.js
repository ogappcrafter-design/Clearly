/* ============================================================================
   Clearly — AI super-resolution engine
   Real in-browser generative upscaling via Transformers.js (Swin2SR).
   Two models, chosen by device:
     - quality: realworld x4 (best; needs a GPU / desktop)
     - lite:    lightweight x2 (small; a phone has a chance of loading it)
   Runs on WebGPU where available, else WASM in a worker. Model caches after
   first download. Large images are tiled so any size works.
   ========================================================================== */

import {
  pipeline, env
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2';

env.allowLocalModels = false;
env.useBrowserCache = true;

const MODELS = {
  quality: { id: 'Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr', scale: 4 },
  lite:    { id: 'Xenova/swin2SR-lightweight-x2-64',             scale: 2 },
};
const TILE_CORE = 192;   // input core tile (smaller = less peak memory)
const TILE_MARGIN = 16;  // context ring, discarded on stitch

let _pipe = null, _loading = null, _loadingKey = null;
let _device = null, _dtype = null, _scale = 4, _modelKey = null;

export function aiDevice() { return (typeof navigator !== 'undefined' && navigator.gpu) ? 'webgpu' : 'wasm'; }
export function recommendedModel() { return aiDevice() === 'webgpu' ? 'quality' : 'lite'; }
export function isModelLoaded() { return !!_pipe; }
export function activeDevice() { return _device; }
export function activeDtype() { return _dtype; }
export function activeScale() { return _scale; }
export function activeModel() { return _modelKey; }

function _tryPipeline(id, device, dtype, prog) {
  if (device === 'wasm') { try { env.backends.onnx.wasm.proxy = true; } catch (_) {} }
  return pipeline('image-to-image', id, { device, dtype, progress_callback: prog });
}

/* Lazy-load a model with a device/precision fallback ladder. `which` is
   'quality' | 'lite' (defaults to the device recommendation). */
export async function loadModel(onProgress, which) {
  const key = which || recommendedModel();
  if (_pipe && _modelKey === key) return _pipe;
  if (_loading && _loadingKey === key) return _loading;

  const model = MODELS[key] || MODELS.quality;
  _device = aiDevice(); _loadingKey = key;
  const prog = (p) => {
    if (!onProgress || !p) return;
    if (p.status === 'progress' && p.total) onProgress(Math.min(1, p.loaded / p.total), p);
    else if (p.status === 'ready' || p.status === 'done') onProgress(1, p);
  };
  const attempts = _device === 'webgpu'
    ? [['webgpu', 'fp32'], ['webgpu', 'fp16'], ['wasm', 'q8'], ['wasm', 'fp32']]
    : [['wasm', 'q8'], ['wasm', 'fp32']];

  _loading = (async () => {
    let lastErr;
    for (const [dev, dt] of attempts) {
      try {
        const pipe = await _tryPipeline(model.id, dev, dt, prog);
        _pipe = pipe; _device = dev; _dtype = dt; _scale = model.scale; _modelKey = key;
        console.log(`[Clearly] AI model "${key}" loaded on ${dev} (${dt}), x${model.scale}`);
        return pipe;
      } catch (e) { lastErr = e; console.warn(`[Clearly] "${key}" load failed on ${dev}/${dt}:`, e); }
    }
    _loading = null;
    throw lastErr || new Error('AI model failed to load');
  })();
  return _loading;
}

/* ---- helpers ---- */
function rawToCanvas(raw) {
  const { data, width, height, channels } = raw;
  const cv = document.createElement('canvas'); cv.width = width; cv.height = height;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(width, height), o = img.data;
  if (channels === 4) o.set(data);
  else if (channels === 3) { for (let i = 0, j = 0; i < width * height; i++, j += 4) { o[j] = data[i * 3]; o[j + 1] = data[i * 3 + 1]; o[j + 2] = data[i * 3 + 2]; o[j + 3] = 255; } }
  else { for (let i = 0, j = 0; i < width * height; i++, j += 4) { const v = data[i]; o[j] = v; o[j + 1] = v; o[j + 2] = v; o[j + 3] = 255; } }
  ctx.putImageData(img, 0, 0);
  return cv;
}
function crop(src, x, y, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, x, y, w, h, 0, 0, w, h);
  return c;
}

/* Downscale a source canvas so its longest edge <= cap (keeps AI tractable). */
export function prepareSource(src, cap) {
  const lo = Math.max(src.width, src.height);
  if (lo <= cap) return src;
  const f = cap / lo, c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * f)); c.height = Math.max(1, Math.round(src.height * f));
  const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/* Tiled AI upscale. `src` canvas -> new canvas at the model's native scale
   (optionally resized to targetScale). onTile(done,total) fires per tile. */
export async function upscaleAI(src, { onTile, targetScale } = {}) {
  if (!_pipe) throw new Error('AI model not loaded');
  const S = _scale;
  const inW = src.width, inH = src.height, outW = inW * S, outH = inH * S;
  const out = document.createElement('canvas'); out.width = outW; out.height = outH;
  const octx = out.getContext('2d');
  const cols = Math.ceil(inW / TILE_CORE), rows = Math.ceil(inH / TILE_CORE);
  const total = cols * rows; let done = 0;

  for (let ry = 0; ry < rows; ry++) {
    for (let rx = 0; rx < cols; rx++) {
      const tx = rx * TILE_CORE, ty = ry * TILE_CORE;
      const cw = Math.min(TILE_CORE, inW - tx), ch = Math.min(TILE_CORE, inH - ty);
      const cx0 = Math.max(0, tx - TILE_MARGIN), cy0 = Math.max(0, ty - TILE_MARGIN);
      const cx1 = Math.min(inW, tx + cw + TILE_MARGIN), cy1 = Math.min(inH, ty + ch + TILE_MARGIN);
      const tile = crop(src, cx0, cy0, cx1 - cx0, cy1 - cy0);
      const url = tile.toDataURL('image/png');

      let res = await _pipe(url);
      if (Array.isArray(res)) res = res[0];
      const upCanvas = rawToCanvas(res);
      const sc = upCanvas.width / (cx1 - cx0);           // actual scale produced
      const sxOff = (tx - cx0) * sc, syOff = (ty - cy0) * sc;
      octx.drawImage(upCanvas, sxOff, syOff, cw * sc, ch * sc, tx * S, ty * S, cw * S, ch * S);
      upCanvas.width = upCanvas.height = 0;              // free tile memory

      done++; onTile && onTile(done, total);
      await new Promise(r => setTimeout(r, 0));
    }
  }

  if (targetScale && targetScale !== S) {
    const f = targetScale / S;
    const fin = document.createElement('canvas');
    fin.width = Math.max(1, Math.round(outW * f)); fin.height = Math.max(1, Math.round(outH * f));
    const fx = fin.getContext('2d'); fx.imageSmoothingEnabled = true; fx.imageSmoothingQuality = 'high';
    fx.drawImage(out, 0, 0, fin.width, fin.height);
    return fin;
  }
  return out;
}
