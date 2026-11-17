/* ============================================================================
   Clearly — cloud engine client
   Talks to our own /api serverless functions, which run a top-tier model
   (Real-ESRGAN + face restoration) on a cloud GPU. Works on any device.
   ========================================================================== */

function prepped(src, cap) {
  const lo = Math.max(src.width, src.height);
  if (lo <= cap) return src;
  const f = cap / lo, c = document.createElement('canvas');
  c.width = Math.round(src.width * f); c.height = Math.round(src.height * f);
  const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/* Restore a source canvas via the cloud. Resolves to a same-origin image URL
   (through our proxy) that is safe to draw to canvas and download.
   Throws Error('NOT_CONFIGURED') if the server has no API key yet. */
export async function cloudRestore(sourceCanvas, { scale = 4, face_enhance = true, cap = 1280, onStatus } = {}) {
  const img = prepped(sourceCanvas, cap);
  const dataURL = img.toDataURL('image/jpeg', 0.92);

  const start = await fetch('/api/restore', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: dataURL, scale, face_enhance }),
  });
  if (start.status === 501) throw new Error('NOT_CONFIGURED');
  const s = await start.json().catch(() => ({}));
  if (!start.ok) throw new Error(s.detail || s.error || 'start_failed');

  const id = s.id;
  if (!id) throw new Error('no_prediction_id');
  onStatus && onStatus('starting');

  const t0 = Date.now();
  while (Date.now() - t0 < 180000) {
    await new Promise(r => setTimeout(r, 1800));
    const st = await fetch('/api/status?id=' + encodeURIComponent(id));
    const d = await st.json().catch(() => ({}));
    if (!st.ok) throw new Error(d.detail || d.error || 'poll_failed');
    onStatus && onStatus(d.status || 'processing');
    if (d.status === 'succeeded') {
      if (!d.output) throw new Error('no_output');
      return '/api/proxy?url=' + encodeURIComponent(d.output);
    }
    if (d.status === 'failed' || d.status === 'canceled') throw new Error((d.error && String(d.error)) || 'restore_failed');
  }
  throw new Error('timeout');
}
