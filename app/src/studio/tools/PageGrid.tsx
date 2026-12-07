/**
 * Page Manager list for Images → PDF.
 *
 * Same UI/UX as the Rearrange tool: a vertical row list (position
 * number, thumbnail button, name) with handle-only drag (framer-motion
 * `Reorder`, touch keeps `pan-y` page scroll), guaranteed ↑/↓ move
 * buttons, click-to-preview modal, rotate + remove actions.
 *
 * Full reorder arrives as an id list from `Reorder.Group` and commits
 * through `reorderPages` (pure, tested in `imagePages.test.ts`);
 * per-card move buttons stay the E2E-asserted guaranteed path.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  Reorder,
  m,
  useDragControls,
  useReducedMotion,
  type DragControls,
} from 'framer-motion';
import { PreviewDialog, continueStaggerDelay, formatBytes } from '../components/ui';
import { useTheme } from '../theme';
import type { ImagePage, ImageRotation } from './imagePages';

const PAGE_LIMIT = 24;
const ENTER_SPRING = { type: 'spring', stiffness: 360, damping: 36 } as const;
const TURN_SPRING = { type: 'spring', stiffness: 360, damping: 34 } as const;
const LAYOUT_SPRING = { type: 'spring', stiffness: 460, damping: 40 } as const;

/** Advances visual angle clockwise so 270° → 0° turns +90° instead of rewinding. */
export function nextClockwiseAngle(prevVisual: number, nextModDeg: ImageRotation): number {
  const prevMod = ((prevVisual % 360) + 360) % 360;
  const delta = (((nextModDeg - prevMod) % 360) + 360) % 360;
  return prevVisual + delta;
}

interface PageGridProps {
  pages: ImagePage[];
  onMove: (id: string, dir: -1 | 1) => void;
  onReorder: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onRotate: (id: string) => void;
}

/* Always 44px minimum touch targets across mobile and desktop (WCAG 2.5.5). */
function useControlBtn(): string {
  const { theme } = useTheme();
  const press = 'motion-safe:active:scale-[0.95] motion-reduce:transition-none';
  if (theme === 'og-paper')
    return `flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-ink-500 transition-[color,background-color,opacity,scale] duration-150 ${press} hover:bg-paper-200 hover:text-brass-600 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-ink-500 disabled:active:scale-100`;
  if (theme === 'og-ink')
    return `flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-ink-300 transition-[color,background-color,opacity,scale] duration-150 ${press} hover:bg-ink-800 hover:text-brass-300 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-ink-300 disabled:active:scale-100`;
  return `flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-white/60 transition-[color,background-color,opacity,scale] duration-150 ${press} hover:bg-white/10 hover:text-cyan-200 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-white/60 disabled:active:scale-100`;
}

const GripIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <circle cx="9" cy="6" r="1.6" />
    <circle cx="15" cy="6" r="1.6" />
    <circle cx="9" cy="12" r="1.6" />
    <circle cx="15" cy="12" r="1.6" />
    <circle cx="9" cy="18" r="1.6" />
    <circle cx="15" cy="18" r="1.6" />
  </svg>
);

/**
 * Self-healing preview source for one page.
 *
 * `loading="lazy"` used to gate blob-URL previews — a pointless trade
 * (local URLs, no network) that could leave previews unloaded in some
 * mobile/in-app browsers. Loading is eager now, and if the image still
 * fails to decode (e.g. an Android tab restored from the background
 * whose blob storage was reclaimed), the hook re-materializes the
 * object URL from the page's retained File handle once; a second
 * failure reports `failed` so callers render an explicit placeholder —
 * never a silent blank (real-phone report: "light background, not the image").
 *
 * Rows (`'thumb'`) render the downscaled `thumbUrl` minted at import
 * (cheap decode for long lists) and fall back to the full `previewUrl`
 * before healing from the file; the modal (`'full'`) renders the full
 * `previewUrl` directly. The source re-syncs whenever the page's URLs
 * change (rotation re-import, thumb arrival), so a row never shows a
 * stale object URL.
 */
function usePreviewSrc(
  page: ImagePage,
  which: 'thumb' | 'full',
): {
  src: string;
  failed: boolean;
  onError: () => void;
} {
  const canonical = which === 'thumb' ? page.thumbUrl || page.previewUrl : page.previewUrl;
  const [src, setSrc] = useState(canonical);
  const [failed, setFailed] = useState(canonical === '');
  const [retried, setRetried] = useState(false);
  const recoveredUrlRef = useRef<string | null>(null);

  // Sync when the page's URLs change (thumb minted, preview replaced):
  // rows must not keep rendering a revoked object URL. When healed from
  // file, a later canonical change (rotation re-import, thumb arrival)
  // is adopted — the healed URL is revoked so no blob leaks — and the
  // retry budget resets so the fresh URL gets its own heal chance.
  useEffect(() => {
    const healed = recoveredUrlRef.current;
    if (healed !== null) {
      if (canonical !== '' && canonical !== healed) {
        URL.revokeObjectURL(healed);
        recoveredUrlRef.current = null;
        setRetried(false);
        setSrc(canonical);
        setFailed(false);
      }
      return;
    }
    setSrc(canonical);
    setFailed(canonical === '');
  }, [canonical]);

  useEffect(() => {
    return () => {
      if (recoveredUrlRef.current !== null) {
        URL.revokeObjectURL(recoveredUrlRef.current);
        recoveredUrlRef.current = null;
      }
    };
  }, []);

  const onError = () => {
    // Thumb rows step down to the full preview before healing from file.
    if (which === 'thumb' && page.previewUrl !== '' && src !== page.previewUrl) {
      setSrc(page.previewUrl);
      return;
    }
    if (retried) {
      setFailed(true);
      return;
    }
    setRetried(true);
    try {
      const url = URL.createObjectURL(page.file);
      recoveredUrlRef.current = url;
      setSrc(url);
    } catch {
      setFailed(true);
    }
  };

  return { src, failed, onError };
}

function PageThumb({ page, position }: { page: ImagePage; position: number }) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const { src, failed, onError } = usePreviewSrc(page, 'thumb');
  const [rotState, setRotState] = useState<{ mod: ImageRotation; visual: number }>({
    mod: page.rotationDeg,
    visual: page.rotationDeg,
  });
  if (rotState.mod !== page.rotationDeg) {
    setRotState({
      mod: page.rotationDeg,
      visual: nextClockwiseAngle(rotState.visual, page.rotationDeg),
    });
  }

  if (failed) {
    return (
      <span
        aria-label={`Preview unavailable for ${page.name}`}
        className={
          'flex h-14 w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed ' +
          (theme === 'og-paper'
            ? 'border-paper-400 bg-paper-100 text-ink-400'
            : theme === 'og-ink'
              ? 'border-ink-600 bg-ink-900 text-ink-300'
              : 'border-white/20 bg-white/[0.04] text-white/55')
        }
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <path d="M7 10l5 5 5-5M12 15V3" />
        </svg>
        <span className="text-[9px] leading-none">N/A</span>
      </span>
    );
  }

  return (
    <span
      className={
        'relative block h-14 w-11 shrink-0 overflow-hidden rounded-lg border transition-transform duration-150 ease-out motion-safe:group-hover/preview:scale-[1.03] motion-reduce:transition-none ' +
        (theme === 'og-paper'
          ? 'border-paper-300 bg-paper-200'
          : theme === 'og-ink'
            ? 'border-ink-700 bg-black/40'
            : 'border-white/15 bg-black/40')
      }
    >
      <m.img
        src={src}
        alt={`Page ${position + 1} preview: ${page.name}`}
        decoding="async"
        draggable={false}
        onError={onError}
        initial={false}
        animate={{ rotate: reduceMotion ? page.rotationDeg : rotState.visual }}
        transition={reduceMotion ? { duration: 0.01 } : TURN_SPRING}
        className="h-full w-full object-cover"
      />
    </span>
  );
}

const PageRow = memo(function PageRow({
  page,
  position,
  isFirst,
  isLast,
  onMove,
  onRemove,
  onRotate,
  onPreview,
  dragControls,
}: {
  page: ImagePage;
  position: number;
  isFirst: boolean;
  isLast: boolean;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
  onRotate: (id: string) => void;
  onPreview: (id: string) => void;
  dragControls: DragControls;
}) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const controlBtn = useControlBtn();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  return (
    <div
      className={
        'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border px-2 py-2 transition-colors sm:flex-nowrap sm:gap-x-2.5 sm:px-2.5 ' +
        (isPaper
          ? 'border-paper-300 bg-paper-50 hover:border-paper-400 hover:bg-paper-100'
          : isInk
            ? 'border-ink-700 bg-ink-900/60 hover:border-ink-600 hover:bg-ink-800'
            : 'border-white/10 bg-white/[0.05] hover:border-white/20 hover:bg-white/[0.07]')
      }
    >
      {/* Drag handle — the ONLY touch point that starts a drag. The rest
          of the row keeps the page's vertical scroll (pan-y). */}
      <span
        onPointerDown={(e) => dragControls.start(e)}
        className={
          'flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 cursor-grab touch-none items-center justify-center rounded-lg transition-colors active:cursor-grabbing ' +
          (isPaper
            ? 'text-ink-500 hover:text-brass-600'
            : isInk
              ? 'text-ink-300 hover:text-brass-300'
              : 'text-white/60 hover:text-cyan-200')
        }
        aria-label={`Drag ${page.name} to reorder`}
      >
        {GripIcon}
      </span>
      <span
        className={
          'w-5 shrink-0 text-center font-mono text-[11px] tabular-nums ' +
          (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/50')
        }
      >
        {position + 1}
      </span>
      <button
        onClick={() => onPreview(page.id)}
        aria-label={`Preview ${page.name}`}
        className="group/preview flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3"
      >
        <PageThumb page={page} position={position} />
        <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <span className="min-w-0 flex-1">
            <span
              className={
                'block truncate text-[13px] font-medium ' +
                (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white/90')
              }
              title={`${page.name} · ${formatBytes(page.size)}`}
            >
              {page.name}
            </span>
            <span
              className={
                'mt-0.5 flex items-center gap-1.5 truncate text-[11px] ' +
                (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55')
              }
            >
              <span className="truncate">
                {formatBytes(page.size)}
                {page.source === 'camera' ? ' · camera' : ' · file'}
              </span>
              <AnimatePresence>
                {page.rotationDeg !== 0 && (
                  <m.span
                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    transition={
                      reduceMotion
                        ? { duration: 0.01 }
                        : { type: 'spring', stiffness: 420, damping: 32 }
                    }
                    className={
                      'shrink-0 rounded-full border px-1.5 py-px text-[10px] font-medium ' +
                      (isPaper
                        ? 'border-brass-500/30 bg-brass-400/[0.12] text-ink-900'
                        : isInk
                          ? 'border-brass-400/30 bg-brass-400/10 text-brass-300'
                          : 'border-cyan-300/30 bg-cyan-400/10 text-cyan-200')
                    }
                  >
                    {page.rotationDeg}°
                  </m.span>
                )}
              </AnimatePresence>
            </span>
          </span>
          {page.width > 0 && page.height > 0 && (
            <span
              className={
                'hidden shrink-0 font-mono text-[11px] sm:block ' +
                (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55')
              }
            >
              {page.width} × {page.height}
            </span>
          )}
        </span>
      </button>
      {/* One control set only: it wraps onto its own line on narrow screens
          (44px touch targets) and sits inline from `sm` up (compact). */}
      <div className="ml-auto flex w-full shrink-0 items-center justify-end gap-0.5 sm:ml-0 sm:w-auto">
        <div className="flex items-center sm:flex-col sm:gap-0">
          <button
            onClick={() => onMove(page.id, -1)}
            disabled={isFirst}
            className={controlBtn}
            aria-label={`Move ${page.name} earlier`}
          >
            <ArrowIcon dir="up" />
          </button>
          <button
            onClick={() => onMove(page.id, 1)}
            disabled={isLast}
            className={controlBtn}
            aria-label={`Move ${page.name} later`}
          >
            <ArrowIcon dir="down" />
          </button>
        </div>
        <span
          aria-hidden
          className={
            'mx-0.5 h-5 w-px sm:hidden ' +
            (isPaper ? 'bg-paper-300' : isInk ? 'bg-ink-700' : 'bg-white/10')
          }
        />
        <button
          onClick={() => onRotate(page.id)}
          className={controlBtn}
          aria-label={`Rotate ${page.name} 90 degrees clockwise`}
          title="Rotate 90° clockwise"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.75 1 6.4 2.6L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
        <button
          onClick={() => onRemove(page.id)}
          className={
            controlBtn +
            (isPaper
              ? ' hover:!bg-red-600/10 hover:!text-red-800'
              : ' hover:!bg-red-500/15 hover:!text-red-300')
          }
          aria-label={`Remove ${page.name}`}
          title="Remove page"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
});

function ArrowIcon({ dir }: { dir: 'up' | 'down' }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {dir === 'up' ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
    </svg>
  );
}

/* One reorderable row: drag starts ONLY from the handle
   (dragListener={false}). The item keeps `touch-action: pan-y` so
   vertical page scroll works on touch. Memoized: stable per-row props
   (page object + primitives + stable callbacks) keep drags from
   re-rendering every row. */
const DragRow = memo(function DragRow({
  page,
  position,
  isFirst,
  isLast,
  dimmed,
  largeBatch,
  onMove,
  onRemove,
  onRotate,
  onPreview,
  onDragStart,
  onDragEnd,
}: {
  page: ImagePage;
  position: number;
  isFirst: boolean;
  isLast: boolean;
  dimmed: boolean;
  largeBatch: boolean;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
  onRotate: (id: string) => void;
  onPreview: (id: string) => void;
  onDragStart: (id: string) => void;
  onDragEnd: (id: string) => void;
}) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const controls = useDragControls();
  const draggingRef = useRef(false);
  const animateEnter = !reduceMotion && position < PAGE_LIMIT;
  const dragShadow =
    theme === 'og-paper'
      ? '0 16px 32px -12px rgba(23,19,14,0.2)'
      : '0 20px 40px -16px rgba(0,0,0,0.85)';

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        onDragEnd(page.id);
      }
    };
  }, [page.id, onDragEnd]);

  return (
    <Reorder.Item
      value={page.id}
      dragListener={false}
      dragControls={controls}
      dragElastic={reduceMotion ? 0 : 0.05}
      dragTransition={{ bounceStiffness: 520, bounceDamping: 42 }}
      className={
        'list-none rounded-xl' +
        (largeBatch ? ' [content-visibility:auto] [contain-intrinsic-size:auto_76px]' : '')
      }
      style={{ touchAction: 'pan-y' }}
      animate={{ opacity: dimmed ? 0.55 : 1 }}
      transition={{
        layout: reduceMotion ? { duration: 0.01 } : LAYOUT_SPRING,
        opacity: { duration: reduceMotion ? 0.01 : 0.15 },
      }}
      whileDrag={reduceMotion ? undefined : { scale: 1.015, boxShadow: dragShadow }}
      onDragStart={() => {
        draggingRef.current = true;
        onDragStart(page.id);
      }}
      onDragEnd={() => {
        draggingRef.current = false;
        onDragEnd(page.id);
      }}
      onPointerCancel={() => {
        if (draggingRef.current) {
          draggingRef.current = false;
          onDragEnd(page.id);
        }
      }}
      aria-label={`Page ${position + 1}: ${page.name}`}
    >
      {/* Entrance runs on an inner wrapper so it never fights Reorder's layout transform. */}
      <m.div
        initial={animateEnter ? { opacity: 0, y: 6 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={
          animateEnter
            ? { ...ENTER_SPRING, delay: continueStaggerDelay(position) }
            : { duration: 0 }
        }
      >
        <PageRow
          page={page}
          position={position}
          isFirst={isFirst}
          isLast={isLast}
          onMove={onMove}
          onRemove={onRemove}
          onRotate={onRotate}
          onPreview={onPreview}
          dragControls={controls}
        />
      </m.div>
    </Reorder.Item>
  );
});

export function PageGrid({ pages, onMove, onReorder, onRemove, onRotate }: PageGridProps) {
  const { theme } = useTheme();
  const ids = useMemo(() => pages.map((p) => p.id), [pages]);
  // Viewer keyed by page id, not index: reorder/remove while the modal
  // is open keeps showing the same page instead of sliding to a neighbor.
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const viewerIndex = viewerId === null ? -1 : pages.findIndex((p) => p.id === viewerId);
  const viewing = viewerIndex < 0 ? null : pages[viewerIndex];

  // Stable preview callback: rows receive this reference (plus their
  // page id) instead of fresh per-row closures, so memo holds.
  const handlePreview = useCallback((id: string) => {
    setViewerId(id);
  }, []);

  const handleDragStart = useCallback((id: string) => {
    setDraggingId(id);
  }, []);

  const handleDragEnd = useCallback((id: string) => {
    setDraggingId((curr) => (curr === id ? null : curr));
  }, []);

  useEffect(() => {
    setDraggingId((curr) => (curr !== null && pages.some((p) => p.id === curr) ? curr : null));
  }, [pages]);

  useEffect(() => {
    if (draggingId === null) return;
    const cancel = () => setDraggingId(null);
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, [draggingId]);

  const activeDraggingId =
    draggingId !== null && pages.some((p) => p.id === draggingId) ? draggingId : null;

  return (
    <>
      <Reorder.Group
        axis="y"
        values={ids}
        onReorder={onReorder}
        className="list-none space-y-2"
        aria-label="Pages in PDF order"
      >
        {pages.map((page, i) => (
          <DragRow
            key={page.id}
            page={page}
            position={i}
            isFirst={i === 0}
            isLast={i === pages.length - 1}
            dimmed={activeDraggingId !== null && activeDraggingId !== page.id}
            largeBatch={pages.length > 30}
            onMove={onMove}
            onRemove={onRemove}
            onRotate={onRotate}
            onPreview={handlePreview}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          />
        ))}
      </Reorder.Group>

      {viewing !== null && (
        <PreviewDialog
          title={
            <>
              Page {viewerIndex + 1}
              <span
                className={
                  'ml-2 text-xs font-normal ' +
                  (theme === 'og-paper'
                    ? 'text-ink-400'
                    : theme === 'og-ink'
                      ? 'text-ink-300'
                      : 'text-white/65')
                }
              >
                {viewing.name}
              </span>
            </>
          }
          ariaLabel={`Preview page ${viewerIndex + 1}: ${viewing.name}`}
          onClose={() => setViewerId(null)}
        >
          <div
            className={
              'flex h-[calc(92dvh-7rem)] min-h-0 items-center justify-center overflow-hidden rounded-xl p-1 ' +
              (theme === 'og-paper' ? 'bg-paper-200/60' : 'bg-black/30')
            }
          >
            <PreviewFull page={viewing} position={viewerIndex} />
          </div>
        </PreviewDialog>
      )}
    </>
  );
}

/** Full-size modal preview with the same self-healing source as rows.
 *  A CSS rotate does not change layout bounds, so quarter-turned pages are
 *  sized from the transposed box: the layout box is capped to (available
 *  height × aspect) and the rotated visual therefore fills — never clips —
 *  the viewer area. Unknown dims fall back to plain contain sizing. */
function PreviewFull({ page, position }: { page: ImagePage; position: number }) {
  const { theme } = useTheme();
  const { src, failed, onError } = usePreviewSrc(page, 'full');
  if (failed) {
    return (
      <div
        className={
          'flex h-64 w-full flex-col items-center justify-center gap-2 rounded-xl border text-center ' +
          (theme === 'og-paper'
            ? 'border-paper-300 bg-paper-100 text-ink-700'
            : theme === 'og-ink'
              ? 'border-ink-700 bg-ink-900 text-ink-300'
              : 'border-white/10 bg-white/[0.04] text-white/70')
        }
      >
        <span className="font-display text-base">Preview unavailable</span>
        <span
          className={
            'max-w-xs truncate px-4 text-xs ' +
            (theme === 'og-paper'
              ? 'text-ink-400'
              : theme === 'og-ink'
                ? 'text-ink-300'
                : 'text-white/55')
          }
        >
          {page.name}
        </span>
      </div>
    );
  }
  // Same box the viewer gives us: `100%` is the viewer's content width and
  // `boxHeight` its fixed height. Percentages beat viewport units here — the
  // dialog has its own max width, so `100vw` would overestimate the box.
  const boxHeight = 'calc(92dvh - 7rem)';
  const swapped = page.rotationDeg % 180 !== 0;
  const known = page.width > 0 && page.height > 0;
  const ratio = known ? page.width / page.height : 1;
  const sized = known
    ? {
        width: swapped
          ? `min(${boxHeight}, calc(100% * ${ratio.toFixed(4)}))`
          : `min(100%, calc(${boxHeight} * ${ratio.toFixed(4)}))`,
        height: 'auto',
      }
    : {};
  return (
    <img
      src={src}
      alt={`Page ${position + 1} full preview: ${page.name}`}
      onError={onError}
      style={{ transform: `rotate(${page.rotationDeg}deg)`, ...sized }}
      className={`max-h-full shrink-0 rounded-lg object-contain ${known ? 'max-w-none' : 'w-full'}`}
    />
  );
}
