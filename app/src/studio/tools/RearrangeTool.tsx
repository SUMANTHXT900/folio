import { useEffect, useState, useMemo, memo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Reorder, motion, useDragControls, type DragControls } from 'framer-motion';
import {
  ToolHeading,
  DropZone,
  FileChip,
  Button,
  Spinner,
  Progress,
  ErrorBlock,
} from '../components/ui';
import ContinueCard from '../components/ContinueCard';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { usePageThumbs } from '../hooks/usePageThumbs';
import { useVisibleThumbs } from '../hooks/useVisibleThumbs';
import { runStudioOperation, type StudioOutput, type StudioJob } from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';

const PAGE_LIMIT = 24;

/** Critically-damped entrance: settles exactly, never bounces (320 / 34). */
const ENTER_SPRING = { type: 'spring', stiffness: 320, damping: 34 } as const;

/** Glass row surface, shared by the static and the dragging state. */
const ROW_SURFACE =
  'group list-none rounded-2xl border border-white/10 bg-white/[0.045] backdrop-blur-xl ' +
  'hover:border-cyan-300/40 hover:bg-white/[0.07] focus-within:border-cyan-300/40';

function Chevron({ up }: { up: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={up ? 'm18 15-6-6-6 6' : 'm6 9 6 6 6-6'} />
    </svg>
  );
}

const RearrangeRow = memo(function RearrangeRow({
  pageIdx,
  pos,
  thumb,
  onMove,
  onPreview,
  isFirst,
  isLast,
  dragControls,
}: {
  pageIdx: number;
  pos: number;
  thumb: string;
  onMove: (pos: number, dir: -1 | 1) => void;
  onPreview: (pos: number) => void;
  isFirst: boolean;
  isLast: boolean;
  dragControls: DragControls;
}) {
  return (
    <div className="flex min-h-[68px] items-center gap-2 px-2 py-2 sm:gap-3 sm:px-2.5">
      {/* Drag handle — the ONLY touch point that starts a drag. The rest of the
          row keeps the page's vertical scroll (see DragRow's pan-y).
          Keyboard: a real button (Tab-reachable) — arrows nudge one step,
          Enter/Space moves later. Pointer drag is unchanged. */}
      <motion.button
        type="button"
        onPointerDown={(e) => dragControls.start(e)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onMove(pos, -1);
          } else if (
            e.key === 'ArrowDown' ||
            e.key === 'ArrowRight' ||
            e.key === 'Enter' ||
            e.key === ' '
          ) {
            e.preventDefault();
            onMove(pos, 1);
          }
        }}
        whileHover={{ scale: 1.06 }}
        whileTap={{ scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 420, damping: 26 }}
        className="flex w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-white/55 hover:bg-white/10 hover:text-cyan-200 active:cursor-grabbing"
        aria-label={`Reorder Page ${pageIdx + 1}: arrow keys move, Enter moves later`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="9" cy="6" r="1.6" />
          <circle cx="15" cy="6" r="1.6" />
          <circle cx="9" cy="12" r="1.6" />
          <circle cx="15" cy="12" r="1.6" />
          <circle cx="9" cy="18" r="1.6" />
          <circle cx="15" cy="18" r="1.6" />
        </svg>
      </motion.button>
      <span className="w-5 shrink-0 text-center font-mono text-[11px] tabular-nums text-white/50">
        {pos + 1}
      </span>
      <button
        onClick={() => onPreview(pos)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left sm:gap-3"
      >
        {thumb ? (
          <img
            src={thumb}
            alt={`Page ${pageIdx + 1}`}
            loading="lazy"
            decoding="async"
            className="h-12 w-9 shrink-0 rounded-md border border-white/15 bg-white/[0.06] object-cover shadow-[0_2px_10px_rgba(0,0,0,0.4)] sm:h-16 sm:w-11"
          />
        ) : (
          <div className="h-12 w-9 shrink-0 animate-pulse rounded-md border border-white/10 bg-white/[0.07] sm:h-16 sm:w-11" />
        )}
        <span className="min-w-0 truncate text-sm text-white/80 transition-colors group-hover:text-white">
          Page {pageIdx + 1}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        <motion.button
          onClick={() => onMove(pos, -1)}
          disabled={isFirst}
          whileHover={isFirst ? undefined : { y: -1 }}
          whileTap={isFirst ? undefined : { scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 400, damping: 28 }}
          className="px-3 py-1 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/55 hover:bg-white/10 hover:text-cyan-200 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-white/55"
          aria-label="Move up"
          title={`Move Page ${pageIdx + 1} earlier`}
        >
          <Chevron up />
        </motion.button>
        <motion.button
          onClick={() => onMove(pos, 1)}
          disabled={isLast}
          whileHover={isLast ? undefined : { y: 1 }}
          whileTap={isLast ? undefined : { scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 400, damping: 28 }}
          className="px-3 py-1 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/55 hover:bg-white/10 hover:text-cyan-200 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-white/55"
          aria-label="Move down"
          title={`Move Page ${pageIdx + 1} later`}
        >
          <Chevron up={false} />
        </motion.button>
      </div>
    </div>
  );
});

/* One reorderable row: drag starts ONLY from the handle (dragListener={false}).
   The item keeps `touch-action: pan-y` so vertical page scroll works on touch.
   Memoized: stable per-row props (primitives + stable callbacks) keep drags
   from re-rendering every row. */
const DragRow = memo(function DragRow({
  pageIdx,
  pos,
  thumb,
  onMove,
  onPreview,
  isFirst,
  isLast,
  dimmed,
  onDragState,
}: {
  pageIdx: number;
  pos: number;
  thumb: string;
  onMove: (pos: number, dir: -1 | 1) => void;
  onPreview: (pos: number) => void;
  isFirst: boolean;
  isLast: boolean;
  /** True while a *different* row is being dragged — the list recedes. */
  dimmed: boolean;
  onDragState: (pageIdx: number | null) => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={pageIdx}
      data-thumb-page={pageIdx + 1}
      dragListener={false}
      dragControls={controls}
      dragElastic={0.06}
      className={ROW_SURFACE}
      style={{ touchAction: 'pan-y' }}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: dimmed ? 0.5 : 1, y: 0 }}
      transition={{ ...ENTER_SPRING, opacity: { duration: 0.16 } }}
      // Snap-back after a drop keeps a little weight without oscillating.
      dragTransition={{ bounceStiffness: 520, bounceDamping: 40 }}
      whileHover={{ y: -2 }}
      // Lifted tile: springy scale, deep shadow, cyan edge — the drag reads as
      // picking the page up, not as a cursor-follow rectangle.
      whileDrag={{
        y: 0,
        scale: 1.02,
        borderColor: 'rgba(103, 232, 249, 0.55)',
        backgroundColor: 'rgba(255, 255, 255, 0.1)',
        boxShadow: '0 22px 44px -18px rgba(0, 0, 0, 0.85)',
      }}
      onDragStart={() => onDragState(pageIdx)}
      onDragEnd={() => onDragState(null)}
    >
      <RearrangeRow
        pageIdx={pageIdx}
        pos={pos}
        thumb={thumb}
        onMove={onMove}
        onPreview={onPreview}
        isFirst={isFirst}
        isLast={isLast}
        dragControls={controls}
      />
    </Reorder.Item>
  );
});

export default function RearrangeTool() {
  const {
    files,
    setFiles,
    addFiles,
    remove,
    error: filesError,
    busy,
    opening,
    setBusy,
    setError,
  } = usePdfFiles();
  const file = files[0] ?? null;
  const { thumbs, load, fillAll, loading, progress, renderPreview, requestPages } = usePageThumbs();
  const [order, setOrder] = useState<number[]>([]);
  const [result, setResult] = useState<{
    outputs: StudioOutput[];
    sourceName: string;
    /** Engine `StudioResult.durationMs` — display-only (D4), owned by the card's summary line. */
    durationMs: number;
  } | null>(null);
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom } = usePendingTransfer(setFiles, 'single');
  const [opError, setOpError] = useState<unknown>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  // Preview-dialog focus discipline (AUD-6): the Close button takes focus
  // on open, Escape closes, and focus returns to the opener on close.
  const viewerCloseRef = useRef<HTMLButtonElement>(null);
  const viewerPrevFocusRef = useRef<Element | null>(null);
  const isViewerOpen = viewer !== null;
  useEffect(() => {
    if (!isViewerOpen) return;
    viewerPrevFocusRef.current = document.activeElement;
    viewerCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewer(null);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const prev = viewerPrevFocusRef.current as HTMLElement | null;
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [isViewerOpen]);
  const [hiRes, setHiRes] = useState<Record<number, string>>({});
  const [fraction, setFraction] = useState<number | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const jobRef = useRef<StudioJob | null>(null);
  useCancelOnUnmount(jobRef);

  // render the inspected page at full res (cached per page, revoked on file change/unmount).
  // `order`/`hiRes` ride refs so rapid reorders while the viewer is open
  // never restart the in-flight preview render.
  const orderRef = useRef(order);
  orderRef.current = order;
  const hiResRef = useRef(hiRes);
  hiResRef.current = hiRes;
  useEffect(() => {
    if (viewer === null || !file) return;
    const pageIdx = orderRef.current[viewer];
    if (pageIdx === undefined) return;
    const pageNum = pageIdx + 1;
    if (hiResRef.current[pageNum]) return;
    const job = renderPreview(file.id, pageNum);
    let alive = true;
    (async () => {
      try {
        const url = await job.done;
        if (alive) setHiRes((prev) => ({ ...prev, [pageNum]: url }));
      } catch {
        /* keep thumb fallback */
      }
    })();
    return () => {
      alive = false;
      job.cancel();
    };
  }, [viewer, file, renderPreview]);
  // Full-res preview URLs are service-owned borrows (see `studioPreview`:
  // never revoke the result). Dropping the cache entry is enough — the
  // service purges its keys on close/evict, so no caller-side revoke here.
  const [showAll, setShowAll] = useState(false);
  // Which page is currently lifted. Only the dragged row and the list's
  // shared dim state change; memoized rows keep their props stable.
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const handleDragState = useCallback((pageIdx: number | null) => {
    setDraggingIdx(pageIdx);
  }, []);

  useEffect(() => {
    setResult(null);
    setOpError(null);
    setShowAll(false);
    setHiRes({});
    if (!file) {
      setOrder([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const t = await load(file.id, file.pageCount, PAGE_LIMIT);
        if (!cancelled) setOrder(Array.from({ length: t.length }, (_, i) => i));
      } catch (e) {
        if (!cancelled) {
          const code = e instanceof Error ? (e as { code?: string }).code : undefined;
          setError(
            e instanceof Error
              ? code && code !== 'CANCELLED'
                ? `${e.message} (${code})`
                : e.message
              : 'Could not render page previews.',
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file, load]);
  const visibleOrder = useMemo(() => {
    if (order.length <= 30 || showAll) return order;
    return order.slice(0, PAGE_LIMIT);
  }, [order, showAll]);
  const hiddenCount = order.length - visibleOrder.length;
  const visibleThumbsRef = useVisibleThumbs(thumbs, loading, requestPages, visibleOrder);
  // No-op honesty: an identity order would "succeed" without changing a
  // byte — keep Save disabled with the reason inline instead of
  // celebrating a Done card for doing nothing.
  const isIdentity = order.length > 0 && order.every((v, i) => v === i);

  const handleRearrange = useCallback(async () => {
    if (!file) return;
    ranRef.current = true;
    setBusy(true);
    setError(null);
    setOpError(null);
    setResult(null);
    setFraction(null);
    setStage(null);
    try {
      const job = runStudioOperation(
        'pdf.reorder',
        [file.id],
        { order: order.map((i) => i + 1) },
        {
          onProgress: (p) => {
            setFraction(p.fraction);
            setStage(p.label);
          },
        },
      );
      jobRef.current = job;
      const out = await job.done;
      jobRef.current = null;
      const first = out.outputs[0];
      if (first === undefined) throw new Error('Rearrange produced no output.');
      // Existing naming, unchanged: `<base>-rearranged.pdf`. It doubles as
      // the handoff `sourceName`, and labels the single output so the
      // ContinueCard download branch and the handed-off record name the file
      // exactly as the old DownloadCard did (Images parity).
      const sourceName = smartOutputName('rearrange', [file.name]);
      setResult({
        outputs: [{ ...first, name: sourceName }],
        sourceName,
        durationMs: out.durationMs,
      });
    } catch (e) {
      jobRef.current = null;
      const code = (e as { code?: string }).code;
      if (code === 'CANCELLED') {
        setOpError(cancelledError('rearrange'));
      } else {
        setOpError(e);
      }
    } finally {
      setBusy(false);
      setFraction(null);
      setStage(null);
    }
  }, [file, order, setBusy, setError]);

  const onCancel = async () => {
    try {
      await jobRef.current?.cancel();
    } catch {
      // The job settles the UI via handleRearrange's catch/finally.
    }
  };

  const move = useCallback((idx: number, dir: -1 | 1) => {
    setOrder((prev) => {
      const next = [...prev];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  }, []);

  // Stable per-row preview callback: DragRow stays memoized because it
  // receives this reference (plus primitives), never fresh closures.
  const handlePreview = useCallback((pos: number) => {
    setViewer(pos);
  }, []);

  const handleBackToEdit = useCallback(() => {
    setResult(null);
  }, []);

  return (
    <div className="py-6">
      <ToolHeading
        icon={<RearrangeIcon />}
        name="Rearrange"
        desc="Drag pages into a new order, or nudge them with the arrows. Click a page to preview it."
      />

      {!file && (
        <DropZone
          accept="application/pdf"
          multiple={false}
          onFiles={(f) => addFiles(f)}
          title="Drop a PDF to rearrange"
          cta="Select PDF"
        />
      )}

      {file && (
        <div className="space-y-4 sm:space-y-5">
          {continuedFrom && (
            <p className="rounded-xl border border-cyan-300/20 bg-cyan-400/[0.07] px-4 py-2.5 text-xs text-cyan-100/80">
              Continued from{' '}
              {continuedFrom.producedBy.charAt(0).toUpperCase() + continuedFrom.producedBy.slice(1)}{' '}
              — {continuedFrom.sourceName} is loaded below by reference (not re-uploaded).
            </p>
          )}
          <FileChip
            name={file.name}
            size={file.sizeBytes}
            onRemove={() => {
              claimedRef.current = claimedRef.current.filter((d) => d.id !== file.id);
              remove(file.id);
              setResult(null);
              setOpError(null);
            }}
          />

          {loading && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 backdrop-blur-xl">
              <div className="flex items-center gap-2 text-sm text-white/60">
                <Spinner /> Rendering page previews…
              </div>
              {progress && progress.total > 0 && progress.done < progress.total && (
                <div className="w-full max-w-xs">
                  <Progress
                    value={(progress.done / progress.total) * 100}
                    label={`${progress.done} of ${progress.total} pages`}
                  />
                </div>
              )}
            </div>
          )}

          {!loading && order.length > 0 && (
            <div className="rounded-3xl border border-white/10 bg-white/[0.05] p-2 shadow-[0_8px_32px_rgba(0,0,0,0.36)] backdrop-blur-2xl sm:p-3">
              <div className="mb-2 flex items-center justify-between gap-3 px-1.5 pb-1 sm:px-2">
                <p className="text-[13px] text-white/50">Drag the handle · arrows nudge</p>
                <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 font-mono text-[11px] tabular-nums text-white/50">
                  {order.length} pages
                </span>
              </div>
              <div ref={visibleThumbsRef}>
                <Reorder.Group
                  axis="y"
                  values={order}
                  onReorder={(next) => {
                    setOrder(next);
                    // A drop always clears the lift state, even if a pointer
                    // cancel skipped onDragEnd.
                    setDraggingIdx(null);
                  }}
                  className="space-y-2"
                >
                  {visibleOrder.map((pageIdx, i) => (
                    <DragRow
                      key={pageIdx}
                      pageIdx={pageIdx}
                      pos={i}
                      thumb={thumbs[pageIdx]}
                      onMove={move}
                      onPreview={handlePreview}
                      isFirst={i === 0}
                      isLast={i === order.length - 1}
                      dimmed={draggingIdx !== null && draggingIdx !== pageIdx}
                      onDragState={handleDragState}
                    />
                  ))}
                </Reorder.Group>
              </div>
              {hiddenCount > 0 && (
                <button
                  onClick={() => {
                    setShowAll(true);
                    if (thumbs.length <= 400) void fillAll();
                  }}
                  className="mt-3 w-full min-h-[44px] rounded-xl border border-dashed border-white/15 bg-white/[0.03] py-3 text-sm text-white/55 transition-colors hover:border-cyan-300/40 hover:text-cyan-200"
                >
                  {progress && progress.done < progress.total
                    ? `Load & show ${Math.min(hiddenCount, 48)} more of ${hiddenCount} (${progress.done}/${progress.total} ready)`
                    : thumbs.filter(Boolean).length < order.length
                      ? `Load & show ${Math.min(hiddenCount, 48)} more of ${hiddenCount}`
                      : `Show ${hiddenCount} more pages`}
                </button>
              )}
              {hiddenCount === 0 && order.length > 30 && showAll && (
                <button
                  onClick={() => setShowAll(false)}
                  className="mt-3 min-h-[44px] px-3 inline-flex items-center rounded-lg text-xs text-white/55 transition-colors hover:text-white"
                >
                  Show less
                </button>
              )}
            </div>
          )}

          {!result && order.length > 0 && (
            <div className="flex items-center gap-3">
              <Button onClick={handleRearrange} disabled={busy || isIdentity} className="w-full">
                {busy ? <Spinner /> : 'Save rearranged PDF'}
              </Button>
              {busy && (
                <Button variant="ghost" onClick={onCancel}>
                  Cancel
                </Button>
              )}
            </div>
          )}
          {!result && !busy && isIdentity && (
            <p className="text-xs text-white/55">
              Pages are in their original order — drag the handle or use the arrows to reorder
              before saving.
            </p>
          )}
          {busy && fraction !== null && (
            <div className="w-full max-w-xs">
              <Progress value={fraction * 100} label={stage ?? 'Working…'} />
            </div>
          )}

          {result && (
            <ContinueCard
              outputs={result.outputs}
              sourceName={result.sourceName}
              producedBy="rearrange"
              onBackToEdit={handleBackToEdit}
              durationMs={result.durationMs}
            />
          )}
        </div>
      )}

      {opening && (
        <p
          role="status"
          className="mb-4 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm text-white/60"
        >
          Opening PDF…
        </p>
      )}
      {filesError && (
        <p role="alert" className="mt-4 text-sm text-red-400">
          {filesError}
        </p>
      )}
      {opError !== null && <ErrorBlock error={opError} />}

      <>
        {viewer !== null &&
          // Portaled to document.body: the list panel carries
          // `backdrop-filter` (via backdrop-blur-2xl), which per spec becomes
          // the containing block for in-tree `fixed` descendants — the
          // backdrop then spans the tall panel and the dialog centers
          // off-screen (F-19, cf. PageGrid). The portal escapes every
          // ancestor, so `fixed inset-0` is always the real viewport. `dvh`
          // caps keep the mobile URL bar from cropping.
          // NOTE: no AnimatePresence here — this framer-motion version
          // swallows direct createPortal() children (dialog never mounts).
          // Enter is a short fade+scale via plain motion initial/animate
          // (transform/opacity only); close unmounts instantly.
          createPortal(
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
              onClick={() => setViewer(null)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={ENTER_SPRING}
                className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-y-auto rounded-3xl border border-white/15 bg-white/[0.08] p-3 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)] backdrop-blur-2xl sm:p-4"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={`Preview Page ${order[viewer] + 1}`}
              >
                <div className="mb-2 flex shrink-0 items-center justify-between gap-3 px-1 text-white">
                  <span className="font-display text-lg">Page {order[viewer] + 1}</span>
                  <button
                    ref={viewerCloseRef}
                    onClick={() => setViewer(null)}
                    className="rounded-full border border-white/15 bg-white/10 px-4 min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-sm text-white hover:border-cyan-300/40 hover:bg-white/20"
                  >
                    Close
                  </button>
                </div>
                {(() => {
                  const pageNum = order[viewer] + 1;
                  const hi = hiRes[pageNum];
                  const fallback = thumbs[order[viewer]];
                  return hi ? (
                    <img
                      src={hi}
                      alt={`Page ${pageNum} (full resolution)`}
                      className="w-full rounded-2xl border border-white/10 bg-white object-contain max-h-[78dvh] shadow-2xl"
                    />
                  ) : (
                    <>
                      {fallback && (
                        <img
                          src={fallback}
                          alt={`Page ${pageNum}`}
                          className="w-full rounded-2xl border border-white/10 bg-white object-contain max-h-[78dvh] opacity-80 shadow-2xl"
                        />
                      )}
                      {!fallback && (
                        <div className="h-64 animate-pulse rounded-2xl bg-white/[0.08]" />
                      )}
                      <p className="mt-2 text-center text-xs text-white/50">
                        Rendering full-resolution view…
                      </p>
                    </>
                  );
                })()}
              </motion.div>
            </motion.div>,
            document.body,
          )}
      </>
    </div>
  );
}
function RearrangeIcon() {
  return (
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
      <path d="M3 8l6-5-6 5zm0 0 6 5M21 16l-6 5 6-5zm0 0-6-5" />
    </svg>
  );
}
