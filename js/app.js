/* ============================================================================
   Clearly — app orchestration
   ========================================================================== */
import { processClassical, finishPass, targetDims, MAXEDGE_4K, MAXEDGE_8K } from './classical.js';

const PROXY_MAX = 1000, THUMB = 160;
const $ = s => document.querySelector(s);
const yield_ = () => new Promise(r => setTimeout(r, 0));

/* lazy AI module (pulls in the transformers.js library only when first used) */
let _aiMod = null;
async function getAI() { if (!_aiMod) _aiMod = await import('./ai.js'); return _aiMod; }
const hasWebGPU = () => typeof navigator !== 'undefined' && !!navigator.gpu;

/* ---------- splash sparks ---------- */
(function sparks() {
  const c = $('#sparks'); if (!c) return;
  const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const x = c.getContext('2d'); let W, H, ps = [];
  const size = () => { W = c.width = c.clientWidth * devicePixelRatio; H = c.height = c.clientHeight * devicePixelRatio; };
  const seed = () => { ps = []; const n = reduce ? 0 : Math.min(70, Math.floor(W * H / 42000));
    for (let i = 0; i < n; i++) ps.push({ x: Math.random() * W, y: Math.random() * H, vy: -(.2 + Math.random() * .7) * devicePixelRatio, r: (.6 + Math.random() * 1.8) * devicePixelRatio, a: Math.random() }); };
  size(); seed(); addEventListener('resize', () => { size(); seed(); });
  (function loop() {
    if ($('#splash').classList.contains('hide')) return;
    x.clearRect(0, 0, W, H);
    for (const p of ps) { p.y += p.vy; p.a += .01; if (p.y < -5) { p.y = H + 5; p.x = Math.random() * W; }
      const fl = .5 + .5 * Math.sin(p.a * 3);
      x.beginPath(); x.arc(p.x, p.y, p.r, 0, 7); x.fillStyle = `rgba(${90 + fl * 60 | 0},${180 + fl * 50 | 0},255,${.22 + fl * .4})`; x.fill(); }
    requestAnimationFrame(loop);
  })();
})();

function enter() { const s = $('#splash'); s.classList.add('hide'); $('#app').hidden = false; setDevBadge(); setTimeout(() => s.style.display = 'none', 650); }
$('#enterBtn').addEventListener('click', enter);

function setDevBadge() {
  const b = $('#devBadge');
  if (hasWebGPU()) { b.textContent = '⚡ GPU accelerated'; b.className = 'devbadge gpu'; }
  else { b.textContent = 'CPU mode · slower AI'; b.className = 'devbadge cpu'; b.title = 'For fast AI, use Chrome or Edge (WebGPU).'; }
}

/* ---------- theme ---------- */
$('#themeBtn').addEventListener('click', () => {
  const r = document.documentElement;
  const dark = r.getAttribute('data-theme') === 'dark' || (!r.getAttribute('data-theme') && matchMedia('(prefers-color-scheme:dark)').matches);
  r.setAttribute('data-theme', dark ? 'light' : 'dark');
});

/* ================= STATE ================= */
const PRESETS = {
  distant: { label: 'Distant & Blurry', desc: 'long-range softness', scale: 2, denoise: 12, sharpen: 95, clarity: 35, brightness: 0, contrast: 8, saturation: 6 },
  pixel: { label: 'Pixelated', desc: 'blocky / low-res', scale: 3, denoise: 22, sharpen: 60, clarity: 20, brightness: 0, contrast: 6, saturation: 4 },
  soft: { label: 'Soft / Out of focus', desc: 'gentle blur', scale: 2, denoise: 6, sharpen: 125, clarity: 28, brightness: 0, contrast: 6, saturation: 6 },
  old: { label: 'Old Photo', desc: 'faded & grainy', scale: 2, denoise: 16, sharpen: 70, clarity: 30, brightness: 4, contrast: 12, saturation: 12 },
  max: { label: 'Max Detail', desc: 'push everything', scale: 4, denoise: 4, sharpen: 150, clarity: 45, brightness: 0, contrast: 8, saturation: 8 },
  gentle: { label: 'Gentle Lift', desc: 'subtle cleanup', scale: 2, denoise: 8, sharpen: 45, clarity: 14, brightness: 0, contrast: 4, saturation: 4 },
};
const DEF = { engine: 'hf', hfScale: 4, hfSpace: '', cloudScale: 4, faceEnhance: true, scale: 2, maxEdge: MAXEDGE_4K, aiSize: 1024, denoise: 6, sharpen: 72, clarity: 26, brightness: 0, contrast: 6, saturation: 4, preset: null, k8: false };

let items = [], activeId = null, uid = 1, busy = false;

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2400); }
function finishingOf(s) { return { denoise: s.denoise, sharpen: s.sharpen, clarity: s.clarity, brightness: s.brightness, contrast: s.contrast, saturation: s.saturation }; }

/* ---------- file intake ---------- */
function loadFiles(files) {
  const arr = [...files].filter(f => f.type.startsWith('image/'));
  if (!arr.length) { toast('No images found in that drop.'); return; }
  let loaded = 0;
  arr.forEach(file => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const src = document.createElement('canvas'); src.width = img.naturalWidth; src.height = img.naturalHeight;
      src.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      const it = { id: uid++, name: file.name.replace(/\.[^.]+$/, ''), src, proxy: makeProxy(src), thumb: makeThumb(src),
        settings: { ...DEF }, resultBlob: null, resultURL: null, resultDim: null, resultKind: null, status: 'ready' };
      items.push(it); renderRail();
      if (activeId === null) setActive(it.id);
      updateDownloadAll();
      if (++loaded === arr.length) toast(arr.length + ' photo' + (arr.length > 1 ? 's' : '') + ' loaded');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast("Couldn't read " + file.name); };
    img.src = url;
  });
}
function makeProxy(src) {
  const lo = Math.max(src.width, src.height); if (lo <= PROXY_MAX) return src;
  const f = PROXY_MAX / lo, c = document.createElement('canvas'); c.width = Math.round(src.width * f); c.height = Math.round(src.height * f);
  const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c;
}
function makeThumb(src) {
  const lo = Math.max(src.width, src.height), f = Math.min(1, THUMB / lo);
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(src.width * f)); c.height = Math.max(1, Math.round(src.height * f));
  const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/* ---------- rail ---------- */
function renderRail() {
  const list = $('#railList'); $('#railCount').textContent = items.length; list.innerHTML = '';
  items.forEach(it => {
    const d = document.createElement('div'); d.className = 'thumb' + (it.id === activeId ? ' active' : ''); d.dataset.id = it.id;
    let badge = '';
    if (it.status === 'busy') badge = '<span class="badge busy">…</span>';
    else if (it.status === 'done') badge = (it.resultKind === 'ai' || it.resultKind === 'cloud' || it.resultKind === 'hf') ? `<span class="badge ai">${(it.resultKind === 'cloud' || it.resultKind === 'hf') ? 'HQ ✓' : 'AI ✓'}</span>` : '<span class="badge done">✓</span>';
    d.innerHTML = `<img src="${it.thumb}" alt="">${badge}<button class="rm" title="Remove" aria-label="Remove">✕</button>`;
    d.addEventListener('click', e => { if (e.target.classList.contains('rm')) return; setActive(it.id); });
    d.querySelector('.rm').addEventListener('click', e => { e.stopPropagation(); removeItem(it.id); });
    list.appendChild(d);
  });
}
function removeItem(id) {
  const it = items.find(i => i.id === id); if (it && it.resultURL) URL.revokeObjectURL(it.resultURL);
  items = items.filter(i => i.id !== id);
  if (activeId === id) { activeId = null; if (items.length) setActive(items[0].id); else resetEmpty(); }
  renderRail(); updateDownloadAll();
}
function resetEmpty() {
  activeId = null;
  $('#viewerInner').innerHTML = `<div class="dropzone" id="dropzone"><div class="big"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" width="30" height="30"><path d="M21 15V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10"/><circle cx="9" cy="9" r="2"/><path d="m3 17 5-5 4 4M17 18l2 2 4-4"/></svg></div><h2>Drop your photos here</h2><p>Add as many as you like — everything runs on your own device.</p><button class="btn primary" id="pickBtn2">Choose photos</button></div>`;
  $('#pickBtn2').addEventListener('click', () => $('#fileInput').click());
  wireDrop($('#dropzone')); $('#viewerFoot').hidden = true;
  $('#deckIn').innerHTML = '<div class="empty-deck">Add a photo to unlock the restoration controls.</div>';
}
function updateDownloadAll() { $('#downloadAllBtn').disabled = !items.some(i => i.resultBlob); }

/* ---------- active / viewer ---------- */
let previewTimer = null;
function setActive(id) {
  activeId = id; renderRail();
  const it = items.find(i => i.id === id); if (!it) return;
  buildViewer(it); renderDeck(it); updatePreview(it, true);
}
function buildViewer(it) {
  $('#viewerInner').innerHTML = `
    <div style="width:100%;display:flex;flex-direction:column;align-items:center;gap:14px">
      <div class="compare" id="compare">
        <span class="tag l">Original</span><span class="tag r">Preview</span>
        <canvas id="beforeC"></canvas>
        <div class="after" id="afterWrap"><canvas id="afterC"></canvas></div>
        <div class="handle" id="handle"></div>
      </div>
      <div id="resultSlot" style="width:100%;display:flex;justify-content:center"></div>
    </div>`;
  $('#viewerFoot').hidden = false; setupCompare();
  if (it.resultBlob) showResult(it);
}
function setupCompare() {
  const cmp = $('#compare'), handle = $('#handle'), after = $('#afterWrap'); let drag = false;
  const set = px => { const r = cmp.getBoundingClientRect(); const p = Math.max(0, Math.min(100, ((px - r.left) / r.width) * 100)); after.style.width = p + '%'; handle.style.left = p + '%'; };
  after.style.width = '50%'; handle.style.left = '50%';
  const down = e => { drag = true; set(e.touches ? e.touches[0].clientX : e.clientX); };
  const move = e => { if (!drag) return; if (e.touches) e.preventDefault(); set(e.touches ? e.touches[0].clientX : e.clientX); };
  cmp.addEventListener('mousedown', down); addEventListener('mousemove', move); addEventListener('mouseup', () => drag = false);
  cmp.addEventListener('touchstart', down, { passive: true }); cmp.addEventListener('touchmove', move, { passive: false }); addEventListener('touchend', () => drag = false);
}
function drawInto(id, source) { const c = $(id); if (!c) return; c.width = source.width; c.height = source.height; c.getContext('2d').drawImage(source, 0, 0); }

async function updatePreview(it, immediate) {
  const run = async () => {
    if (!$('#beforeC') || activeId !== it.id) return;
    drawInto('#beforeC', it.proxy);
    const out = await finishPass(it.proxy, finishingOf(it.settings), null);
    if (activeId !== it.id) return;
    drawInto('#afterC', out);
    const w = $('#beforeC').clientWidth; const a = $('#afterC'); a.style.width = w + 'px'; a.style.height = 'auto';
    // dim info
    let td;
    if (it.settings.engine === 'hf') { const cap = 1024, sc = it.settings.hfScale || 4; const lo = Math.max(it.src.width, it.src.height);
      const bw = lo > cap ? Math.round(it.src.width * cap / lo) : it.src.width, bh = lo > cap ? Math.round(it.src.height * cap / lo) : it.src.height;
      td = { w: bw * sc, h: bh * sc }; }
    else if (it.settings.engine === 'cloud') { const cap = 1280, sc = it.settings.cloudScale || 4; const lo = Math.max(it.src.width, it.src.height);
      const bw = lo > cap ? Math.round(it.src.width * cap / lo) : it.src.width, bh = lo > cap ? Math.round(it.src.height * cap / lo) : it.src.height;
      td = { w: bw * sc, h: bh * sc }; }
    else if (it.settings.engine === 'ai') { const sc = hasWebGPU() ? 4 : 2; const cap = hasWebGPU() ? it.settings.aiSize : Math.min(it.settings.aiSize, 640);
      const lo = Math.max(it.src.width, it.src.height);
      const bw = lo > cap ? Math.round(it.src.width * cap / lo) : it.src.width, bh = lo > cap ? Math.round(it.src.height * cap / lo) : it.src.height;
      td = { w: bw * sc, h: bh * sc }; }
    else td = targetDims(it.src.width, it.src.height, it.settings.scale, it.settings.maxEdge);
    $('#dimInfo').textContent = `${it.src.width}×${it.src.height}  →  ~${td.w}×${td.h}`;
    status(it);
  };
  if (immediate) await run(); else { clearTimeout(previewTimer); previewTimer = setTimeout(run, 140); }
}
function status(it) {
  const chip = $('#statusChip'); if (!chip) return;
  if (it.status === 'busy') chip.innerHTML = '<span class="spin"></span> Working…';
  else if (it.status === 'done') chip.innerHTML = `<span style="color:var(--good)">●</span> ${(it.resultKind === 'cloud' || it.resultKind === 'hf') ? 'Full-quality restore' : it.resultKind === 'ai' ? 'AI restore' : 'Enhanced'} ready`;
  else chip.innerHTML = '<span style="color:var(--accent)">●</span> Live preview';
}

/* ---------- deck ---------- */
function sl(key, label, min, max, val) {
  return `<div class="slider"><div class="lab"><b>${label}</b><span class="v" id="v_${key}">${val}</span></div><input type="range" id="s_${key}" min="${min}" max="${max}" value="${val}"></div>`;
}
function renderDeck(it) {
  const s = it.settings;
  const hf = s.engine === 'hf', cloud = s.engine === 'cloud', ai = s.engine === 'ai';
  let scaleControl;
  if (hf) scaleControl = `<div class="group"><h3>Upscale</h3><div class="chips" id="hfScaleChips">
        ${[2, 4].map(n => `<button class="chip${s.hfScale === n ? ' on' : ''}" data-s="${n}">${n}×</button>`).join('')}
      </div>
      <div style="margin-top:12px"><label class="note" style="display:block;margin-bottom:5px">Hugging Face Space (advanced — use your own clone for reliability)</label>
      <input type="text" id="hfSpaceInput" value="${s.hfSpace || ''}" placeholder="leonelhs/GFPGAN" style="width:100%;padding:9px 11px;border:1px solid var(--line2);border-radius:9px;background:var(--panel);color:var(--fg);font-size:12.5px"></div></div>`;
  else if (cloud) scaleControl = `<div class="group"><h3>Upscale</h3><div class="chips" id="cloudScaleChips">
        ${[2, 4].map(n => `<button class="chip${s.cloudScale === n ? ' on' : ''}" data-s="${n}">${n}×</button>`).join('')}
      </div>
      <div class="toggle-row" style="margin-top:12px"><button class="sw${s.faceEnhance ? ' on' : ''}" id="faceSw" aria-label="Face enhancement"><i></i></button><span>Face enhancement <b style="color:var(--fg)">(GFPGAN)</b> — rebuilds blurry faces</span></div></div>`;
  else if (ai) scaleControl = `<div class="group"><h3>AI detail size</h3><div class="chips" id="aiSizeChips">
        ${[['768', 'Fast'], ['1024', 'Balanced'], ['1536', 'HD']].map(([v, lbl]) => `<button class="chip${s.aiSize == v ? ' on' : ''}" data-v="${v}">${lbl}<br><span style="font-size:10px;font-weight:500;opacity:.7">${v}px</span></button>`).join('')}
      </div><div class="note" style="margin-top:8px">Bigger = more detail but slower. On a phone, keep it on <b>Fast</b>.</div></div>`;
  else scaleControl = `<div class="group"><h3>Output scale</h3><div class="chips" id="scaleChips">
        ${[1, 2, 3, 4].map(n => `<button class="chip${s.scale === n ? ' on' : ''}" data-s="${n}">${n}×</button>`).join('')}
      </div><div style="display:flex;align-items:center;gap:9px;margin-top:10px;font-size:12.5px;color:var(--muted)"><button class="chip" id="k8" style="flex:0 0 auto;width:auto;padding:6px 12px;${s.k8 ? 'border-color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent)' : ''}">8K</button><span>Allow up to 8K (slower)</span></div></div>`;

  const finishHdr = (hf || cloud) ? 'Finishing (optional)' : ai ? 'Finishing (after AI)' : 'Fine tune';
  $('#deckIn').innerHTML = `
    <div class="group"><h3>Engine</h3><div class="engine-sw stack" id="engineSw">
      <button class="${hf ? 'on ai' : ''}" data-e="hf">✦ Free Cloud <span class="ebadge">FREE</span><small>restore · upscale · depixelate · any phone · $0</small></button>
      <button class="${cloud ? 'on ai' : ''}" data-e="cloud">✦ Max Quality <span class="ebadge">FAST</span><small>fastest · ~1–2¢ a photo</small></button>
      <button class="${ai ? 'on ai' : ''}" data-e="ai">AI Restore <span style="opacity:.6">(browser)</span><small>free · best on a computer</small></button>
      <button class="${(!hf && !cloud && !ai) ? 'on' : ''}" data-e="fx">Instant Enhance<small>free · fast · on-device</small></button>
    </div>
    ${hf ? `<div class="ai-note" style="margin-top:10px">Runs real AI models (<b>GFPGAN + Real-ESRGAN</b>, with a <b>CodeFormer</b> backup) on Hugging Face's free GPUs — <b>repair, restore, upscale &amp; depixelate</b> on <b>any phone, $0, no key</b>. Then it auto-<b>polishes</b> the result (sharpen + clarity). If one free server is asleep it falls through to a backup, so it can take 30–90s — the first photo may wait ~30s to wake a server. Shines on <b>faces &amp; people</b>.</div>` : ''}
    ${cloud ? `<div class="ai-note" style="margin-top:10px">Runs <b>Real-ESRGAN + GFPGAN</b> on a dedicated cloud GPU — fastest, highest quality, any device. One-time key setup (about 1–2¢ per photo). Tap <b>Restore</b> and it walks you through it.</div>` : ''}
    ${ai ? `<div class="ai-note" style="margin-top:10px">${hasWebGPU()
        ? 'Runs a real model <b>in your browser</b> on your GPU. Free, private, no upload. First run downloads it once.'
        : '📱 <b>Phone mode.</b> The in-browser AI is too heavy for most phones. Use <b>Free Cloud</b> for full quality on your phone at $0.'}</div>` : ''}
    </div>
    ${scaleControl}
    <div class="group"><h3>${finishHdr}</h3>
      ${sl('denoise', 'De-noise / smooth', 0, 40, s.denoise)}
      ${sl('sharpen', 'Sharpen', 0, 200, s.sharpen)}
      ${sl('clarity', 'Clarity', 0, 80, s.clarity)}
      ${sl('contrast', 'Contrast', -50, 50, s.contrast)}
      ${sl('brightness', 'Brightness', -50, 50, s.brightness)}
      ${sl('saturation', 'Saturation', -50, 60, s.saturation)}
    </div>
    ${(!cloud && !ai) ? `<div class="group"><h3>Quick presets</h3><div class="presets" id="presets">
      ${Object.entries(PRESETS).map(([k, p]) => `<button class="preset${s.preset === k ? ' on' : ''}" data-p="${k}">${p.label}<small>${p.desc}</small></button>`).join('')}
    </div></div>` : ''}
    <div class="deck-actions">
      <button class="btn ${(hf || cloud || ai) ? 'violet' : 'primary'}" id="runBtn">${hf ? '✦ Restore — Free Cloud' : cloud ? '✦ Restore — Max Quality' : ai ? '✨ Restore with AI' : '⚡ Render enhancement'}</button>
      <div class="mini">
        <button class="btn" id="chainBtn" ${it.resultBlob ? '' : 'disabled'} title="Feed the result back in as the new source">↻ Result as source</button>
        <button class="btn" id="applyAll">Apply to all</button>
      </div>
      <div class="note">${(hf || cloud) ? 'Your photo is sent to a cloud server, restored at full quality, and returned to download.' : 'Tune with the sliders (live preview updates instantly), then render the full-resolution result.'}</div>
    </div>`;

  // engine switch
  $('#engineSw').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    if (s.engine === b.dataset.e) return; s.engine = b.dataset.e;
    renderDeck(it); updatePreview(it, false);
  }));
  // per-engine controls
  if (hf) {
    $('#hfScaleChips').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
      s.hfScale = +b.dataset.s; $('#hfScaleChips').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); updatePreview(it, false);
    }));
    const si = $('#hfSpaceInput'); if (si) si.addEventListener('change', () => { s.hfSpace = si.value.trim(); });
  } else if (cloud) {
    $('#cloudScaleChips').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
      s.cloudScale = +b.dataset.s; $('#cloudScaleChips').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); updatePreview(it, false);
    }));
    $('#faceSw').addEventListener('click', () => { s.faceEnhance = !s.faceEnhance; $('#faceSw').classList.toggle('on', s.faceEnhance); });
  } else if (ai) {
    $('#aiSizeChips').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
      s.aiSize = +b.dataset.v; $('#aiSizeChips').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); updatePreview(it, false);
    }));
  } else {
    $('#scaleChips').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
      s.scale = +b.dataset.s; s.preset = null; $('#scaleChips').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); updatePreview(it, false);
    }));
    $('#k8').addEventListener('click', () => { s.k8 = !s.k8; s.maxEdge = s.k8 ? MAXEDGE_8K : MAXEDGE_4K; renderDeck(it); updatePreview(it, false); });
  }
  // sliders
  ['denoise', 'sharpen', 'clarity', 'contrast', 'brightness', 'saturation'].forEach(key => {
    const el = $('#s_' + key); el.addEventListener('input', () => { s[key] = +el.value; s.preset = null; $('#v_' + key).textContent = el.value;
      const pr = $('#presets'); if (pr) pr.querySelectorAll('.preset').forEach(p => p.classList.remove('on')); updatePreview(it, false); });
  });
  // presets
  const pr = $('#presets'); if (pr) pr.querySelectorAll('.preset').forEach(b => b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.p]; Object.assign(s, { denoise: p.denoise, sharpen: p.sharpen, clarity: p.clarity, brightness: p.brightness, contrast: p.contrast, saturation: p.saturation, scale: p.scale, preset: b.dataset.p });
    s.maxEdge = s.k8 ? MAXEDGE_8K : MAXEDGE_4K; renderDeck(it); updatePreview(it, false);
  }));
  // actions
  $('#runBtn').addEventListener('click', () => render(it));
  $('#chainBtn').addEventListener('click', () => chain(it));
  $('#applyAll').addEventListener('click', () => applyToAll(it));
}

/* ---------- progress ui ---------- */
function setProg(v) { const w = $('#progWrap'), b = $('#progBar'); if (!w) return; w.hidden = false; b.style.width = Math.round(v * 100) + '%'; }
function setChip(html) { const c = $('#statusChip'); if (c) c.innerHTML = html; }

/* ---------- render ---------- */
async function render(it) {
  if (busy) return; busy = true; it.status = 'busy'; renderRail(); setBtns(true);
  try {
    let out;
    if (it.settings.engine === 'hf') out = await renderHF(it);
    else if (it.settings.engine === 'cloud') out = await renderCloud(it);
    else if (it.settings.engine === 'ai') out = await renderAI(it);
    else out = await processClassical(it.src, it.settings, (label, p) => { setChip(`<span class="spin"></span> ${label}…`); setProg(p); });
    await storeResult(it, out, it.settings.engine);
    toast('Rendered ' + it.resultDim.w + '×' + it.resultDim.h);
  } catch (e) {
    console.error(e); it.status = 'ready';
    if (e && e.message === '__setup__') { /* setup card is already shown */ }
    else if (it.settings.engine === 'hf') toast('Free Cloud failed: ' + (e && e.message ? e.message : 'the HF Space may be waking up — try again in a moment'));
    else if (it.settings.engine === 'cloud') toast('Cloud restore failed: ' + (e && e.message || 'see console'));
    else if (it.settings.engine === 'ai') toast('AI failed: ' + (e && e.message || 'see console'));
    else toast('Render failed — try a lower scale');
  }
  busy = false; setBtns(false); const w = $('#progWrap'); if (w) w.hidden = true; renderRail(); status(it); updateDownloadAll();
}
async function renderAI(it) {
  const ai = await getAI();
  const cap = hasWebGPU() ? it.settings.aiSize : Math.min(it.settings.aiSize, 640);
  if (!hasWebGPU()) toast('Phone mode — loading the Lite AI model. Full quality needs Chrome/Edge on a computer.');
  if (!ai.isModelLoaded()) {
    setChip('<span class="spin"></span> Downloading AI model…'); setProg(0.02);
    await ai.loadModel((frac) => { setChip(`<span class="spin"></span> Downloading AI model… ${Math.round(frac * 100)}%`); setProg(0.02 + frac * 0.2); });
  }
  const base = ai.prepareSource(it.src, cap);
  setChip('<span class="spin"></span> Restoring with AI…'); setProg(0.24);
  let out = await ai.upscaleAI(base, { onTile: (d, t) => { setChip(`<span class="spin"></span> Restoring… tile ${d}/${t}`); setProg(0.24 + (d / t) * 0.66); } });
  const fin = finishingOf(it.settings);
  if (fin.denoise || fin.sharpen || fin.clarity || fin.brightness || fin.contrast || fin.saturation) {
    setChip('<span class="spin"></span> Finishing…'); setProg(0.93); out = await finishPass(out, fin, null);
  }
  return out;
}
async function renderHF(it) {
  const hf = await import('./hfcloud.js');
  setChip('<span class="spin"></span> Connecting to free server…'); setProg(0.08);
  const url = await hf.hfRestore(it.src, {
    space: it.settings.hfSpace,
    scale: it.settings.hfScale || 4,
    onStatus: (st, id, i, n) => {
      const name = id ? id.split('/').pop() : '';
      const backup = (n > 1 && i > 0) ? ` (backup ${i + 1}/${n})` : '';
      const label = st === 'connecting'
        ? `waking the free server${backup} — can take ~30s`
        : st === 'processing'
          ? `restoring on GPU${name ? ' · ' + name : ''}`
          : st === 'fetching'
            ? 'downloading your restored photo'
            : st;
      setChip(`<span class="spin"></span> ${label}…`);
      setProg(st === 'processing' ? 0.55 : st === 'fetching' ? 0.72 : 0.22 + i * 0.05);
    },
  });
  setProg(0.85);
  let canvas = await urlToCanvas(url);
  const fin = finishingOf(it.settings);
  if (fin.denoise || fin.sharpen || fin.clarity || fin.brightness || fin.contrast || fin.saturation) {
    setChip('<span class="spin"></span> Polishing — sharpen &amp; depixelate…'); canvas = await finishPass(canvas, fin, null);
  }
  return canvas;
}
async function renderCloud(it) {
  const cloud = await import('./cloud.js');
  setChip('<span class="spin"></span> Sending to cloud…'); setProg(0.08);
  let url;
  try {
    url = await cloud.cloudRestore(it.src, {
      scale: it.settings.cloudScale || 4,
      face_enhance: it.settings.faceEnhance !== false,
      onStatus: st => {
        const label = st === 'processing' ? 'restoring on GPU' : st === 'starting' ? 'warming up GPU' : st;
        setChip(`<span class="spin"></span> Cloud AI: ${label}…`);
        setProg(st === 'processing' ? 0.55 : st === 'starting' ? 0.22 : 0.4);
      },
    });
  } catch (e) {
    if (e && e.message === 'NOT_CONFIGURED') { showCloudSetup(it); throw new Error('__setup__'); }
    throw e;
  }
  setProg(0.85);
  let canvas = await urlToCanvas(url);
  const fin = finishingOf(it.settings);
  if (fin.denoise || fin.sharpen || fin.clarity || fin.brightness || fin.contrast || fin.saturation) {
    setChip('<span class="spin"></span> Finishing…'); canvas = await finishPass(canvas, fin, null);
  }
  return canvas;
}
function urlToCanvas(url) {
  return new Promise((res, rej) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); res(c); };
    img.onerror = () => rej(new Error('image_load_failed'));
    img.src = url;
  });
}
function showCloudSetup(it) {
  const slot = $('#resultSlot'); if (!slot || activeId !== it.id) return;
  slot.innerHTML = `<div class="result"><div class="rhead">⚙️ One-time setup — switch on Max Quality</div>
    <div style="padding:14px 16px;font-size:13px;line-height:1.65;color:var(--muted)">
      Max Quality runs on a cloud GPU, so it needs an API key. It's <b>yours</b> — your photos aren't shared, and the bill (about 1–2¢ a photo) is on your own account. ~3 minutes:
      <ol style="margin:12px 0 0;padding-left:20px;color:var(--fg)">
        <li>Make a free account at <b>replicate.com</b> and add a few dollars of credit (hundreds of photos).</li>
        <li>Copy your token from <b>replicate.com/account/api-tokens</b>.</li>
        <li>In <b>Vercel → the “clearly” project → Settings → Environment Variables</b>, add &nbsp;<code>REPLICATE_API_TOKEN</code>&nbsp; = your token, and Save.</li>
        <li>Redeploy (Vercel → Deployments → ⋯ → Redeploy), then reload this page.</li>
      </ol>
      <div style="margin-top:12px;color:var(--fg)">Not ready? <b>Instant Enhance</b> works free right now, and the free online tools I gave you also do full-quality AI.</div>
    </div></div>`;
}
function storeResult(it, canvas, kind) {
  return new Promise(res => {
    canvas.toBlob(blob => {
      if (it.resultURL) URL.revokeObjectURL(it.resultURL);
      it.resultBlob = blob; it.resultURL = URL.createObjectURL(blob); it.resultDim = { w: canvas.width, h: canvas.height };
      it.resultKind = kind; it.status = 'done';
      if (activeId === it.id) showResult(it);
      res();
    }, 'image/jpeg', 0.95);
  });
}
function showResult(it) {
  const slot = $('#resultSlot'); if (!slot || activeId !== it.id) return;
  const pill = (it.resultKind === 'cloud' || it.resultKind === 'hf') ? '<span class="pill ai">Restored</span>' : it.resultKind === 'ai' ? '<span class="pill ai">AI restored</span>' : '<span class="pill fx">Enhanced</span>';
  slot.innerHTML = `<div class="result">
    <div class="rhead">Full-resolution result <span class="dim">· ${it.resultDim.w}×${it.resultDim.h}px</span>${pill}</div>
    <img src="${it.resultURL}" alt="Result">
    <div class="ractions">
      <button class="btn primary" id="dl1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>Download</button>
      <button class="btn" id="chain2">↻ Use as source</button>
    </div>
  </div>`;
  $('#dl1').addEventListener('click', () => downloadBlob(it.resultBlob, it.name + '-clearly.jpg'));
  $('#chain2').addEventListener('click', () => chain(it));
}

/* ---------- chain (run it back through) ---------- */
function chain(it) {
  if (!it.resultBlob) return;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
    it.src = c; it.proxy = makeProxy(c); it.thumb = makeThumb(c);
    if (it.resultURL) URL.revokeObjectURL(it.resultURL);
    it.resultBlob = null; it.resultURL = null; it.status = 'ready';
    it.settings.scale = 1; it.settings.engine = 'fx'; it.settings.preset = null; // already upscaled → polish pass
    renderRail(); renderDeck(it); updatePreview(it, true); updateDownloadAll();
    toast('Result is now the source — tweak and render again');
  };
  img.src = it.resultURL;
}

/* ---------- batch ---------- */
function applyToAll(src) {
  const s = src.settings;
  items.forEach(it => { if (it.id !== src.id) Object.assign(it.settings, { engine: s.engine, scale: s.scale, maxEdge: s.maxEdge, aiSize: s.aiSize, k8: s.k8, preset: s.preset, ...finishingOf(s) }); });
  toast('Settings applied to all ' + items.length + ' photos');
}

/* ---------- downloads ---------- */
function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
async function downloadAll() {
  const ready = items.filter(i => i.resultBlob);
  if (!ready.length) return;
  if (ready.length === 1) { downloadBlob(ready[0].resultBlob, ready[0].name + '-clearly.jpg'); return; }
  toast('Zipping ' + ready.length + ' photos…');
  try {
    const { default: JSZip } = await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm');
    const zip = new JSZip(); const seen = {};
    ready.forEach(it => { let n = it.name + '-clearly.jpg'; if (seen[n]) n = it.name + '-clearly-' + (seen[n]++) + '.jpg'; else seen[n] = 1; zip.file(n, it.resultBlob); });
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, 'clearly-batch.zip');
  } catch (e) { console.error(e); toast('ZIP failed — downloading individually'); ready.forEach((it, i) => setTimeout(() => downloadBlob(it.resultBlob, it.name + '-clearly.jpg'), i * 400)); }
}
function setBtns(on) { ['#runBtn', '#downloadAllBtn', '#addBtn'].forEach(sel => { const el = $(sel); if (el) el.disabled = on; }); if (!on) updateDownloadAll(); }

/* ---------- drag & drop / inputs ---------- */
function wireDrop(zone) {
  if (!zone) return;
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('drag'); }));
  zone.addEventListener('drop', e => loadFiles(e.dataTransfer.files));
}
wireDrop($('#dropzone')); wireDrop($('.viewer'));
$('#pickBtn').addEventListener('click', () => $('#fileInput').click());
$('#addBtn').addEventListener('click', () => $('#fileInput').click());
$('#railAdd').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', e => { loadFiles(e.target.files); e.target.value = ''; });
$('#downloadAllBtn').addEventListener('click', downloadAll);
