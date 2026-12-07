# Folio - Changelog

Versions and dates below are verified against git history (`git log --format='%h %ad %s'`) and the About-page version tree. Where the About page and git disagree, both are noted honestly. The v1.2.x-v1.6.0 commits share one squash date (2026-08-23); that is how the history is recorded, not an error.

## v1.13.2 — App-wide motion (dev, 2026-12-07)

- Add a theme-color sweep on Home and About and a moving selection cue in both Appearance pickers.
- Shorten navigation and shared controls, clarify page reorder and rotation feedback, and add motion to scanner controls and new capture thumbnails.

## v1.13.1 — Theme backdrop fade (`dev`, 2026-12-07)

- Added a 180 ms backdrop fade for explicit theme changes on Home and About, with reduced-motion support (D67).
- Verified with 826 unit tests, 17 Chromium smoke checks, and a production build before release metadata changes.

## v1.13.0 — 3-theme switcher: Dark Glass, OG Paper & OG Ink (`dev`, 2026-12-05)

- **Theme switcher (commit `4096358`, D66):** `44×44px` Settings gear beside About in the header plus a matching Appearance picker on About; three one-tap themes on one React codebase — Dark Glass (default, pixel-identical v1.12.14), classic OG Paper (light), classic OG Ink (dark) with verbatim `729994b` palette/typography/grain. Semantic `--folio-*` token layer; scanner viewfinder and WYSIWYG review mat stay dark in all themes with brass-only accents.
- **Boot & sync:** CSP-safe external `public/theme-init.js` pre-paint boot (zero inline scripts, precached offline, 967 B); cross-tab zero-write DOM sync with stale-event guard; WCAG AA contrast hardening (Gate 1 + Gate 2 refinements); deterministic theme-switch + reload-persistence coverage in `smoke.e2e.mjs` (17/17) and full E2E green.
- Version bump: `app/package.json` + `app/package-lock.json` `1.12.14` → `1.13.0`, README badge aligned, and `RELEASE_NOTES`/`DEV_NOTES`/`DECISIONS.md` (D66) reconciled.
- Verification: `check-release-guards` PASS v1.13.0; Prettier/TypeScript/ESLint clean; Vitest `62` files / `799` tests; `vite build` `40` precache entries (`7771.39 KiB`); `smoke.e2e.mjs` `17/17`; `studio.e2e.mjs` `103/103` on local preview (`http://127.0.0.1:5199`).

## v1.12.14 - Waves 1–3: scanner streamlining, performance/a11y polish & PWA/CI hardening (`dev`, 2026-12-03)

- **Wave 1 (D63):** Streamlined `ScanicCapture` viewfinder & options-gated More sheet, shared Fit/A4 WYSIWYG page review (`scanPageLayout.ts`), single-pass page prep between preview & PDF export, unclipped crop handles, edge-padded loupe, and explicit invalid-page handling.
- **Wave 2 (D64):** Immutable caching on hashed `/assets/*` with 1-day revalidation on `/assets/scanic-ml/*` and `/icons/*` and `no-store` on shell/SW/manifest/`deploy.json`; Workbox precache deduplicated (`53` → `40` entries, `7674.52 KiB` offline budget, `install-about.jpeg` deleted); Latin-only WOFF2 font subsetting and pre-set `<html class="dark">`; lazy `ScanicCapture` & `LazyMotion` (`domMax` deferred); `[profile.release]` + `wasm-opt` flags in `wasm/Cargo.toml`; flattened `HomeBackdrop`, dropped stacked card/grid `backdrop-blur-*`, `IntersectionObserver` header sentinel, pipelined thumbnail encoding, and bounded preview scaling; AA contrast, heading hierarchy, 44px targets, shared `PreviewDialog` / `IntakeAlert`, `UpdateToast` safe-area offset, and dead paper/brass/blob/`VT_CSS`/`dark:`/`useScanicProcessor` removal.
- **Wave 3 (D65):** Scoped `unregisterStuck()` cache deletion to `workbox-` and `folio-` keys plus loop/failure recovery on `#/about` handoff; iOS `pagehide`/`pageshow` camera track release alongside `visibilitychange`; zero-warning ESLint (`--max-warnings=0`), Prettier formatting app-wide, and `wasm/src/lib.rs` `DispatchError` boxing (zero Clippy warnings); deterministic `ScanicCapture.test.tsx` promises, deduplicated `Home.test.tsx`, and same-origin HTTP 4xx/5xx flagging in `studio.e2e.mjs`; hardened `check-release-guards.mjs`, `check-headers.mjs`, `ci-dev.yml`, and `deploy-prod.yml`.
- Version bump: `app/package.json` + `app/package-lock.json` `1.12.13` → `1.12.14`, README badge aligned, and `RELEASE_NOTES`/`DEV_NOTES`/`DECISIONS.md` (`D62`–`D65`)/`ROADMAP.md` reconciled.
- Verification: `check-release-guards` PASS v1.12.14; Clippy 0 warnings (`engine/` + `wasm/`); Rust `423/423`; `build:wasm` ok (`folio_wasm_bg.wasm` `1,597.04 kB`); `format:check` / `typecheck` / `lint --max-warnings=0` clean; Vitest `60` files / `763` tests; `vite build` `40` precache entries (`7674.52 KiB`); `smoke.e2e.mjs` `9/9`; `studio.e2e.mjs` `103/103` on local preview (`http://127.0.0.1:5199`).

## v1.12.13 - Dark-glass UI overhaul + PWA icon refresh (`dev`, 2026-12-01)

- Single dark identity app-wide (theme toggle removed): aurora backdrop on every route, one set of glass primitives in `components/ui.tsx` consumed by all 7 tools, About, and install/completion flows; cyan accents replace brass/paper everywhere; mobile density + white/60+ contrast sweep.
- Scanner rethemed to the same system (opaque takeover, glass More sheet, opaque confirm dialog, cyan accents); one scan test updated from the brass ring to cyan.
- PWA manifest refresh: icon set rebuilt from the header mark (white tile, cyan bars; 192/512/maskable-512 `any`, solid 180px apple-touch), screenshots recaptured at manifest sizes (752x1266 x2 incl. a real 2-file merge state, 1922x1200), `theme_color`/`background_color` `#faf7f2` → `#000000`.
- Version bump: `app/package.json` + lockfile 1.12.12 → 1.12.13, README badge aligned. `RELEASE_NOTES`/`DEV_NOTES` each gain a v1.12.13 entry (append-only, nothing rewritten).
- Verification on the working tree: `tsc --noEmit`, eslint clean; full Vitest 60/60 files, 769/769 tests; `vite build` green (53 precache entries); smoke E2E 9/9; canonical Chromium E2E 103/103; Rust 423 pass, 0 fail; `npm audit --omit=dev --audit-level=high` 0 vulnerabilities; `check-release-guards` PASS v1.12.13. `format:check` fails on 4 files that already fail on HEAD (CI does not gate on format) — left untouched, recorded here.

## v1.12.12 - Automatic app update prompt (`dev`, 2026-12-01)

- StudioApp mount runs an immediate passive update check, so a fresh deploy is detected on first paint; a waiting worker surfaces a compact global UpdateToast on every route (session-only dismiss, never a forced reload).
- One-click Update navigates to `#/about`, posts `SKIP_WAITING` behind a one-shot `controllerchange` reload, and falls back to unregister + cache-drop + reload when no controllerchange arrives within 3s (or no controller exists after a hard refresh). The About Update button shares the same `applyUpdate` path.
- `sw.js` now runs `cleanupOutdatedCaches()` and `clientsClaim()` on activate; the manual activate listener is gone. Tests: 5 new updateManager cases (launch/no-auto contract, hash + SKIP_WAITING + reload, null-controller recovery, 3s stuck fallback, no-waiter manual check), 5 new StudioApp toast cases, About Update button re-asserted on `applyUpdate`.
- Version bump: `app/package.json` + lockfile 1.12.11 → 1.12.12, README badge aligned.
- Verification: `check-release-guards` PASS v1.12.12; `tsc --noEmit`, eslint, prettier clean; full Vitest 59/59 files with zero deprecation warnings; production `vite build` green; smoke E2E 9/9 on local preview.

## v1.12.11 - Slim About page: version tree removed, updater + build channel kept (`main` promotion, 2026-12-01)

- The About page is one slim column: App updates card (version + build stamp + Update button) and Build channel card on top, Install card, one Private-by-design card, and a single-line footer. The version-tree timeline, the file-journey timeline, the standalone open-source card, and the coming-soon block are deleted (~370 lines removed).
- `versionTreeVersion` stays exported for compatibility but nothing renders it; the two-entry `NotesPair` contract is unchanged and still asserted (14 About tests green after dropping the 2 version-tree gating tests).
- Version bump: `app/package.json` + lockfile 1.12.10 → 1.12.11, README badge aligned. `RELEASE_NOTES`/`DEV_NOTES` each gain a v1.12.11 entry (append-only, nothing rewritten).
- Verification: `check-release-guards` PASS v1.12.11; `tsc --noEmit`, eslint, prettier clean; About + InstallCard vitest 16/16; production `vite build` green.
- Promoted `dev` → `main` for the production deploy; deploy verification (full E2E + header check) runs in CI via `deploy-prod.yml`.

## v1.12.10 — About updates show the current and previous release only (`dev`, 2026-11-30)

- The App updates card and the Build channel card render exactly two entries — the release you are on and the one before it — as a two-up pair (`NotesPair` in `About.tsx`). The expandable list of every shipped version is gone; older releases are one link away in `docs/CHANGELOG.md` (branch-aware: `main` on production, `dev` elsewhere).
- Note dates render as dates (`Nov 30, 2026`) instead of raw ISO. The current entry keeps the brass hierarchy and full-strength copy; the previous entry is deliberately quieter so the pair reads "this is new, that is what you had".
- `RELEASE_NOTES`/`DEV_NOTES` remain append-only data — nothing was deleted, only the rendered head changed. A release note and a dev wave were added for this version.
- Version bump: `app/package.json` + lockfile 1.12.9 → 1.12.10 (also covers the 2026-11-30 audit fixes, which did not bump), README version badge aligned (was stale at 1.12.4).
- Verification: `About` vitest 18/18 (new assertions: two entries only, older entries absent, no `<details>`, wave-list trimming, date formatting), full frontend suite 803/803 across 58 files, `tsc --noEmit`, eslint and prettier clean, production build 53 precache entries / 7845.34 KiB (offline budget 8053016 / 9437184). One build attempt aborted on this 1 GB host while a deploy ran in the same shell; an isolated rerun passed (146s) with identical precache numbers.
- Deployed `dev` only: code `c50eda8` pushed to GitHub `dev`, Cloudflare Pages `folio-pdf --branch dev` deployment `e041c453` (`https://e041c453.folio-pdf.pages.dev`), alias `https://dev.folio-pdf.pages.dev` serving `/assets/index-qWYlBy-d.js` (v1.12.10) plus the new `About-Bxw0x-4R.js` chunk. Redeployed on user request as `57e2ac55` (same app code, `/assets/index-Chji2NQl.js`, `About-BFKDvqgb.js`); alias, version string and all security headers re-verified. `scripts/check-headers.mjs` passed all CSP/frame/referrer/permissions/HSTS checks. Main/production untouched; phone/desktop visual acceptance is the user's own playtest.

## v1.12.9 — Scanner review and crop detail (`dev`, 2026-11-14)

- Review presents the complete page on a centered, square-edged mat, with clearer crop actions and one numbered filmstrip.
- Cropped-page JPEG quality moves to q0.97; the fast live-frame shutter remains q0.95.
- Deployed to Cloudflare Pages `dev` (`e022d786`). Verified: frontend 802/57, review smoke 22/22, canonical Chromium E2E 104/104 with four optional-corpus skips, type/lint/format/build. Physical-phone quality, latency and UX acceptance remain pending.

## v1.12.8 — Full-frame scanner and honest camera controls (`dev`, 2026-11-13)

- Live capture preserves the complete video frame instead of destructively center-cropping to the phone viewport. Preview and thin frame marks match those pixels; browser-side crop/scale is discouraged with `resizeMode: none`.
- Capability-backed zoom starts at the hardware minimum (including below 1), with Wide reset and a range slider. Values are camera units, not optical multipliers. Compact brightness/autofocus controls replace the permanent sun rail and unverified tap-location marker. Hardware changes are serialized and preserve other settings.
- Camera list refreshes on device/visibility changes and on demand without collapsing shared labels/groups. Hidden physical lenses cannot be exposed by application code; an explicit native phone-camera input offers an alternative.
- Capture JPEG q0.92 → q0.95 and crop output q0.90 → q0.95; no upscaling, sensor still request, extra encode, ML-at-shutter, or change to the existing import pixel budget. Fine-text readability and phone performance still require device validation.
- Deployed `dev` only: code `5c43307`, Cloudflare `6dd0a849`, entry `index-L5cxRNMs.js`, build `2026-11-13T12:33:27.635Z`. Live About confirms v1.12.8; remote synthetic-camera smoke passes with source/saved dimensions equal and zero page errors. Main/production untouched.

## v1.12.7 — Portrait camera experience (`dev`, 2026-11-12)

Portrait cover preview replaces landscape letterboxing; frame capture matches the visible center crop. Double-tap requests supported refocus, with a visible focus marker. Exposure compensation and refocus controls move from More to the viewfinder. Brightness remains disabled where unsupported. This does not guarantee focus at the tapped point or optical 1x on hardware lacking those APIs.

## v1.12.6 — Scanner framing and camera controls (`dev`, 2026-11-12)

Full-frame preview removes cover cropping. Supported camera zoom requests 1 clamped to device bounds; continuous autofocus/autoexposure are requested when supported. More sheet gains capability-gated refocus and brightness controls with an unsupported explanation. Hardware lens magnification remains platform-dependent.

## v1.12.5 — Video-frame capture and intake fixes (`dev`, 2026-11-12)

Camera shutter captures the live unmirrored video frame as JPEG. Image preview gains modal focus handling and Escape; PDF intake errors are visible in Merge/Rotate/Metadata, overlapping intake is guarded, and oversized merge requests fail before engine staging. Physical-phone image quality remains unverified.

## v1.12.4 - Scanner review/build flow repair (`dev` -> `main`, 2026-10-20; prod 2026-10-21)

Review entry now paints the queued photo immediately instead of decoding full-resolution pixels on the main thread first. ML detection decodes at <=1600px on the long edge and scales the detected quad back to original pixels, so warp still uses full resolution; detection and warp are time-bounded. The separate "All pages ready" screen is gone: review `Build PDF` hands candidates to one `importFiles` pass and auto-starts one `buildPages` run, with no duplicate `prepareImportFile`. Build is gated on detection plus crop settle (`data-build-state="ready"`), the scanner stays mounted until the commit resolves, and failed/partial imports keep or roll back the queue instead of losing or duplicating captures. Full gate: frontend 792/792 across 56 files, production build 53 entries / 7903.47 KiB, canonical E2E 102/102 + 4 SKIP. Cloudflare Pages `dev` deployment `c50ee343`; alias serves `/assets/index-DjH0_YOG.js` (v1.12.4, build time `2026-10-20T17:13:37.475Z`). Promoted to `main` + Cloudflare production on 2026-10-21 (deployment `5d48a7cd`, same bundle; both apex and direct URL verified).

## v1.12.3 - Audit reliability pass + capture diagnostics (`dev`, 2026-10-20)

Whole-repo audit (20-agent review) implemented as P0–P3 fix waves: engine panic closures and wire-shape guards, mid-run cancellation proven on all 10 operations, worker message validation, honest errors/cancel/progress/downloads, keyboard and screen-reader support across tools and dialogs, scanner capture-race fixes, and security headers. Dev-only capture-timing diagnostics (per-step spans + Download timings JSON) for localizing the F-22 shutter feel on real phones. Full gate green: engine 433, frontend 783, build 53 entries / 7896.14 KiB, E2E 104/104 + 4 SKIP. Follow-up on dev: experiment B (bare-capture switch) for the F-22 A/B.

## v1.12.2 — Full PWA installability (`dev`, 2026-10-18)

Proper install icons (192/512 raster, maskable, Apple touch) plus real-app screenshots in the manifest, so phones offer installation. About gains an Install app card and Home shows a dismissible install banner only when installation is possible; iPhones get Share-to-Home-Screen steps. Pipeline and tools untouched. Scoped verification only (full suite + E2E laptop-side).

## v1.12.1 — Shutter-instant hardening (`dev`, 2026-10-18)

The scanner shutter answers instantly now: the tap shows a Capturing note at once and overlapping taps no longer stack on the sensor. Camera capabilities resolve once per camera instead of once per tap, and the sharper-camera suggestion arrives past the first taps without interrupting shooting. Pipeline and detection untouched. Scoped verification only (full suite + E2E laptop-side).

## v1.12.0 — Minimal scanner redo (`dev`, 2026-10-11)

The scanner camera UI was crammed with visible controls. Now the finder stands alone: one shutter button, a slim count bar, Close and a More sheet holding flash, flip, mirror, camera pick, and capture mode. The status pill speaks only when actionable; review keeps its single-canvas hero with a minimal pager and Next/Discard bar. Pipeline behavior untouched (takePhoto → queue → drain → warp → commit). Scoped verification only (full suite + E2E laptop-side).

## v1.11.0 — ML no-regret pass + viewfinder refactor (`dev`, 2026-10-11)

Scanner wave (D51): the detector stays warm between pages (retained client, K lanes from pending work), and every detection now records timing plus confidence evidence for the measured accuracy work to come. The viewfinder is rebuilt around the same pipeline — one top bar, quiet guidance, gallery count, non-blocking review preparation, safe-area and reduced-motion care. No resolution, threshold, or provider changes (all deferred to measured Phase 2). Scoped verification only (full suite + E2E laptop-side).

## v1.10.3 — Sharp Split thumbnails (`dev`, 2026-10-11)

Split pick-grid tiles and the preview dialog rendered from the small list-tier backing store, upscaling 2–2.5× into tiles and far worse into the dialog (F-23). The grid now renders at a grid tier (192px base × DPR) and the preview borrows the full-res render with the thumb as fallback. Scoped verification only (full suite + E2E laptop-side).

## v1.10.2 — One-button updates (`dev`, 2026-10-11)

The confirm-then-apply update flow (D49) is replaced with the simplest thing that works: one Update button in About plus an automatic check on every launch. Check → a found build activates and hard-reloads straight into it. No popups, no banners, no confirm step. The About card shows version plus build time on every host, and the release notes ride along, so "is this the latest?" is answerable from the page. Scoped verification only (full suite + E2E laptop-side).

## v1.10.1 — ML-only detection + full ML precache (D46, `dev`, 2026-10-05)

User direction (phone feedback): classical quads were random auto-crops, and lazy ML violated offline-first. `runScanicDetection` is ML-only (miss = full frame, never a guess); ML assets back in the PWA precache; policy helpers resolve ML unconditionally. `'classical'` stays accepted on the wire/type but never runs. Scoped verification only (full suite + E2E laptop-side).

## v1.10.0 — Interaction-performance pass (Images, Scan, PDF tools, engine)

User-reported lag on image clicks + capture-button app freeze. Full-repo audit (3 analysts, every file) → 4 parallel implementers → integrated centrally. No behavior changes; engine contract untouched.

- **Images.** 256px JPEG thumbs minted at import (rows render thumbs, modal keeps full bytes); preview modal keyed by page id; rotate re-encode via the encode worker; sharding pixel gate wired to real dims; batched import commits; single build-progress state; revoke outside updaters; `whileDrag` transform/opacity only; completion state clears only when a build exists; shared DownloadCard URL; flip applied in fallback; upload errors caught.
- **Scan.** Capture detection + warp moved onto the existing `ScanicClient` worker (main-thread `scanic` import gone); single warp per Apply with cancel-supersede; no retained decoded images; commits normalized through `prepareImportFile` (async `buildPdf`); sampler canvas reused; review loupe rAF-coalesced with scoped deps; source cache LRU-3.
- **PDF tools.** Rearrange/Split remove now closes docs (leak fixed); cancellable `studioPreview`; thumb tiers (~128px lists, 400 zoom-only) + DPR-capped preview scale; live-job set in `usePageThumbs`; narrowed preview effect deps; per-page thumb fault isolation; id-based Merge reorder; range clamp/cap; progress-count labels; `pageWindows` adopted; rotate intermediates skip render-load; payload warning annotated; ORT/ML assets moved to lazy runtime cache.
- **Engine.** Shared-object table for extract (fonts/images copied once across distinct pages, fresh scope per explicit duplicate); in-place RGBA→RGB compositing; source-side progress throttle; merge total-bytes gate (`INVALID_INPUT`); O(D) delete/rotate duplicate checks; geometry early-break; passthrough byte drain; EXIF parsed once; bench to 500/2000 pages.
- **Verification (scoped only, per instruction).** Rust: 395 pass + fmt + clippy clean. Frontend: scoped suites for every touched area green (incl. 66/66 re-pointed `ScanicCapture` tests); tsc/eslint/prettier clean. Full vitest + E2E intentionally skipped — laptop-side before any prod decision.

## v1.9.7 — Update feature repair: prompt semantics end-to-end (`dev`, 2026-10-05)

Fixes the About "App updates" feature the user reported as buggy. Root cause: `registerType: 'autoUpdate'` in `vite.config.ts` bypasses `onNeedRefresh` entirely (background activate + forced reload; `updateSW(true)` a no-op), while the banner/About UI was written for prompt semantics — verified against the installed plugin client. Now `registerType: 'prompt'` with user-gated activation (exactly-once reload latch, bounded activation with retry fallback, injectable reload for tests).

- Manager: `registration.update()` bounded (15s timeout, loud failure instead of stuck checking); missing registration is an error, never false up-to-date; failed activation unfreezes to a retry instead of sticking on applying; offline phase stays checkable + auto re-checks on `online`; foreground resurface (`visibilitychange`/`pageshow`, hourly); iOS resume hint (fully close and reopen) instead of reload loops; `::1`/`0.0.0.0`/`*.localhost`/empty guards; silent-init failures now logged+emitted.
- UI: banner dismiss resets on newer arrivals; busy guard observes attributes; About details toggle authoritative; React key/index fix.
- Tests: 10 new manager tests + new 4-test banner suite (incl. framer-motion mock + explicit RTL cleanup notes); suite 462/462.

## v1.9.6 — Test-suite speed: node env for logic-only tests (`dev`, 2026-10-05)

Test-only change, no shipped code. 14 pure-logic test files now run under `// @vitest-environment node` instead of the global jsdom (each verified green under node first). Two files stay on jsdom: `usePageThumbs` (needs `@testing-library/react`) and `updateManager` (uses unguarded `window.setTimeout` — feeds the pending update-feature fix batch). Full suite 448/448, lint/format clean; vitest wall time ~270s → ~206s on the 1GB VPS.

## v1.9.5 — On-device document scanner (scanic ML) (dev → main, 2026-10-04)

Scanner ML wave to production (D33–D45, `dev` line; v2.0.0 stays HELD — scanner ships, engine/tools unchanged). About-page version tree follows automatically via `__FOLIO_VERSION__`; the `latest` entry copy is updated for this release.

- D33 strip of the custom scan crate (`folio-scan`, scan worker/protocol/WASM glue, `CameraCapture`, scan UI/tests, scanner E2E sections deleted; Images tool upload-only in the interim).
- D34 `scanic@1.6.0` + `scanic-ml@0.2.0` vendored same-origin under `/assets/scanic-ml/` and precached at install, ML-default; precache cap 8MB → 10MB with the 9MB alarm rule.
- D35 fullscreen takeover + overlay review + reactive previews.
- D36 Manual/Auto capture + filmstrip + batch bar + dev-channel card (dev hosts only, never production).
- D37 single-canvas review + 8-handle eager warp adjust.
- D38 portrait capture constraints + zero-shift layout.
- D39 loupe + fullscreen finder.
- D40 auto-accept review (no per-page accept gate).
- D41 ImageCapture takePhoto + camera picker + orientation-honest preview + thin handles.
- D42 labeled chrome + dotted outline + adjust-next navigation.
- D43 pointer-events + mirror gating + bar-free hero + drift fix.
- D44 best-camera suggestion + persisted pick + flash honesty + 12h clock.
- D45 main-lens scoring default + JPEG warped output + 0.6x loupe.
- Attribution: scanic MIT © marquaye; detector assets self-hosted (see `app/public/assets/scanic-ml/VERSIONS.md`).
- Verification: full-suite numbers recorded in `docs/STATUS.md` on the release commit.

## v1.9.0 — Correctness, memory, and UX hardening (`dev`, 2026-09-27)

Waves 1–7 (`ad592f9`..`97dc8c2`): engine + app hardening on the pre-v2.0 `dev` line. Scanner v2.0 scope (M1–M3+M3.x, D16–D21, P0–P2+P4, F-11–F-19) stays reserved for the v2.0.0 entry; the v2.0.0 release itself remains HELD pending real-device validation (see `docs/STATUS.md` checklist). App-only version marker — the About-page version tree follows automatically via `__FOLIO_VERSION__`, no About edit needed.

- Correctness: rotate resolves effective rotation per planned page only (sparse selections skip untouched pages; ancestor-inherited `/Rotate` reads the nearest holder); extract is cancellable; loader caps inputs (100 MiB / 10 000 pages, empty input reclassified `InvalidInput`); MediaBox clamp, images-to-PDF DPI minimum, split context validation, folio-service fixes (wave 1). WASM glue sanitization cap, worker init-fatal path, condensed event trail, scan/encode IPC hardening, render fail-path canvas release (wave 2).
- Performance / memory: single-encode scan path with prescale + pixel gates; service-owned preview URLs (single-owner rule — cancelled jobs revoke already-minted URLs, encode lanes observe cancellation); staging progress surfaced in the folio service (wave 3).
- UI / UX / motion / copy: honest progress staging across tools, portaled modals, handle-drag page lists, memoized rows, update-banner guard, 44px touch gaps, DropZone single-tab-stop CTA (wave 4); motion hygiene — scoped transitions, stagger caps, modal enter/exit, drag lift, scanner fades (wave 5); mobile camera behavior — stream pause, HTTPS branch, landscape-compact layout, low-tier capture, constraint hardening (wave 6); copy truth-pass — About tool count corrected (seven → six), Compress levels say "Not available yet", Home taglines rewritten (wave 7). Compress stays reserved/disabled, consistent with the About Coming-soon wording.
- Tests / bench: engine audit benchmark-matrix example (`audit_bench_matrix`) plus audit coverage tests (cancel-midrun, images edge, metadata edge, parse caps); frontend coverage for folio-service ownership/cancel, page thumbs, image prepare/sharding/import, DownloadCard, scan processor, camera constraints/lifecycle (waves 1–3, 6–7).
- Wave-A app finish (same `dev` line, no version change): dead `studioThumb` helper removed (windows use bounded `encodeThumbCanvases`); merge readiness copy honest for single files; update-manager local phase reads "Preview build — update checks run on the deployed site."; About update buttons meet 44px touch targets; disabled Compress card focusable with description; mobile nav gains edge-fade affordance; empty document bytes aligned to `InvalidInput` (K4).
- Verification: this entry records the wave 1–7 lead commits above (subjects + stats verified against git history); suite-wide re-verification numbers live in `docs/STATUS.md` and are unchanged by this metadata pass.

## v1.8.0 — Images → PDF page assembly (`dev`, 2026-09-23)

- Unified ordered page collection (`ImagePage[]`) for uploads + camera captures: preview grid, ←/→ move-button reorder (HTML5 drag as desktop-only enhancement), per-page remove, add-more after initial selection, per-page rotate (app-side canvas re-encode; unrotated pages byte-identical), camera input (`getUserMedia` → video → JPEG capture, per-error failure copy, stream stopped on Done/close/unmount).
- App-only: no changes to `folio.ts`, adapters, worker protocol, WASM glue, or the Rust engine (`pdf.images_to_pdf` contract unchanged — see `docs/DECISIONS.md` D14). About-page version tree needs no edit (dynamic via `__FOLIO_VERSION__`).
- Tests: 16 new frontend unit tests (`imagePages`, `imagePrepare`); E2E images section extended (preview order, move reorder, rotate badge, remove + add-more, build) with committed `red-wide.png`/`blue-tall.jpg` fixtures; camera covered by error-mapper review + manual checklist (no webcam in CI).
- Verification: full suite green — Rust 345, `fmt`/`clippy` clean, WASM build passing, typecheck/lint/format clean, 134 frontend tests, production build (PWA SW, 34 precache entries, zero testbench strings), canonical E2E 25/25 + 4 SKIP without the optional corpus.

## v1.7.1 — Mobile UI fixes F-7–F-10 (`dev`, 2026-09-23)

Commit `3057b95` (patch bump to `1.7.1` after the laptop-side full-suite re-verification).

- UI-only batch, engine untouched: mobile bottom nav is a single-row snap-scrolling strip with page bottom padding applied only where the nav renders (F-7, F-10); hero proof-line wraps below `sm` (F-8); Rearrange drag starts from a grip handle, rows keep `pan-y` scroll, arrow buttons enlarged (F-9).
- About-page version tree needs no edit: the `latest` entry reflects `package.json` via the Vite `__FOLIO_VERSION__` define.
- Verification: full suite green on the Rust-capable side — Rust 345 tests, `fmt`/`clippy` clean, WASM build passing, typecheck/lint/format clean, 118 frontend tests, production build (PWA SW, 34 precache entries, zero testbench strings), canonical E2E 21/21 + 4 SKIP without the optional corpus, optional suites exit 0 with explicit SKIP.

## v1.7.0 — Unified Folio repository (`dev`, 2026-09-22)

Commit `d76a22e` (+ `.gitattributes` `74943c4`, lock normalization `d9bb998`).

- The complete Folio Rust engine source (`src/`), WASM bridge (`wasm/`), Rust tests (`tests/`), and CLI examples (`examples/`) now live in this repository alongside the production Studio (`frontend/`). No separate engine directory required; fresh-clone build verified.
- PDF manipulation runs on Rust/WASM in a Web Worker (`lopdf` core); PDF.js retained for rendering, previews, thumbnails, and page-count intake. The `pdf-lib` processing path was fully removed.
- Real engine progress (stage + percentage), honest cancellation, structured errors with codes, and completion metadata (duration, page counts, output sizes) on every tool. Merge progress scale fixed; `imageCount` plumbing fixed; Rotate structured/cancellation errors preserved.
- New tools: Metadata properties (set / clear / leave-unchanged) and Images → PDF (JPEG/PNG, fit or A4).
- Compress reserved as disabled for a future update. Production UI preserved; Developer Testbench removed from the product (automated tests kept).
- Git history preserved as normal commits on top of v1.6.0 (an incorrect production-only integration `866761f` was reverted exactly via `390194a`, then replaced correctly — see `docs/DETOURS.md` T-5).

## v1.6.0 (2026-08-23)

Commit `ffa87c8` — known-good pre-integration baseline. Cancellable merge jobs with stage progress, large-selection memory notice, mobile-aware blur.

## v1.5.0 (2026-08-23)

Commit `45ebcb5`. PDF render Worker + main-thread fallback, blob-URL thumbnails, Show-All resume, scaleX progress.

## v1.4.0 (2026-08-23)

Commit `b9fb57d`. Windowed rendering, right-sized scale, PWA offline fix, object-URL revocation, dead code removal, theme polish (View Transitions easing, fallback wave, re-entrancy guard, theme-color sync), MotionConfig accessibility, route error boundary.

## v1.3.0 (2026-08-23)

Commit `a35b5f7`. Verified overhaul: load resolves after wave 1, detached background fill, Show-All resumes holes via shared session, Rearrange/Split blob ownership, symmetric theme wave with guard to animation end.

## v1.2.2 (2026-08-23)

Commit `456f43b`. 25x faster thumbnails (single document load), visible theme wave, decluttered READMEs.

## v1.2.1 (2026-08-23)

Commit `0dcbc55`. Mobile save-flow fix: no auto share-sheet, always-visible Save to device.

## v1.2.0 (2026-08-23)

Commit `a2554a6`. View Transitions theme wave, mobile downloads, progress UI, sharp previews.

## v1.1.0 (2026-08-17)

Commit `f4d8f17` ("Folio v1.1.0 — client-side PDF tools (merge/split/rearrange/rotate/compress)"). About page labels it `2026 · 08`. Bento home redesign, editorial proof line, privacy-proof About, CTA dropzones (commit `0e52866`); theme wave, mouse-follow shine, lazy tools, cached thumbnails, fast grids (`887927e`); mobile bottom nav, 2-column mobile grid, glass header (`b5a8132`, `aff1f2e`).

## v1.0.0 (2026-01 per About page; earliest git history 2026-08-16)

First public release — five local PDF tools (Merge, Split, Rearrange, Rotate, Compress), 100% in-browser, offline-ready PWA scaffold, editorial design system (paper / ink / brass / forest, Fraunces + Inter). Note: the About page dates this `2026 · 01`, but the repository's earliest commit is 2026-08-16; early history predates the git import and cannot be verified here beyond the About record.

## Planned (not released)

- **Sign & annotate** (About page "v1.2.0") and **Batch & OCR** (About page "v2.0.0"): listed aspirations, not committed releases. See `docs/ROADMAP.md`.
