# Folio — Roadmap

This roadmap records actual project direction. Items are separated by commitment level. Do not present "Future / not committed" items as promises.

## Completed

- **v1.0.0** — first public release: local Merge, Split, Rearrange, Rotate, Compress tool set (per About page; earliest git history 2026-08).
- **v1.1.0** — client-side PDF tools refinement (`f4d8f17`, 2026-08-17).
- **v1.2.x – v1.6.0** (2026-08-23) — PWA offline fix, windowed rendering, theme polish, mobile flows, PDF render worker, cancellable merge jobs with stage progress.
- **v1.7.0 (`dev`)** — unified Folio repository: complete Rust engine source + WASM bridge + tests + examples + production Studio in one repo; Rust/WASM manipulation in a Web Worker; PDF.js rendering-only; real progress/cancellation/structured errors; Metadata and Images → PDF tools; Compress disabled; Testbench removed from product.
- **Phase 1 (done)** — repository renamed `pdf-studio` → `folio`; product identity corrected; persistent documentation system established (`AGENTS.md` + `docs/`).
- **Phase 2 (done)** — filesystem restructured into project-oriented ownership: `engine/` (Rust source, tests, examples, manifest + lockfile), `wasm/` (bridge, path-dependency updated), `app/` (frontend, no config changes required), `docs/` untouched. No Cargo workspace; no behavior changes; full suite re-verified.
- **Phase 3 (done)** — testing policy finalized: large external PDFs reclassified as optional developer-owned benchmark inputs (see `docs/DECISIONS.md` D13); canonical E2E (`studio.e2e.mjs`) passes from a fresh clone with no corpus via deterministic synthetic small fixtures (`app/e2e/corpus.mjs`) and explicit SKIP of large-file sections; `large-files`/`thumbnail`/`metadata` E2E marked optional with clean SKIP semantics; old `folio-engine` workspace retired.
- **v1.7.1 (done)** — mobile UI fixes F-7–F-10 patch (UI-only, engine untouched), full suite re-verified with baselines unchanged (see `docs/WORKLOG.md` 2026-09-23 handoff closure).
- **v1.8.0 (done)** — Images → PDF page assembly (app-only, engine untouched): unified ordered page collection for uploads + camera captures, preview grid, ←/→ move reorder (drag as enhancement), remove, add-more, per-page rotate, camera input (see `docs/DECISIONS.md` D14).

## Current

- **App-wide motion refinement (D68, local `dev`).** Theme reveal, route and step motion, shared controls, document actions, and scanner chrome. The combined build and Chromium suites passed. Physical-phone motion and frame timing remain field checks.

- **v1.12.14 Waves 1–3 on `dev` (2026-12-03, pre-`main` promotion).** Dark-glass UI (`v1.12.13` already on `main`), streamlined scanner viewfinder + WYSIWYG Fit/A4 review (`9d485e0`, Wave 1), immutable asset caching + Latin WOFF2 subsetting + `LazyMotion` + lazy scanner + WASM `[profile.release]` + dark-glass GPU/a11y cleanup (`cc4c1ea`, Wave 2), and scoped PWA cache cleanup, iOS `pagehide` camera release, zero-warning lint/Prettier/Clippy, and hardened CI/release guards (Wave 3). All local Rust/Vitest/build/E2E gates pass on `dev` prior to promotion.

- **Scanic document scanning (D34–D63).** Rebuilt on `scanic@1.6.0` (classical corner editor/warp; MIT © marquaye) with self-hosted `scanic-ml@0.2.0` (`app/public/assets/scanic-ml/`, precached offline per D46), ML default detection in workers during review, single-canvas Fit/A4 WYSIWYG output mat, hardware zoom/torch controls, and native phone-camera import fallback, wrapped in Folio's dark-glass UI with cyan accents. Historical D33 removal of the old `folio-scan` crate and P0–P5 performance passes (P0.2 shelved; P3 sharding) are preserved in `docs/DECISIONS.md` and `docs/PERFORMANCE.md`.

## Next

- **Dev CI validation + production promotion of `v1.12.14`.** Confirm green `ci-dev.yml` + Cloudflare `dev` deploy on `v1.12.14`, then promote `dev` → `main` via `deploy-prod.yml`.
- **Performance program (`docs/PERFORMANCE.md`) — P0–P4 + Wave 2 done.** P0.2 main-thread slice removal measured-and-SHELVED on real-device evidence (`docs/WORKLOG.md`, `docs/PERFORMANCE.md`). Threaded WASM remains gated behind a future decision.

## Future / not committed

The following appear in the product surface or history as aspirations. None are committed, scheduled, or designed. Do not quote them as roadmap promises.

- **Compress** — button reserved in the Studio UI; engine + UI implementation not started.
- **Sign & annotate** — a former About version-tree "v1.2.0" entry (e-signatures, form-fill overlay, watermarks/page numbers), removed 2026-09-27 with the tree. About-page aspiration only.
- **Batch & OCR** — a former About version-tree "v2.0.0" entry (batch queue, local OCR), removed 2026-09-27 with the other versioned planned entries. About-page aspiration only. Note: that "v2.0.0" label predated the scanner v2.0 release and collided with its numbering — resolved by the removal (`docs/STATUS.md` checklist gate 5 closed).
- Engine-adjacent ideas mentioned in code comments as "later lessons" (text extraction, rendering inside the engine, compression, encryption): explicitly out of scope for the current engine, recorded here only so they are not mistaken for plans.

- **Optical lens magnification / hidden physical-camera selection** — not promised by browser APIs. D56 ships a hardware-unit zoom control on `dev`, not a focal-length multiplier. Accurate optical `×` labels and access to unexposed lenses remain unavailable without platform support.
