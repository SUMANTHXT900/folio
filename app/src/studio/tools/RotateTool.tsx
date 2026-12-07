import { useEffect, useState, useMemo, memo, useCallback, useRef, type ReactNode } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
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
  continueStaggerDelay,
} from '../components/ui';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { usePageThumbs } from '../hooks/usePageThumbs';
import { useVisibleThumbs } from '../hooks/useVisibleThumbs';
import ContinueCard from '../components/ContinueCard';
import {
  releaseStagedBytes,
  runStudioOperation,
  stageStudioBytes,
  type StudioOutput,
  type StudioJob,
} from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';
import { useTheme } from '../theme';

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
    <path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.75 1 6.4 2.6L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);

const PAGE_LIMIT = 24;

/** Critically-damped entrance (360 / 36) — the grid settles, it never bounces. */
const ENTER_SPRING = { type: 'spring', stiffness: 360, damping: 36 } as const;
/** Quarter-turn spring: crisp and critically damped so document text settles without wobble. */
const TURN_SPRING = { type: 'spring', stiffness: 360, damping: 34 } as const;

/** Advances cumulative visual quarter-turns via shortest path to `nextModTurns` (0..3). */
export function stepVisualTurns(prevVisual: number, nextModTurns: number): number {
  const prevMod = ((prevVisual % 4) + 4) % 4;
  const delta = ((nextModTurns - prevMod + 6) % 4) - 2;
  return prevVisual + delta;
}

function TurnIcon({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {dir === 'left' ? (
        <>
          <path d="M3 12a9 9 0 1 0 9-9c-2.5 0-4.75 1-6.4 2.6L3 8" />
          <path d="M3 3v5h5" />
        </>
      ) : (
        <>
          <path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.75 1 6.4 2.6L21 8" />
          <path d="M21 3v5h-5" />
        </>
      )}
    </svg>
  );
}

/** Toolbar/action button, 44px target, accent on hover. */
const ActionChip = memo(function ActionChip({
  children,
  onClick,
  disabled,
  accent = false,
  title,
  className = '',
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  accent?: boolean;
  title?: string;
  className?: string;
}) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const toneClass = accent
    ? isPaper
      ? 'border border-brass-500/45 bg-brass-400/15 text-ink-900 hover:border-brass-500/70 hover:bg-brass-400/25'
      : isInk
        ? 'border border-brass-400/45 bg-brass-400/15 text-brass-200 hover:border-brass-400/70 hover:bg-brass-400/25'
        : 'border border-cyan-300/40 bg-cyan-400/15 text-cyan-100 hover:border-cyan-300/60 hover:bg-cyan-400/25'
    : isPaper
      ? 'border border-paper-300 bg-paper-50 text-ink-700 hover:border-brass-400/50 hover:bg-paper-200 hover:text-ink-900'
      : isInk
        ? 'border border-ink-700 bg-ink-800/60 text-paper-100 hover:border-brass-400/50 hover:bg-ink-800 hover:text-paper-50'
        : 'border border-white/10 bg-white/[0.05] text-white/70 hover:border-white/20 hover:bg-white/10 hover:text-white';

  return (
    <m.button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      whileHover={disabled || reduceMotion ? undefined : { y: -1 }}
      whileTap={disabled || reduceMotion ? undefined : { scale: 0.985 }}
      transition={
        reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 400, damping: 28 }
      }
      className={
        'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-35 sm:px-3.5 ' +
        toneClass +
        (className ? ` ${className}` : '')
      }
    >
      {children}
    </m.button>
  );
});

const RotateTile = memo(function RotateTile({
  src,
  idx,
  angle,
  visualAngle,
  disabled,
  onSpin,
}: {
  src: string;
  idx: number;
  angle: number;
  visualAngle: number;
  disabled: boolean;
  onSpin: (idx: number, dir: 1 | -1) => void;
}) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const cardClass = isPaper
    ? 'border-paper-300 bg-paper-50 hover:border-brass-400/50 hover:bg-paper-50 shadow-soft'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 hover:border-brass-400/50 hover:bg-ink-800'
      : 'border-white/10 bg-white/[0.05] hover:border-cyan-300/40 hover:bg-white/[0.08]';
  const frameClass = isPaper
    ? 'border-paper-300 bg-white'
    : isInk
      ? 'border-ink-700 bg-ink-900'
      : 'border-white/10 bg-white/[0.03]';
  const loadingClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const angleBadgeClass = isPaper
    ? 'border-brass-500/40 bg-ink-900/90 text-brass-200'
    : isInk
      ? 'border-brass-400/40 bg-ink-950/90 text-brass-200'
      : 'border-cyan-300/40 bg-zinc-950/85 text-cyan-100';
  const spinBtnClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-600 hover:border-brass-400/50 hover:bg-paper-200 hover:text-brass-600'
    : isInk
      ? 'border-ink-700 bg-ink-900/60 text-ink-300 hover:border-brass-400/50 hover:bg-ink-700 hover:text-brass-300'
      : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-cyan-300/40 hover:bg-white/10 hover:text-cyan-200';
  const pageNumClass =
    angle !== 0
      ? isPaper
        ? 'font-semibold text-brass-600'
        : isInk
          ? 'font-semibold text-brass-300'
          : 'text-cyan-200'
      : isPaper
        ? 'text-ink-500'
        : isInk
          ? 'text-ink-300'
          : 'text-white/55';

  // Letterboxed preview: the frame stays axis-aligned and swaps aspect for
  // quarter-turns (3:4 <-> 4:3) while the image rotates inside with
  // object-contain — a 90° preview letterboxes instead of clipping or
  // overlapping its neighbours. The group label carries the page index so
  // the generic Rotate buttons below read in context.
  const sideways = (((angle / 90) % 2) + 2) % 2 === 1;
  return (
    <div
      role="group"
      aria-label={`Page ${idx + 1}${angle !== 0 ? `, rotated ${angle} degrees clockwise` : ''}`}
      className={`flex h-full flex-col justify-between gap-2 rounded-2xl border p-2 transition-colors sm:p-2.5 ${cardClass}`}
    >
      <div className="flex flex-1 items-center justify-center">
        <div
          className={`relative flex w-full items-center justify-center overflow-hidden rounded-xl border ${frameClass} ${
            sideways ? 'aspect-[4/3]' : 'aspect-[3/4]'
          }`}
        >
          {src ? (
            <m.img
              src={src}
              alt={`Page ${idx + 1}`}
              loading="lazy"
              decoding="async"
              initial={false}
              animate={{ rotate: reduceMotion ? angle : visualAngle }}
              transition={reduceMotion ? { duration: 0.01 } : TURN_SPRING}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span
              className={`absolute inset-0 flex items-center justify-center text-xs animate-pulse ${loadingClass}`}
            >
              …
            </span>
          )}
          <AnimatePresence>
            {angle !== 0 && (
              <m.span
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                transition={
                  reduceMotion
                    ? { duration: 0.01 }
                    : { type: 'spring', stiffness: 420, damping: 32 }
                }
                className={`absolute right-1.5 top-1.5 rounded-full border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${angleBadgeClass}`}
              >
                {angle}°
              </m.span>
            )}
          </AnimatePresence>
        </div>
      </div>
      <div className="flex items-center justify-between gap-1">
        <m.button
          onClick={() => onSpin(idx, -1)}
          disabled={disabled}
          whileHover={disabled || reduceMotion ? undefined : { scale: 1.05, rotate: -8 }}
          whileTap={disabled || reduceMotion ? undefined : { scale: 0.92, rotate: -20 }}
          transition={
            reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 420, damping: 28 }
          }
          className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-full border flex items-center justify-center transition-colors disabled:pointer-events-none disabled:opacity-30 ${spinBtnClass}`}
          aria-label={`Rotate left (page ${idx + 1})`}
        >
          <TurnIcon dir="left" />
        </m.button>
        <span className={`w-6 text-center font-mono text-xs tabular-nums ${pageNumClass}`}>
          {idx + 1}
        </span>
        <m.button
          onClick={() => onSpin(idx, 1)}
          disabled={disabled}
          whileHover={disabled || reduceMotion ? undefined : { scale: 1.05, rotate: 8 }}
          whileTap={disabled || reduceMotion ? undefined : { scale: 0.92, rotate: 20 }}
          transition={
            reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 420, damping: 28 }
          }
          className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-full border flex items-center justify-center transition-colors disabled:pointer-events-none disabled:opacity-30 ${spinBtnClass}`}
          aria-label={`Rotate right (page ${idx + 1})`}
        >
          <TurnIcon dir="right" />
        </m.button>
      </div>
    </div>
  );
});

export default function RotateTool() {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const { files, addFiles, remove, setFiles, opening, error: filesError } = usePdfFiles();
  const file = files[0] ?? null;
  const { thumbs, load, fillAll, loading, progress, requestPages } = usePageThumbs();
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom } = usePendingTransfer(setFiles, 'single');

  useEffect(() => {
    // File-swap discipline (Split/Rearrange/Metadata parity): a new input
    // drops the previous rotation state, completion, and error.
    setRot({});
    setVisualRot({});
    setAllRot(0);
    setDone(null);
    setError(null);
    setShowAll(false);
    if (!file) return;
    let cancelled = false;
    (async () => {
      try {
        await load(file.id, file.pageCount, PAGE_LIMIT);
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

  const [rot, setRot] = useState<Record<number, number>>({});
  const [visualRot, setVisualRot] = useState<Record<number, number>>({});
  const [allRot, setAllRot] = useState(0);
  // No-op honesty: a zero-rotation "run" must not celebrate Done — the
  // download stays disabled with the reason inline until something is
  // actually rotated.
  const hasRotation = allRot !== 0 || Object.values(rot).some((t) => ((t % 4) + 4) % 4 !== 0);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState<{
    outputs: StudioOutput[];
    sourceName: string;
    /** Engine `StudioResult.durationMs` (summed across chained runs) — display-only (D4). */
    durationMs: number;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showAll, setShowAll] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const jobRef = useRef<StudioJob | null>(null);

  const visibleIndices = useMemo(() => {
    const n = thumbs.length;
    if (n <= 30 || showAll) return Array.from({ length: n }, (_, i) => i);
    return Array.from({ length: PAGE_LIMIT }, (_, i) => i);
  }, [thumbs.length, showAll]);
  const hiddenCount = thumbs.length - visibleIndices.length;
  const visibleThumbsRef = useVisibleThumbs(thumbs, loading, requestPages, showAll);

  const spinOne = useCallback((pageIndex: number, delta: number) => {
    setRot((r) => ({ ...r, [pageIndex]: ((((r[pageIndex] || 0) + delta) % 4) + 4) % 4 }));
    setVisualRot((v) => ({ ...v, [pageIndex]: (v[pageIndex] ?? 0) + delta }));
  }, []);

  const spinAll = useCallback((delta: number) => {
    setAllRot((a) => (((a + delta) % 4) + 4) % 4);
  }, []);

  const applyAll = useCallback(() => {
    setRot((r) => {
      const next = { ...r };
      thumbs.forEach((_, idx) => {
        next[idx] = ((((next[idx] || 0) + allRot) % 4) + 4) % 4;
      });
      return next;
    });
    setVisualRot((v) => {
      const next = { ...v };
      thumbs.forEach((_, idx) => {
        const prev = v[idx] ?? 0;
        const targetMod = (((prev + allRot) % 4) + 4) % 4;
        next[idx] = stepVisualTurns(prev, targetMod);
      });
      return next;
    });
    setAllRot(0);
  }, [thumbs, allRot]);

  const resetAll = useCallback(() => {
    setRot({});
    setVisualRot((v) => {
      const next: Record<number, number> = {};
      for (const [k, turns] of Object.entries(v)) {
        next[Number(k)] = stepVisualTurns(turns, 0);
      }
      return next;
    });
    setAllRot(0);
  }, []);

  const onDownload = async () => {
    if (!file) return;
    ranRef.current = true;
    setWorking(true);
    setError(null);
    setDone(null);
    setFraction(null);
    setStage(null);
    let currentTemp: string | null = null;
    let totalDurationMs = 0;
    try {
      // Fold pending global turns into the per-page map (preview parity).
      const final: Record<number, number> = { ...rot };
      if (allRot !== 0) {
        for (let idx = 0; idx < file.pageCount; idx += 1) {
          final[idx] = ((((final[idx] || 0) + allRot) % 4) + 4) % 4;
        }
      }
      // The engine rotates one angle per call: group pages by turns and
      // chain up to three runs over intermediate in-memory documents.
      // Relative quarter-turn normalization lives here: per-page spins
      // fold modulo 4 (`spinOne`/`spinAll`), so only 90/180/270 groups
      // ever reach the engine.
      const groups = [1, 2, 3]
        .map((turns) => ({
          angleDeg: turns * 90,
          pages: Object.entries(final)
            .filter(([, t]) => t === turns)
            .map(([idx]) => Number(idx) + 1),
        }))
        .filter((group) => group.pages.length > 0);
      if (groups.length === 0) {
        // Unreachable via the UI (the download stays disabled until a
        // rotation is selected) — kept as a defensive honest error so a
        // zero-rotation run can never surface a Done card again.
        setError(new Error('No pages rotated yet — spin a page or use All ±90° first.'));
        return;
      }
      let currentId = file.id;
      for (let gi = 0; gi < groups.length; gi += 1) {
        const group = groups[gi];
        const job = runStudioOperation(
          'pdf.rotate',
          [currentId],
          { pages: group.pages, angleDeg: group.angleDeg },
          {
            onProgress: (p) => {
              const base = gi / groups.length;
              const span = 1 / groups.length;
              setFraction(base + (p.fraction ?? 0) * span);
              setStage(
                groups.length > 1
                  ? `Step ${gi + 1} of ${groups.length} (${group.angleDeg}°) — ${p.label}`
                  : p.label,
              );
            },
          },
        );
        jobRef.current = job;
        let out;
        try {
          out = await job.done;
        } catch (e) {
          // Preserve engine code/message/details and cancellation; add only
          // which chained step failed (no temp-document internals).
          const code = (e as { code?: string }).code;
          if (code === 'CANCELLED') throw e;
          const stepNote =
            groups.length > 1 ? ` (step ${gi + 1} of ${groups.length}, ${group.angleDeg}°)` : '';
          const wrapped = new Error(
            `${e instanceof Error ? e.message : 'Rotate failed'}${stepNote}`,
          );
          (wrapped as { code?: string }).code = code ?? 'INTERNAL';
          (wrapped as { details?: string }).details = (e as { details?: string }).details;
          (wrapped as { engineMessage?: string }).engineMessage = (
            e as { engineMessage?: string }
          ).engineMessage;
          throw wrapped;
        }
        const first = out.outputs[0];
        if (first === undefined) throw new Error('Rotate produced no output.');
        totalDurationMs += out.durationMs;
        if (gi < groups.length - 1) {
          // Frontend-only chaining: stage the intermediate bytes WITHOUT a
          // PDF.js render-load (`openStudioBytes` would parse + count pages
          // we never display). Staged ids transfer zero-copy to the next
          // run and release with no renderer involved — no engine protocol
          // change, just a cheaper temp owner.
          const tempId = stageStudioBytes(`${file.name} (step ${gi + 1})`, first.bytes);
          if (currentTemp !== null) {
            releaseStagedBytes(currentTemp);
          }
          currentTemp = tempId;
          currentId = tempId;
        } else {
          const name = smartOutputName('rotate', [file.name]);
          setDone({
            sourceName: file.name,
            outputs: [{ ...first, name }],
            durationMs: totalDurationMs,
          });
        }
      }
      jobRef.current = null;
    } catch (e) {
      jobRef.current = null;
      const code = (e as { code?: string }).code;
      if (code === 'CANCELLED') {
        setError(cancelledError('rotate'));
      } else {
        setError(e);
      }
    } finally {
      setWorking(false);
      setFraction(null);
      setStage(null);
      if (currentTemp !== null) {
        releaseStagedBytes(currentTemp);
      }
    }
  };

  const onCancel = async () => {
    try {
      await jobRef.current?.cancel();
    } catch {
      // The job settles the UI via onDownload's catch/finally.
    }
  };

  const handleBackToEdit = useCallback(() => {
    setDone(null);
  }, []);

  // Cancel the running job when the user navigates away
  useCancelOnUnmount(jobRef);

  const openingClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 text-ink-300'
      : 'border-white/10 bg-white/[0.05] text-white/60';
  const continuedClass = isPaper
    ? 'border-brass-500/25 bg-brass-400/[0.07] text-brass-600'
    : isInk
      ? 'border-brass-400/25 bg-brass-400/[0.07] text-brass-300'
      : 'border-cyan-300/20 bg-cyan-400/[0.07] text-cyan-100/80';
  const toolbarClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 shadow-soft backdrop-blur'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 shadow-soft backdrop-blur'
      : 'border-white/10 bg-white/[0.05] backdrop-blur-xl';
  const mutedClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const queuedPillClass = isPaper
    ? 'border-brass-500/25 bg-brass-400/[0.1] text-brass-600'
    : isInk
      ? 'border-brass-400/30 bg-brass-400/[0.12] text-brass-300'
      : 'border-cyan-300/25 bg-cyan-400/[0.08] text-cyan-100/85';
  const queuedDotClass = isPaper ? 'bg-brass-500' : isInk ? 'bg-brass-300' : 'bg-cyan-300';
  const showMoreClass = isPaper
    ? 'border-paper-300 bg-paper-50/60 text-ink-500 hover:border-brass-400 hover:text-brass-600'
    : isInk
      ? 'border-ink-700 bg-ink-900/50 text-ink-300 hover:border-brass-400 hover:text-brass-300'
      : 'border-white/15 bg-white/[0.03] text-white/55 hover:border-cyan-300/40 hover:text-cyan-200';
  const textActionClass = isPaper
    ? 'text-ink-500 hover:text-ink-900'
    : isInk
      ? 'text-ink-300 hover:text-paper-100'
      : 'text-white/55 hover:text-white';

  return (
    <div>
      <ToolHeading
        icon={ICON}
        name="Rotate pages"
        desc="Rotate individual pages or the whole document, then download the result."
      />

      {opening && (
        <p role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm ${openingClass}`}>
          Opening PDF…
        </p>
      )}
      {filesError && <IntakeAlert message={filesError} className="mt-4" />}

      {!file ? (
        <DropZone
          accept="application/pdf"
          onFiles={addFiles}
          title="Drop a PDF to rotate"
          cta="Select PDF"
        />
      ) : (
        <>
          {continuedFrom && (
            <p className={`mb-4 rounded-xl border px-4 py-2.5 text-xs ${continuedClass}`}>
              Continued from{' '}
              {continuedFrom.producedBy.charAt(0).toUpperCase() + continuedFrom.producedBy.slice(1)}{' '}
              — {continuedFrom.sourceName} is loaded below by reference (not re-uploaded).
            </p>
          )}
          <div className="mb-3">
            <FileChip
              name={file.name}
              size={file.sizeBytes}
              onRemove={() => {
                if (working) return;
                setRot({});
                setVisualRot({});
                setAllRot(0);
                setDone(null);
                setError(null);
                claimedRef.current = claimedRef.current.filter((d) => d.id !== file.id);
                remove(file.id);
              }}
            />
          </div>
          <div
            className={`mb-4 flex flex-wrap items-center gap-2 rounded-2xl border p-1.5 sm:gap-2.5 sm:p-2 ${toolbarClass}`}
          >
            <span
              className={`hidden shrink-0 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] sm:inline ${mutedClass}`}
            >
              All pages
            </span>
            <div className="flex w-full items-center gap-1.5 sm:ml-auto sm:w-auto sm:gap-2">
              <ActionChip
                onClick={applyAll}
                disabled={working || !allRot}
                accent
                className="flex-1 sm:flex-none"
              >
                Apply all
              </ActionChip>
              <ActionChip
                onClick={() => spinAll(1)}
                disabled={working}
                className="flex-1 sm:flex-none"
              >
                <TurnIcon dir="right" />
                All +90°
              </ActionChip>
              <ActionChip
                onClick={() => spinAll(-1)}
                disabled={working}
                className="flex-1 sm:flex-none"
              >
                <TurnIcon dir="left" />
                All −90°
              </ActionChip>
            </div>
          </div>

          {allRot !== 0 && (
            <m.p
              initial={reduceMotion ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduceMotion ? { duration: 0.01 } : ENTER_SPRING}
              className={`mb-3 inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${queuedPillClass}`}
            >
              <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${queuedDotClass}`} />+
              {allRot * 90}° queued for every page. Apply all to preview it, or download straight
              away.
            </m.p>
          )}

          {loading && <Spinner label="Rendering previews…" />}

          {!loading && thumbs.length > 0 && (
            <>
              <div
                ref={visibleThumbsRef}
                className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4"
              >
                {visibleIndices.map((idx) => {
                  const angle = (rot[idx] || 0) * 90;
                  const visualAngle = (visualRot[idx] ?? 0) * 90;
                  const animateEnter = !reduceMotion && idx < PAGE_LIMIT;
                  return (
                    <m.div
                      key={idx}
                      data-thumb-page={idx + 1}
                      className={
                        thumbs.length > 30
                          ? '[content-visibility:auto] [contain-intrinsic-size:auto_220px]'
                          : undefined
                      }
                      initial={animateEnter ? { opacity: 0, y: 6 } : false}
                      animate={{ opacity: 1, y: 0 }}
                      transition={
                        animateEnter
                          ? { ...ENTER_SPRING, delay: continueStaggerDelay(idx) }
                          : { duration: 0 }
                      }
                    >
                      <RotateTile
                        src={thumbs[idx]}
                        idx={idx}
                        angle={angle}
                        visualAngle={visualAngle}
                        disabled={working}
                        onSpin={spinOne}
                      />
                    </m.div>
                  );
                })}
                {hiddenCount > 0 && (
                  <button
                    onClick={() => {
                      setShowAll(true);
                      if (thumbs.length <= 400) void fillAll();
                    }}
                    className={`flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed text-sm transition-colors ${showMoreClass}`}
                  >
                    <span className="font-display text-lg">+{hiddenCount}</span>
                    <span className="text-xs">
                      {thumbs.length > 400
                        ? 'Show all'
                        : progress && progress.done < progress.total
                          ? `Load more (${progress.done}/${progress.total})`
                          : thumbs.filter(Boolean).length < thumbs.length
                            ? 'Load more'
                            : 'Show all'}
                    </span>
                  </button>
                )}
              </div>
              {thumbs.length > 30 && !showAll && (
                <p className={`mt-3 text-xs ${mutedClass}`}>
                  Showing {PAGE_LIMIT} of {thumbs.length} pages — click “Show all” for the rest.
                </p>
              )}
              {showAll && thumbs.length > 30 && (
                <button
                  onClick={() => setShowAll(false)}
                  className={`mt-3 min-h-[44px] px-3 inline-flex items-center rounded-lg text-xs transition-colors ${textActionClass}`}
                >
                  Show less
                </button>
              )}
            </>
          )}

          <div className="mt-8 flex items-center gap-3">
            <Button onClick={onDownload} disabled={working || thumbs.length === 0 || !hasRotation}>
              {working ? 'Rotating…' : 'Download rotated PDF'}
            </Button>
            {working ? (
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : (
              <button
                onClick={resetAll}
                className={`ml-1 min-h-[44px] px-2 inline-flex items-center rounded-lg text-sm transition-colors ${textActionClass}`}
              >
                Reset
              </button>
            )}
          </div>
          {!working && !hasRotation && thumbs.length > 0 && (
            <p className={`mt-2 text-xs ${mutedClass}`}>
              No rotation selected — spin a page or use All ±90° to enable the download.
            </p>
          )}
          {/* Single busy pattern: determinate Progress when a fraction is
              known, otherwise the staged StageLine — never both. */}
          {working &&
            (fraction !== null ? (
              <div className="mt-3 w-full max-w-xs">
                <Progress value={fraction * 100} label={stage ?? 'Rotating…'} />
              </div>
            ) : (
              <StageLine stage={stage ?? 'Rotating…'} />
            ))}
          {done && (
            <div className="mt-6">
              <ContinueCard
                outputs={done.outputs}
                sourceName={done.sourceName}
                producedBy="rotate"
                onBackToEdit={handleBackToEdit}
                durationMs={done.durationMs}
              />
            </div>
          )}
          {error !== null && <ErrorBlock error={error} />}
        </>
      )}
    </div>
  );
}
