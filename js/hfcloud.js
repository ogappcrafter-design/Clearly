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

/* ---- the fallback chain. Each entry knows how to build its own args. ---- */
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
  // de-dupe by id, keep order
  const seen = new Set();
  return list.filter(e => { const k = e.id.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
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
  if (Array.isArray(out)) out = out[0];
  if (!out) return null;
  if (typeof out === 'string') return out;                       // data: or full url
  if (out.url) return out.url;                                   // gradio FileData
  if (out.path) return spaceHost(space) + '/file=' + out.path;   // older gradio
  if (out.name) return spaceHost(space) + '/file=' + out.name;
  if (out.image) return extractUrl(out.image, space);            // nested
  return null;
}

/* Call ONE space. Resolves to a usable image url, or throws. */
async function callSpace(entry, blob, Client, onStatus) {
  onStatus && onStatus('connecting', entry.id);
  const app = await Client.connect(entry.id);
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
  const url = extractUrl(out, entry.id);
  if (!url) throw new Error('no_output');
  return url;
}

/* Restore a source canvas via the free HF chain. Resolves to a same-origin
   image URL (through our proxy) safe for canvas + download. */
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
      if (url.startsWith('data:')) return url;
      return '/api/proxy?url=' + encodeURIComponent(url);
    } catch (e) {
      errs.push((entry.id.split('/').pop()) + ': ' + (e && e.message ? e.message : 'failed'));
      // try the next space in the chain
    }
  }
  throw new Error('all servers busy or asleep — ' + errs.join(' · '));
}
