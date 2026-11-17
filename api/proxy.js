// Clearly — image proxy
// Streams the finished Replicate output image back through our own origin so the
// browser can draw it to a canvas and download it without cross-origin issues.
// GET ?url=<replicate output url>   (only replicate hosts are allowed)

const ALLOWED = /^https:\/\/([a-z0-9.-]+\.hf\.space|huggingface\.co|replicate\.delivery|[a-z0-9.-]+\.replicate\.(com|delivery))\//i;

module.exports = async (req, res) => {
  const url = req.query && req.query.url;
  if (!url || !ALLOWED.test(url)) { res.status(400).json({ error: 'bad_url' }); return; }
  try {
    const r = await fetch(url);
    if (!r.ok) { res.status(r.status).json({ error: 'fetch_failed' }); return; }
    const type = r.headers.get('content-type') || 'image/png';
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).send(buf);
  } catch (e) {
    res.status(500).json({ error: 'server', detail: String(e && e.message || e) });
  }
};
