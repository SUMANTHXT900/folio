# Folio — Bug & Known-Issue Registry

IDs are stable (`F-<n>`). "Resolved" entries stay recorded — they explain why the code looks the way it does. Only issues supported by code, tests, or observed behavior are listed; nothing here is invented.

## Active

The [November audit register](folio-2026-11-30-audit-research.md) records the other source findings and mobile validation gaps.

### F-28 — Post-capture review feels over-cropped despite matching output

- **Status.** User-reported on phone 2026-11-14; review redesign shipped to the dev channel in v1.12.9. Frontend 802/57, review smoke 22/22, canonical E2E 104/104 + four optional-corpus skips recorded for that release. Phone acceptance is pending. F-32 tracks a separate output mismatch involving unvisited pages. **Area.** Scanner review after `View pages`.
- **Symptoms.** The auto-cropped preview appears too tightly fitted and visually different from the exported page; surrounding mat/borders and rounded page edges are suspected by the user. Actual crop/output mismatch is not established.
- **Acceptance direction.** Present the complete processed page with clear surrounding space and honest page edges; simplify navigation, crop adjustment and build actions for a 50–60-page session. Preserve fast capture, asynchronous ML, recoverable commit and one-action Build PDF. Root cause and implementation must be verified, not inferred from the report.
- **Source findings and repair.** The old width-filling image met a rounded, overflow-clipped container without mat padding; dot navigation duplicated the filmstrip. New review uses square page edges, a padded dark mat, labeled actions, a single functional filmstrip and an explicit Apply/Cancel guard before navigation/build. Actual crop correctness remains a separate phone check.

### F-27 — Scanner viewport crop discarded detail and looked zoomed in

- **Status.** Shipped as v1.12.8 on `dev` (code `5c43307`, Cloudflare `6dd0a849`); physical-phone validation pending. **Area.** `ScanicCapture.tsx`, camera controls (D56).
- **Field follow-up 2026-11-14.** User confirms excellent capture speed and practical 50–60-page book capture. Detail still needs a modest improvement; no quality acceptance or unchanged-performance claim for future changes follows from this verdict. Review presentation reported separately as F-28.
- **Evidence.** Reproduction test: a 1280×720 video displayed in a 360×800 viewport saved only 324×720. The old `object-cover` preview and matching center crop silently discarded most horizontal pixels. Zoom was initialized toward 1 but had no user control; the focus marker did not send a sensor point.
- **Fix.** Full-frame capture/contain preview, hardware-minimum zoom + Wide/slider, JPEG q0.95 for capture and crop, supported-only exposure/AF controls, serialized constraint preservation, refreshable all-exposed-ID camera list, native camera file alternative. No physical-lens access claim.
- **Verification.** Regression fails before fix; full frontend 800/57 and canonical E2E 103/103 + 4 optional-corpus skips pass. Chromium synthetic-camera comparison retained 1280×720 instead of 333×720 at 390×844; output pixels match live video exactly. Not a phone readability or latency guarantee.

### F-25 — PDF intake errors hidden in several tools

- **Status.** Fix implemented locally on `dev`, pending full validation and deployment. **Area.** Merge, Rotate and Metadata file intake. These tools now display the error stored by `usePdfFiles` as an alert. See `docs/mobile-audit-research.md` for the audit.

### F-26 — Image page preview dialog lacks modal keyboard handling

- **Status.** The audited `dev` source at `6195200` has Escape handling, modal semantics, focus containment and focus restoration. Assistive technology validation is pending. **Area.** Images page preview (`PageGrid.tsx`), separate from F-30. See `docs/mobile-audit-research.md`.

### F-22 — Shutter-tap freeze (scan capture jank)

- **Status.** User reports live-frame capture performance is excellent (2026-11-13); preserve that path while repairing quality (D56/F-27). Historical native-photo freeze mitigation shipped in v1.12.4 on `dev` and `main`; current `dev` uses video-frame JPEG, not `takePhoto(max)`. **Area.** Scanner shutter. Phone performance of v1.12.8 still needs confirmation.
- **Symptoms.** Every capture tap showed `Scanning… hold steady`, froze briefly, then came back. After D47 (no `Scanning…` pill, queue-only shutter), taps still read as frozen on the phone.
- **Root cause (D47 shape kept; four remaining shutter-path costs, read in-tree 2026-10-18).** (1) `takePhoto(max-res)` holds the camera pipeline for hundreds of ms with zero UI feedback, and an overlapping tap serializes a second `takePhoto` on the same track. (2) Per-tap `getPhotoCapabilities()` round-trip before every `takePhoto`. (3) The best-camera background probe opens every other camera one-by-one right after the stream goes live — exactly when the user starts shooting — stalling the live track. (4) Strip/gallery/filmstrip `<img>`s render the full-res capture blob in tiny thumbs (main-thread decode per tap).
- **Fix direction.** D47 (kept): shutter parks File + thumb as `queued` (no decode, no worker, idle finder); `goToReview` drains via K-lane pool with the `data-review-preparing` overlay; miss = full frame (D46 rule kept). D53 (2026-10-18): shutter inflight guard (`capturing` flips synchronously on tap — instant `Capturing…` pill + disabled shutter — overlapping taps no-op, released in `finally`); per-track photo-capability cache (one round-trip per track, not per tap); probe starts 600ms past live and skips while shooting/capturing; thumb `<img>`s decode async. Zero-encode invariant kept (original-blob capture, no canvas export on the shutter path — pinned by the existing no-re-encode test).
- **Verification.** tsc clean; 123/123 capture+review suites (incl. probe-suggest + no-re-encode pins); eslint/prettier clean. Full E2E explicitly deferred. Field feel to be re-confirmed on the user's phone.
- **Follow-up 2026-10-11 (D51 Phase 1, lane-reported — unverified in this docs pass, no source touched here).** Drain instrumentation (stage spans + recorded confidence) plus a retained warm client across drains is the lane-reported answer to the freeze class: per-drain session rebuild and unmeasured decode-vs-inference cost are the suspects, not the D47 queue/drain shape itself (D47 semantics kept). Read-only EXIF probe is observe-only. Status stays fix-implemented / field-confirmation-pending; no new verification numbers were observed in this docs pass, and full E2E is explicitly deferred. Field gate: shutter + preparing-overlay feel on the user's phone.

## Known limitations (by design, not defects)

- **L1 — Compress disabled.** The Studio action stays disabled; no engine or UI implementation exists yet. See `docs/ROADMAP.md`.
- **L2 — Password-protected PDFs unsupported.** Reported as `UNSUPPORTED_FORMAT`, never attempted. UI copy: "This PDF needs a password, which is not supported yet."
- **L3 — Metadata empty-string set rejected.** Reading preserves `Some("")` distinctly from absent; _setting_ `""` is rejected — use `Clear` (engine rule, `engine/src/processing/pdf/metadata/`).
- **L4 — Inspect is structural only.** No text extraction, rendering, or image extraction (`engine/src/processing/pdf/inspect/mod.rs`).
- **L5 — Images → PDF is JPEG/PNG only.** Other formats fail as `UNSUPPORTED_FORMAT` (engine rule, `image` crate features `jpeg`+`png`).

## Resolved

### F-32 — Visiting a detected scan changes its PDF output

- **Status.** Fixed on dev. Crop work now runs for every selected page. Local Chromium produced identical two-page PDF dimensions with and without the full review visit.
- **Acceptance.** Build must honor each page's crop decision regardless of navigation history. Surface a recoverable state when an expected crop cannot be generated. See [audit A01](folio-2026-11-30-audit-research.md#findings).

### F-29 — Metadata drafts carry over between PDFs

- **Status.** Fixed on dev. Local Chromium confirmed that replacing a PDF resets the title draft and checked Clear box.
- **Acceptance.** Reset the patch when document identity changes. The second file must start with no pending edits. See [audit A03](folio-2026-11-30-audit-research.md#findings).

### F-30 — Scanner overlay leaves focus on the background

- **Status.** Fixed on dev. At 320×568 in local Chromium, Tab stayed inside the named scanner dialog and closing returned focus to its opener. Physical-device assistive technology checks remain pending.
- **Acceptance.** Give capture and review a named modal with focus entry, containment and return. See [audit A07](folio-2026-11-30-audit-research.md#findings).

### F-31 — Merge Add more is unreachable by keyboard

- **Status.** Fixed on dev. Chromium confirmed Add more is a focusable button in the populated Merge tool.
- **Acceptance.** Give the file picker a labeled, keyboard focusable activation button. See [audit A10](folio-2026-11-30-audit-research.md#findings).

### F-24 — Scanner review entry stalled/flashed and build asked twice

- **Status.** Resolved and shipped as v1.12.4 on `dev` and `main`/production (2026-10-20 dev, 2026-10-21 prod; D55; production deployment `5d48a7cd`). **Area.** Scanner/Images (`app/src/studio/tools/ScanicCapture.tsx`, `ScanicReview.tsx`, `ImagesTool.tsx`, `useImagePages.ts`). **Severity.** High (perceived freeze + a redundant second build action; a failed import could lose the captured queue).
- **Symptoms (user phone report).** Tapping `View N pages` took a beat and briefly showed the Images upload/scan page before review appeared. `Build PDF` led to a separate “All pages ready” screen, then the Images page asked for `Build PDF` again. The same scans were decoded/normalized twice.
- **Root cause.** (1) Review entry started the ML drain in the CTA handler and decoded full-resolution pixels on the main thread (`createImageBitmap` + `getImageData`) while the review shell was still being committed. (2) `ScanicCapture.buildPdf` ran `prepareImportFile` for every page, then `ImagesTool.commitCameraPages` ran `importFiles` (which prepares every page again), then the Images tool required its own `Build PDF`. (3) The scanner closed and cleared its warp blobs before import succeeded, so an import failure had no recovery path.
- **Fix.** Review entry paints the queued photo immediately (honest `Detecting crop…` / `Processing auto-crop…` states); detection decodes at ≤1600px and scales the quad back to original pixels; the drain yields a paint before decode; detection and warp have timeouts. The `done` phase is deleted: review `Build PDF` is the single action, handing raw candidate Files to a single `importFiles` pass whose `onCommitted` starts one `buildPages` run. Build is gated on every page being ready **and** its crop render settling (`data-build-state`, explicit `warping`; `Use original` is the escape hatch). The scanner stays mounted until commit resolves; `{ok:false}` keeps the queue recoverable.
- **Verification.** `tsc` clean; 792/792 vitest across 56 files; eslint/prettier clean; production build green (53 precache entries / 7903.47 KiB); canonical E2E 102/102 + 4 SKIP (optional corpus absent). Cloudflare Pages `dev` deployment `c50ee343`; production deployment `5d48a7cd`; both serve `/assets/index-DjH0_YOG.js`, About version `1.12.4`, build time `2026-10-20T17:13:37.475Z`.

### F-7 — Mobile bottom nav wrapping into two rows and covering content

- **Status.** Resolved. **Area.** Studio shell (`app/src/studio/StudioApp.tsx` `MobileNav`). **Severity.** Medium (footer and bottom content unreachable behind the nav on phones).
- **Symptoms.** The nav grid was `grid-cols-4` but held 8 destinations (Home + 7 tools), wrapping to ~135px-tall two rows while the page reserved only `pb-[76px]`; cells ~44px wide with 9.5px labels.
- **Root cause.** Grid sized when the tool list was shorter; never resized as tools grew to 7.
- **Fix.** Single-row horizontally scrolling strip (snap, hidden scrollbar, 56px touch height, 10px labels); page bottom padding (`pb-[92px]`) applied only when the nav renders.
- **Verification.** Frontend-only on a Rust-less machine: eslint clean, prettier clean, vitest 118/118. Full suite re-verified on the Rust-capable side 2026-09-23: Rust 345 tests, `fmt`/`clippy` clean, WASM build passing, typecheck/lint/format clean, 118 unit tests, production build (PWA SW, 34 precache entries, zero testbench strings), canonical E2E 21/21 + 4 SKIP without the optional corpus, optional suites exit 0 with explicit SKIP — baselines unchanged, patch bumped to v1.7.1.

### F-8 — Hero proof-line clipped on small phones

- **Status.** Resolved. **Area.** Home (`app/src/studio/Home.tsx`). **Severity.** Low (text cut off, no function lost).
- **Symptoms.** The "0 servers · 100% browser · ∞ free" row was `whitespace-nowrap` at 13px — wider than a 360px viewport — and body `overflow-x-hidden` clipped it.
- **Fix.** Wraps below `sm` (`flex-wrap`, kept single-line on larger screens).

### F-9 — Rearrange touch-drag capturing page scroll

- **Status.** Resolved. **Area.** Rearrange tool (`app/src/studio/tools/RearrangeTool.tsx`). **Severity.** Medium (primary reorder gesture unusable on touch; arrows were the only reliable path).
- **Symptoms.** Vertical `Reorder` list with no drag handle: touch gestures on rows were captured by drag instead of scrolling the page.
- **Fix.** Drag starts only from a grip handle (`dragControls` + `dragListener={false}`); rows keep `touch-action: pan-y` so the page scrolls normally. Arrow buttons enlarged (`px-3 py-1`); helper copy now names the handle.

### F-10 — Dead bottom padding on mobile Home/About

- **Status.** Resolved with F-7. **Area.** Studio shell. **Severity.** Low (76px empty space).
- **Symptoms.** `pb-[76px]` applied on every mobile page although the nav renders only inside tools.
- **Fix.** The padding applies only when the nav renders (`showMobileNav`).

### F-1 — WASM wall-clock panic (`std::time` on `wasm32-unknown-unknown`)

- **Status.** Resolved. **Area.** Engine timing (`engine/src/core/clock.rs`, `engine/src/observability/timing.rs`). **Severity.** High (every timed WASM execution would panic).
- **Symptoms.** `std::time::{SystemTime, Instant}` panic on the WASM target (verified against the toolchain's `sys/pal/wasm`).
- **Root cause.** The WASM target has no OS clock backend for Rust `std::time`.
- **Fix.** Platform clock abstraction: native uses `std::time`, WASM uses JS-backed clocks via `js-sys` (WASM-only dependency, gated by target cfg). Documented in `Cargo.toml` comments.
- **Verification.** WASM build passes; `engineDurationMs` reported correctly in browser E2E (e.g. merge completion metadata).
- **Related lesson.** `docs/LESSONS.md` L-1.

### F-2 — PDF.js ArrayBuffer detachment neutering engine bytes

- **Status.** Resolved. **Area.** Rendering intake (`app/src/rendering/PdfJsRenderEngine.ts`). **Severity.** High (data corruption vector).
- **Symptoms.** PDF.js detaches (neuters) the buffer handed to `loadDocument`; sharing the studio store's buffer would destroy the document bytes.
- **Root cause.** Transfer semantics of the PDF.js loading API.
- **Fix.** Defensive copy at the rendering boundary; the studio store keeps the original.
- **Verification.** Comment at `PdfJsRenderEngine.ts:128`; E2E operates on documents after rendering intake with no corruption.
- **Related lesson.** `docs/LESSONS.md` L-2.

### F-3 — Unbounded thumbnail canvas / object-URL retention

- **Status.** Resolved. **Area.** Studio thumbnails (`app/src/studio/services/folio.ts`). **Severity.** High (tab memory growth, fatal on large files).
- **Symptoms.** Canvases and object URLs accumulated per thumbnail with no release; large documents ballooned memory.
- **Root cause.** No ownership discipline for transient render artifacts.
- **Fix.** Canvas bitmaps released on URL encode; object-URL cache LRU-bounded to 6 documents with revocation on evict/close; windows of 24 pages at concurrency 2.
- **Verification.** Large-file E2E: 2585-page document renders 24 thumbnail images, zero console errors.
- **Related lesson.** `docs/LESSONS.md` L-3.

### F-4 — Unbounded engine event-log growth (Testbench store)

- **Status.** Resolved (by removal + bounding discipline). **Area.** Former Developer Testbench (`stores/testbench.ts`, since deleted). **Severity.** Medium (dev-tool DOM/memory growth).
- **Symptoms.** Unbounded `pastExecutions` map retained full event histories; documented in the root `ARCHITECTURE.md` developer-console notes.
- **Root cause.** History retained without bound for developer inspection.
- **Fix.** Testbench application removed from the product entirely; production paths never retain unbounded event lists (`EngineExecution.events` is per-job and job-scoped).
- **Verification.** Production bundle scan: zero testbench strings; E2E passes with no DOM growth assertions failing (bounded 24-image DOM on the large file).
- **Related lesson.** `docs/LESSONS.md` L-4.

### F-5 — Cancellation lifecycle races

- **Status.** Resolved. **Area.** Studio jobs + engine cancellation (`folio.ts` `runStudioOperation`, `engine/src/execution/cancellation.rs`). **Severity.** High (untrusted cancel button).
- **Symptoms.** Cancel issued before the adapter handle existed could be lost; thumbnail work survived document close.
- **Root cause.** Async handle creation vs. synchronous user intent; independent thumbnail job lifetimes.
- **Fix.** `cancelled` flag races safely with handle creation (cancel-after-create guaranteed); thumbnail jobs tracked per document and cancelled en masse on close; `CANCELLED` is a terminal status with its own code and message.
- **Verification.** E2E `merge cancellation surfaces honestly in UI`; large-file E2E exercises cancellation paths.
- **Related lesson.** `docs/LESSONS.md` L-6.

### F-6 — Merge progress scale misreporting

- **Status.** Resolved during v1.7.0 integration. **Area.** Studio Merge tool progress plumbing. **Severity.** Medium (dishonest progress).
- **Symptoms.** Progress fraction did not reflect the engine's reported scale.
- **Root cause.** UI-side progress computation instead of direct engine-event mapping.
- **Fix.** Progress renders engine `percentage`/`message` directly (see `docs/WORKLOG.md` v1.7.0 entry).
- **Verification.** E2E merge assertions on real progress labels.
- **Related lesson.** `docs/LESSONS.md` L-5.

### F-11 — Zoom slider reported wrong optical scale

- **Status.** Historical optical-scale bug resolved by removal. D56 reintroduces a capability-gated hardware-unit slider on `dev`, explicitly not an optical multiplier; Wide selects the exposed minimum. **Area.** Scanner camera controls. **Severity.** Medium (the old control lied about the optical state).
- **Symptoms.** The zoom slider showed "1.0×" while the device was actually using its ultrawide lens (real ~0.6×) — the track's reported zoom range is a device-internal scale, not a focal-length multiplier, so any displayed value was misleading.
- **Root cause.** `MediaStreamTrack.getCapabilities().zoom` exposes an arbitrary per-device numeric range with no guaranteed mapping to focal length or lens choice; browsers/phones may switch physical lenses behind a single "1×" value.
- **Fix.** Original pipeline control was removed (historical tests belonged to the deleted camera implementation). Current D56 control labels values as camera units, never `×`; exposes the real min/max/step and reads back applied settings.
- **Verification.** Current tests cover sub-one minima, fixed/invalid ranges, clamping/step snapping, Wide reset and preserved zoom while exposure changes.

### F-12 — Stale code-split chunk 404 after a deploy ("Failed to fetch dynamically imported module")

- **Status.** Resolved (recovery UX + cache retention). **Area.** Deploy/service-worker boundary (`app/vite.config.ts`, shared `ErrorBlock`, lazy engine-adapter import). **Severity.** High (builds fail with an undebuggable raw fetch error; user cannot proceed without knowing to reload).
- **Symptoms.** After a Cloudflare Pages deploy, an already-open page from the previous deployment failed its next lazy import (`.../assets/WasmWorkerEngineAdapter-<hash>.js` → 404) and surfaced the raw exception text as a red build error. Seen on a real phone mid-build with 44 images staged.
- **Root cause.** Deploy skew: the new service worker activates and (by default) deletes the previous deployment precaches, while the still-open old page keeps old chunk hashes that no longer exist on hosting. Retrying the operation can never succeed — only a reload to the current shell helps.
- **Fix.** Two layers: (1) `ErrorBlock` detects stale-chunk failures across bundler message shapes and renders "A new version of Folio was released…" with an explicit Reload button (raw URL kept as secondary diagnostics) — covers every tool at once, consistent with the existing lazy-route recovery copy. (2) `cleanupOutdatedCaches: false` so a new SW no longer deletes the previous deployment chunks out from under open pages (browser quota eviction is the backstop).
- **Verification.** New `ui.test.tsx` (bundler message shapes, null-safety, recovery rendering, ordinary-error passthrough); canonical E2E 41/41 + 4 SKIP.

### F-15 — Scanner viewfinder shrinks after the first capture (phone)

- **Status.** Resolved (stable layout). **Area.** Scanner shell (`app/src/studio/tools/CameraCapture.tsx`). **Severity.** Medium (framing gets harder with every capture; reported with before/after screenshots).
- **Symptoms.** Pre-capture the viewfinder filled the screen; after one capture it lost ~130px to three newcomers: the top bar wrapping onto two rows (View-pages CTA), the in-flow "Added as photo" note strip, and the session thumbnail strip.
- **Root cause.** The viewport flexes to leftover column space, so every in-flow sibling added post-capture stole from it directly.
- **Fix.** Top bar is single-row nowrap (truncating title, short "Pages (n)" CTA <400px, `shrink-0` buttons; device picker moved to the bottom hint row); the import note became a floating auto-dismissing (5s) pill over the viewport instead of an in-flow strip; the session strip stays in-flow below the dock (E2E layering contract) but slimmer with no duplicate safe-area padding.
- **Verification.** New E2E check: narrow-phone framing-box height before vs after first capture — 263px → 263px, pixel-identical; canonical E2E 44/44 + 4 SKIP.

### F-16 — Gallery PNG imports build 100 MB+ PDFs (camera JPEGs stayed small)

- **Status.** Resolved (PNG→JPEG at import). **Area.** App import path (`app/src/studio/tools/imageImport.ts`, `ImagesTool.tsx`). Engine untouched. **Severity.** High (same class as F-14, other half: scanner Import + Add-images gallery entries).
- **Symptoms.** Camera captures (always JPEG → DCT passthrough) built tiny PDFs, but gallery imports (PNG screenshots/photos retained byte-identical within budget) embedded as uncompressed raw RGB — 100 MB+ outputs.
- **Root cause.** `prepareImportFile` retained within-budget originals regardless of format; `addFiles` never normalized at all. PNG has no engine DCT path by design (lossless raw), so retained PNG bytes exploded.
- **Fix.** PNGs always convert to white-filled JPEG at import (budget-clamped, `.jpg` rename — truthful, matches scan naming); `Add images`/DropZone now run the same normalized `importFiles` path with progress text instead of raw `addFiles`. JPEG behavior unchanged (originals retained).
- **Verification.** New unit tests (PNG conversion identity, JPEG retention); E2E upload block updated for the rename + still builds; canonical E2E 45/45 + 4 SKIP.

### F-13 — Hard-cached PWA with no update path after a deploy

- **Status.** Resolved (update manager). **Area.** PWA/service-worker boundary (`app/src/pwa/`, `StudioApp.tsx`, `About.tsx`). **Severity.** High (after every deploy, mobile and desktop users sat on the stale precache with no in-app recourse — only a manual hard refresh, undiscoverable on phones).
- **Symptoms.** New versions deployed to Cloudflare Pages never surfaced in the installed/open app; users had to know to hard-refresh. `registerType: 'autoUpdate'` updated the worker silently in the background while the open page kept serving old chunks.
- **Root cause.** Nothing in the app ever called `registerSW` / listened for `onNeedRefresh`, so a waiting worker had no UI. Stale-chunk recovery (F-12) only fires after a lazy import already failed.
- **Fix.** Update manager adapted from the SYNAPSE repo pattern (D16): silent launch check, global one-tap `UpdateBanner`, About "App updates" card (manual check + diagnostics log), localhost/LAN guard.
- **Verification.** 14 manager unit tests (incl. snapshot-stability regression for `useSyncExternalStore`); canonical E2E 43/43 + 4 SKIP (new: About card checks and reports local status on dev, no stray banner).
- **Follow-up 2026-09-27 (honesty + UX pass, D23 batch).** Banner now navigates to About (auto-expands details while an update waits) instead of a dead tap; `applyUpdate` shows an `applying` phase; log lines carry real timestamps and literal copy (`Re-fetching sw.js…`, `Waiting 5s for the worker to answer…`, `No new version answered within 5s…`) replacing embellished lines ("edge server", "worker integrity", "hashes match"). The mechanism was verified real: `registration.update()` re-fetches `sw.js`, `updateSW(true)` activates + reloads; no-request clicks trace to disabled-button state, the LAN guard, or DevTools filters.
- **Follow-up 2026-10-11 (update confirm-then-apply rebuild; implemented on `dev` `b24f6dc`, integration-verified).** Three screenshot symptoms root-caused read-only against the committed tree `6f24aba`, which carried the pre-rebuild flow (roots verified in-tree pre-rebuild; rebuild verified in-tree post-build — see Verification at the end of this block): (1) **reload race** — `applyUpdate` activates the waiting worker (`app/src/pwa/updateManager.ts:420-425`) then calls `reloadFn()` immediately (`:432`, `window.location.reload` at `:201-205`), with no `controllerchange` listener anywhere in `src/` and no `clientsClaim` (both verified absent) — the reload can land before the new worker controls the page. (2) **same-hash dead tap** — the banner links to `#/about` (`app/src/pwa/UpdateBanner.tsx:44-65`) while `useHashRoute` listens to `hashchange` only (`app/src/studio/StudioApp.tsx:106-111`); tapping while already on `#/about` fires no navigation. (3) **version-blind snapshot** — `UpdateSnapshot` carries no version/applied-from field (only the `APPLIED_FLAG` timestamp at `updateManager.ts:157,427`); About shows status text with no vX→vY proof. Rebuild per D49 (in-tree): `controllerchange` latch replaces the immediate reload; explicit Review & update → Update now / Not now; applied-from compare (`Updated vX→vY`); platform-gated still-old copy; same-page banner scroll; `_headers` trust; devNotes discipline + `releaseNotes` const. Version-field state after rebuild verified: snapshot gains optional `updatedFrom` (always populated at runtime; `updateManager.ts:55,363`), card reads defensively (`About.tsx:420-421`) and renders `Updated v{from} → v{now}` only on change. Landed: `app/src/studio/releaseNotes.ts` (`RELEASE_NOTES`, v1.9.5→v1.10.1), `app/public/_headers` (sw.js no-store, index no-cache, assets immutable), devNotes backfill (D48→v1.9.6), banner same-hash scroll. Verification: tsc/eslint/prettier clean, 63/63 pwa+card suites, 409/409 studio smoke, build 44 entries / 7836.78 KiB, `dist/_headers` confirmed, live `sw.js` serves `no-store` (index `/` serves edge-default `max-age=0, must-revalidate` — the `/index.html` rule does not cover `/`, known limit). **Superseded 2026-10-11 by D50 (v1.10.2):** the confirm flow above is deleted per user direction — one Update button plus launch auto-apply, no popups; gate/proof/still-old note kept invisibly. History above kept intact.

### F-14 — Images → PDF output ~5× larger than the input photos (81 MB for 13 images)

- **Status.** Resolved (DCT passthrough). **Area.** Engine (`engine/src/processing/pdf/images_to_pdf/mod.rs`), engine-only — wire, protocol, and app untouched. **Severity.** High (the scanner's main output was unusable at scale: share failures, storage bloat).
- **Symptoms.** 13 phone/camera photos (~2–4 MB JPEGs each) built an ~81 MB PDF on a real phone.
- **Root cause.** The engine decoded every JPEG to raw pixels and embedded an _uncompressed_ stream (`w×h×3` bytes, no `/Filter`) — the original JPEG compression was discarded at the engine boundary. A 2500px photo entered as ~3 MB and left as ~14 MB.
- **Fix.** Baseline orientation-1 JPEGs embed byte-identical (`/DCTDecode`); progressive/YCCK/EXIF-rotated fall back to one internal q82 re-encode; PNGs keep the lossless raw path (D17).
- **Verification.** 8 new Rust tests (byte identity, DCT filter, fallback dims, parser gates incl. progressive rejection + Adobe CMYK); full Rust 354 passing, fmt/clippy clean; frontend 228 + E2E 43/43 + 4 SKIP unchanged (DCT renders identically in PDF.js).

### F-17 — Live scanner detection could never fire (corner shape mismatch)

- **Status.** Resolved. **Area.** Scan bridge (`scan/src/wasm.rs` envelope ↔ `app/src/studio/tools/scan/scanWorkerClient.ts` parsing; live path in `useScanProcessor.ts`). **Severity.** Medium (guidance-only: the "Document detected — capture when ready" pill never appeared; scanning itself worked).
- **Symptoms.** Live framing guidance never reported a detection even on clear pages; `liveDetected` stayed false.
- **Root cause.** The WASM glue serializes corners as `[[x, y] × 4]` arrays, but the client parsed `{x, y}` objects only — the filter yielded an empty list, so `corners` was always `null` and the status gate could never be satisfied.
- **Fix.** `parseCorners` accepts both shapes, hardened by scan protocol v2's `detected` status; the live tick now runs detection-only and reports corners honestly.
- **Verification.** Scan unit tests (detect-only corners + fallback), scan worker/client tests, canonical E2E 46/46 + 4 SKIP.

### F-18 — Images previews could silently fail ("light background, not the image")

- **Status.** Resolved (hardened; the report could not be reproduced in any automated probe — see verification). **Area.** Images page list (`app/src/studio/tools/PageGrid.tsx`). **Severity.** Medium (previews are how users verify their pages).
- **Symptoms.** Real-phone report: page previews did not appear; rows showed only the light card background.
- **Root cause.** Not confirmed in reproduction. Inspection found three real silent-failure mechanisms: (1) `loading="lazy"` gated blob-URL previews (pointless for local URLs; can starve in some mobile/in-app browsers); (2) a failed decode had no recovery — Android can reclaim blob-URL storage across tab restore, leaving dead URLs; (3) neither the row nor the modal rendered any fallback, so a broken image showed as blank space indistinguishable from "still loading".
- **Fix.** Previews load eagerly; `onError` re-materializes the object URL from the retained File handle once; persistent failure renders an explicit "Preview unavailable" tile (row) / panel (modal). Modal is scroll-safe; row layout cleaned up for phones (larger thumbnails, truncated name/meta). Three E2E checks now assert previews actually decode (`naturalWidth > 0`) for uploads, the modal, and accepted scans.
- **Verification.** E2E 47→49 with the decode checks (twice green). Nine visual/functional probes: dev + deployed builds, light + dark themes, small/large/PNG/JPEG uploads, downscale path, 12-photo list after scroll, scanner review, accepted scan row, modal — all loaded correctly. If the report recurs, it is device-state-specific and the new explicit fallback will show which page failed.

### F-19 — Preview modal not viewport-anchored on tall lists (phone video report)

- **Status.** Resolved (portaled modal). **Area.** Images page list (`app/src/studio/tools/PageGrid.tsx`). **Severity.** High (on a 23-page phone list the preview image opened off-screen — the user's "light background, not the image").
- **Symptoms.** Tapping a row preview on a tall list dimmed the whole page; "Page N" + "Close" sat at the screen's bottom edge and the image itself was invisible, centered somewhere in the middle of the tall overlay. Verified in the user's screen recording (frames showed the backdrop spanning all 23 rows) and reproduced locally (backdrop rect 356×1840 on an 844px viewport).
- **Root cause.** The tool card above the modal carries `backdrop-filter` (glass style). Per spec, any non-`none` `backdrop-filter` (like `filter`) on an ancestor makes it the containing block for in-tree `position: fixed` descendants — so `fixed inset-0` resolved against the tall card, not the viewport. Proven by walking the dialog's ancestor chain (the card flagged `backdrop-filter`) while `position: fixed` itself computed correctly.
- **Fix.** The modal renders via `createPortal(..., document.body)` (escapes every ancestor; immune to any future filter/transform above it), z-index raised above the sticky header (`z-[100]`), and viewport caps use `dvh` units (`92dvh` dialog, `78dvh` image) so the Android URL bar can't crop. New E2E assertion pins it: backdrop rect must equal the viewport and the dialog must sit inside it.
- **Verification.** Tall-list (14 pages, phone viewport, scrolled to middle) probe: backdrop exactly 390×844 at scroll 873 (was 356×1840), dialog fully inside, header covered, image decodes and visible; viewport-anchored E2E checks green for Images (50/50) and Split (57/57).

### F-20 — Split pages had no preview; overlay would have inherited the F-19 bug class

- **Status.** Resolved (opener wired + portaled overlay). **Area.** Split pick mode (`app/src/studio/tools/SplitTool.tsx`). **Severity.** Medium (users picked pages blind; the overlay also sat in-tree under glass ancestors).
- **Symptoms.** `setPreview` existed but no UI ever opened it — `ThumbTile` only toggled keep/remove. The overlay itself used the same in-tree `fixed inset-0` pattern that F-19 proved capturable.
- **Root cause.** Dead opener (single code path set preview, and it was the closer) plus the F-19-prone structure: verified uncaptured in Split's current tree by live probe and ancestor walk, but one refactor away from breaking.
- **Fix.** Thumbnail click previews (bottom label pill keeps the keep/remove toggle — Rearrange separation parity); overlay portaled via `createPortal(..., document.body)` with `z-[100]` + `dvh` caps as defense-in-depth.
- **Verification.** +4 E2E (open, decode `naturalWidth > 0`, viewport-anchored backdrop == viewport, close); suite **57/57 + 4 SKIP**.

### K1 — Page geometry accumulated chained /Rotate instead of inheriting

- **Status.** Resolved. **Area.** Engine (`engine/src/processing/pdf/core/document.rs`).
- **Symptoms.** A page with its own /Rotate 180 under a Pages node with /Rotate 90 read back as 270° — geometry disagreed with the effective rotation whenever two holders existed in one chain.
- **Fix.** Nearest holder on the page → ancestors chain wins (PDF spec inheritance); rotate materializes the resolved value on the page so re-reads are stable.
- **Verification.** Fix + regression tests recorded in wave1 (`ad592f9`: `nearest_rotate_holder_wins_over_ancestors`, `geometry_matches_effective_after_ancestor_inherited_rotate`); canonical re-verification pending (STATUS gate 2).

### K2 — Extract had no pre-final cancellation checkpoint

- **Status.** Resolved. **Area.** Engine (`engine/src/processing/pdf/extract/mod.rs`).
- **Symptoms.** Cancelling after the last per-page copy but before completion could still report 100% — the terminal band had no observable checkpoint.
- **Fix.** `ctx.check_cancellation()` before the final progress report; a late cancel now fails honestly with `CANCELLED` and no output escapes.
- **Verification.** Fix + regression test recorded in wave1 (`ad592f9`: `cancellation_before_final_reports_no_completion`); canonical re-verification pending (STATUS gate 2).

### K7b — Low-DPI large-pixel images produced viewer-unopenable pages

- **Status.** Resolved. **Area.** Engine (`engine/src/processing/pdf/images_to_pdf/mod.rs`).
- **Symptoms.** A 30000 px image at ~1 DPI sized its FitImage page to ~2.16 M pt — viewers cap sheets at 14400 pt, so the output could not be opened. Non-square EXIF pixels also read X-only DPI.
- **Fix.** `natural_size_pt` scales uniformly down to `MAX_PAGE_DIMENSION_PT` (14400 pt, aspect preserved); non-square pixels use `min(X, Y)` DPI so the image is never rendered smaller than intended.
- **Verification.** Fix + regression tests recorded in wave1 (`ad592f9`: `huge_low_dpi_image_clamps_to_viewer_sane_page`, `ordinary_sizes_pass_through_unclamped`); canonical re-verification pending (STATUS gate 2).

### K8 — Sharded Images duration summed concurrent shards

- **Status.** Resolved. **Area.** App (`app/src/studio/tools/imageSharding.ts`).
- **Symptoms.** The completion line added every shard's engine duration, overstating wall time for work that ran concurrently.
- **Fix.** Reported duration is now max-shard + sequential merge wall; per-shard perfMarks merge namespaced (`shard:<i>:<name>`) so concurrent spans stay distinguishable.
- **Verification.** Fix + updated sharding unit tests recorded in wave1 (`ad592f9`); canonical re-verification pending (STATUS gate 2).

### K9 — Split-part names with colons were truncated

- **Status.** Resolved. **Area.** App (`app/src/utils/parse.ts`).
- **Symptoms.** `parseSplitParts` split each line on every colon, so `"1,2:cover:extra"` lost everything after the second colon.
- **Fix.** Split on the first colon only; the remainder is the name verbatim.
- **Verification.** Fix + regression test recorded in wave1 (`ad592f9`, `parse.test.ts`); canonical re-verification pending (STATUS gate 2).

### K10 — PDF pre-gate rejected BOM/whitespace-prefixed headers

- **Status.** Resolved. **Area.** App (`app/src/studio/services/folio.ts` `isPdfBytes`).
- **Symptoms.** The gate required an exact offset-0 8-byte header, rejecting otherwise-valid documents with a UTF-8 BOM or leading whitespace — and tiny-but-well-formed 5-byte headers.
- **Fix.** Permissive pre-gate: `%PDF` anywhere in the first 16 bytes passes (5-byte minimum); the engine/render load that follows still owns the real verdict.
- **Verification.** Fix + unit tests recorded in wave1 (`ad592f9`, `folio.test.ts`); canonical re-verification pending (STATUS gate 2).

### K13 — Downloads/shares used raw caller-provided filenames

- **Status.** Resolved. **Area.** App (`app/src/studio/services/folio.ts`) + WASM glue (`wasm/src/lib.rs`).
- **Symptoms.** `studioDownload`/`studioShare` passed caller names (user-typed, overlong) straight to the anchor/File; the glue `sanitize_name` never truncated and trimmed whitespace only.
- **Fix.** Last-mile `sanitizeFileName` in both service functions; glue parity (dot/space trim, 40-char char-boundary cap, `document` fallback).
- **Verification.** Fix + regression tests recorded in wave1/wave2 (`ad592f9`, `b0b58df`: 4 glue sanitize tests); canonical re-verification pending (STATUS gate 2).

### P5-1 — Rearrange/Split file-remove leaked bytes, render docs, and thumb URLs

- **Status.** Resolved (v1.10.0). **Area.** App (`RearrangeTool.tsx`, `SplitTool.tsx`).
- **Symptoms.** `onRemove={() => setFiles([])}` bypassed `closeStudioDoc` — binaries map, PDF.js doc, and thumb/preview URLs never freed. Rotate/Merge already used `remove`/`clear` correctly.
- **Fix.** Call `remove(file.id)` like RotateTool.
- **Verification.** Scoped suites green; full-suite/E2E re-verification pending laptop-side.

### P5-2 — Images preview modal keyed by positional index

- **Status.** Resolved (v1.10.0). **Area.** App (`PageGrid.tsx`).
- **Symptoms.** `viewing = pages[viewer]` with `viewer: number` — reorder/remove with the modal open showed the wrong image.
- **Fix.** Viewer stores the page `id`, resolved via `findIndex`.
- **Verification.** Scoped suites green; full-suite/E2E re-verification pending laptop-side.

### P5-3 — Images sharding pixel gate never fired

- **Status.** Resolved (v1.10.0). **Area.** App (`ImagesTool.tsx`, `imageSharding.ts` caller).
- **Symptoms.** `preStageShardEstimate` hardcoded `totalPixels: 0` and `onBuild` never passed `stagedPixels`, so `MAX_SHARD_PIXELS` never tripped; dims known at import were discarded.
- **Fix.** `width/height` plumbed from `prepareImportFile` through `ImagePage` into `buildImagesPdf({stagedPixels})`.
- **Verification.** `ImagesTool.test.ts` real-pixel gate test; scoped suites green.

### P5-4 — Capture detection/warp ran on the main thread

- **Status.** Resolved (v1.10.0). **Area.** App (`ScanicCapture.tsx`).
- **Symptoms.** `scanDocument`/`extractDocument` called inline on the UI thread (header-admitted); shutter tap froze the app through ML detect + full-res warp + encode.
- **Fix.** Detection + warp routed through the existing tested `ScanicClient` worker (separate clients for detect vs warp); single warp per Apply with cancel-supersede; commits normalized through `prepareImportFile`.
- **Verification.** `ScanicCapture.test.tsx` 66/66 re-pointed at the client seam; scoped suites green; full-suite/E2E re-verification pending laptop-side.

### P5-5 — Classical detection removed (ML-only, D46)

- **Status.** Resolved (v1.10.1, user direction). **Area.** App scan core (`scanicDetection.ts`, `detectorPolicy.ts`, `ScanicCapture.tsx`, `vite.config.ts`).
- **Symptoms.** Classical quads were random auto-crops on real photos (worse than no crop); lazy ML precaching violated offline-first.
- **Fix.** ML-only detection (miss = full frame); full ML precache restored; policy helpers unconditional. Wire/type keep `'classical'` inert.
- **Verification.** Rewritten scan suites; scoped green; full-suite/E2E laptop-side.

### Init-fatal — engine worker boot failure hung on the ready timeout

- **Status.** Resolved. **Area.** App (`app/src/engine/engine.worker.ts`, adapter).
- **Symptoms.** A failed WASM init posted nothing, so every execute hung until the adapter's ready-timeout with no cause.
- **Fix.** Boot failure posts an explicit `fatal` (mirroring the scan worker) carrying the init error; the adapter fails in-flight jobs fast, and the fail-fast message includes the cause.
- **Verification.** Fix + adapter tests recorded in wave2 (`b0b58df`, `WasmWorkerEngineAdapter.test.ts`); canonical re-verification pending (STATUS gate 2).

### F-23 — Blurry Split thumbnails (list-tier backing stretched into grid + dialog)

- **Status.** Resolved — user phone confirmation 2026-10-18 (thumbs sharp on device). **Area.** Split pick grid + preview (`SplitTool.tsx`, `usePageThumbs.ts`, `folio.ts` thumb tiers). **Severity.** Medium (was: picking pages blind-by-blur; preview unreadable).
- **Symptoms.** Split page tiles look soft on phones and desktops; the Split preview dialog is always visibly blurry.
- **Root cause (two stacked).** (1) Every window rendered at the list tier (`thumbListBox()`: 64 CSS px × DPR, 96–192 box) while Split tiles display ~111 CSS px (phone, 3 cols) to ~180 CSS px (desktop, 5 cols) — a 2–2.5× CSS upscale before DPR. (2) The Split preview dialog rendered the same list-tier URL (`thumbs[preview]`, ≤192 box) at up to 768 CSS px wide, where Rearrange borrows the full-res `studioPreview` render. The F-20 decode check (`naturalWidth > 0`) proves bytes decoded, never that the backing store suits the display size.
- **Fix.** Pick grid loads at `thumbGridBox()` (192 CSS px base × DPR, 192–400 cap; stored per-hook so background-fill/Show-all waves match — never mixed tiers); preview dialog borrows `renderPreview` full-res with the grid thumb as the loading fallback (Rearrange parity, service-owned, never revoked); tile imgs load eagerly (blob URLs + lazy prefix, F-18 class).
- **Verification.** New suites: grid-box ranges, hook box forwarding (default two-arg path untouched), Split grid-tier load + hi-res swap + fallback note (scoped green; full numbers in WORKLOG). Field sharpness confirmed on the user's phone 2026-10-18.

### F-21 — Intermittent white-page detection misses (scanner)

- **Status.** Resolved — user phone verdict 2026-10-18: scanic ML detection is decent in the field, no further tuning scheduled. The re-armed scanic gate is closed by this verdict; custom-pipeline history below is superseded (D33) and retained as history. **Area.** Scanner (was `scan/src/detect.rs`, `scan/src/geometry.rs`, capture UX; now scanic integration). **Severity.** High (was: target 70–80% hit rate not met on the core white-page-on-dark-background scene).
- **Symptoms.** Same scene, different tap timing, different outcome: detection succeeds sometimes, silently falls back to auto-accept-as-photo otherwise. No error surfaces.
- **Root cause (4 stacked modes, full analysis in `docs/scanner-v2.1-research.md` §11).** H-A: page edges touching the frame never form closed loops (Canny zero border) — contact-triggered kill. H-B: global Otsu collapses on shadows/glare/gradients and Canny-on-binary cannot recover — flips with shadow fraction. H-C: exactly-4 RDP rule + 0.5 support gate discard rounded/curled/spiral/written pages as `None`. H-D: AF/AE hunts up to tap time with no sharpness/steadiness gate.
- **Fix direction.** Implemented (D29 then D30, extended D31/D32): weighted quad scoring, grayscale-Canny fallback, 5–8-gon acceptance (same gates); illumination normalization + bounded recall rungs (adaptive threshold) + border padding for frame-touching pages; capture-first review queue where EVERY capture is croppable (fallback included), with full-res rewarp; background processing with 1200px detection; motion-gated auto-capture (default ON); 8-handle editor (corners + edge midpoints translating whole edges); recall round 3 (auto Canny thresholds + tiered denoised-gray rung). Detection misses are now recoverable in-review by construction.
- **Verification.** Synthetic fixtures landed in `scan/src/detect.rs` (rounded, curl, spiral, shadow-gradient, open notebook on patterned bedsheet at full and live scale, soft fold, handwriting-dense, frame-touching bright-background, high-frequency border stripes, rotated gutter, near-frame-edge; detection now runs at 1200px for captures); scan suite 76 green (incl. composite previous-MISS `real-world-stack` FOUND conf 0.942 err 2.2px); frontend 407 green (incl. 40 CameraCapture auto-capture tests); E2E 66/66 + 4 SKIP (silent capture queue, result-first review, one-tap Build PDF, fallback croppable, auto-capture default-ON + auto-fire + OFF-toggle, 8-handle drag/keyboard + whole-edge translation, viewfinder stability). Real-device hit-rate evidence still open; 160px live-scale bedsheet corner-cut pinned as a known baseline limit.
- **Supersession (2026-10-04, D33).** The fix direction above is superseded by the pivot to scanic: the custom pipeline is deleted, so field validation no longer applies to it. This entry is retained as history for the integration wave.
- **D34 (2026-10-04).** The pipeline is replaced by the scanic integration (classical detection default, self-hosted ML opt-in); the field hit-rate gate re-armed on scanic.
- **Note 2026-10-11 (D51 Phase 1, lane-reported — unverified in this docs pass).** Miss-corpus collection plus threshold/resolution work re-armed as measured Phase 2 (spans → EXIF probe → 800-vs-full A/B → miss corpus; see D51): gated follow-up on scanic evidence, explicitly NOT a fourth blind custom-pipeline round of the D33-rejected class. No corpus or threshold numbers were observed in this docs pass; none claimed.
- **Closing note 2026-10-18 (user phone verdict).** Detection is decent in the field — no problem, no further action. The Phase-2 miss-corpus/threshold/resolution work stays deferred and unscheduled; it reopens only on a new field miss report.
