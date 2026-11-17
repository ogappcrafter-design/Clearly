# Clearly

**Real AI photo restoration and upscaling — 100% in your browser.**

Clearly rebuilds detail in blurry, pixelated, grainy and low-resolution photos and upscales
them to 4K. Everything runs **on the viewer's own device** — no uploads, no accounts, no
per-image limits, and your photos never leave your machine.

## Two engines

| Engine | What it does | Speed | Needs download |
|--------|--------------|-------|----------------|
| **AI Restore** | A real super-resolution neural network (Swin2SR, 4×) that *reconstructs* plausible detail — best for faces, text and distant subjects. Runs on your GPU via WebGPU, with a CPU fallback. | Slower | Model downloads once (~a minute), then cached |
| **Instant Enhance** | Classical pipeline: high-quality upscale + edge-preserving de-noise + deconvolution sharpening + clarity + color grading. | Instant | None |

Both feed a **live editor** — tune de-noise, sharpen, clarity, contrast, brightness and
saturation with an instant before/after preview, batch unlimited photos, and **chain passes**
(run a result back through as the new source). Download single images or the whole batch as a ZIP.

## How it works

- **No backend.** A static site. All image processing happens client-side in JavaScript + Canvas.
- **AI** uses [Transformers.js](https://huggingface.co/docs/transformers.js) to run the
  [`Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr`](https://huggingface.co/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr)
  ONNX model in the browser. Large images are **tiled** (with overlap context) so any size works
  without running out of memory.
- **WebGPU** gives GPU acceleration in Chrome/Edge. Other browsers fall back to WASM (works, slower).

## Honest limitations

- AI super-resolution *invents* plausible detail; it is not forensic recovery of information that
  isn't there. It makes soft/low-res/compressed photos dramatically clearer, but it can't
  guarantee a true likeness from an extremely degraded source.
- For multi-threaded WASM speed, cross-origin isolation headers would be needed; they're left off
  to keep cross-origin model loading robust. WebGPU (the fast path) doesn't need them.

## Max Quality (cloud) engine

The **Max Quality** engine runs top-tier models (Real-ESRGAN + GFPGAN face restoration)
on a cloud GPU via [Replicate](https://replicate.com), so it delivers full quality on **any
device, including phones**. It's served by three zero-config serverless functions in `/api`
(`restore`, `status`, `proxy`).

To enable it, set one environment variable on the deployment:

- `REPLICATE_API_TOKEN` — a token from [replicate.com/account/api-tokens](https://replicate.com/account/api-tokens)

On Vercel: Project → Settings → Environment Variables → add `REPLICATE_API_TOKEN` → redeploy.
Until it's set, the Max Quality engine shows an in-app setup card; the free in-browser **AI
Restore** and **Instant Enhance** engines work without any key. Cost is roughly 1–2¢ per photo,
billed to the token owner's Replicate account.

## Develop / run

Pure static — no build step.

```bash
# any static server works, e.g.:
npx serve .
# or
python3 -m http.server 8080
```

Open `http://localhost:8080`.

## Deploy

Deploys as a **static site** anywhere. On Vercel: import the repo, framework preset **Other**,
no build command, output directory = repository root.

---

Built with [Claude Code](https://claude.com/claude-code).
