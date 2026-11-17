// Clearly — cloud AI restore (start a prediction)
// Runs a top-tier super-resolution + face-restoration model on a cloud GPU via
// Replicate, so any phone gets full quality. Needs env REPLICATE_API_TOKEN.
// POST { image: dataURL, scale?: number, face_enhance?: boolean }
//  -> { id, status, get }   | 501 { error: "not_configured" }

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) { res.status(501).json({ error: 'not_configured' }); return; }

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) { body = {}; } }
    const { image, scale = 4, face_enhance = true } = body || {};
    if (!image || typeof image !== 'string') { res.status(400).json({ error: 'no_image' }); return; }

    const r = await fetch('https://api.replicate.com/v1/models/nightmareai/real-esrgan/predictions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: { image, scale: Math.max(1, Math.min(10, Number(scale) || 4)), face_enhance: !!face_enhance } }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { res.status(r.status).json({ error: 'replicate', detail: data && (data.detail || data.title) || 'request failed' }); return; }
    res.status(200).json({ id: data.id, status: data.status, get: data.urls && data.urls.get });
  } catch (e) {
    res.status(500).json({ error: 'server', detail: String(e && e.message || e) });
  }
};
