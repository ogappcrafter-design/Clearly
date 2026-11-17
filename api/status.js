// Clearly — cloud AI restore (poll a prediction)
// GET ?id=<prediction id>  -> { status, output, error }

module.exports = async (req, res) => {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) { res.status(501).json({ error: 'not_configured' }); return; }
  const id = req.query && req.query.id;
  if (!id) { res.status(400).json({ error: 'no_id' }); return; }

  try {
    const r = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(id)}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { res.status(r.status).json({ error: 'replicate', detail: data && data.detail }); return; }
    // real-esrgan output is a single URL string
    const output = Array.isArray(data.output) ? data.output[0] : data.output;
    res.status(200).json({ status: data.status, output, error: data.error || null });
  } catch (e) {
    res.status(500).json({ error: 'server', detail: String(e && e.message || e) });
  }
};
