import { lazy, Suspense, useRef, useState, useEffect } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import {
  ToolHeading,
  Button,
  Progress,
  StageLine,
  ErrorBlock,
  formatBytes,
} from '../components/ui';
import { ContinueCard } from '../components/ContinueCard';
import { smartOutputName } from '../components/downloadNaming';
import {
  releaseStagedBytes,
  stageStudioBytes,
  type StudioJob,
  type StudioOutput,
} from '../services/folio';
import { buildImagesPdf, classifyStagedKind, resolveShardCount } from './imageSharding';
import { useImagePages } from './useImagePages';
import { PageGrid } from './PageGrid';
import type { ScanicCommitResult, ScanicCommittedPage } from './ScanicCapture';
import { browserImageRenderer, preparePageBytes, type ImageRenderer } from './imagePrepare';
import { MAX_IMAGE_BATCH_BYTES } from './imageImport';
import type { ImagePage } from './imagePages';
import { useTheme, type ThemeId } from '../theme';

const ScanicCapture = lazy(() => import('./ScanicCapture'));

const ICON = (
  <svg
    width="22"
    height="22"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="9" cy="9" r="2" />
    <path d="m21 15-3.5-3.5a2 2 0 0 0-3 0L6 20" />
  </svg>
);

const ACCEPT = 'image/jpeg,image/png,.jpg,.jpeg,.png';

function imagesPanelClass(theme: ThemeId): string {
  if (theme === 'og-paper') {
    return 'relative overflow-hidden rounded-2xl border border-paper-300/70 bg-paper-50/80 backdrop-blur shadow-soft';
  }
  if (theme === 'og-ink') {
    return 'relative overflow-hidden rounded-2xl border border-ink-700 bg-ink-800/60 backdrop-blur shadow-soft';
  }
  return 'relative overflow-hidden rounded-2xl border border-white/[0.12] bg-white/[0.05] backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.32)]';
}

function imagesSectionLabelClass(theme: ThemeId): string {
  if (theme === 'og-paper') {
    return 'text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-500';
  }
  if (theme === 'og-ink') {
    return 'text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-300';
  }
  return 'text-[11px] font-semibold uppercase tracking-[0.16em] text-white/65';
}

/**
 * Build-loop staging: prepares pages SEQUENTIALLY in collection order
 * (ordering/sharding semantics unchanged — the staged array that feeds
 * `buildImagesPdf` is identical, only the loop reports progress).
 * Mirrors the import-queue pattern (`imageImport.runImportQueue`): one
 * page at a time, `onStagingProgress(completed, total)` after each page,
 * and a `setTimeout(0)` yield between pages so the staging progress can
 * paint instead of blocking the main thread through a large batch.
 * Abortable via `options.signal`: an abort between pages stops the loop
 * with a `CANCELLED` error (same code as engine cancellation) and never
 * stages a partial page. Exported for unit tests; the tool wires it to
 * `stage`/`fraction`.
 */
export function stagingCancelledError(): Error & { code: string } {
  const error = new Error('Image build cancelled.') as Error & { code: string };
  error.code = 'CANCELLED';
  return error;
}

export async function stageImagePages(
  pages: readonly ImagePage[],
  renderer: ImageRenderer,
  onStagingProgress?: (completed: number, total: number) => void,
  options?: { signal?: AbortSignal },
): Promise<Array<{ name: string; bytes: Uint8Array }>> {
  const staged: Array<{ name: string; bytes: Uint8Array }> = [];
  const signal = options?.signal;
  const budgetError = () =>
    new Error(
      'These images exceed the 200 MiB build limit. Remove some pages or build in batches.',
    );
  // Local predicate (not an inline `=== true`): `aborted` flips
  // asynchronously on cancel, so inline comparisons narrow to `false`
  // after the first check (TS2367) and never see the abort.
  const isAborted = (): boolean => signal?.aborted === true;
  if (isAborted()) throw stagingCancelledError();
  if (pages.reduce((total, page) => total + page.file.size, 0) > MAX_IMAGE_BATCH_BYTES) {
    throw budgetError();
  }
  let stagedBytes = 0;
  for (let i = 0; i < pages.length; i += 1) {
    if (isAborted()) throw stagingCancelledError();
    const prepared = await preparePageBytes(pages[i], renderer);
    if (isAborted()) throw stagingCancelledError();
    stagedBytes += prepared.bytes.byteLength;
    if (stagedBytes > MAX_IMAGE_BATCH_BYTES) throw budgetError();
    staged.push(prepared);
    onStagingProgress?.(i + 1, pages.length);
    // Yield: keeps React paint + input responsive between files.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (isAborted()) throw stagingCancelledError();
  }
  return staged;
}

/**
 * Pre-stage sharding policy (M5): evaluates `resolveShardCount` on
 * pre-stage sums — Σ `file.size` bytes plus Σ known w×h pixels — BEFORE
 * the prepare loop materializes staged
 * bytes. Pages with known normalized dims (import path) feed the pixel
 * gate with real decode cost; raw handles (dims 0) count as zero and the
 * byte gate still bounds exactly as before; the page-count gate runs
 * first, so small batches keep the single-worker path byte-for-byte.
 * Exported for unit tests.
 */
export function preStageShardEstimate(
  pages: readonly { file: File | Blob; size: number; width?: number; height?: number }[],
): {
  totalBytes: number;
  totalPixels: number;
  shards: number;
} {
  const totalBytes = pages.reduce((sum, p) => sum + Math.max(0, p.file?.size ?? p.size ?? 0), 0);
  const totalPixels = pages.reduce(
    (sum, p) =>
      sum +
      (p.width !== undefined && p.height !== undefined && p.width > 0 && p.height > 0
        ? p.width * p.height
        : 0),
    0,
  );
  return {
    totalBytes,
    totalPixels,
    shards: resolveShardCount(pages.length, { totalBytes, totalPixels }),
  };
}

/**
 * Maps the single completed build output to the handoff item.
 *
 * The engine output travels by reference (bytes, byteLength, pageCount
 * untouched — the sharded path stays byte-identical for small batches and
 * ordered for large ones); only the app-side label is set to the smart
 * `images` name, so the ContinueCard download branch and the handed-off
 * record name the file exactly as the old DownloadCard did. Exported for
 * unit tests.
 */
export function toPdfOutput(first: StudioOutput, sourceName: string): StudioOutput {
  return { ...first, name: sourceName };
}

/**
 * Images → PDF page assembly: uploads join one ordered page collection
 * (preview, reorder, remove, rotate), then build through the Folio engine
 * (`pdf.images_to_pdf`, one page per image, in listed order). Image bytes
 * are staged in the service store only for the run (never in React state);
 * pages hold File/Blob handles + preview URLs. Uploads share the entry
 * card with the scanic camera entry below: committed camera pages arrive
 * pre-named `scan-NNN.jpg` in capture order (`source: 'camera'`) and join
 * the same normalized collection via `importFiles` — dims + thumbs ride
 * along, so the gallery upload path stays byte-identical for in-budget
 * JPEGs while feeding the pixel gate real cost.
 *
 * Images is a continue SOURCE only, never a target: a completed build
 * renders `ContinueCard` (download branch keeps the existing smart `images`
 * naming; the continue branch adopts the single PDF output into the
 * pending-transfer handoff for PDF tools and navigates). No
 * pending-transfer consume logic lives here — PDF bytes cannot enter the
 * image page collection without rasterization, which is out of scope, so
 * any pending transfer is ignored and left for PDF tools.
 */
export default function ImagesTool() {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const panelClass = imagesPanelClass(theme);
  const sectionLabelClass = imagesSectionLabelClass(theme);

  const { pages, importFiles, addEntriesWithPages, move, remove, rotate, clear, reorder } =
    useImagePages();
  const [pageSize, setPageSize] = useState<'fit' | 'standard'>('fit');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState<{
    outputs: StudioOutput[];
    sourceName: string;
    /** Engine `StudioResult.durationMs` — display-only (D4), owned by the card's summary line. */
    durationMs: number;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Single progress object (staging + engine share it): one state update
  // per progress tick instead of two staggered setter passes. Fraction is
  // null while the engine reports indeterminate progress (same as before).
  const [progress, setProgress] = useState<{ fraction: number | null; label: string } | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const jobRef = useRef<StudioJob | null>(null);
  // Staging-phase abort: one controller spans the prepare loop + the
  // sharded engine jobs so Cancel aborts whichever phase is in flight.
  const stageAbortRef = useRef<AbortController | null>(null);
  // Honest cancelling state: set on Cancel tap, cleared when the build
  // settles (onBuild finally). Drives the disabled Cancel button label.
  const [cancelling, setCancelling] = useState(false);
  const moreInputRef = useRef<HTMLInputElement>(null);
  // True only while a completed build's card is displayed: collection or
  // page-size changes invalidate the card ONLY then (order-affecting change
  // postdating the build). Stale-build teardown can never wipe a fresh run.
  const completedBuildRef = useRef(false);
  // Synchronous mirrors for callbacks that must not depend on a later render:
  // the camera commit starts its build with the exact pre-import collection,
  // and the build guard refuses overlapping runs (double-tap / auto-build).
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const buildingRef = useRef(false);
  const mountGenerationRef = useRef(0);
  useEffect(() => {
    const generation = ++mountGenerationRef.current;
    return () => {
      window.setTimeout(() => {
        if (mountGenerationRef.current !== generation) return;
        stageAbortRef.current?.abort();
        void jobRef.current?.cancel();
      }, 0);
    };
  }, []);

  // Review and export share the prepared bytes. Gallery imports still normalize
  // independently, and this append keeps the existing collection order.
  const commitCameraPages = (committed: ScanicCommittedPage[]): ScanicCommitResult => {
    if (committed.length === 0) return { ok: true };
    const basePages = pagesRef.current;
    const incoming = committed.map((page) => ({ ...page, source: 'camera' as const }));
    const totalBytes = [...basePages, ...incoming].reduce((sum, page) => sum + page.file.size, 0);
    if (totalBytes > MAX_IMAGE_BATCH_BYTES)
      return { ok: false, message: 'The image batch exceeds the 200 MiB build limit.' };
    setError(null);
    try {
      const added = addEntriesWithPages(incoming);
      void buildPages([...basePages, ...added]);
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not add the scanned pages.';
      setError(e instanceof Error ? e : new Error(message));
      return { ok: false, message };
    }
  };
  const cameraStartIndex = pages.filter((p) => p.source === 'camera').length;

  const addUploads = async (incoming: File[]) => {
    // Shared normalized import path: pixel-budget resize + PNG→JPEG
    // conversion, one file at a time. Raw gallery PNGs would otherwise
    // embed as uncompressed RGB downstream (100 MB+ PDFs).
    setImporting('Preparing images…');
    try {
      const summary = await importFiles(incoming, 'upload', {
        onProgress: (completed, total) =>
          setImporting(`Preparing images… ${completed} of ${total}`),
      });
      if (summary.skipped > 0) {
        setError(new Error('Skipped non-image file(s) — JPEG and PNG only.'));
      } else if (summary.failed > 0) {
        setError(
          new Error(
            summary.firstError !== null
              ? `Couldn't add ${summary.failed} image(s): ${summary.firstError}`
              : `Couldn't add ${summary.failed} image(s).`,
          ),
        );
      } else {
        setError(null);
      }
    } finally {
      setImporting(null);
    }
  };

  // Rejection-safe upload entry: `addUploads` runs async decode work that
  // can reject; every call site funnels through here so a dropped promise
  // never surfaces as an unhandled rejection.
  const handleFiles = (files: File[]) => {
    void addUploads(files).catch(setError);
  };

  // A completed build is stale the moment the collection or page-size
  // policy changes (import/remove/reorder/rotate/clear) — but ONLY when a
  // completed build exists. Guarded by `completedBuildRef` so the effect
  // is a no-op during assembly and can never clear a fresh run: clearing
  // the completion card brings Build PDF back. The output bytes need no
  // teardown here — they were never staged (input staged ids were released
  // in onBuild's finally; the single output travels by reference in `done`
  // and is collected with state).
  useEffect(() => {
    if (!completedBuildRef.current) return;
    completedBuildRef.current = false;
    setDone(null);
  }, [pages, pageSize]);

  /**
   * One build path for both manual and camera commits. Takes the exact page
   * list so an auto-build started immediately after import cannot read a
   * stale `pages` state snapshot.
   */
  const buildPages = async (pagesToBuild: ImagePage[]) => {
    if (pagesToBuild.length === 0 || buildingRef.current) return;
    buildingRef.current = true;
    completedBuildRef.current = false;
    setWorking(true);
    setCancelling(false);
    setError(null);
    setDone(null);
    setProgress(null);
    const staged: string[] = [];
    const stagedSizes: number[] = [];
    const stageController = new AbortController();
    stageAbortRef.current = stageController;
    try {
      // M5: pre-stage policy on pre-stage sums (single source of truth for
      // the decision lives in `buildImagesPdf`'s post-stage evaluation;
      // small batches agree by construction — see `preStageShardEstimate`).
      const preStage = preStageShardEstimate(pagesToBuild);
      if (import.meta.env.DEV) {
        console.debug(
          `[folio-images] pre-stage policy: ${pagesToBuild.length} pages, ${preStage.totalBytes} bytes → ${preStage.shards} shard(s)`,
        );
      }
      const prepared = await stageImagePages(
        pagesToBuild,
        browserImageRenderer,
        (completed, total) => {
          if (stageController.signal.aborted) return;
          setProgress({
            fraction: completed / total,
            label: `Preparing images… ${completed} of ${total}`,
          });
        },
        { signal: stageController.signal },
      );
      if (stageController.signal.aborted) throw stagingCancelledError();
      for (const item of prepared) {
        stagedSizes.push(item.bytes.length);
        staged.push(stageStudioBytes(item.name, item.bytes));
      }
      // P3 item 13: large batches shard across parallel shard jobs +
      // ordered merge (imageSharding); small batches keep the historical
      // single-worker engine call byte-for-byte inside that module.
      // Known normalized dims ride along as the pixel gate's decode-cost
      // input (raw handles carry 0 only when truly unknown — camera pages
      // now arrive normalized via importFiles, so their pixels are real).
      const stagedPixels = pagesToBuild.map((p) =>
        p.width > 0 && p.height > 0 ? p.width * p.height : 0,
      );
      // P3 item 7: real image kinds ride into the sharding output gate —
      // import-normalized JPEGs estimate near-passthrough, so they keep
      // sharding; unknown kinds stay conservative (early single-worker).
      const stagedKinds = pagesToBuild.map((p) =>
        classifyStagedKind({ name: p.name, mime: p.file.type }),
      );
      const job = buildImagesPdf({
        stagedIds: staged,
        stagedSizes,
        stagedPixels,
        stagedKinds,
        pageSize,
        signal: stageController.signal,
        onProgress: (p) => {
          if (stageController.signal.aborted) return;
          setProgress({ fraction: p.fraction, label: p.label });
        },
      });
      jobRef.current = job;
      const out = await job.done;
      jobRef.current = null;
      stageAbortRef.current = null;
      const first = out.outputs[0];
      // Existing naming policy, unchanged: the smart `images` default from
      // the collection (`<page>.pdf` / `<first>-plus<N-1>-pages.pdf`). It
      // doubles as the handoff `sourceName`, and labels the single output
      // (see `toPdfOutput`) so the ContinueCard download branch saves with
      // exactly this name.
      const sourceName = smartOutputName(
        'images',
        pagesToBuild.map((p) => p.name),
      );
      // Source-only handoff item: the single PDF from `images_to_pdf`
      // (single-worker or sharded — both resolve one ordered PDF here).
      // No Blob is minted and no bytes are staged or retained: the output
      // travels by reference in `done`, the download object-URL lifecycle
      // belongs to ContinueCard, and ContinueCard stages bytes only on an
      // explicit continue tap (adopt + setPending + navigate).
      const pdfOutput = toPdfOutput(first, sourceName);
      setDone({ outputs: [pdfOutput], sourceName, durationMs: out.durationMs });
      completedBuildRef.current = true;
    } catch (e) {
      jobRef.current = null;
      stageAbortRef.current = null;
      const code = (e as { code?: string }).code;
      if (code === 'CANCELLED') {
        setError(new Error('Image build cancelled.'));
      } else {
        setError(e);
      }
    } finally {
      buildingRef.current = false;
      setWorking(false);
      setCancelling(false);
      setProgress(null);
      stageAbortRef.current = null;
      for (const id of staged) releaseStagedBytes(id);
    }
  };

  const onBuild = () => {
    void buildPages(pages);
  };

  const onCancel = async () => {
    // Honest cancelling state: the button disables into "Cancelling…" and
    // progress (when visible) relabels — the build settles via onBuild's
    // catch/finally, which clears this flag. Aborts staging AND sharded
    // work through the shared controller plus the engine job.
    setCancelling(true);
    setProgress((prev) =>
      prev !== null ? { ...prev, label: 'Cancelling…' } : { fraction: null, label: 'Cancelling…' },
    );
    try {
      stageAbortRef.current?.abort();
      await jobRef.current?.cancel();
    } catch {
      // The job settles the UI via onBuild's catch/finally.
    }
  };

  // Back-to-edit from the completion card: dismisses the card and brings
  // Build PDF back WITHOUT touching the page collection — pages, order,
  // rotations, and preview URLs stay live (editing again invalidates via
  // the [pages, pageSize] effect as before). No staged claims remain here
  // (input staged ids were released in onBuild's finally; the output was
  // never staged), and — critically — nothing is revoked: revocation stays
  // exclusively in the useImagePages lifecycle (remove/clear/unmount,
  // outside setPages updaters), so back-to-edit can never double-revoke.
  // A successful continue handoff unmounts this tool via navigation, which
  // runs the same hook unmount sweep (no leaked preview URLs).
  const backToEdit = () => {
    completedBuildRef.current = false;
    setDone(null);
  };

  const totalBytes = pages.reduce((sum, page) => sum + page.size, 0);
  const cameraCount = pages.filter((p) => p.source === 'camera').length;

  const pagesHeadingClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white/90';
  const mutedClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const clearAllClass = isPaper
    ? 'border-paper-300 text-ink-500 hover:border-red-600/30 hover:bg-red-50 hover:text-red-700'
    : isInk
      ? 'border-ink-700 text-ink-300 hover:border-red-500/40 hover:bg-red-950/30 hover:text-red-300'
      : 'border-white/10 text-white/55 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300';
  const scanBtnClass = isPaper
    ? 'border-paper-300 text-ink-700 hover:border-brass-400/50 hover:bg-paper-200'
    : isInk
      ? 'border-ink-700 text-paper-100 hover:border-brass-400/50 hover:bg-ink-800'
      : 'border-white/15 text-white/80 hover:border-cyan-300/40 hover:bg-white/10';
  const radioCardClass = isPaper
    ? 'border-paper-300 bg-paper-100/70 text-ink-700 peer-checked:border-brass-500 peer-checked:bg-brass-400/15 peer-checked:text-ink-900 peer-focus-visible:ring-2 peer-focus-visible:ring-brass-400/60 peer-hover:border-paper-400'
    : isInk
      ? 'border-ink-700 bg-ink-900/60 text-ink-300 peer-checked:border-brass-400 peer-checked:bg-brass-400/15 peer-checked:text-paper-100 peer-focus-visible:ring-2 peer-focus-visible:ring-brass-400/60 peer-hover:border-ink-600'
      : 'border-white/10 bg-white/[0.04] text-white/60 peer-checked:border-cyan-300/50 peer-checked:bg-cyan-400/[0.12] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-300/60 peer-hover:border-white/20';
  const radioSubClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';

  return (
    <div className="py-6">
      <ToolHeading
        icon={ICON}
        name="Images to PDF"
        desc="Add images in any order, arrange the pages, then build one PDF."
      />

      {pages.length === 0 ? (
        <div className="space-y-4">
          <EntryCard onFiles={handleFiles} onScan={() => setScannerOpen(true)} />
          {error !== null && <ErrorBlock error={error} />}
        </div>
      ) : (
        <div className="space-y-4">
          <fieldset disabled={working}>
            <m.section
              aria-labelledby="images-pages-heading"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 360, damping: 36 }
              }
              className={`${panelClass} p-3 sm:p-4`}
            >
              <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1">
                  <h2
                    id="images-pages-heading"
                    className={`text-sm font-semibold ${pagesHeadingClass}`}
                  >
                    {pages.length} page{pages.length === 1 ? '' : 's'}
                    <span className={`ml-2 font-mono text-[11px] font-normal ${mutedClass}`}>
                      {formatBytes(totalBytes)}
                    </span>
                  </h2>
                  <p className={`mt-0.5 text-[11px] ${mutedClass}`}>
                    Top to bottom is PDF order. Drag the handle, or use the arrows.
                    {cameraCount > 0 ? ` ${cameraCount} from the camera.` : ''}
                  </p>
                </div>
                <button
                  onClick={clear}
                  className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${clearAllClass}`}
                >
                  Clear all
                </button>
              </div>
              <PageGrid
                pages={pages}
                onMove={move}
                onReorder={(ids) => {
                  if (!working) reorder(ids);
                }}
                onRemove={remove}
                onRotate={rotate}
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  ref={moreInputRef}
                  type="file"
                  accept={ACCEPT}
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleFiles(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
                <Button variant="ghost" onClick={() => moreInputRef.current?.click()}>
                  Add images
                </Button>
                <button
                  type="button"
                  data-scan-open
                  onClick={() => setScannerOpen(true)}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-5 py-2.5 text-sm font-medium transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.98] motion-reduce:transition-none ${scanBtnClass}`}
                >
                  <CameraIcon />
                  Scan
                </button>
                {importing !== null && (
                  <p role="status" className={`text-xs ${mutedClass}`}>
                    {importing}
                  </p>
                )}
              </div>
            </m.section>

            <m.section
              aria-labelledby="images-page-size-heading"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduceMotion
                  ? { duration: 0.01 }
                  : { type: 'spring', stiffness: 360, damping: 36, delay: 0.05 }
              }
              className={`${panelClass} mt-4 p-3 sm:p-4`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h2 id="images-page-size-heading" className={sectionLabelClass}>
                    Page size
                  </h2>
                  <p className={`mt-0.5 text-[11px] ${mutedClass}`}>
                    How each image sits on its page.
                  </p>
                </div>
                <div
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                  role="radiogroup"
                  aria-label="Page size policy"
                >
                  <label className="flex cursor-pointer">
                    <input
                      type="radio"
                      name="studio-images-page-size"
                      checked={pageSize === 'fit'}
                      onChange={() => setPageSize('fit')}
                      className="peer sr-only"
                    />
                    <span
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-sm transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.985] motion-reduce:transition-none sm:min-w-[168px] ${radioCardClass}`}
                    >
                      <span>
                        <span className="block font-medium">Fit image</span>
                        <span className={`block text-[10px] leading-tight ${radioSubClass}`}>
                          page matches the image
                        </span>
                      </span>
                      <span
                        aria-hidden
                        className={`h-2 w-2 shrink-0 rounded-full transition-opacity ${pageSize === 'fit' ? 'bg-current opacity-100' : 'opacity-0'}`}
                      />
                    </span>
                  </label>
                  <label className="flex cursor-pointer">
                    <input
                      type="radio"
                      name="studio-images-page-size"
                      checked={pageSize === 'standard'}
                      onChange={() => setPageSize('standard')}
                      className="peer sr-only"
                    />
                    <span
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-sm transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.985] motion-reduce:transition-none sm:min-w-[168px] ${radioCardClass}`}
                    >
                      <span>
                        <span className="block font-medium">A4</span>
                        <span className={`block text-[10px] leading-tight ${radioSubClass}`}>
                          fit inside, centered
                        </span>
                      </span>
                      <span
                        aria-hidden
                        className={`h-2 w-2 shrink-0 rounded-full transition-opacity ${pageSize === 'standard' ? 'bg-current opacity-100' : 'opacity-0'}`}
                      />
                    </span>
                  </label>
                </div>
              </div>
            </m.section>
          </fieldset>

          {!done && pages.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button
                onClick={onBuild}
                disabled={working || importing !== null}
                className="w-full sm:w-auto sm:min-w-64"
              >
                {working
                  ? 'Building…'
                  : `Build PDF · ${pages.length} image${pages.length === 1 ? '' : 's'}`}
              </Button>
              {working && (
                <Button
                  variant="ghost"
                  onClick={onCancel}
                  disabled={cancelling}
                  className="w-full sm:w-auto"
                >
                  Cancel
                </Button>
              )}
            </div>
          )}
          {working && progress !== null && (progress.fraction !== null || cancelling) && (
            <div className="w-full max-w-xs">
              <Progress
                value={(progress.fraction ?? 0) * 100}
                label={cancelling ? 'Cancelling…' : progress.label}
              />
            </div>
          )}
          {working && (progress === null || (progress.fraction === null && !cancelling)) && (
            <StageLine stage={cancelling ? 'Cancelling…' : (progress?.label ?? 'Preparing…')} />
          )}

          {error !== null && <ErrorBlock error={error} />}
          {done && (
            <ContinueCard
              outputs={done.outputs}
              sourceName={done.sourceName}
              producedBy="images"
              onBackToEdit={backToEdit}
              durationMs={done.durationMs}
            />
          )}
        </div>
      )}
      {/* Full-screen takeover: lazy-loaded only when Scan is opened. */}
      {scannerOpen && (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black text-sm text-white/70"
            >
              Opening scanner…
            </div>
          }
        >
          <ScanicCapture
            startIndex={cameraStartIndex}
            pageSize={pageSize}
            onPageSizeChange={setPageSize}
            onCommit={commitCameraPages}
            onExit={() => setScannerOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function CameraIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

/**
 * Upload entry card: the whole card is a drop target (drag-over
 * spotlights the upload tile); the tiles stagger in, lift on hover, and
 * compress on tap. Upload tile + scan tile: gallery files and camera
 * captures join the same ordered collection.
 */
function EntryCard({ onFiles, onScan }: { onFiles: (files: File[]) => void; onScan: () => void }) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const isOg = isPaper || isInk;
  const panelClass = imagesPanelClass(theme);

  const uploadTileClass = isPaper
    ? over
      ? 'border-brass-400 bg-brass-400/[0.1] shadow-[0_0_0_5px_color-mix(in_srgb,var(--color-brass-400)_16%,transparent)]'
      : 'border-brass-500/35 bg-paper-100/50 hover:border-brass-400/60 hover:bg-brass-400/[0.05]'
    : isInk
      ? over
        ? 'border-brass-400 bg-brass-400/[0.12] shadow-[0_0_0_5px_color-mix(in_srgb,var(--color-brass-400)_16%,transparent)]'
        : 'border-brass-400/25 bg-ink-900/50 hover:border-brass-400/60 hover:bg-brass-400/[0.06]'
      : over
        ? 'border-cyan-300/60 bg-cyan-400/[0.08]'
        : 'border-white/15 bg-white/[0.04] hover:border-cyan-300/40 hover:bg-white/[0.07]';

  const uploadIconClass = isPaper
    ? over
      ? 'border-brass-400 bg-brass-400 text-ink-950'
      : 'border-black/5 bg-ink-900 text-paper-50 group-hover:bg-brass-500 group-hover:text-white'
    : isInk
      ? over
        ? 'border-brass-400 bg-brass-400 text-ink-950'
        : 'border-white/10 bg-paper-100 text-ink-900 group-hover:bg-brass-400 group-hover:text-ink-950'
      : over
        ? 'border-cyan-300/50 bg-cyan-400/20 text-cyan-100'
        : 'border-white/15 bg-white/[0.07] text-white/80 group-hover:border-cyan-300/30 group-hover:text-cyan-200';

  const scanTileClass = isPaper
    ? 'border-brass-500/35 bg-paper-100/50 hover:border-brass-400/60 hover:bg-brass-400/[0.05]'
    : isInk
      ? 'border-brass-400/25 bg-ink-900/50 hover:border-brass-400/60 hover:bg-brass-400/[0.06]'
      : 'border-white/15 bg-white/[0.04] hover:border-cyan-300/40 hover:bg-white/[0.07]';

  const scanIconClass = isPaper
    ? 'border-black/5 bg-ink-900 text-paper-50 group-hover:bg-brass-500 group-hover:text-white'
    : isInk
      ? 'border-white/10 bg-paper-100 text-ink-900 group-hover:bg-brass-400 group-hover:text-ink-950'
      : 'border-white/15 bg-white/[0.07] text-white/80 group-hover:border-cyan-300/30 group-hover:text-cyan-200';

  const titleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const subClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const scanSubClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65';
  const releaseClass = isPaper ? 'text-brass-600' : isInk ? 'text-brass-300' : 'text-cyan-200';
  const formatBadgeClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300'
      : 'border-white/10 bg-white/[0.04] text-white/55';

  const tiles = (
    <>
      <m.button
        type="button"
        onClick={() => inputRef.current?.click()}
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={
          reduceMotion
            ? { duration: 0.01 }
            : { type: 'spring', stiffness: 360, damping: 36, delay: 0.04 }
        }
        whileHover={reduceMotion ? undefined : { y: -2 }}
        whileTap={reduceMotion ? undefined : { scale: 0.985 }}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        className={`group relative flex flex-1 items-center gap-3.5 overflow-hidden rounded-2xl border border-dashed px-4 py-4 text-left transition-colors sm:flex-col sm:items-center sm:gap-3 sm:py-7 sm:text-center ${uploadTileClass}`}
      >
        <m.span
          animate={over && !reduceMotion ? { scale: 1.06, rotate: -3 } : { scale: 1, rotate: 0 }}
          transition={
            reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 400, damping: 28 }
          }
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border transition-colors sm:h-12 sm:w-12 ${uploadIconClass}`}
          aria-hidden
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="9" cy="9" r="2" />
            <path d="m21 15-3.5-3.5a2 2 0 0 0-3 0L6 20" />
          </svg>
        </m.span>
        <span>
          <span className={`block font-display text-base font-semibold ${titleClass}`}>
            Upload images
          </span>
          <span className={`mt-1 block text-[11px] ${subClass}`}>
            Gallery, screenshots, downloads
          </span>
        </span>
        <AnimatePresence>
          {over && (
            <m.span
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0.01 : 0.15 }}
              className={`hidden text-[10px] font-semibold uppercase tracking-[0.14em] sm:inline-block ${releaseClass}`}
            >
              release to add
            </m.span>
          )}
        </AnimatePresence>
      </m.button>
      <m.button
        type="button"
        data-scan-open
        onClick={onScan}
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={
          reduceMotion
            ? { duration: 0.01 }
            : { type: 'spring', stiffness: 360, damping: 36, delay: 0.08 }
        }
        whileHover={reduceMotion ? undefined : { y: -2 }}
        whileTap={reduceMotion ? undefined : { scale: 0.985 }}
        className={`group relative flex flex-1 items-center gap-3.5 overflow-hidden rounded-2xl border border-dashed px-4 py-4 text-left transition-colors sm:flex-col sm:items-center sm:gap-3 sm:py-7 sm:text-center ${scanTileClass}`}
      >
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border transition-colors sm:h-12 sm:w-12 ${scanIconClass}`}
          aria-hidden
        >
          <CameraIconLarge />
        </span>
        <span>
          <span className={`block font-display text-base font-semibold ${titleClass}`}>
            Scan document
          </span>
          <span className={`mt-1 block text-[11px] ${scanSubClass}`}>
            Camera capture, auto-cropped
          </span>
        </span>
      </m.button>
    </>
  );

  return (
    <m.div
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 360, damping: 36 }
      }
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(files);
      }}
      className={`${panelClass} p-4 sm:p-5`}
    >
      {/* subtle grid */}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 ${isPaper ? 'opacity-[0.05]' : isInk ? 'opacity-[0.07]' : 'opacity-[0.06]'}`}
        style={{
          backgroundImage: isOg
            ? 'radial-gradient(circle at 1px 1px, var(--color-brass-500) 1px, transparent 0)'
            : 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.55) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      />
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          void onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <div className="relative mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className={`font-display text-lg font-semibold tracking-tight ${titleClass}`}>
            Add pages
          </h2>
          <p className={`mt-0.5 text-[11px] ${subClass}`}>
            Each image becomes one page, in the order you add it.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium ${formatBadgeClass}`}
        >
          JPEG · PNG
        </span>
      </div>
      <div className="relative flex flex-col gap-3 sm:flex-row">{tiles}</div>
      <div className="relative mt-3 space-y-0.5 text-center">
        <p className={`text-[11px] ${subClass}`}>Files stay on your device.</p>
        {/* AGENT11 copy (literal, short): bulk-import pacing hint. */}
        <p className={`text-[11px] ${subClass}`}>
          Photos decode one at a time, so large batches take a moment.
        </p>
      </div>
    </m.div>
  );
}

function CameraIconLarge() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}
