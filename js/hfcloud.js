/* ============================================================================
   Clearly — Free Cloud engine (Hugging Face Spaces)
   Repair · restore · enhance · upscale · depixelate — on Hugging Face's free
   GPUs, straight from the browser. No key, no cost.

   Robustness: a free Space sleeps when idle and sometimes its API drifts, so we
   try a CHAIN of real Spaces and take the first that answers:
     1. the user's own Space (if they set one)              — reliability
     2. leonelhs/GFPGAN   predict(img, version, scale)       — face + Real-ESRGAN upscale
     3. leonelhs/CodeFormer  predict(image)                  — deep restore fallback
   Each returns a same-origin image URL (through our proxy) safe for canvas +
   download. The crisp "enhance / depixelate" finishing happens back in app.js.
   ========================================================================== */

let _mod = null;
async function gradio() {
  if (!_mod) _mod = await import('https://cdn.jsdelivr.net/npm/@gradio/client@2.1.0/+esm');
  return _mod;
}

function spaceHost(space) {
  if (/^https?:\/\//i.test(space)) return space.replace(/\/+$/, '');
  return 'https://' + space.replace('/', '-').replace(/_/g, '-').toLowerCase() + '.hf.space';
}

/* ---- the fallback chain. Each entry knows how to build its own args. ----
   We connect by the Space's DIRECT .hf.space host, NOT the "owner/name"
   shorthand — the shorthand makes the client first phone huggingface.co, which
   doesn't send CORS to a third-party page, so that lookup fails with
   "Failed to fetch". The .hf.space host itself allows cross-origin. */
function chain(userSpace, version, scale) {
  const sc = Math.max(1, Math.min(4, Number(scale) || 4));   // GFPGAN clamps at 4
  const list = [
    { id: 'leonelhs/GFPGAN',     args: blob => [blob, version || 'v1.4', sc] },
    { id: 'leonelhs/CodeFormer', args: blob => [blob] },
  ];
  const u = (userSpace || '').trim();
  if (u) {
    // User Space goes first. If it's a known shape use it, else assume GFPGAN's.
    const known = list.find(e => e.id.toLowerCase() === u.toLowerCase());
    list.unshift(known ? { id: u, args: known.args } : { id: u, args: blob => [blob, version || 'v1.4', sc] });
  }
  // attach the direct host + de-dupe, keep order
  const seen = new Set();
  return list
    .map(e => ({ ...e, host: spaceHost(e.id) }))
    .filter(e => { const k = e.host.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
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
function extractUrl(out, host) {
  if (!out) return null;
  if (Array.isArray(out)) out = out[0];
  if (!out) return null;
  if (typeof out === 'string') return out;                     // data: or full url
  if (out.url) return out.url;                                 // gradio FileData
  if (out.path) return host + '/file=' + out.path;             // older gradio
  if (out.name) return host + '/file=' + out.name;
  if (out.image) return extractUrl(out.image, host);           // nested
  return null;
}

/* Call ONE space by its direct .hf.space host. Resolves to an image url, or throws. */
async function callSpace(entry, blob, Client, onStatus) {
  onStatus && onStatus('connecting', entry.id);
  const app = await Client.connect(entry.host);
  const args = entry.args(blob);
  onStatus && onStatus('processing', entry.id);

  let result;
  // Try the common endpoint shapes in turn.
  const attempts = ['/predict', 0, '/run', 1];
  let lastErr;
  for (const ep of attempts) {
    try { result = await app.predict(ep, args); lastErr = null; break; }
    catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;

  const data = result && result.data;
  const out = Array.isArray(data) ? (data.find(Boolean) ?? data[0]) : data;
  const url = extractUrl(out, entry.host);
  if (!url) throw new Error('no_output');
  return url;
}

/* Turn a remote image URL into a canvas-safe, downloadable local blob: URL.
   The browser fetches the bytes straight from Hugging Face — no host in the
   middle (that's what kept us off any bandwidth cap). If the Space doesn't send
   CORS headers we fall back to a same-origin /api/proxy when one exists. */
async function resolveImage(url) {
  if (url.startsWith('data:') || url.startsWith('blob:')) return url;
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (r.ok) { const b = await r.blob(); if (b && b.size) return URL.createObjectURL(b); }
  } catch (e) { /* CORS or network — try a proxy if the host has one */ }
  // Same-origin proxy fallback (only works on a host that provides /api/*).
  if (typeof location !== 'undefined' && /^https?:/.test(location.protocol)) {
    const prox = '/api/proxy?url=' + encodeURIComponent(url);
    try {
      const r2 = await fetch(prox);
      if (r2.ok) { const b2 = await r2.blob(); if (b2 && b2.size) return URL.createObjectURL(b2); }
    } catch (e2) { /* no proxy here */ }
  }
  // Last resort: hand back the raw URL (display works even if canvas can't).
  return url;
}

/* Restore a source canvas via the free HF chain. Resolves to a local, canvas-
   safe image URL safe for the polish pass + download. */
export async function hfRestore(sourceCanvas, { space, version = 'v1.4', scale = 4, cap = 1024, onStatus } = {}) {
  const { Client } = await gradio();
  const blob = await canvasToBlob(prepped(sourceCanvas, cap));
  const entries = chain(space, version, scale);

  const errs = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    try {
      const url = await callSpace(entry, blob, Client, (st, id) => {
        // surface which server + that we're falling through the chain
        onStatus && onStatus(st, id, i, entries.length);
      });
      onStatus && onStatus('fetching', entry.id, i, entries.length);
      return await resolveImage(url);
    } catch (e) {
      errs.push((entry.id.split('/').pop()) + ': ' + (e && e.message ? e.message : 'failed'));
      // try the next space in the chain
    }
  }
  throw new Error('all servers busy or asleep — ' + errs.join(' · '));
}
