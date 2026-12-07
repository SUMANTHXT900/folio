import { useEffect, useState, useMemo, memo, useCallback, useRef } from 'react';
import { Reorder, m, useDragControls, useReducedMotion, type DragControls } from 'framer-motion';
import {
  ToolHeading,
  DropZone,
  FileChip,
  Button,
  Spinner,
  StageLine,
  Progress,
  ErrorBlock,
  IntakeAlert,
  PreviewDialog,
  continueStaggerDelay,
} from '../components/ui';
import ContinueCard from '../components/ContinueCard';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { usePageThumbs } from '../hooks/usePageThumbs';
import { useVisibleThumbs } from '../hooks/useVisibleThumbs';
import { runStudioOperation, type StudioOutput, type StudioJob } from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';
import { useTheme } from '../theme';

const PAGE_LIMIT = 24;

/** Critically-damped entrance: settles exactly, never bounces (360 / 36). */
const ENTER_SPRING = { type: 'spring', stiffness: 360, damping: 36 } as const;
const LAYOUT_SPRING = { type: 'spring', stiffness: 460, damping: 40 } as const;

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
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const handleClass = isPaper
    ? 'text-ink-400 hover:bg-paper-200 hover:text-brass-600'
    : isInk
      ? 'text-ink-300 hover:bg-ink-700 hover:text-brass-300'
      : 'text-white/55 hover:bg-white/10 hover:text-cyan-200';
  const posClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/50';
  const thumbImgClass = isPaper
    ? 'border-paper-300 bg-white shadow-sm'
    : isInk
      ? 'border-ink-700 bg-white shadow-sm'
      : 'border-white/15 bg-white/[0.06] shadow-[0_2px_10px_rgba(0,0,0,0.4)]';
  const thumbPulseClass = isPaper
    ? 'border-paper-300 bg-paper-200'
    : isInk
      ? 'border-ink-600 bg-ink-700'
      : 'border-white/10 bg-white/[0.07]';
  const pageTextClass = isPaper
    ? 'text-ink-900 group-hover/preview:text-ink-950'
    : isInk
      ? 'text-paper-100 group-hover/preview:text-paper-50'
      : 'text-white/80 group-hover/preview:text-white';
  const nudgeBtnClass = isPaper
    ? 'text-ink-500 hover:bg-paper-200 hover:text-brass-600 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-500'
    : isInk
      ? 'text-ink-300 hover:bg-ink-700 hover:text-brass-300 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-300'
      : 'text-white/55 hover:bg-white/10 hover:text-cyan-200 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-white/55';

  return (
    <div className="flex min-h-[68px] items-center gap-2 px-2 py-2 sm:gap-3 sm:px-2.5">
      {/* Drag handle — the ONLY touch point that starts a drag. The rest of the
          row keeps the page's vertical scroll (see DragRow's pan-y).
          Keyboard: a real button (Tab-reachable) — arrows nudge one step,
          Enter/Space moves later. Pointer drag is unchanged. */}
      <m.button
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
        whileHover={reduceMotion ? undefined : { scale: 1.05 }}
        whileTap={reduceMotion ? undefined : { scale: 0.94 }}
        transition={
          reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 420, damping: 28 }
        }
        className={`flex w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 cursor-grab touch-none items-center justify-center rounded-xl transition-colors active:cursor-grabbing ${handleClass}`}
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
      </m.button>
      <span className={`w-5 shrink-0 text-center font-mono text-[11px] tabular-nums ${posClass}`}>
        {pos + 1}
      </span>
      <button
        onClick={() => onPreview(pos)}
        className="group/preview flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left sm:gap-3"
      >
        {thumb ? (
          <img
            src={thumb}
            alt={`Page ${pageIdx + 1}`}
            loading="lazy"
            decoding="async"
            className={`h-12 w-9 shrink-0 rounded-md border object-cover transition-transform duration-150 ease-out motion-safe:group-hover/preview:scale-[1.03] motion-reduce:transition-none sm:h-16 sm:w-11 ${thumbImgClass}`}
          />
        ) : (
          <div
            className={`h-12 w-9 shrink-0 animate-pulse rounded-md border sm:h-16 sm:w-11 ${thumbPulseClass}`}
          />
        )}
        <span className={`min-w-0 truncate text-sm transition-colors ${pageTextClass}`}>
          Page {pageIdx + 1}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        <m.button
          onClick={() => onMove(pos, -1)}
          disabled={isFirst}
          whileHover={reduceMotion || isFirst ? undefined : { y: -1 }}
          whileTap={reduceMotion || isFirst ? undefined : { scale: 0.96 }}
          transition={
            reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 400, damping: 28 }
          }
          className={`px-3 py-1 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors ${nudgeBtnClass}`}
          aria-label="Move up"
          title={`Move Page ${pageIdx + 1} earlier`}
        >
          <Chevron up />
        </m.button>
        <m.button
          onClick={() => onMove(pos, 1)}
          disabled={isLast}
          whileHover={reduceMotion || isLast ? undefined : { y: 1 }}
          whileTap={reduceMotion || isLast ? undefined : { scale: 0.96 }}
          transition={
            reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 400, damping: 28 }
          }
          className={`px-3 py-1 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors ${nudgeBtnClass}`}
          aria-label="Move down"
          title={`Move Page ${pageIdx + 1} later`}
        >
          <Chevron up={false} />
        </m.button>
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
  largeDoc,
  onDragStart,
  onDragEnd,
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
  largeDoc: boolean;
  onDragStart: (pageIdx: number) => void;
  onDragEnd: (pageIdx: number) => void;
}) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const controls = useDragControls();
  const draggingRef = useRef(false);
  const animateEnter = !reduceMotion && pos < PAGE_LIMIT;

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        onDragEnd(pageIdx);
      }
    };
  }, [pageIdx, onDragEnd]);
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const rowSurfaceClass = isPaper
    ? 'list-none rounded-2xl border border-paper-300 bg-paper-50 hover:border-brass-400/50 hover:bg-paper-50 focus-within:border-brass-400/50 shadow-sm'
    : isInk
      ? 'list-none rounded-2xl border border-ink-700 bg-ink-800/70 hover:border-brass-400/50 hover:bg-ink-800 focus-within:border-brass-400/50'
      : 'list-none rounded-2xl border border-white/10 bg-white/[0.045] hover:border-cyan-300/40 hover:bg-white/[0.07] focus-within:border-cyan-300/40';
  const dragStyle = isPaper
    ? {
        y: 0,
        scale: 1.015,
        borderColor: 'rgba(217, 144, 45, 0.6)',
        backgroundColor: '#fdfbf7',
        boxShadow: '0 16px 32px -12px rgba(23, 19, 14, 0.2)',
      }
    : isInk
      ? {
          y: 0,
          scale: 1.015,
          borderColor: 'rgba(238, 193, 118, 0.55)',
          backgroundColor: '#2a2319',
          boxShadow: '0 20px 40px -16px rgba(0, 0, 0, 0.75)',
        }
      : {
          y: 0,
          scale: 1.015,
          borderColor: 'rgba(103, 232, 249, 0.55)',
          backgroundColor: 'rgba(255, 255, 255, 0.1)',
          boxShadow: '0 20px 40px -16px rgba(0, 0, 0, 0.85)',
        };

  return (
    <Reorder.Item
      value={pageIdx}
      data-thumb-page={pageIdx + 1}
      dragListener={false}
      dragControls={controls}
      dragElastic={reduceMotion ? 0 : 0.05}
      className={
        rowSurfaceClass +
        (largeDoc ? ' [content-visibility:auto] [contain-intrinsic-size:auto_76px]' : '')
      }
      style={{ touchAction: 'pan-y' }}
      initial={animateEnter ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: dimmed ? 0.52 : 1, y: 0 }}
      transition={
        animateEnter
          ? {
              ...ENTER_SPRING,
              delay: continueStaggerDelay(pos),
              opacity: { duration: 0.15 },
              layout: LAYOUT_SPRING,
            }
          : {
              opacity: { duration: reduceMotion ? 0.01 : 0.15 },
              layout: reduceMotion ? { duration: 0.01 } : LAYOUT_SPRING,
            }
      }
      // Snap-back after a drop keeps a little weight without oscillating.
      dragTransition={{ bounceStiffness: 520, bounceDamping: 42 }}
      // Lifted tile: springy scale, deep shadow, accent edge — the drag reads as
      // picking the page up, not as a cursor-follow rectangle.
      whileDrag={reduceMotion ? undefined : dragStyle}
      onDragStart={() => {
        draggingRef.current = true;
        onDragStart(pageIdx);
      }}
      onDragEnd={() => {
        draggingRef.current = false;
        onDragEnd(pageIdx);
      }}
      onPointerCancel={() => {
        if (draggingRef.current) {
          draggingRef.current = false;
          onDragEnd(pageIdx);
        }
      }}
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
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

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
  const handleDragStart = useCallback((pageIdx: number) => {
    setDraggingIdx(pageIdx);
  }, []);
  const handleDragEnd = useCallback((pageIdx: number) => {
    setDraggingIdx((curr) => (curr === pageIdx ? null : curr));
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

  useEffect(() => {
    if (busy || !file || result !== null) {
      setDraggingIdx(null);
      return;
    }
    setDraggingIdx((curr) => (curr !== null && visibleOrder.includes(curr) ? curr : null));
  }, [busy, file, result, visibleOrder]);

  useEffect(() => {
    if (draggingIdx === null) return;
    const cancel = () => setDraggingIdx(null);
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, [draggingIdx]);

  const activeDraggingIdx =
    !busy &&
    file !== null &&
    result === null &&
    draggingIdx !== null &&
    visibleOrder.includes(draggingIdx)
      ? draggingIdx
      : null;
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

  const continuedClass = isPaper
    ? 'border-brass-500/25 bg-brass-400/[0.07] text-brass-600'
    : isInk
      ? 'border-brass-400/25 bg-brass-400/[0.07] text-brass-300'
      : 'border-cyan-300/20 bg-cyan-400/[0.07] text-cyan-100/80';
  const panelClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 shadow-soft backdrop-blur'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 shadow-soft backdrop-blur'
      : 'border-white/10 bg-white/[0.05] shadow-[0_8px_32px_rgba(0,0,0,0.36)] backdrop-blur-xl';
  const loadingBoxClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 backdrop-blur'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 backdrop-blur'
      : 'border-white/10 bg-white/[0.05] backdrop-blur-xl';
  const mutedClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const mutedAltClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const countPillClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300'
      : 'border-white/10 bg-white/[0.06] text-white/65';
  const showMoreClass = isPaper
    ? 'border-paper-300 bg-paper-50/60 text-ink-500 hover:border-brass-400 hover:text-brass-600'
    : isInk
      ? 'border-ink-700 bg-ink-900/50 text-ink-300 hover:border-brass-400 hover:text-brass-300'
      : 'border-white/15 bg-white/[0.03] text-white/55 hover:border-cyan-300/40 hover:text-cyan-200';
  const showLessClass = isPaper
    ? 'text-ink-500 hover:text-ink-900'
    : isInk
      ? 'text-ink-300 hover:text-paper-100'
      : 'text-white/55 hover:text-white';
  const openingClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 text-ink-300'
      : 'border-white/10 bg-white/[0.05] text-white/60';
  const previewBorderClass = isPaper
    ? 'border-paper-300'
    : isInk
      ? 'border-ink-700'
      : 'border-white/10';
  const previewPulseClass = isPaper ? 'bg-paper-200' : isInk ? 'bg-ink-700' : 'bg-white/[0.08]';
  const previewCaptionClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65';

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
            <p className={`rounded-xl border px-4 py-2.5 text-xs ${continuedClass}`}>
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
            <div className={`rounded-2xl border px-4 py-3 ${loadingBoxClass}`}>
              <Spinner label="Rendering page previews…" />
              {progress && progress.total > 0 && progress.done < progress.total && (
                <div className="mx-auto w-full max-w-xs pb-3">
                  <Progress
                    value={(progress.done / progress.total) * 100}
                    label={`${progress.done} of ${progress.total} pages`}
                  />
                </div>
              )}
            </div>
          )}

          {!loading && order.length > 0 && (
            <div className={`rounded-3xl border p-2 sm:p-3 ${panelClass}`}>
              <div className="mb-2 flex items-center justify-between gap-3 px-1.5 pb-1 sm:px-2">
                <p className={`text-[13px] ${mutedClass}`}>Drag the handle · arrows nudge</p>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-1 font-mono text-[11px] tabular-nums ${countPillClass}`}
                >
                  {order.length} pages
                </span>
              </div>
              <div ref={visibleThumbsRef}>
                <Reorder.Group
                  axis="y"
                  values={order}
                  onReorder={(next) => {
                    setOrder(next);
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
                      dimmed={activeDraggingIdx !== null && activeDraggingIdx !== pageIdx}
                      largeDoc={order.length > 30}
                      onDragStart={handleDragStart}
                      onDragEnd={handleDragEnd}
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
                  className={`mt-3 w-full min-h-[44px] rounded-xl border border-dashed py-3 text-sm transition-colors ${showMoreClass}`}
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
                  className={`mt-3 min-h-[44px] px-3 inline-flex items-center rounded-lg text-xs transition-colors ${showLessClass}`}
                >
                  Show less
                </button>
              )}
            </div>
          )}

          {!result && order.length > 0 && (
            <div className="flex items-center gap-3">
              <Button onClick={handleRearrange} disabled={busy || isIdentity} className="w-full">
                {busy ? 'Saving…' : 'Save rearranged PDF'}
              </Button>
              {busy && (
                <Button variant="ghost" onClick={onCancel}>
                  Cancel
                </Button>
              )}
            </div>
          )}
          {!result && !busy && isIdentity && (
            <p className={`text-xs ${mutedAltClass}`}>
              Pages are in their original order — drag the handle or use the arrows to reorder
              before saving.
            </p>
          )}
          {busy && fraction !== null && (
            <div className="w-full max-w-xs">
              <Progress value={fraction * 100} label={stage ?? 'Working…'} />
            </div>
          )}
          {busy && fraction === null && stage !== null && <StageLine stage={stage} />}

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
        <p role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm ${openingClass}`}>
          Opening PDF…
        </p>
      )}
      {filesError && <IntakeAlert message={filesError} className="mt-4" />}
      {opError !== null && <ErrorBlock error={opError} />}

      {viewer !== null && (
        <PreviewDialog
          title={`Page ${order[viewer] + 1}`}
          ariaLabel={`Preview Page ${order[viewer] + 1}`}
          onClose={() => setViewer(null)}
        >
          <div className="overflow-y-auto">
            {(() => {
              const pageNum = order[viewer] + 1;
              const hi = hiRes[pageNum];
              const fallback = thumbs[order[viewer]];
              return hi ? (
                <img
                  src={hi}
                  alt={`Page ${pageNum} (full resolution)`}
                  className={`w-full rounded-2xl border bg-white object-contain max-h-[78dvh] shadow-2xl ${previewBorderClass}`}
                />
              ) : (
                <>
                  {fallback && (
                    <img
                      src={fallback}
                      alt={`Page ${pageNum}`}
                      className={`w-full rounded-2xl border bg-white object-contain max-h-[78dvh] opacity-80 shadow-2xl ${previewBorderClass}`}
                    />
                  )}
                  {!fallback && (
                    <div className={`h-64 animate-pulse rounded-2xl ${previewPulseClass}`} />
                  )}
                  <p className={`mt-2 text-center text-xs ${previewCaptionClass}`}>
                    Rendering full-resolution view…
                  </p>
                </>
              );
            })()}
          </div>
        </PreviewDialog>
      )}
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
