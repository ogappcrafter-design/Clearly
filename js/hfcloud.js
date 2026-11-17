/* ============================================================================
   Clearly — Free Cloud engine (Hugging Face Space)
   Calls a Gradio Space (GFPGAN face restoration + Real-ESRGAN background) on
   Hugging Face's free servers, straight from the browser. No key, no cost.
   Slower than a paid GPU and the Space sleeps when idle — that's the free tier.
   ========================================================================== */

const DEFAULT_SPACE = 'leonelhs/GFPGAN';
let _mod = null;

async function gradio() {
  if (!_mod) _mod = await import('https://cdn.jsdelivr.net/npm/@gradio/client@2.1.0/+esm');
  return _mod;
}
function prepped(src, cap) {
  const lo = Math.max(src.width, src.height);
  if (lo <= cap) return src;
  const f = cap / lo, c = document.createElement('canvas');
  c.width = Math.round(src.width * f); c.height = Math.round(src.height * f);
  const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function canvasToBlob(canvas) {
  return new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.92));
}
function spaceHost(space) {
  return 'https://' + space.replace('/', '-').replace(/_/g, '-').toLowerCase() + '.hf.space';
}
function extractUrl(out, space) {
  if (!out) return null;
  if (typeof out === 'string') return out;                       // data: or full url
  if (out.url) return out.url;                                   // gradio FileData
  if (out.path) return spaceHost(space) + '/file=' + out.path;   // older gradio
  if (out.name) return spaceHost(space) + '/file=' + out.name;
  return null;
}

/* Restore a source canvas via a free HF Space. Resolves to a same-origin image
   URL (through our proxy) safe for canvas + download. */
export async function hfRestore(sourceCanvas, { space, version = 'v1.4', scale = 2, cap = 1024, onStatus } = {}) {
  space = (space && space.trim()) || DEFAULT_SPACE;
  const { Client } = await gradio();

  onStatus && onStatus('connecting');
  const app = await Client.connect(space);

  const blob = await canvasToBlob(prepped(sourceCanvas, cap));
  onStatus && onStatus('processing');

  const args = [blob, version, Math.max(1, Math.min(4, Number(scale) || 2))];
  let result;
  try { result = await app.predict('/predict', args); }
  catch (e) { result = await app.predict(0, args); }   // fall back to fn index 0

  const out = result && result.data && result.data[0];
  const url = extractUrl(out, space);
  if (!url) throw new Error('no_output');
  if (url.startsWith('data:')) return url;
  return '/api/proxy?url=' + encodeURIComponent(url);
}
