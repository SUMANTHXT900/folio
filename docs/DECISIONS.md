# Folio — Architecture Decisions

Each entry records the decision, its reason, alternatives considered where known, consequences, and status. Where rationale was not recorded at decision time, that is stated explicitly instead of reconstructed.

## D1 — Rust owns PDF manipulation

- **Decision.** All document mutation (parse, copy, reorder, rotate, split, merge, metadata write, image-to-PDF construction) lives in the Rust engine (`engine/src/processing/pdf/` on `lopdf`). TypeScript never mutates PDF bytes.
- **Reason.** One verified implementation shared by native tests, CLI examples, and the browser build; precise control over copies for large documents; `lopdf` is pure-Rust with no OS dependencies.
- **Alternatives considered.** `pdf-lib` in TypeScript (used by the pre-engine app; removed — see `docs/DETOURS.md`).
- **Consequences.** A WASM build step is mandatory for frontend work (`npm run build:wasm`); engine changes require Rust + TypeScript contract updates together.
- **Status.** Decided, implemented, verified (382 Rust tests + E2E).

## D2 — PDF.js is rendering-only

- **Decision.** PDF.js (`pdfjs-dist`) renders pages to canvas, generates thumbnails, and provides page-count intake. It never mutates documents.
- **Reason.** Reimplementing a renderer in Rust would be a second project; PDF.js is battle-tested for rendering while the old manipulation uses of it were replaced by the verified engine.
- **Alternatives considered.** Rendering from Rust (rejected: out of scope unless the engine architecture explicitly requires it).
- **Consequences.** Two PDF libraries coexist on purpose with a hard boundary; contributors must not route manipulation through PDF.js APIs.
- **Status.** Decided, implemented, verified.

## D3 — Web Worker isolates engine execution

- **Decision.** The engine runs in a dedicated Web Worker (`engine.worker.ts`) behind `WasmWorkerEngineAdapter`; heavy work never blocks the main thread.
- **Reason.** Large-document operations (500 MB class) would freeze the UI on the main thread; the worker boundary also enforces the binary-ownership discipline.
- **Alternatives considered.** Localhost HTTP bridge (Lesson 9 prototype; abandoned — see `docs/DETOURS.md`). Main-thread WASM (rejected for UI responsiveness).
- **Consequences.** All engine traffic is async message-passing with a typed protocol; debugging spans two threads.
- **Status.** Decided, implemented, verified (E2E cancellation + progress across the boundary).

## D4 — ExecutionEngine owns authoritative timing

- **Decision.** `engineDurationMs` is measured monotonically inside the engine and reported with the result; the UI displays but never computes durations.
- **Reason.** UI-side timing includes queueing and rendering noise; only the engine knows how long the operation itself took.
- **Alternatives considered.** Rationale not recorded beyond the engine-authority principle (`types/engine.ts`: "The engine remains authoritative").
- **Consequences.** WASM needs a JS-backed monotonic clock (`js-sys`) because `std::time` panics on `wasm32-unknown-unknown` (see `docs/LESSONS.md`).
- **Status.** Decided, implemented, verified.

## D5 — Binary ownership rules

- **Decision.** PDF bytes live in module-level stores, never in React state; outputs transfer by reference with immediate release; bytes cross the worker boundary as `Uint8Array`, never base64/JSON.
- **Reason.** React state copies and base64 inflation are fatal at 500 MB scale; the rules make large-file handling structural rather than aspirational.
- **Alternatives considered.** Rationale not recorded; the rules emerged from large-file testing (Lessons 12–14 per `folio.ts` comments).
- **Consequences.** Components hold `{id, name, sizeBytes, pageCount}` only; every new feature touching bytes must follow the store discipline.
- **Status.** Decided, implemented, verified (large-file E2E).

## D6 — Bounded / windowed large-file processing

- **Decision.** Thumbnails render in windows (24 pages) with concurrency 2; the object-URL cache is LRU-bounded (6 documents); canvases release on encode; events are not retained unboundedly.
- **Reason.** A 2585-page document must never materialize 2585 canvases, URLs, or DOM nodes.
- **Alternatives considered.** Rationale not recorded; established through the v1.2.x–v1.5.0 rendering work (single-doc load, blob-URL thumbs, windowed rendering per git history).
- **Consequences.** Thumbnail hooks expose windowed APIs with holes + background fill; E2E asserts the bound (24 images for the 2585-page file).
- **Status.** Decided, implemented, verified.

## D7 — Structured errors end to end

- **Decision.** One `ErrorCode` enum (11 variants) travels Rust → wire strings → TypeScript, with friendly UI mapping that preserves the code and the raw engine message.
- **Reason.** Users need actionable messages ("Those page numbers are not valid"), developers need codes and engine detail; neither alone suffices.
- **Alternatives considered.** Rationale not recorded.
- **Consequences.** New failure modes need new codes or explicit mapping into existing ones; the UI `ErrorBlock` contract (friendly + engine detail + subtle code) must be preserved.
- **Status.** Decided, implemented, verified (E2E structured range error).

## D8 — Cooperative cancellation as a first-class status

- **Decision.** `cancelled` is a terminal execution status with its own error code (`CANCELLED`), surfaced honestly in the UI — never faked, never swallowed.
- **Reason.** Long operations on large files must be stoppable; a cancel button that does not cancel destroys trust.
- **Alternatives considered.** Rationale not recorded.
- **Consequences.** Operations declare `supports_cancellation`; the studio job races cancel-before-handle; thumbnail jobs cancel independently; E2E asserts the honest UI path.
- **Status.** Decided, implemented, verified.

## D9 — Engine API stability (frozen contract)

- **Decision.** The engine ↔ TypeScript contract (`OperationId`s, options, summaries, error wire strings) is stable: the production integration treated the engine as frozen and adapted the UI to it, not the reverse.
- **Reason.** Stability lets the UI, tests, and E2E rely on the contract while engine internals evolve.
- **Alternatives considered.** Rationale not recorded beyond the integration approach (UI-only changes during production integration).
- **Consequences.** Engine changes that alter the wire contract require coordinated TypeScript + test + E2E updates.
- **Status.** Decided, in effect since v1.7.0 integration.

## D10 — Local processing architecture

- **Decision.** No PDF-processing backend exists or may be added implicitly: core processing runs in-browser via Rust/WASM; the app is a static site (Cloudflare Pages, hash routing).
- **Reason.** The product's privacy claim is architectural, not policy-based — there is nowhere for documents to be uploaded to.
- **Alternatives considered.** Localhost server bridge (abandoned), native shells (no evidence of adoption — not claimed).
- **Consequences.** All compute budgets are the user's device; messaging must stay accurate (see `docs/PROJECT.md` privacy model).
- **Status.** Decided, implemented, verified (0 external requests in instrumented runs).

## D11 — Unified repository

- **Decision.** The Folio Rust engine source, WASM bridge, Rust tests, examples, and production frontend live in one repository (`SUMANTHXT900/folio`, branch `dev`) that builds from a fresh clone. Generated WASM is never a substitute for source.
- **Reason.** A production-only integration (compiled WASM without engine source, commit `866761f`) was reverted precisely because the repository must be independently buildable and the engine independently testable.
- **Alternatives considered.** Separate engine repository (rejected: splits source of truth, doubles release coordination). Compiled-WASM-only integration (tried as `866761f`, reverted as `390194a`).
- **Consequences.** Fresh-clone verification is mandatory after integration work; `wasm/pkg/` stays gitignored and reproducible.
- **Status.** Decided, implemented, verified (fresh-clone full suite green).

## D12 — Project-oriented filesystem layout without a Cargo workspace

- **Decision.** The repository is organized by ownership: `engine/` (Rust engine: `src/`, `tests/`, `examples/`, `Cargo.toml`, `Cargo.lock`), `wasm/` (bridge: `src/`, `Cargo.toml`, path-dependency on `../engine`), `app/` (entire frontend tree verbatim), `docs/` (project memory), root (repository-wide files only: `README.md`, `AGENTS.md`, `ARCHITECTURE.md`, `LICENSE`, `.gitignore`, `.gitattributes`). No Cargo workspace was introduced; `engine/` and `wasm/` keep the independent manifests and lockfiles they had before the move.
- **Reason.** Organizational clarity: the layout communicates ownership (`engine` = PDF processing, `wasm` = browser bridge, `app` = product application, `docs` = project memory) without changing the build model. A workspace was not required — nothing spans manifests — so introducing one would have been architecture churn for no benefit.
- **Alternatives considered.** Cargo workspace root (`members = ["engine", ...]`) to preserve root-level `cargo` commands; rejected because it changes the dependency model (shared lockfile, possible `wasm` inclusion in host test scope) while the same workflow is served by documenting `cd engine` in `docs/DEVELOPMENT.md`.
- **Consequences.** Rust commands run in `engine/`; frontend commands run in `app/`; the `wasm` bridge needed exactly one functional change (path dependency `..` → `../engine`); the corpus example's default discovery dir became `../test pdfs` (overridable with `--dir`). Relative-depth-sensitive references (`../../../wasm/pkg` worker import, `../../test pdfs` E2E corpus, `../wasm` build script, `fs.allow: ['..']`) survived unchanged because the move preserved directory depth.
- **Status.** Decided, implemented and verified in Phase 2 (full suite green from the new structure; 25/25 E2E).

## D13 — Large external PDFs are optional benchmark inputs, not canonical fixtures

- **Decision.** Large real-world PDFs (e.g. the ~514 MB / 2585-page file used during engine development) are developer-owned, optional benchmark/stress-test inputs. They live only in the gitignored local `test pdfs/` directory, are never committed, and are never required for canonical validation. The canonical E2E suite (`app/e2e/studio.e2e.mjs`) passes from a fresh clone without them (deterministic synthetic small fixtures via `app/e2e/corpus.mjs`; large-file sections SKIP explicitly with exit-0 semantics). `e2e/large-files.e2e.mjs`, `e2e/thumbnail.e2e.mjs`, and `e2e/metadata.e2e.mjs` are optional suites that run only when the corpus is present and SKIP cleanly otherwise.
- **Reason.** Large binaries destroy repository portability (hundreds of megabytes per clone), cannot be provenance-cleaned or licensed casually, and make fresh-clone reproducibility depend on a private collection. Correctness coverage belongs to deterministic in-repo fixtures (357 Rust tests, 134 frontend tests, synthetic E2E PDFs); scale/stress evidence belongs to opt-in local runs.
- **Alternatives considered.** Committing small representative PDFs as fixtures (rejected for now: the synthetic writer covers the canonical shapes with zero bytes in git; revisitable if a real-world byte pattern ever proves necessary). Restoring the old corpus to satisfy the previous Phase 3 prompt (rejected: that corpus was early performance/stress data, never intended as a mandatory fixture).
- **Consequences.** Fresh-clone validation, CI, production builds, and normal development never touch `test pdfs/`; historical large-file results stay recorded as benchmark evidence (`docs/WORKLOG.md`, root `ARCHITECTURE.md` log) rather than live suite requirements; E2E output distinguishes PASS / SKIP (optional corpus unavailable) / FAIL and never merges them into one number.
- **Status.** Decided, implemented and verified in Phase 3 (canonical suite green without the corpus; optional suites SKIP with exit 0).

## D14 — Images → PDF page assembly: unified collection, camera as input, app-side rotation

- **Decision.** The Images → PDF tool owns a unified ordered page collection (`ImagePage[]`: stable UI id, `upload | camera` source tag, `File`/`Blob` handle, name/size, preview object URL, `rotationDeg`). Uploads and camera captures enter the same array; page N of the PDF is `pages[N-1]` because the build loop stages pages in collection order into the unchanged `pdf.images_to_pdf` engine. Reorder (←/→ move buttons guaranteed; HTML5 drag as progressive enhancement only), remove, add-more, and rotate are array operations plus preview-URL hygiene — zero binary copies. Rotation is applied app-side at build time via canvas re-encode (only for rotated pages; unrotated pages take the byte-identical direct path), keeping the engine contract frozen. Camera (`getUserMedia` → `<video>` → canvas JPEG capture) is an input source producing `File`s, with per-error-name failure copy and stream-stop on Done/close/unmount.
- **Reason.** Ordering is inherently app-level (the engine already preserves input order sequentially); a separate camera pipeline would duplicate the build path; engine-side rotation would change the Rust options struct + WASM glue + wire types for a presentation concern. Move buttons were chosen as the guaranteed mechanism because grid drag-and-drop fights single-axis reorder libraries and is unreliable on touch.
- **Alternatives considered.** Engine `rotation_deg` option (rejected: contract churn, revisit if lossless rotation is ever required). framer-motion `Reorder` grid drag as primary (rejected: single-axis library vs wrapping grid; buttons primary, native HTML5 drag as desktop-only enhancement).
- **Consequences.** No changes to `folio.ts`, adapters, worker protocol, WASM glue, or Rust. Preview URLs must be revoked on remove/clear/unmount (hook-owned). Large collections are bounded by engine-side decoded-RGB memory (pre-existing ceiling, not redesigned).
- **Status.** Decided, implemented and verified in v1.8.0 (134 frontend tests incl. 16 new page-logic tests, canonical E2E 25/25 + 4 SKIP with reorder/rotate/remove/add assertions).

## D15 — Scan integration: review-before-accept, live-guidance-only, Original preserved

- **Decision.** Captures in scan modes resolve into a session-local review (processed preview + Use scan / Use original / Retry / Retake) — nothing enters `ImagePage[]` unconfirmed. Live detection (~160px frames, 500 ms ticks, skipped while busy) drives only the "Document detected" framing hint; the shutter always runs fresh full-resolution detection and live corners are never reused for the final warp. Original mode bypasses the worker entirely (v1.9 direct capture preserved). Accepted scans store the processed `File` as the page with the pre-scan capture retained in `scanStore` under the page id (released on remove/clear/replace, never on scanner close).
- **Reason.** Unconfirmed auto-insertion would corrupt collections on mis-detection; reusing low-res corners for full-res geometry would silently degrade output; keeping the v1.9 path guarantees the camera works when WASM is unavailable.
- **Alternatives considered.** Auto-insert processed pages (rejected: mis-detection writes bad pages). Manual corner adjust in v2.0 (deferred to v2.1, explicit). Auto-capture (deferred to v2.1, explicit).
- **Consequences.** E2E uses a runtime-generated Y4M fake camera (canvas.captureStream yields 2x2 in headless); scan-build E2E probes the result blob in-page because second-browser download plumbing does not fire.
- **Status.** Decided, implemented and verified in v2.0 M3 (180 unit tests, canonical E2E 35/35 + 4 SKIP).

## D16 — PWA update manager: silent check + one-tap apply (SYNAPSE pattern)

- **Decision.** A framework-free update store (`app/src/pwa/updateManager.ts`) wraps `virtual:pwa-register`: silent launch check (~3s), manual `registration.update()` with a 5s settle wait, localhost/insecure-LAN guard, capped diagnostic log. A global `UpdateBanner` (one-tap `updateSW(true)` → reload) and an About "App updates" card (Check for updates / Update now / Details log) share the store via `useSyncExternalStore` with a cached snapshot. Adapted from the SYNAPSE repo's update engine; restyled to the Folio design system (no terminal theatrics — a subtle mono log only).
- **Reason.** `registerType: 'autoUpdate'` updates the worker in the background but never tells the open page, so post-deploy users sat on a stale precache with no recourse but a manual hard refresh (near-impossible to discover on mobile) — F-13. Stale-chunk recovery (F-12) only fires after a failure; the manager is the proactive layer.
- **Alternatives considered.** `useRegisterSW` hook from `virtual:pwa-register/react` (rejected: hook-local state can't feed both the banner and About without prop drilling; the external store does). Forcing `reload` on every launch (rejected: destroys session state when no update exists).
- **Consequences.** New `app/src/pwa/` boundary; `virtual:pwa-register` is dynamically imported so unit tests and the dev server (no SW) degrade to `local`/`unsupported` instead of crashing; E2E asserts the About card on localhost.
- **Status.** Decided, implemented, verified (14 manager unit tests, canonical E2E 43/43 + 4 SKIP).

## D17 — JPEG DCT passthrough in images_to_pdf (container, not re-encoder)

- **Decision.** Baseline JPEGs with EXIF orientation 1 embed byte-identical (`/DCTDecode`, `/DeviceRGB`/`DeviceGray`/`DeviceCMYK`+inverting `/Decode` for Adobe transform-0). A conservative SOF parser gates passthrough (progressive SOF2, YCCK, 4-component-without-APP14, truncated, or probe-mismatched frames all fall through); non-passthrough JPEGs get one internal q82 re-encode; PNGs keep the lossless raw path. No wire change: no new option, no protocol change, fixed internal quality constant.
- **Reason.** The engine discarded JPEG compression entirely (decode → uncompressed raw RGB stream), so a 3 MB phone photo became ~14 MB in the PDF — 13 photos → 81 MB (F-14). Passthrough matches the img2pdf reference approach (PDF as container) with zero quality loss on the common path.
- **Alternatives considered.** Engine-wide `/FlateDecode` on raw (rejected: still ~2x the JPEGs). Lowering the app import budget/quality (rejected: punishes everyones quality to dodge an engine bug). User-facing quality slider (deferred: Compress tool territory).
- **Consequences.** Output size ≈ sum of input JPEG sizes; EXIF-rotated/progressive inputs still shrink ~10x via the fallback. Tests pin byte identity, DCT filter presence, and fallback dims.
- **Status.** Decided, implemented, verified (Rust 354 passing incl. 8 new passthrough/parser tests, E2E 43/43 + 4 SKIP).

## D18 — Images page manager uses the Rearrange list UX; PNGs normalize to JPEG at import

- **Decision.** `PageGrid` rewritten from a dnd-kit card grid to the Rearrange pattern: vertical rows (grip-handle framer-motion drag with pan-y scroll, position numbers, ↑/↓ arrows, click-to-preview modal reusing the page object URL — no new URLs), `reorderPages` pure helper + hook `reorder` for full-list commits. dnd-kit deps uninstalled; `pageDrag.ts` deleted. Separately: every Images entry path (scanner Import, Add-images, DropZone) runs pixel-budget normalization with mandatory PNG→JPEG conversion (white-filled, `.jpg` rename).
- **Reason.** Real-phone reports: (1) gallery PNG imports built 100 MB+ PDFs while camera JPEGs stayed small (F-16); (2) the grid reorder/preview UX lagged Rearrange and the user asked for parity.
- **Alternatives considered.** Keeping the dnd-kit grid and adding a preview modal (rejected: two drag systems to maintain; user explicitly asked for the Rearrange UX). PNG→JPEG only in the scanner (rejected: Add-images had the identical flaw).
- **Consequences.** Upload fixture names change (`red-wide.png` → `red-wide.jpg`) — E2E updated; E2E drag coverage moves from dnd-kit keyboard to handle pointer-drag; unit count changes (pageDrag suite gone, reorder/PNG suites added).
- **Status.** Decided, implemented, verified (unit 229, E2E 45/45 + 4 SKIP twice).

## D19 — Performance pass P0+P1: owned inputs, cached page map, in-place rotate, detect-only live, single-getPage thumbnails

- **Decision.** Six optimizations, all behavior-preserving: (1) WASM glue takes ownership of input blobs (`mem::take`) instead of cloning per dispatch (D2 keeps the single JS→WASM copy); (2) `PdfDocument` caches its resolved page map with explicit invalidation, and all internal page loops use it; (3) `pdf.rotate` mutates its private parse in place instead of deep-copying every page (unselected pages now keep inherited ancestor `/Rotate` — more correct than the old flatten, pinned by the pre-existing inheritance tests; `page_geometry`'s documented accumulation quirk is unchanged); (4) `copy_pages_with_map` removes duplicate per-part validation in split/delete/reorder; (5) the scan live path is detection-only (protocol v2 `detected`, no warp/encode/bytes), detection borrows the RGB view instead of copying, and the glue accepts owned bytes; (6) `renderPage` fits to a `targetBox` and returns scale-1 geometry so a thumbnail needs one `getPage`, with a render-seeded dimensions cache.
- **Reason.** The PERFORMANCE.md audit ranked these as the highest-cost, lowest-risk items: avoidable full-file copies (main thread + WASM), O(N²) page-tree traversals, a per-page event storm, and per-thumbnail double `getPage` round-trips.
- **Alternatives considered.** Threaded WASM and the main-thread `slice()` removal were deliberately deferred (D-track decision: measurements first; both trade reproducibility or memory for latency). Re-adding the rotate deep copy to preserve the old ancestor-rotation drop was rejected: that behavior silently changed unselected pages.
- **Consequences.** Scan worker protocol bumped v1→v2 (`detectOnly`, `detected`); `RenderPageOptions.targetBox` + `RenderedPage.sourceWidth/sourceHeight` join the rendering contract; F-17 (live detection never fired) fixed as a byproduct.
- **Status.** Decided, implemented, verified (engine 357, scan 35, glue 5 new, frontend 240, E2E 46/46 + 4 SKIP; builds clean).

## D20 — Performance pass P2+P4: encode worker, bounded thumbnail encode, preview LRU, bench CLI

- **Decision.** Four behavior-preserving changes: (1) a dedicated `imageEncode.worker.ts` (OffscreenCanvas + `convertToBlob`, transferable bitmap) serves import normalization and shutter capture, with the verbatim main-thread path as fallback (first-failure latching; post-transfer failure poisons the worker and the single file errors in isolation); (2) thumbnail encodes run at bounded concurrency 2, order-preserving, same webp→jpeg→png chain (first-error rethrow after draining, all bitmaps released — strictly less leak than the old abort-mid-loop); (3) `studioPreview` gains a service LRU (cap 8, `renderId:pageNumber` keys) with revocation on eviction and on `closeStudioDoc` (same trade as the D6 thumb LRU: an evicted URL a caller still holds is revoked; unreachable through tool paths since remounts yield new doc ids); (4) engine `bench_operations` example (synthetic {1,10,50p} + optional read-only `--dir` corpus, `--repeat`/`--json`) and dev-only `perfMarks` attribution on the studio result (production shape unchanged, engine duration authoritative per D4).
- **Reason.** P2 moves the two heaviest main-thread encodes (import re-encode, shutter capture) off-thread for phone shutter/import feel; the preview LRU removes per-open full-res re-renders; P4 makes every future change (P0.2, P3) decidable with data instead of estimates.
- **Alternatives considered.** Deleting the zero-caller `copyBytes`/`getStudioBytes` (rejected: kept pending an out-of-tree-use audit — finding-15 assessment recorded in PERFORMANCE.md). Removing the scan `apply_mode` path as dead (rejected: it is live, tested core capability; only the UI selector is absent).
- **Consequences.** New worker bundles with the app (no new dependencies); `EncodeWorkerUnavailableError` is an internal control signal, never user-visible; E2E flows unchanged.
- **Status.** Decided, implemented, verified (engine 357, frontend 247, E2E 49/49 + 4 SKIP; builds clean).

## D21 — Naming-first downloads: smart defaults + custom names (all tools)

- **Decision.** Every tool completion renders a naming card instead of auto-downloading with an inline-invented filename: `downloadNaming.ts` (pure policy — per-kind smart defaults from input names, `sanitizeFileName` guaranteeing a safe `.pdf`), `DownloadCard` (Smart prefilled toggle / Custom blank slate, live `download` anchor carrying the exact final name, share with the same name, `DoneBanner` with the final name after first save), `MultiDownloadCard` for split multi-part (per-part editable rows + Download-all). Smart rules: merge `a-b-merged.pdf` / `first-plus<N-1>-merged.pdf`; rearrange/rotate/metadata `<base>-<op>.pdf`; split parts keep `-p<a>-<b>`; images `<page>.pdf` / `<first>-plus<N-1>-pages.pdf`. The `images.pdf` hardcode and all auto-download calls are gone; the card anchor is the single download trigger.
- **Reason.** Real-user report: outputs were literally named `featurename.pdf`; no smart naming existed and no naming UI at all.
- **Alternatives considered.** Keeping auto-download with smarter defaults only (rejected: the user explicitly asked for Smart-or-Custom choice before download). Wrapping `DoneBanner` with a rename prop (rejected: the pre-download naming step needs its own card; `DoneBanner` stays as the post-save re-save/share surface, unchanged).
- **Consequences.** Completion flows gain one tap (naming → Download); E2E drives the card (in-page capture asserts exact names). No engine/protocol/service changes; no new dependencies.
- **Status.** Decided, implemented, verified (frontend 257, E2E 52/52 + 4 SKIP; builds clean).

## D22 — P3 image-build sharding: parallel shards + ordered merge, small batches untouched

- **Decision.** Batches ≥8 pages shard across K device-aware engine jobs (`2–3` by `hardwareConcurrency`, 256 MiB in-flight cap, one shard per page max), each a plain `pdf.images_to_pdf` call through unchanged orchestration, merged in order via temp studio docs (closed in `finally`); below 8 pages the historical single call runs byte-for-byte. Progress is aggregated honestly, cancellation reaches every in-flight job, failures fail honestly with no silent retry. `ExecutionStrategy::Parallel` stays documented-but-unselected (comment-only) so the frozen `OperationCapabilities` contract is untouched — the illusion is resolved by construction, not deletion.
- **Reason.** PERFORMANCE.md P3: sharding is the highest-value parallelism on the stable toolchain (no nightly, no COOP/COEP); transfer+merge overhead wins small, so the threshold keeps small builds identical.
- **Alternatives considered.** Silent single-worker fallback on shard failure (rejected: doubles worst-case time and hides errors). Removing the `Parallel` variant (rejected: frozen-contract churn for zero behavioral gain).
- **Consequences.** Large image builds fan out K WASM jobs (memory ×K while sharded — hence the cap); small builds provably unchanged.
- **Status.** Decided, implemented, verified (engine 357, frontend 272, sharded 8-page E2E in order; builds clean).

## D23 — Usage-based Home ordering (local counts, hero follows the user)

- **Decision.** Home records tool opens (counts + recency, `localStorage`, private-mode safe) and promotes the most-used tool to the hero card with the "Most used" badge; zero data → merge. Counts only, no PII, no network. Compress can never be hero (disabled). Card-tap recording only in v1 (direct-URL visits don't count — documented in code).
- **Reason.** The "Most used" badge was hardcoded to Merge for every user — a static claim presenting as measurement.
- **Alternatives considered.** Recording in the router (rejected: touches StudioApp routing for v1; card taps cover the measured claim).
- **Consequences.** Grid order is now per-device state; E2E unaffected (asserts names, not order).
- **Status.** Decided, implemented, verified (12 new tests, full suite green).

## D24 — Rotation reads the nearest /Rotate holder (K1)

- **Decision.** `page_geometry` takes `/Rotate` from the nearest holder on the page → ancestors chain (spec inheritance), matching `effective_rotation`; rotate materializes the resolved value on the page so re-reads stay stable (verified in `engine/src/processing/pdf/core/document.rs`).
- **Reason.** The old accumulation summed chained holders, disagreeing with the effective rotation whenever two holders existed (page 180 + ancestor 90 read 270).
- **Status.** Decided, implemented in wave1 (`ad592f9`); canonical re-verification pending (STATUS gate 2).

## D25 — Sharded Images duration is max-shard + merge wall (K8)

- **Decision.** The sharded build reports `maxShardDurationMs + merged.durationMs` with per-shard perfMarks namespaced (`shard:<i>:<name>`), instead of summing concurrent shard durations (verified in `app/src/studio/tools/imageSharding.ts`).
- **Reason.** Shards run concurrently, so wall time is the slowest shard — never the sum; per-engine-run durations stay authoritative (D4).
- **Status.** Decided, implemented in wave1 (`ad592f9`); canonical re-verification pending (STATUS gate 2).

## D26 — Cached preview URLs have a single owner (the service)

- **Decision.** The `folio.ts` service owns every cached preview URL (revokes on eviction/close); callers hold but never revoke the result (verified in `app/src/studio/services/folio.ts`).
- **Reason.** Shared revocation rights cause use-after-revoke across tools; one owner makes the lifetime auditable.
- **Status.** Decided, implemented in wave3 (`5c6de64`); canonical re-verification pending (STATUS gate 2).

## D27 — Thumbnail encode lanes observe cancellation mid-flight

- **Decision.** Cancel-during-render and cancel-during-encode checkpoints release bitmaps, revoke fresh URLs nobody owns, and surface `CANCELLED` instead of completing (verified in `app/src/studio/services/folio.ts` + `usePageThumbs.ts`).
- **Reason.** A synchronous encode cannot be preempted, but every lane boundary can still abort — so a cancelled job leaves neither leaked canvases nor orphaned URLs.
- **Status.** Decided, implemented in wave3 (`5c6de64`); canonical re-verification pending (STATUS gate 2).

## D28 — Empty document bytes fail as InvalidInput (K4 alignment)

- **Decision.** `Document::from_bytes` rejects empty input with `ErrorCode::InvalidInput` ("document bytes must not be empty"), matching the constructor to the wave-1 loader-caps reclassification (verified in `engine/src/core/document.rs`).
- **Reason.** Rationale not recorded beyond consistency with the wave-1 loader-caps reclassification (see `docs/CHANGELOG.md` v1.9.0).
- **Status.** Decided, implemented in wave-A (`e74e71b`); canonical re-verification pending (STATUS gate 2).

## D29 — Crop-verify screen + detection recall upgrades (F-21 mitigations)

- **Decision.** Processed captures land on a crop-verify screen first (original photo + draggable quad overlay seeded from auto corners, keyboard steppers, release-preview ≤800px, full-res rewarp on Confirm into the unchanged review panel); fallback auto-accept path untouched. Detection gains weighted quad scoring over largest-wins, grayscale-Canny fallback on empty candidate sets, and 5–8-gon acceptance through the unchanged validate + support gates (verified in `scan/src/detect.rs`, `scan/src/wasm.rs` rewrap entry, `app/src/studio/tools/scan/CropEditor.tsx`).
- **Reason.** Auto-crop misses silently fall back to photos; manual correction previously impossible (D15 deferred it). Verification before accept keeps the review-before-accept invariant while making misses recoverable.
- **Status.** Decided, implemented; field hit-rate validation pending (F-21 stays Active until real-device evidence).

## D30 — Capture-first review queue + 95/95 JPEG quality policy + detect recall round 2

- **Decision.** (1) **Queue UX:** the per-capture inline crop editor (D29) is replaced by a capture-first flow — the shutter only queues (thumb in the session strip, camera stays live, no modal), and tapping "Pages (N) >" opens a full-screen review queue: one capture at a time ("Page i of N"), large photo, quad seeded from auto corners (90% inset when undetected — fallback captures are croppable too), Use crop / Use original / Discard, then the page collection. Unreviewed entries commit as photos at queue exit. (2) **Quality:** generation-1 encodes (scan capture, import normalization, rotate re-encode) and the scan re-encode all run at q0.95 (`IMPORT_JPEG_QUALITY`, `imagePrepare.ts`, `scan/src/warp.rs` `SCAN_JPEG_QUALITY`) — the two-generation chain costs ~+16% bytes on re-encoded files, documented as accepted under D17 passthrough. (3) **Detect recall:** illumination normalization (clamped background-divide, damped) before thresholding, bounded recall rungs (binary → grayscale-Canny → adaptive → contours) with gates untouched, border padding for frame-touching pages (H-A), open-notebook/spine fixtures (verified in `scan/src/detect.rs`, `app/src/studio/tools/{CameraCapture.tsx,scan/useScanProcessor.ts,scan/CropEditor.tsx}`).
- **Reason.** Real-phone feedback (2026-10-02, screenshots): per-capture verify interrupted shooting and squeezed the editor under the viewfinder; fallback captures had no crop path at all; text quality mushed through two q92 generations; patterned-background notebook scenes kept missing.
- **Alternatives considered.** Keeping inline verify (rejected: cramming, per user). Live re-warp during drag (still rejected, D29 research). Wholesale Otsu replacement by adaptive (rejected: erases clean-background boundaries — gated rung instead).
- **Status.** Implemented, verified locally (scan 66, frontend 393, canonical E2E 61/61 + 4 SKIP); field validation and deploy pending.

## D31 — Background scan processing + result-first review + one-tap Build PDF + 1200px detection

- **Decision.** (1) **Background processing (user proposal, adopted):** the shutter is queue-only — `enqueueCapture` is synchronous (File handle + thumb + `state:'queued'`, no worker call), and a sequential background drainer processes one capture at a time in capture order (`queued → processing → ready` with real meta), while the user keeps shooting; live guidance ticks yield while the queue has pending work and resume when clear. (2) **Result-first review:** the review queue's hero view is the cropped RESULT (debounced ≤800px preview requested on entry/adjust), with one-tap "Looks good" as the primary action, "Adjust corners" as an explicit mode, "Use original", and delete; non-ready entries show "Preparing this page…" (sequential order makes this transient). (3) **Flow shortening:** the queue's end screen offers "Build PDF" (wires through `onBuildNow` → leave camera mode → existing build → naming card → download) and "Back to camera"; the scanner CTA reads "Review N pages" / "View N pages". (4) **Detection effort:** `DETECT_LONG_EDGE` 800 → 1200 for the capture path (background processing affords the ~2–3.5× detect cost; live frames ≤1200px are provably unaffected via `min(1.0)` scale); multi-scale merge evaluated on the bedsheet fixture and skipped as measured-neutral (1200 strictly more accurate where both detect). Live tick frame 160 → 320px for guidance recall.
- **Reason.** Real-phone feedback (2026-10-02/03): instant per-capture processing was both interruptive and inaccurate; the review UI made the raw photo+quad the chore instead of showing what you get; capture→PDF took too many navigations; detection hit-rate on patterned backgrounds was unacceptable.
- **Alternatives considered.** Keeping per-capture processing (rejected: competes with capture + live ticks, no time budget for accuracy). Live re-warp during drag (still rejected). Multi-scale detect merge (skipped: measured-neutral — evidence in `scan/src/detect.rs` tests).
- **Status.** Implemented, verified locally (scan 71, frontend 400, canonical E2E 69/69 + 4 SKIP; E2E predicate bug fixed along the way — see LESSONS L-11). Deploy + field hit-rate validation pending; F-21 stays Active.

## D32 — Motion-gated auto-capture default ON + 3600px caps + 8-handle editor + detect recall round 3

- **Decision.** (1) **Auto-capture default ON, motion-gated (user request "adjustment only"):** the shutter fires when the live frame stays motion-stable for 3 ticks (SAD ≤ 2, `AUTO_CAPTURE_SAD_THRESHOLD`), spaced by a 1.5s cooldown (`AUTO_CAPTURE_COOLDOWN_MS`), bounded by the toggle + document-hidden guard. A bit-identical stream (SAD exactly 0 — static feed or perfectly held phone) counts as stable, never machine-guns: the cooldown + toggle + hidden-guard bound it. The E2E manual sections turn the toggle OFF via the `[data-auto-capture]` helper; one dedicated check proves auto-fire into the queue. (2) **Resolution caps:** capture clamped to 3600px long edge (`SCAN_CAPTURE_LONG_EDGE`, ~29 MB raw RGB worst case), output cap raised 2500 → 3600 (`MAX_OUTPUT_LONG_EDGE`) so a full-page quad never downscales a capture it just took, preview 1600px/q0.9, always-rendered session strip. (3) **8-handle editor:** 4 corners (`data-crop-handle`) + 4 edge midpoints (`data-crop-handle-mid`) at the same 44px target; midpoint drag translates the WHOLE edge (both adjacent corners by one clamped delta, convexity-verified like a corner move) so a dragged edge never shears. Single pointer-events path — no mouse/pen fallback branches (a well-meaning pen branch broke E2E drag while unit tests stayed green; see LESSONS L-12 for the test-side half). (4) **Detect recall round 3:** auto Canny thresholds (median-derived, no fixed high/low) + a tiered 3×3-median denoised-gray rung that runs only near-failure (clean scenes pay nothing); gates unchanged. Composite previous-MISS fixture now FOUND (`real-world-stack` conf 0.942, max err 2.2px; hand-shadow/shadow-gradient scenes FOUND too), 76/76 scan tests.
- **Reason.** Real-phone feedback: shooting still required a tap per page; near-original quality demanded the capture→output caps match; four corner dots couldn't push an edge straight; shadow/glare scenes still missed.
- **Alternatives considered.** SAD-0 as motion-reset (rejected: a tripod-held phone would never fire; cooldown bounds the static case instead). Separate pen/mouse drag branches (rejected: drifted apart — one path for all pointers). Raising output cap beyond capture clamp (rejected: nothing to gain past the source pixels).
- **Status.** Implemented, verified locally (scan 76, frontend 407, canonical E2E 66/66 + 4 SKIP; E2E drag-measure rewritten async-aware — see LESSONS L-12). Deploy + field hit-rate validation pending; F-21 stays Active.

## D33 — Scanner pivot to scanic (custom scanner deleted)

- **Decision.** Delete the custom `folio-scan` Rust crate, the custom capture/review UI (`CameraCapture`, `app/src/studio/tools/scan/*`, `cameraCapabilities`), and their tests; rebuild document scanning on `scanic` (MIT © marquaye): classical detection + perspective warp + its corner editor. Scope is scanner-only: engine `images_to_pdf` (D17 DCT passthrough) and the Images gallery/build/naming flow are untouched.
- **Reason.** F-21 field miss-rate stayed unacceptable through three recall rounds (D29, D30, D32); scanic's adaptive-threshold Canny + scored ranking + detection cascade + real-photo baselines out-perform the custom pipeline; its warp is full-resolution bilinear with no re-encode in-library. Quality policy: original bytes, zero re-encode end-to-end (no resize/recompress in capture→build; judge text readability bare first; no post-warp "enhancement wrapper" unless measured failure — enhancement only on evidence). D17 passthrough retained. Capture UX: full delete, no shell-keep — the Images tool is upload-only in the intermediate state and the fresh scanic capture flow is rebuilt later. E2E scanner sections are removed at strip time (count legitimately drops; fresh scanic checks come with the integration wave). ML detector (`scanic-ml@0.2.0` dist assets vendored same-origin, no CDN): explicitly opt-in later, PRECACHED at install with the PWA — install implies connectivity, field scanning must assume zero network. Precache cap raised 8MB → 10MB (measured estimate ~8.4–8.5MB worst case; ~1.5MB headroom; alarm rule: if measured `dist/` crosses 9MB during integration, revisit instead of bumping blindly). ML runs on 1 thread without COOP/COEP isolation (~13ms inference); cross-origin isolation is a later optional decision, never a blocker. Attribution: scanic + the DocCornerNet architecture are MIT; keep the copyright/permission notice with vendored copies + a visible credit line (About) when integration lands.
- **Alternatives considered.** A fourth custom recall round (rejected: three rounds did not move the field hit-rate; see F-21). Keeping a capture shell around the deleted pipeline (rejected: full delete, rebuild fresh later).
- **Consequences.** `scan/` crate, scan worker/protocol/WASM, `CameraCapture`, scan review/queue/crop-editor UI, and scanner E2E sections are gone; `docs/scanner-v2.1-research.md` is kept as history; `docs/ARCHITECTURE.md` scan sections are rewritten by a later integration wave, not this strip.
- **Status.** Implemented (strip); integration landed in D34 (see below).

## D34 — Scanic integration (multi-agent wave)

- **Decision.** Integrate `scanic@1.6.0` (classical detection + full-res bilinear warp + corner editor; MIT © marquaye, attribution kept) with `scanic-ml@0.2.0` self-hosted (dist vendored same-origin under `/assets/scanic-ml/`, precached at install; ORT JS 1.27.0 ships in scanic's bundle while the vendored custom wasm was built from ORT 1.23.2 — pairing verified working by Node smoke: session create + 1-thread inference OK, details in `app/public/assets/scanic-ml/VERSIONS.md`). ML default OFF — classical detection is the default with an explicit opt-in toggle. Precache cap 8MB → 10MB with the 9MB alarm rule (revisit instead of bumping blindly). Zero-re-encode quality: original File bytes never resized/recompressed; detection runs on in-memory copies; warp output is full-res PNG; originals commit as original bytes; D17 DCT passthrough retained. ML runs on 1 thread without COOP/COEP isolation. The upload-only interim ends when this wave lands. Fresh E2E per L-11/L-12 (total predicates, dispatch → wait → measure round-trips).
- **Reason.** D33 stripped the custom scanner (three recall rounds did not move the F-21 field hit-rate) and left the Images tool upload-only pending this wave; the D33 plan scoped exactly this integration (classical first, self-hosted ML opt-in precached, quality policy, 10MB cap).
- **Alternatives considered.** Rationale not recorded beyond D33 (a fourth custom recall round was already rejected there).
- **Consequences.** Camera capture returns as on-device scanic capture with upload fallback; the scan worker boundary is rebuilt on the scanic worker client (ImageData transfer, init-once, epoch guards — see `docs/ARCHITECTURE.md`); PWA precache cap 10MB; attribution kept with vendored copies. RUNTIME NOTE (central verification, 2026-10-04): the shipped review queue runs detection inline on the main thread (scanic detects on an internal ≤800px copy, tens of ms — no UI block measured); the `scan/` worker core (`ScanicClient`, `scanic.worker.ts`, `useScanicProcessor`) landed tested (28 tests) as the foundation for a later worker swap, is currently unimported by the UI (tree-shaken out of the bundle), and must be adopted with zero DOM-contract change when background processing is needed.
- **Status.** Implemented in the D34 multi-agent wave; canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D35 — Scanner UX redo + ML-default (user-verified field feedback on D34)

- **Decision.** (1) Full-screen portaled scanner takeover with body scroll-lock (inline-in-page was the regression); (2) ML detector DEFAULT (classical silent fallback) — `[data-ml-detector]` opt-in toggle DELETED, `DEFAULT_DETECTOR='ml'` + model preload at scanner open; (3) viewfinder quality (high-res constraints, object-cover full-bleed) + mirror toggle (front preview mirrored by default, captures always unmirrored); (4) review hero = detection overlay (photo + ML-found quad, reactive to Apply/Re-detect) + Re-detect button; (5) previews reactive (warped img keyed by warpedUrl).
- **Reason.** User-verified field feedback on D34.
- **Research basis.** Scanbot SDK custom-UI patterns (full-bleed view, live polygon overlay, finder guidance, status-gated capture, mirrored front preview) + Dropbox detection pipeline notes; TinyFish fetch 2026-10-04.
- **Status.** Implemented in the D35 wave; canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D37 — Single-canvas review + 8-handle adjust (user-verified field feedback 2026-10-04)

- **Decision.** (1) Result view shows ONLY the warped auto-crop canvas (original never beside it; eager warp on review entry so the canvas is never empty; Use-original verdict swaps hero to the photo with an unprocessed chip — a verdict state, not a second canvas); (2) adjust mode has 8 handles (4 corners + 4 edge midpoints; midpoint drag rigidly translates the whole edge by one clamped delta, convexity-guarded — the proven D32 semantics returning after the D35 4-handle regression); (3) reactive re-warp on every Apply preserved. Folio theme, 44px targets, no fake controls.
- **Reason.** User-verified field feedback 2026-10-04.
- **Status.** Implemented in the D37 wave; canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D36 — Google-Drive-scan-pattern UX redo + About dev-channel card

- **Decision.** (1) Capture screen rebuilt Google-style (dark full-bleed viewfinder, minimal top chrome, shutter + gallery thumb cluster, Manual/Auto-capture segmented pill with SAD auto-fire, status-pill guidance voice); (2) review hero is PROCESSED-result-only (original never the hero; quad visible only inside crop-adjust); (3) filmstrip + add-page + Discard-scans/Next batch bar; (4) no fake Enhance/Filters (no such pipeline — omitted honestly); (5) About dev-channel card (hostname-gated, never on production) with version + build time + per-wave notes answering "did the update land". Folio paper/ink/brass theme throughout.
- **Reason.** User-supplied screenshots analyzed 2026-10-04 (Google Drive scan pattern as the reference interaction grammar).
- **Status.** Implemented in the D36 wave; canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D38 — Portrait geometry + compact review (user phone screenshots 2026-10-04)

- **Decision.** (1) Portrait capture constraints (1080x1920 back / 720x1280 front) so frames are tall like the phone — root cause of the wide viewfinder, shifting layout, letterbox bars, and handle misalignment (all were downstream of landscape frames); (2) 9:16 tall viewfinder + zero-shift camera layout (reserved strip slot); (3) compact review action bar (primary Looks good + icon row with sr-only labels, textContent contract unchanged); (4) content-box-exact adjust overlay (quad/handles map 1:1 to displayed pixels, never bars) + proportionate handle visuals with 44px hits preserved. Folio theme, no fake controls.
- **Reason.** User phone screenshots 2026-10-04.
- **Status.** D38 wave (capture/review/E2E/docs lanes); canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D39 — Loupe + fullscreen finder (user phone feedback 2026-10-04)

- **Decision.** (1) Dotted thin handle visuals (proportionate sizing + 44px hits preserved); (2) grab/focus magnifier loupe (circular 2.5x zoom scope with centered crosshair tracking the active corner, clamps onscreen, canvas-absent degrades gracefully); (3) fullscreen edge-to-edge viewfinder (video fills the surface, chrome floats over scrims — no bars by construction; portrait capture constraints unchanged). Folio theme, 44px targets, no fake controls.
- **Reason.** User phone feedback 2026-10-04.
- **Status.** D39 wave (loupe-handles/finder/E2E/docs lanes); canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D40 — Auto-accept review + precision tuning (user phone feedback 2026-10-04)

- **Decision.** (1) Per-page Looks-good accept-click DELETED — every queued page auto-accepts its current crop (warped when available, else original); navigation via filmstrip/pager/batch-Next, no accept gate; (2) smaller handle visuals (proportionate dot/ring shrinks, 44px hits preserved); (3) calmer loupe (~1.6x zoom for edge context, ~96px lens, crosshair kept); (4) progress counts VIEWED pages. Folio theme, 44px targets, no fake controls.
- **Reason.** User phone feedback 2026-10-04.
- **Status.** D40 wave (review-flow/capture/E2E/docs lanes); canonical re-verification PENDING (orchestrator fills exact numbers — see WORKLOG); real-device validation pending (user's phone required).

## D41 — Original-feed capture + camera picker + thin handles (user feedback 2026-10-04 + document-capture UX article grounding: real-time feedback, plain-language specific errors, minimized steps, progress visibility)

- **Decision.** (1) ImageCapture takePhoto native-blob capture (zero encode/decode; canvas fallback only when unavailable); (2) camera picker over enumerateDevices (front/back/multi/desktop, persisted per session) + quick facing flip kept; (3) orientation-honest constraints + stream-matched preview (no forced ratio — fixes the blurry zoomed laptop webcam); (4) single-line thin outline + small circle handles (44px hits preserved); (5) standing test policy — scoped feature tests per iteration, full suite only at final validation (user instruction). Folio theme, 44px targets, no fake controls.
- **Reason.** User feedback 2026-10-04 + document-capture UX article grounding: real-time feedback, plain-language specific errors, minimized steps, progress visibility.
- **Status.** D41 wave (pipeline/handles/E2E-sync/docs lanes); scoped verification per iteration, full suite only at final validation per user instruction (orchestrator fills scoped numbers — see WORKLOG); real-device validation pending (user's phone required).

## D42 — Chrome cleanup + adjust-next (user phone screenshot 2026-10-04)

- **Decision.** (1) Compact labeled top bar (close/title/flash/flip/mirror with visible labels, camera select on its own slim row — zero overlaps, finder clearance); (2) strip docked to the bottom overlay cluster; (3) thin dotted outline returns (small-circle handles kept); (4) calmer loupe (~1.3x); (5) adjust-next button beside Apply (pure navigation, no warp/decision). Folio theme, 44px targets, no fake controls.
- **Reason.** User phone screenshot 2026-10-04.
- **Status.** D42 wave (chrome/review/E2E/docs lanes); verification SCOPED (orchestrator fills scoped numbers; full suite deferred per standing instruction — see WORKLOG); real-device validation pending (user's phone required).

## D43 — Dead controls + preview/drift/loupe fixes (user phone feedback 2026-10-04)

- **Decision.** (1) Camera select hit-test restored (`pointer-events-auto` under the pass-through topbar); mirror toggle disabled-with-explanation on the back camera; facing reconciled from live track settings (label regex stays as fallback); exact-device fallback keeps the pick visible with the note at the select. (2) Result hero constrained to the warped output aspect (centered, no bars; skeleton until first warp). (3) Overlay render + drag unified on one live rect; overlay gated on rect presence. (4) `LOUPE_ZOOM` 1.3 → 1.15. (5) Apply/adjust-entry disabled while `imageWidth/Height <= 0`. Folio theme, 44px targets, no fake controls.
- **Reason.** User phone feedback 2026-10-04 (dead select/mirror, bar-framed preview feeling shaved vs PDF, handle/output drift, hot loupe).
- **Status.** D43 wave (two fix lanes, read-only analysis first); verification SCOPED (static gates + build; unit/E2E suites deferred per standing instruction — see WORKLOG); real-device validation pending (user's phone required).

## D44 — Best-camera default + honest flash + loupe 1.1 + 12h clock (user phone feedback 2026-10-04 + web research: browsers expose LOGICAL cameras only so hidden lenses can never be listed — platform limit, documented not worked around; no getUserMedia constraint distinguishes wide vs ultra-wide — open W3C mediacapture-extensions#20 since 2020)

- **Decision.** (1) Background max-resolution probe suggests a sharper back camera one-tap, never auto-switches; pick persists in localStorage. (2) Flash toggle never unmounts on transient failure (note instead; hides only on positive torch:false) + torch resets per camera. (3) `LOUPE_ZOOM` 1.15 → 1.1. (4) Build time + dev notes use hardcoded 12-hour clock everywhere. (5) devNotes gets a D44 entry on every wave going forward (process fix so About always proves the loaded build). Folio theme, 44px targets, no fake controls.
- **Reason.** User phone feedback 2026-10-04 + web research (logical-cameras platform limit; wide vs ultra-wide indistinguishable — open W3C mediacapture-extensions#20 since 2020).
- **Status.** D44 wave; verification SCOPED (orchestrator fills scoped numbers; full suite deferred per standing instruction — see WORKLOG); real-device validation pending (user's phone required).

## D45 — Main-lens default + JPEG warped output + 0.6x loupe (user phone feedback 2026-10-04 + web research: no constraint distinguishes wide vs ultra-wide — open W3C mediacapture-extensions#20; PTZ zoom capability is the best available lens signal; logical-cameras-only platform limit stands)

- **Decision.** (1) Back-camera scoring default (ultra/macro label demerit + zoom-capability bonus + max-pixel tiebreak; persisted pick still wins; background max-res probe kept). (2) Warped commits JPEG q0.9 full-res (warped pages are new renders, never original bytes — originals still byte-identical; fixes the 4-page-22MB class bloat with no readable-text loss). (3) `LOUPE_ZOOM` 1.1 → 0.6. Folio theme, 44px targets, no fake controls.
- **Reason.** User phone feedback 2026-10-04 + web research (no constraint distinguishes wide vs ultra-wide — open W3C mediacapture-extensions#20; PTZ zoom capability is the best available lens signal; logical-cameras-only platform limit stands).
- **Status.** D45 wave; verification SCOPED (orchestrator fills scoped numbers; E2E NOT run per standing instruction — see WORKLOG); real-device validation pending (user's phone required).

## v1.9.5 release (scanner to prod)

- **Decision.** Ship the D33–D45 scanner wave as version 1.9.5, not 2.0.0: the scanner ships while the engine/tools contract is unchanged, so the v2.0.0 HELD state stays intact.
- **Reason.** A minor bump matches the change (scanner feature wave, no engine/contract break); reserving 2.0.0 keeps the held release checklist meaningful.
- **Consequences.** Same code ships to both branches via the hostname gate (the About dev-channel card never renders on production — no stripping commit needed). Production is built from `main` with `npm run build` (never dev-server output).
- **Status.** Release prep on `dev` (2026-10-04); full-suite verification + promotion pending.

## D46 — ML-only detection + full ML precache (user direction 2026-10-05)

- **Decision.** (1) Classical detection fully removed: `runScanicDetection` is ML-only, an ML miss resolves to the full frame uncropped — never a guessed crop. `'classical'` remains accepted on the wire/type but never runs (wire shape untouched). (2) ML assets return to the PWA precache (`ort` in the workbox glob, lazy runtime route deleted): offline-first is the product rule — after first open EVERY feature works with zero network. (3) `defaultDetector()`/`detectorForAttempt()` resolve ML unconditionally.
- **Reason.** User direction: classical quads were random auto-crops on real photos (worse than no crop); lazy ML violated the offline-first philosophy (a user who never touched ML online would lose it offline). ML was already the default (D35); this makes it the only path.
- **Consequences.** Precache regrows ~3.4 MB (ML model + runtime back in every install); the 10 MB ceiling / 9 MB alarm rule stands. `ScanicDetectorKind` keeps the `'classical'` variant for wire stability.
- **Status.** Implemented on `dev`; verification SCOPED (scoped suites + tsc/lint/format; full suite + E2E laptop-side per standing instruction).

## D47 — Deferred review-time detection: queue-only shutter + parallel drain + preparing overlay (user field lag 2026-10-06)

- **Decision.** (1) Shutter is queue-only: `enqueueCapture` parks the untouched original File + thumb URL as `status:'queued'` — no `decodeFileToImageData`, no worker call, no `Scanning… hold steady` pill in the camera phase (finder stays idle). Max-res `takePhoto` kept (sensor default unchanged; detection accuracy never depended on it — scanic downscales to ≤800px internally). (2) ML runs deferred at review entry: `goToReview` starts one drain per queued entry (generation-guarded, StrictMode-safe) — decode fresh copy → `ScanicClient.detect` ML-only → `ready` with corners, or `ready` full-frame with the honest note on miss/failure (D46 miss rule untouched). (3) Drain fans out over K = `resolveDetectionWorkerCount({pageCount})` (`scan/detectorPolicy.ts`: 1 page or `deviceMemory<=2` or `hardwareConcurrency<=2` → 1 lane; `>=8` cores → 3; else 2; ceiling 3 — P3 shape) via `runReviewDetectionQueue` (`scan/reviewDetection.ts`: stride lanes, honest `onProgress`, cooperative `isCancelled`, fail-honestly, no retry). Each lane owns its `ScanicClient` (own worker + ORT session — no COOP/COEP needed); warp client stays separate so Apply-cancel never touches detection. (4) Review shows a blocking `data-review-preparing` overlay (`Preparing pages… i of N` + pulse + Cancel → back to camera, queue intact); pager/filmstrip/Next disabled while preparing; eager warp waits for `ready`.
- **Reason.** Field report: shutter tap froze the app (takePhoto wait + main-thread full-res decode + immediate ML + dwell per tap, serialized on one worker). Moving decode + ML off the shutter makes capture instant; review-time batching makes K-lane parallelism legal (workers, not threads).
- **Consequences.** `QueueEntry.status` gains `'queued'`; E2E camera-phase waits assert strip thumbs + idle finder (no `detecting`), review waits go through `data-review-preparing` (L-11/L-12/L-16). Split `1-3, 999999` E2E fixed alongside: v1.10.0 `rangeToList` clamps endpoints so the engine never sees PAGE_OUT_OF_RANGE — the check now types unparseable input and asserts `Enter at least one page or range`.
- **Status.** Implemented on `dev`; Rust 395 + fmt/clippy clean; frontend 480/37 + tsc/lint/format clean; production build green (precache 44 entries / 7812.23 KiB, under 9MB alarm + 10MB cap); canonical E2E 104/104 + 4 SKIP (see WORKLOG).

## D48 — Continue-flow handoff (cross-tool output reuse)

- **Decision.** (1) Every tool completion ends in a post-completion fork owned by one shared `ContinueCard`: **Use in another tool** (a filtered tool picker — only valid targets for that output shape) vs the **Download** branch (the existing naming-first download card, now behind an explicit toggle). (2) Handoff is by reference, never by copy: `adoptOutputsAsDocs` adopts engine outputs as studio docs and `set`/`consume`/`clear`/`peekPendingTransfer` move them through a **single-slot** pending transfer (`PendingTransfer`: docs + verbatim `sourceName` + `producedBy`; `app/src/studio/services/folio.ts`). (3) Images is **source-only, never a target**: an Images → PDF output is a normal PDF input to the five PDF tools (Merge, Split, Rearrange, Rotate, Metadata); the reverse (a PDF into Images) is excluded — there is no rasterization path. (4) Split offers per-part handoff plus all-parts-as-merge; chained `sourceName`s stay verbatim with no stacked suffixes.
- **Reason.** Kills the re-upload hassle (downloading a result just to feed it back in) without a workspace rewrite: outputs already live in the studio binary store (D5), so reuse is orchestration, not architecture.
- **Alternatives considered.** A full unified workspace (all tools over one shared document set) — rejected as new-app-shell risk: it rewrites navigation, ownership, and completion flows at once. Auto-advancing into the next tool with no explicit pick — rejected for honesty: the user must see and choose where their output goes.
- **Consequences.** E2E download-anchor waits now sit behind the Download toggle — existing download probes must drive the toggle first (E2E updates deferred, see WORKLOG). The merge-suffix strip rule is recorded as an open naming item handed to polish/integration (see WORKLOG).
- **Status.** Implemented on `dev`; verification SCOPED (lane suites only — handoff 17/17, folio 30/30, ContinueCard 17/17, Merge/Rearrange 10/10, Split/Rotate/Metadata 17/17, Images-area 13/13; tsc/eslint/prettier per-lane clean; full E2E explicitly deferred per instruction — not run, not green).

## D49 — Update confirm-then-apply rebuild (implemented on `dev`, integration-verified)

- **Decision.** (1) Activation-gated reload: a `controllerchange` latch replaces the immediate `reloadFn()` race — the page reloads only after the waiting worker takes control, never on a timer after `applyUpdate()`. (2) Explicit confirm: Review & update → Update now / Not now; no auto-apply, no surprise mid-session reload. (3) Version proof: an applied-from compare renders `Updated vX→vY`, so "did the update land" is answered by the build itself. (4) Platform-gated still-old copy: when the post-reload page is still the old worker (iOS full-close case), the copy says so instead of claiming success. (5) Same-page banner scroll: tapping the banner while already on `#/about` scrolls to the updates card instead of a dead same-hash navigation. (6) `_headers` trust: `sw.js` served with headers that keep the update check honest (no cached copy staling `registration.update()`). (7) devNotes discipline restored + a `releaseNotes` const, so the About dev-channel card keeps proving the loaded build per wave.
- **Reason.** Per symptom (see `docs/BUGS.md` F-13 follow-up): the latch answers the reload race (activation at `updateManager.ts:420-425` followed by immediate `reloadFn()` at `:432`, with no `controllerchange` listener anywhere in `src/`); the explicit confirm answers auto-apply surprise reloads; the version proof answers the version-blind snapshot (no applied-from field — only the `APPLIED_FLAG` timestamp); the same-page scroll answers the dead tap (`UpdateBanner.tsx:44-65` links to `#/about` while `useHashRoute` in `StudioApp.tsx:106-111` is `hashchange`-only); the still-old copy answers the iOS resume case the current hint already admits; `_headers` + devNotes/`releaseNotes` keep the check and the proof trustworthy.
- **Alternatives considered.** `autoUpdate` (rejected: background activation loses in-progress work with no user gate). A second reload listener alongside the immediate `reloadFn()` call (rejected: double-reload — the latch replaces the call, it does not join it). Precache-manifest plumbing for version proof (deferred as a worker-protocol change: larger blast radius than an applied-from compare for the same answer).
- **Consequences.** Reload timing moves from call-site immediacy to worker-takeover truth; E2E needs an SW-capable two-build host (the manager stays local-on-localhost by design, so localhost can never exercise the waiting-worker path — see STATUS).
- **Status.** Implemented on `dev` (`b24f6dc`) across six lanes (R1 manager, R2 card, R3 banner, R4 notes, R5 headers, R6 docs) + integration pass with zero reconciliations (working tree byte-identical). Scoped verification only; full E2E explicitly deferred.

## D50 - Update simplification: one button plus auto-apply (user direction)

- **Decision.** (1) The D49 confirm-then-apply flow is removed: no banner, no "new version ready" popup, no Review step, no log panel. One Update button in About plus a silent check on every launch; a found build activates and hard-reloads straight into it. (2) The activation gate, applied-from proof, platform-gated still-old note (shown once, never a reload loop), and `_headers` trust are kept - they are invisible correctness, not UI. (3) The About card shows version plus build time on every host, with the release notes alongside, so freshness is always answerable. (4) Deploy freshness rule in `AGENTS.md`: every Cloudflare push ships a version bump, a dated note, and a changelog entry.
- **Reason.** User direction: the update must be very simple - check, and if anything is there, refresh into it, automatically on every open. Popups and review steps were reported as not working well and unwanted.
- **Alternatives considered.** Keeping D49 confirm-then-apply (rejected by the user: too complicated). `autoUpdate` registerType (still rejected: background activation with no gate at all).
- **Consequences.** An update can reload mid-session work with no warning - accepted explicitly for simplicity. E2E About check updated to the Update label; waiting-worker paths still need an SW-capable host (manager local-on-localhost by design).
- **Status.** Implemented on `dev`; scoped verification only; full E2E explicitly deferred.

## D51 — ML + viewfinder Phase 1 (no-regret; lane-reported, unverified in this docs pass)

- **Decision.** Phase-1 no-regret slice only (recorded 2026-10-11 on `dev` by the docs lane; ML-CORE lane owns `scan/`, VF-BUILD lane owns `ScanicCapture`/`ScanicReview`; no source file touched here): (1) session options set per the Phase-1 brief (exact values lane-reported, not verified here); (2) retained warm client across drains (no per-drain session rebuild); (3) K-lane pending-count hygiene in the D47 drain shape (lanes own workers + sessions per D47; counts stay honest under stride/cancel); (4) instrumentation: `performance.mark/measure` spans around the drain stages + recorded detection confidence + a read-only EXIF probe (observe only — no capture-path change); (5) viewfinder 4-module surgical refactor with non-blocking review (module split per the brief; review never blocks on detection — D47 `data-review-preparing` overlay semantics kept).
- **Reason.** Lanes run decode + ML off the shutter (D47) but have no stage timing, no confidence record, and no EXIF orientation evidence — so every follow-up (resolution, threshold, downscale, capture bounds) would be a blind round of the F-21 class. Instrumentation first makes Phase 2 measured.
- **Explicitly DEFERRED with reasons (all lane-reported per the brief; none implemented here).** (1) Resolution A/B (800-vs-full) — deferred until spans + EXIF probe land, so the comparison measures the real bottleneck. (2) Threshold gating — deferred until the confidence record + miss corpus exist; calibrating on anecdotes repeats the blind-round failure. (3) Pre-downscale — deferred until spans prove decode vs inference dominance. (4) Bounded capture — deferred until phone-tier latency is measured. (5) WebGPU/WebGL backends — rejected for Phase 1: the brief cites a 27 MB cap plus deprecation evidence (details lane-reported, not re-verified here); wasm-first stands. (6) Threads / COOP-COEP — preserved per D33 (1-thread, no isolation); not revisited in Phase 1.
- **Alternatives considered.** A fourth blind recall/detect round without instrumentation (rejected: D33 already rejected this class — see F-21). GPU-backend or threaded-WASM acceleration before measurement (rejected: cap + deprecation + D33 isolation rule; revisit only on Phase-2 evidence).
- **Consequences.** D46 ML-only miss rule (miss = full frame) and D47 queue-only + K-lane drain + preparing-overlay semantics are untouched. Wire/type shapes stay stable.
- **Status.** Docs record only; implementation lives in the ML-CORE / VF-BUILD lanes (uncommitted working tree at record time — presence/behavior not verified here). Scoped lane verification only when lanes report it; full E2E explicitly DEFERRED. Field gates: phone-tier latency, threshold-sweep photos, viewfinder feel (see STATUS).

## D52 - Minimal scanner redo (user direction)

- **Decision.** (1) Camera phase is finder plus shutter plus count plus Close: flash, flip, mirror, camera pick, and capture mode consolidate into one More sheet with labeled 44px rows. (2) Status pill renders only when actionable (starting, paused, captured flash, Auto hold-steady, denied/retry); quiet Manual idle shows no pill. (3) Strip becomes a slim count bar with the reserved slot kept (F-15 zero-shift); review keeps the single-canvas hero with a minimal pager, slim filmstrip, and Next-primary plus Discard-quiet bar. (4) Dead branches deleted (docked chrome variant, dwell export, camera detecting badge, top scrim, tripled copy); pipeline takePhoto to commit untouched.
- **Reason.** User direction: the finder was crammed with visible controls and did not look good; simplicity over feature visibility. Labels move into the sheet rather than vanishing (L-24).
- **Alternatives considered.** Full pipeline-plus-UI rewrite (rejected: pipeline verified green; debt was chrome layering). Keeping the D51 chrome (rejected by the user).
- **Consequences.** E2E strip/pill/chrome selectors need updating to the sheet-first geometry (catalogued, suite deferred). All data hooks and labels kept, so behavior assertions should pass untouched.
- **Status.** Implemented on `dev`; scoped verification only (123/123 capture+review suites); full E2E explicitly deferred.

## D53 — Shutter-instant hardening (F-22 follow-up, user phone verdict 2026-10-18)

- **Decision.** (1) Shutter inflight guard: `capturing` flips synchronously on tap (instant `Capturing…` finder pill + disabled 72px shutter; overlapping manual/auto/keyboard taps no-op; released in `finally`). (2) Per-track `getPhotoCapabilities()` cache (one async round-trip per track, not per tap). (3) Best-camera probe starts 600ms past live and skips while shooting/capturing (never contends with the first taps). (4) Strip/gallery/filmstrip thumbs render with `decoding="async"`. Pipeline takePhoto → queue → drain → warp → commit untouched; detection untouched.
- **Reason.** User phone verdict: shutter-tap freeze still present after the D47 queue-only shape; thumbs confirmed sharp and detection accepted as decent, so this wave touches the shutter path only. Code read shows four remaining shutter-path costs: `takePhoto(max)` latency with zero feedback plus overlap serialization on one track; per-tap capability round-trip; probe opening other cameras mid-shoot; full-res blob decode in tiny thumbs.
- **Alternatives considered.** Thumb downscale mint at capture (rejected: breaks the tested zero-encode shutter invariant and adds a main-thread encode to the tap path; async decode keeps the invariant). Bare `takePhoto()` without max settings (rejected: quality regression for warp/commit originals; the max request is kept, its capability round-trip cached instead).
- **Consequences.** Shutter disables briefly per tap (rapid double-taps keep the first capture only); the probe suggestion can arrive up to ~600ms later than before (still one-tap, never auto-switch). E2E contract untouched (same data hooks, same labels).
- **Status.** Shipped in v1.12.4 on `dev` (2026-10-20); tsc clean, 123/123 capture+review suites, eslint/prettier clean; full E2E explicitly deferred at implementation, canonical E2E later green at release; field re-confirmation pending on the user's phone.

## D54 — Full PWA installability (raster icons + screenshots + explicit install UX)

- **Decision.** (1) Raster icon set generated from `public/favicon.svg` via `sharp` (one-off script, not shipped): `icon-192.png` + `icon-512.png` (`purpose: any`), `icon-maskable-512.png` (full-bleed ink, glyph in the 80% safe zone), `apple-touch-icon.png` 180px (full-bleed ink; iOS applies its own rounding). (2) Three real-app screenshots captured with Chrome DevTools against the deployed `dev` build: `home-mobile` + `merge-mobile` (752×1266 narrow JPEG) and `home-desktop` (1922×1200 wide JPEG). (3) Manifest gains `id` + `scope` (`/`), `categories` (productivity, utilities), the PNG icon set (SVG kept), and the screenshots (narrow/wide). (4) iOS meta tags in `index.html` (apple-touch-icon, mobile-web-app-capable, status-bar-style, app-title) — Safari ignores the manifest for icons/standalone. (5) Explicit install UX over a framework-free `installPrompt` store (mirrors `updateManager.ts`): stashes `beforeinstallprompt` (preventDefault, spent on tap), `appinstalled` + standalone detection for proof copy, persisted banner dismissal; `InstallCard` in About (Install button / iOS Share-steps / menu guidance / installed proof) + dismissible `InstallBanner` on Home (renders only when installable, undismissed, not installed).
- **Reason.** The SVG-only manifest never qualified for `beforeinstallprompt` (Chromium requires 192 + 512 raster icons), so phones never offered installation; no screenshots meant no richer install UI. User direction pre-prod: 100% PWA compatible with an install prompt on phones.
- **Alternatives considered.** Letting the automatic mini-infobar fire (rejected: browser-owned timing, no explicit UX; the event is stashed and spent on the user's tap instead). An auto-show install modal (rejected: against the D50 no-popup direction in spirit — the banner is dismissible, persisted, and renders only when installation is actually possible).
- **Consequences.** Icons join the precache via the existing `png` glob (+~37 KB: 51 entries / 7874.86 KiB, under the 9 MB alarm); screenshots stay network-served (`.jpeg` matches no precache glob — same-origin static, fetched for the install UI only). E2E About checks unaffected (purely additive UI).
- **Status.** Shipped in v1.12.2 on `dev` (2026-10-18) and included in the v1.12.3 production build; tsc/lint/prettier clean; 14 new install tests; production build green; Lighthouse PWA audit (see WORKLOG).

## D55 — Scanner review paints first; one commit starts one build

- **Decision.** (1) Review entry paints the queued photo immediately; ML detection decodes at most 1600px on the long edge and scales the detected quad back into original pixels, so warp still uses the full-resolution frame. The drain yields a paint before decode, and detection/warp have timeouts. (2) The `done` phase is removed: review `Build PDF` is the single action. It hands raw candidate Files to `ImagesTool`, whose single `importFiles` pass normalizes once and whose `onCommitted` starts exactly one `buildPages(pagesToBuild)` run. (3) Build is gated on every page being `ready` and its crop render settling (`QueueEntry.warping`, `data-build-state="ready"`); `Use original` is the explicit escape hatch. The scanner stays mounted until `onCommit` resolves; `{ok:false}` keeps the queue recoverable.
- **Reason.** Real-phone report: review entry briefly showed the Images upload/scan page, then review arrived; `Build PDF` landed on a separate “All pages ready” screen and the Images page asked for `Build PDF` again. Code read confirmed a full-resolution main-thread decode at review entry and two `prepareImportFile` passes per commit.
- **Alternatives considered.** Keeping the done screen and only renaming its button (rejected: still two actions). Building inside the scanner and bypassing ImagesTool (rejected: duplicates build orchestration). Deriving crop readiness from `warpedUrl === null` (rejected: a failed warp would gate forever; explicit `warping` + timeouts is honest). Full-resolution detection decode (rejected: scanic already downscales to ≤800px; the main-thread readback was the stall).
- **Consequences.** `ScanicCaptureProps.onCommit` may now return `{ok:false}`; `commitCameraPages` is async and can auto-build; `QueueEntry` gains `warping`; E2E waits on `data-build-state` and has no done screen. `ScanicReview` shows the queued photo with `Detecting crop…` / `Processing auto-crop…` while the processed result is pending (a transient state, never a verdict).
- **Status.** Released as v1.12.4 on `dev` (2026-10-20) and promoted to `main` + Cloudflare production 2026-10-21 (deployment `5d48a7cd`, same `/assets/index-DjH0_YOG.js`); tsc/lint/format clean, 792/792 vitest across 56 files, production build green (53 entries / 7903.47 KiB), canonical E2E 102/102 + 4 SKIP. Phone field confirmation pending.

## D56 — Full-frame fast capture and capability-backed camera controls (2026-11-13)

- **Decision.** Keep the fast live-video shutter introduced in v1.12.5, remove v1.12.7's viewport-shaped crop, request uncropped hardware frames (`resizeMode: none`), and display the complete frame with contain. Thin marks follow actual video content, not the viewport. Start zoom at its exposed minimum; Wide and slider use hardware units, never optical `×`. Show only supported exposure/autofocus controls. Serialize per-track updates and merge existing constraints so torch, zoom, focus and exposure do not erase one another. Prefer continuous AF/AE; no claim of focus lock or focus at the tapped point.
- **Quality/performance contract.** Live and warped JPEGs use q0.95. No new capture-time ML, decode, sensor photo, extra encode, or upscale. Detection remains capped at 1600px; existing import long-edge/pixel budget remains unchanged. Native phone-camera file input is an explicit slower/higher-detail alternative, not the default shutter.
- **Camera discovery.** Re-enumerate on device changes, foreground return, or Refresh cameras; retain all exposed IDs even when labels/groups match. No invented lenses, device-ID guessing, permission bypass, or guarantee that a browser exposes every physical sensor.
- **Reason.** User rejects v1.12.7 framing/quality. Reproduction: 1280×720 video in a 360×800 viewport saved only 324×720 pixels. The startup request clamped zoom to 1 instead of offering the full exposed range; no zoom control existed; the focus marker never sent a sensor location.
- **Verification.** Regression test failed on the old center crop, then passed on full-frame capture. Capability validation, step snapping, serialized constraint preservation/failure recovery, zoom/exposure integration, all-camera refresh and native input have tests. Chromium synthetic-camera smoke checks output dimensions, capture latency, console errors and 320/390/768/1280px layouts. Physical-phone detail, optical lens switching and AF/AE accuracy are not validated by those tests.
- **Sources.** MDN [MediaTrackConstraints](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints) and [enumerateDevices](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices), fetched 2026-11-13. `resizeMode: none` uses hardware/OS resolution; enumeration is permission/platform limited.
- **Rollout.** `dev` only. No production/main promotion. Previous deployment remains the rollback target; if field quality/latency regresses, revert the scanner release with a new patch/freshness note and redeploy `dev`, never reset shared Git history.

## D57 — Honest page review and conservative crop-detail experiment (2026-11-14)

- **User evidence.** v1.12.8 shutter speed is excellent on the user's phone for 50–60-page books. Detail needs a modest improvement; the post-capture preview feels tightly cropped even without a proven output mismatch (F-28).
- **Review decision.** A complete square-edged page sits inside a padded dark mat, with state copy outside its pixels. One visible numbered filmstrip replaces the duplicate dot row; previous/next, Add pages, visible crop/original controls and one primary Build PDF remain. Preserve eight handles/loupe/keyboard controls, non-blocking ML, crop-settled build gating and recoverable one-action commit. Explicit Apply/Cancel guards navigation/build while editing rather than silently losing drafts.
- **Quality decision.** Local experiment: change only cropped-output JPEG q0.95 → q0.97. Keep live shutter q0.95, video constraints, dimensions, warp interpolation, ML/decode/import budgets and engine unchanged. Identical production-warp synthetic fixtures showed ~33–39% lower fine-detail MAE for ~17% more cropped JPEG bytes at q0.97; q0.98 improved errors further but costs ~25% more bytes. Choose the smaller step, not maximum quality. See WORKLOG and `app/e2e/scanner-quality.e2e.mjs`.
- **Limits.** Codec MAE is not a phone readability/OCR test. Real optics, video resolution, focus and lighting may dominate. Phone handwriting quality, post-crop latency and the new review feel remain acceptance gates.
- **Delegation.** User-requested Luna lanes handle bounded evidence/testing; Terra handles scoped UI implementation; Sol handles ownership/contracts/integration/review. Models were looked up by exact IDs; no pricing data was available, so no quantified savings are claimed.
- **State.** Shipped as v1.12.9 on GitHub `dev` (`ddec2dd`, documentation commits `81c034b`/`6195200`) and Cloudflare Pages `dev` (`e022d786`). Promoted to GitHub `main` via merge commit `2320629`, preserving main's lockfile fix, and deployed Cloudflare Pages production branch as `381a9cc6`. Pre-promotion tests/build passed; no post-production browser testing was run per user instruction. Phone quality/latency acceptance remains an ongoing field gate.

## D58 — Let the browser retire old Folio windows before updating (2026-11-30)

- **Decision.** The About page keeps one Update button and automatic checks run on launch, reconnect, and foreground return. A newly installed worker waits until all windows controlled by the old worker close. When the app reports that an update is ready, save work, close all Folio tabs or installed windows, and reopen. The About build timestamp identifies the build that opened.
- **Reason.** In-memory documents, scans, and results can be open in multiple windows. A foreground update check cannot reliably tell whether another window is safe to reload. Native worker waiting protects those windows and keeps their lazy chunks available offline until the new worker takes over.
- **Migration.** The custom worker ignores the skip-waiting message that previously shipped Folio clients send. The app displays offline setup state and retries registration or installation failures. The deployed worker and stable scanner assets use revalidating cache policies where appropriate. The production build enforces an aggregate offline asset budget.
- **Trade-off.** An installed app left open indefinitely can keep an update waiting. Users can finish their work and close the app to allow activation. This replaces D50's automatic reload policy.

## D59 — Show only the current and previous release on the About page (2026-11-30)

- **Decision.** The App updates card and the Build channel card render exactly two note entries — the release you are on and the one before it — as a side-by-side pair (`NotesPair`), with the older releases reachable through one link to `docs/CHANGELOG.md` (branch-aware: `main` on production, `dev` on every other host).
- **Reason.** User verdict on the About page: the expandable list of every shipped version reads like a changelog, not an update summary, and is not good from a user's point of view. The page has to answer "what changed in this update" in one screen.
- **Constraints.** `RELEASE_NOTES` and `DEV_NOTES` stay append-only evidence — the UI renders their head rather than the data being trimmed, so history remains auditable. Dates render as `Nov 30, 2026` with unexpected labels passed through unchanged. The dev card keeps its D36 channel gating and the production card still never shows dev-wave copy.
- **Consequences.** Removing the `<details>` archive removes in-page access to older notes; the changelog link is the replacement path and must stay valid. Tests assert the two-entry limit and the absence of older entries, so a future "show everything" regression fails loudly rather than silently re-cluttering the page.
- **Status.** Implemented on `dev` as v1.12.10 (2026-11-30), commit `c50eda8`, deployed to Cloudflare `dev` as `e041c453`. Production/`main` untouched; the changelog link therefore resolves to `main` only once this reaches production, and to `dev` on every non-production host today.

## D60 — Slim About page: version tree removed, updater + build channel kept (2026-12-01)

- **Decision.** The About page is one slim column on a `max-w-2xl` container: App updates card, Install card, Build channel card, one Private-by-design card, and a single-line footer. The version-tree timeline (`ENTRIES`, spine, node dots, status pills), the file-journey timeline, the standalone open-source card, and the coming-soon block are deleted.
- **Reason.** User verdict: the build-channel card is fine and the updater/version must stay on top, but the version tree is unnecessary and the rest reads as AI slop. The page now answers "am I up to date" and "is my data private" with nothing else competing.
- **Constraints.** `UpdateCard` (`#app-updates`), `DevChannelCard` (`#build-channel`), and the `NotesPair` two-entry contract are behaviorally unchanged — production still shows the current + previous release notes, dev hosts still link down to the build channel. `versionTreeVersion` stays exported for compatibility. `RELEASE_NOTES`/`DEV_NOTES` stay append-only.
- **Consequences.** In-page version history is gone; `docs/CHANGELOG.md` is the only history path. The two version-tree gating tests were removed with the section; all remaining About assertions still pass.
- **Status.** Implemented on `dev` as v1.12.11 (2026-12-01), promoted `dev` → `main` for the production deploy.

## D61 — Global update toast with About redirect and stuck-worker fallback (2026-12-01)

- **Decision.** StudioApp mount runs one passive update check immediately; a waiting worker surfaces a compact global toast (`role="status"`, never `alert`) on every route with Update now + session-only dismiss. One-click apply navigates to `#/about`, posts `SKIP_WAITING` behind a one-shot `controllerchange` reload, and — when no controller exists or no `controllerchange` fires within 3s (`APPLY_STUCK_TIMEOUT_MS`) — unregisters the stuck registration, drops caches, and reloads onto `#/about`.
- **Reason.** Deploys were invisible until a manual About tap: the launch check was a 3s delayed afterthought and nothing surfaced a waiting worker outside About. A stuck worker (hard refresh, killed worker) previously stranded users on the old build with no path forward.
- **Constraints.** Background checks never reload — only the explicit tap applies. The toast renders only in the `waiting` phase, so clean loads and E2E runs (which assert no `[role="alert"]`) are unaffected. `updateManager.init` owns registration only; the host owns the launch check, keeping manager tests deterministic.
- **Consequences.** `sw.js` pairs with this via `cleanupOutdatedCaches()` + `clientsClaim()` on activate so superseded precaches can't serve after a swap. The About Update button and the toast share `applyUpdate()`.
- **Status.** Implemented on `dev` as v1.12.12 (2026-12-01).

## D62 — Single dark-glass identity + PWA icon refresh (2026-12-01)

- **Decision.** Retire the paper/ink/brass light theme and theme toggle in favor of a single dark-glass surface system with cyan accents (`bg-cyan-300` / `text-cyan-200`) across the shell, all 7 tools, About, and scanner surfaces, paired with a refreshed raster icon set (192/512/maskable-512 `any`, solid 180px apple-touch) derived from the cyan-bars mark and dark manifest screenshots.
- **Reason.** Dual light/dark token branching left warm leftovers and visual inconsistency across cards, modals, and the scanner; unifying on one system eliminates theme drift.
- **Status.** Shipped as `v1.12.13` (`dev` → `main`, `0a0f6aa`, deploy `4c6d6516`).

## D63 — Wave 1 streamlined viewfinder + WYSIWYG Fit/A4 review & unclipped cropper (2026-12-02)

- **Decision.** Streamline `ScanicCapture` to a single review entry (`View N pages`) and an options-gated More sheet (dropping unused autofocus/brightness/flip/mirror/background-probe paths), share the Fit/A4 page size policy between Images and review, prepare each page once (`prepareScanPage`) so preview and export use identical pixels over an outlined WYSIWYG output mat, unclip the corner-editor drag gutter, add an edge-padded loupe, serialize heavy scan worker pixels, and handle unreadable/invalid pages explicitly.
- **Reason.** Preview/export parity and unobstructed corner handles eliminate crop surprises, while removing unsupported browser camera heuristics simplifies mobile capture.
- **Status.** Landed on `dev` (`9d485e0`); releases with `v1.12.14`.

## D64 — Wave 2 immutable caching, Latin fonts, LazyMotion, WASM release tuning & dark-glass polish (2026-12-03)

- **Decision.** Split Cloudflare Pages cache headers between immutable hashed `/assets/*` (1 year) and 1-day revalidated `/assets/scanic-ml/*` & `/icons/*` with `no-store` shell/manifest/worker/deploy metadata; deduplicate Workbox precache (40 entries / 7672.98 KiB, keeping all 4 `scanic-ml` assets precached under the D46 9 MiB budget); subset fonts to Latin-only WOFF2 (`fonts.css`); pre-mark `<html class="dark">`; lazy-load `ScanicCapture` and async `LazyMotion` (`domMax` deferred so drag/reorder still works); add `[profile.release]` + `wasm-opt` flags in `wasm/Cargo.toml`; flatten `HomeBackdrop` and drop stacked scrolling `backdrop-blur-*`; pipeline `studioThumbWindow` canvas encoding and cap `studioPreview` pixels; and align contrast, heading hierarchy, 44px touch targets, shared `PreviewDialog` / `IntakeAlert`, and dead CSS/code cleanup (`useScanicProcessor`, `VT_CSS`, `dark:` prefixes).
- **Reason.** Trim first-load JS/WASM/font bytes and mobile GPU overdraw without weakening D46 offline guarantees or E2E contracts.
- **Status.** Landed on `dev` (`cc4c1ea`); releases with `v1.12.14`.

## D65 — Wave 3 scoped PWA cache cleanup, iOS pagehide release & CI/release-guard hardening (2026-12-03)

- **Decision.** Scope `updateManager`'s `unregisterStuck()` cache deletion to `workbox-` and `folio-` keys (leaving unrelated origin caches untouched), guard `activateWaiting()` against loops/activation failures so `#/about` redirect never strands on error, release camera tracks on `pagehide` (with `pageshow` resume) for iOS Safari alongside `visibilitychange`, enforce `eslint --max-warnings=0`, `prettier --check`, and zero-warning `clippy` (boxing `DispatchError` in `wasm/src/lib.rs`), tighten `scripts/check-release-guards.mjs` (to check `package-lock.json` and top `RELEASE_NOTES`/`DEV_NOTES` entries) and `scripts/check-headers.mjs` (to check Wave 2 `Cache-Control` headers), and harden `ci-dev.yml` (`before..sha` + `alias_stale` scope propagation, `wasm-pack` `0.13.1` cache key) and `deploy-prod.yml` (`refs/heads/main` dispatch guard, matching cache key).
- **Reason.** Close cross-origin/cache collateral risk, iOS Safari camera suspend edge cases, and multi-commit CI/release drift before promoting `v1.12.14` to production.
- **Status.** Implemented on `dev` for `v1.12.14`.

## D66 — Single-codebase 3-theme switcher with CSP-safe pre-paint boot (2026-12-05)

- **Decision.** Ship Dark Glass (default, pixel-identical v1.12.14), OG Paper (light), and OG Ink (dark) as three `data-theme` values over one semantic `--folio-*` token layer in `studio-theme.css`, restoring the verbatim `729994b` paper/ink/brass/forest palette, Fraunces/Inter typography, and paper grain in a single React codebase with zero duplicated tool screens. Theme state lives in `studio/theme.ts` (`useSyncExternalStore`, `folio.theme` key); a CSP-safe external `public/theme-init.js` blocking script paints the persisted theme before first paint (zero inline scripts, precached offline); cross-tab `storage` updates sync the DOM with zero `localStorage` write-back and a stale-event guard. The scanner viewfinder and WYSIWYG review mat stay dark (`#09090b`) in all three themes with brass-only interactive accents (never lightened surfaces, `color-scheme: dark` enforced). Entry points: a `44×44px` Settings gear beside About in the header plus a synced Appearance picker on About.
- **Reason.** Users asked for the classic OG Paper/Ink look back without losing v1.12.14's performance, accessibility, PWA, or scanner upgrades; a token layer (not parallel trees) keeps every future tool change theme-complete by construction, and a pre-paint external boot is the only zero-flash approach that survives the `script-src 'self'` CSP.
- **Status.** Implemented on `dev` for `v1.13.0` (commit `4096358` + Gate 1/2 refinements).

## D67 — Restrained theme motion: instant store + decorative backdrop dissolve (2026-12-06)

This entry records the v1.13.1 deployment. D68 describes the subsequent working-tree implementation.

- **Decision.** No `document.startViewTransition` root capture. `requestThemeChange`/`applyTheme`/`setTheme` commit instantly on every route (base color + text/chrome + persistence land synchronously, so contrast is never caught mid-fade with an old opaque background under new text). The only motion is the decorative `HomeBackdrop` destination wash: keyed by theme, `folio-backdrop-enter` ~180ms opacity-only fade-in beneath live UI (`pointer-events-none`, `z-0` fixed, no transform/clip-path/blur/positioning jumps), disabled under `prefers-reduced-motion`. Motion is armed only by an explicit local pick on an in-scope route when `prefers-reduced-motion: reduce` is inactive — `requestThemeChange(id, { allowMotion: true })` from the header gear (StudioApp passes `isHome || isAbout`) or the About Appearance picker (always in-scope); boot/pre-paint mounts, reduced-motion picks, cross-tab and programmatic applies, same-as-current picks, tool-route picks, and route-only navigation take the static path. Static theme-changing paths disarm pending motion and each armed sequence animates at most once, so a completed or canceled fade never replays and quick reversals stay responsive. Active fade lifetime: the class survives incidental same-theme in-scope rerenders (parent state, Home<->About) to `animationend` instead of cancelling; leaving Home/About, `animationcancel`, or live `prefers-reduced-motion: reduce` activation consumes the element's captured sequence (`activeSeq`) and strips `.folio-backdrop-enter` immediately so returning or restoring motion with no new pick stays static; a new local pick supersedes on the live theme (`pending.theme === theme`); the redundant `prevThemeRef` transition gate is removed and events never read global `getPendingBackdropMotion()` (avoiding cross-sequence consumption from an outgoing element). Same-as-current clicks write nothing (no storage write, no redundant dispatch) when storage already agrees. Popover focus keeps the baseline rAF open-focus and native mousedown pick focus (no production focus hacks); tests model the user with explicit `focus()` + `fireEvent.click` and `waitFor` on open. The header popover stays open; routes never remount.
- **Reason.** A root snapshot was prototyped first, then dropped on headless-Chromium evidence: the document-scoped `::view-transition` overlay intercepted real pointer input (elementFromPoint returned `HTML`, zero clicks reached the picked button, and the outside-pointerdown handler closed Settings and dropped the pick) even with `pointer-events: none` on all overlay pseudos. Input responsiveness wins over a full-document fade; a below-content decorative dissolve keeps the palette-shift delight on Home/About without touching the pointer path or mid-task tool work. Follow-up headless-Chromium evidence showed: (1) the first explicit-pick revision stripped the class on the next same-theme render (`prevThemeRef`/`seenSeqRef` in `useEffect`), firing `animationcancel` on Home->About ~35ms into the dissolve — fixed by keeping the class to `animationend`; and (2) reduced-motion picks still added `.folio-backdrop-enter` with CSS `animation: none` (no `animationend`), and mid-flight preference flips fired `animationcancel` without consuming or stripping the class, causing the old pick to animate when `prefers-reduced-motion` later restored to `no-preference` — closed by gating arming on `!prefersReducedMotion()`, consuming the element's captured `activeSeq` on `animationend`/`animationcancel`/live `matchMedia` change, and stripping `.folio-backdrop-enter` immediately.
- **Status.** Implemented on `dev` (working tree, no version bump, no deploy); `themeTransition.test.tsx` 27/27 (incl. reduced->normal no-arm/no-replay, normal->reduced->normal cancel consumption, per-element sequence capture, mid-flight survival, cancel/return/finished-no-replay) + `typecheck`/`eslint --max-warnings=0`/`prettier --check` clean + full Vitest 63 files / 826 tests green + `vite build` green (40 entries / 7774.02 KiB) + `smoke.e2e.mjs` 17/17 on local preview + native Chromium trusted-mouse checks (reduced->normal static then new pick fades, normal->reduced->normal mid-flight cancel then no replay on restore + new pick fades, Home->About midpoint `animationstart`->`animationend` 0.18s with zero `animationcancel`, rapid Paper->Ink->Dark Glass picks, zero console/page errors).

## D68 — App-wide interaction motion (2026-12-07)

- **Decision.** Use a short shared motion style across controls and preserve a longer, 300 ms accent sweep for explicit theme picks on Home and About. Both Appearance pickers show an animated cue for their own local choices. PDF tools use a compact edge cue. Theme persistence, palette updates, and pre-paint boot stay independent of animation.
- **Navigation and tools.** Mount the next route or Continue step immediately while keeping one active workspace. Use short CSS or existing Motion transitions for presses, dialog panels, progress, and document actions. Reorder uses the existing row identity and ordering logic. Rotation feedback follows the actual turn direction. Shared motion covers the disabled Compress route.
- **Scanner.** Animate the shutter, camera-gallery arrival, filmstrip selection, and sheet entrance. Keep the live video, preview canvas, crop coordinates, and processing path outside the motion.
- **Reason.** The v1.13.1 backdrop dissolve was subtle, and the former full-document capture had intercepted input. The accent sweep and picker cue make the change visible while preserving the live UI. Local motion makes controls respond without delaying the underlying operation.
- **Status.** Implemented in the local dev working tree. See the current worklog entry for verification and device limits.
