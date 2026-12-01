<p align="center">
  <img src="app/public/favicon.svg" alt="Folio" width="72" height="72" />
</p>

<h1 align="center">Folio</h1>

<p align="center">
  <strong>Private PDF tools that stay on your device.</strong><br />
  Merge, split, rearrange, rotate, edit metadata, and build PDFs from images — entirely in your browser.<br />
  Your files never leave your device.
</p>

> When you're online, Folio loads a cookieless Cloudflare analytics script that counts visits only — no cookies, no personal data, and your documents never leave your device.

<p align="center">
  <a href="https://folio-pdf.pages.dev/" target="_blank" rel="noopener">
    <img src="https://img.shields.io/badge/Open-folio--pdf.pages.dev-d9902d?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Open Folio" />
  </a>
  <img src="https://img.shields.io/badge/version-1.12.12-d9902d?style=for-the-badge" alt="Version" />
  <img src="https://img.shields.io/badge/engine-Rust%20WASM-b7410e?style=for-the-badge" alt="Engine" />
  <img src="https://img.shields.io/badge/privacy-no%20uploads-16a34a?style=for-the-badge" alt="Privacy" />
</p>

---

## Why Folio?

Folio processes documents locally in your browser. The Progressive Web App works offline after it finishes saving its assets.

- 🔒 **Private by design** — files are processed in memory and discarded when you close the tab
- ⚡ **Fast** — your documents never take a network round-trip, no waiting on a server
- 📴 **Offline-capable** — installable PWA, works without a connection (the WASM engine is precached)
- 🪶 **Lightweight** — no account, no cookies; anonymous cookieless visit counts only

## Features

| Tool             | What it does                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| **Merge**        | Combine multiple PDFs into one document, in any order, with real progress, cancellation, and page counts  |
| **Split**        | Pick pages visually or carve a PDF by page ranges (one file per range), with structured validation errors |
| **Rearrange**    | Drag to reorder pages, preview at full resolution, then save                                              |
| **Rotate**       | Rotate individual pages or the whole document by quarter turns                                            |
| **Metadata**     | Read and edit titles, authors, dates, and other document properties (set / clear / leave unchanged)       |
| **Images → PDF** | Build one PDF from JPEG/PNG images — camera capture (scanic, on-device) or upload your photos as fallback |
| **Compress**     | _Coming in a future update_ — the action stays disabled rather than pretending to work                    |

> **Document scanning runs on [scanic](https://github.com/marquaye/scanic) (MIT © marquaye), fully on-device.** ML crop detection runs in workers during review. A miss keeps the full frame. Adjust corners with touch or keyboard controls and a magnifier, then build the PDF in one action. Fast live capture saves the complete video frame at JPEG quality 0.95. Supported hardware zoom, exposure and autofocus controls sit beside the shutter. Refresh the camera list or use the native phone-camera input to reach camera features your browser does not expose.
>
> The About page shows a dev-channel card on dev builds only (never on production) with the version, build time (12-hour clock), and per-wave notes — so it answers "did the update land". Update notes are deliberately short: the current release and the one before it, side by side (`v1.12.10`), with the full changelog one link away instead of every older version unfolded on the page.

Every completed file gets a smart name derived from your inputs (or your own custom name) before it downloads. Every tool reports real engine progress, honest cancellation, completion time, and output sizes.

## How it works

```text
PDF manipulation          Studio → Folio service → WasmWorkerEngineAdapter
                          → Web Worker → Rust/WASM (lopdf)

PDF rendering             Studio → PdfRenderEngine → PDF.js → canvas
```

- **Rust/WASM** performs all PDF manipulation (inspect, extract, split, reorder, delete, rotate, merge, images-to-PDF, metadata read/write), executed locally in a Web Worker so heavy work stays off the UI thread.
- **PDF.js** is used separately for rendering, previews, thumbnails, and page-count intake. It never manipulates documents.

## Privacy / local-first

- Core PDF processing runs locally in the browser through Rust/WASM and does not require uploading documents to a remote PDF-processing server.
- PDF.js rendering uses local application assets for previews and thumbnails.
- The PWA works offline after setup finishes. The browser fetches app assets from the Folio origin, which users trust to serve the app. Self-hosted copies should enforce the same response headers as Cloudflare Pages.

## Repository layout

```text
folio/
├── app/          Production Studio (React + TS + Vite; scanic-ml dist vendored under `public/assets/scanic-ml/`)
├── engine/       Folio Rust PDF engine (src, tests, examples, Cargo.toml)
├── wasm/         Rust → WASM bridge (wasm-pack)
├── docs/         Persistent project memory
├── AGENTS.md
└── README.md
```

## Getting started

Requires Node.js 22.13+ and a Rust toolchain with the `wasm32-unknown-unknown` target (plus `wasm-pack`) for engine builds.

```bash
# install frontend dependencies
cd app
npm ci

# build the WASM engine package (generates wasm/pkg/, gitignored)
npm run build:wasm

# run the dev server (production Studio)
npm run dev

# build for production (outputs to app/dist/)
npm run build

# preview the production build locally
npm run preview
```

## Tests

```bash
# Rust engine (see docs/STATUS.md for the current baseline)
cd engine && cargo test && cargo fmt --check && cargo clippy --all-targets

# Frontend (unit tests, typecheck, lint, format) — run inside app/
cd app
npm test
npm run typecheck
npm run lint
npm run format:check
```

Production E2E (real headless Chrome, real engine, no mocks) lives in `app/e2e/` — see `docs/STATUS.md` for the current baseline:

```bash
cd app
npx vite --port 5199 --strictPort &
node e2e/studio.e2e.mjs --dev http://localhost:5199
```

## Deploy

Folio is a static site. Production deploys from `main` to Cloudflare Pages:

```bash
cd app
npm run build
npx wrangler pages deploy dist --project-name folio-pdf --branch main
```

## License

[MIT](LICENSE) © SUMANTHXT900

---

<p align="center">
  Made with care by <a href="https://github.com/SUMANTHXT900" target="_blank" rel="noopener">Sumanth</a>
  · <a href="https://www.linkedin.com/in/sai-sumanth-giduthuri-0a9956329/" target="_blank" rel="noopener">LinkedIn</a>
  · <a href="https://github.com/SUMANTHXT900/folio/issues/new" target="_blank" rel="noopener">Suggest a feature</a>
</p>
