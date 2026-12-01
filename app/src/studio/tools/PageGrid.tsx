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
import { createPortal } from 'react-dom';
import { Reorder, motion, useDragControls, type DragControls } from 'framer-motion';
import { formatBytes } from '../components/ui';
import type { ImagePage } from './imagePages';

interface PageGridProps {
  pages: ImagePage[];
  onMove: (id: string, dir: -1 | 1) => void;
  onReorder: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onRotate: (id: string) => void;
}

/* Compact desktop controls that still reach 44px on touch: the mobile
   action row is the coarse-pointer path. */
const controlBtn =
  'flex h-11 w-11 items-center justify-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-cyan-200 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-white/55 sm:h-8 sm:w-8';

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
  const { src, failed, onError } = usePreviewSrc(page, 'thumb');

  if (failed) {
    return (
      <span
        aria-label={`Preview unavailable for ${page.name}`}
        className="flex h-14 w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-white/20 bg-white/[0.04] text-white/55"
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
    <span className="relative block h-14 w-11 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-black/40 transition-transform duration-300 group-hover:scale-[1.04]">
      <img
        src={src}
        alt={`Page ${position + 1} preview: ${page.name}`}
        decoding="async"
        draggable={false}
        onError={onError}
        style={{ transform: `rotate(${page.rotationDeg}deg)` }}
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
  return (
    <div className="group flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-white/10 bg-white/[0.05] px-2 py-2 transition-colors hover:border-white/20 hover:bg-white/[0.07] sm:flex-nowrap sm:gap-x-2.5 sm:px-2.5">
      {/* Drag handle — the ONLY touch point that starts a drag. The rest
          of the row keeps the page's vertical scroll (pan-y). */}
      <span
        onPointerDown={(e) => dragControls.start(e)}
        className="flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-white/50 transition-colors hover:text-cyan-200 active:cursor-grabbing sm:h-8 sm:w-8"
        aria-label={`Drag ${page.name} to reorder`}
      >
        {GripIcon}
      </span>
      <span className="w-5 shrink-0 text-center font-mono text-[11px] tabular-nums text-white/50">
        {position + 1}
      </span>
      <button
        onClick={() => onPreview(page.id)}
        aria-label={`Preview ${page.name}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3"
      >
        <PageThumb page={page} position={position} />
        <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <span className="min-w-0 flex-1">
            <span
              className="block truncate text-[13px] font-medium text-white/90"
              title={`${page.name} · ${formatBytes(page.size)}`}
            >
              {page.name}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-white/55">
              <span className="truncate">
                {formatBytes(page.size)}
                {page.source === 'camera' ? ' · camera' : ' · file'}
              </span>
              {page.rotationDeg !== 0 && (
                <span className="shrink-0 rounded-full border border-cyan-300/30 bg-cyan-400/10 px-1.5 py-px text-[10px] font-medium text-cyan-200">
                  {page.rotationDeg}°
                </span>
              )}
            </span>
          </span>
          {page.width > 0 && page.height > 0 && (
            <span className="hidden shrink-0 font-mono text-[11px] text-white/55 sm:block">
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
        <span aria-hidden className="mx-0.5 h-5 w-px bg-white/10 sm:hidden" />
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
          className={controlBtn + ' hover:!bg-red-500/15 hover:!text-red-300'}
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
  onMove,
  onRemove,
  onRotate,
  onPreview,
}: {
  page: ImagePage;
  position: number;
  isFirst: boolean;
  isLast: boolean;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
  onRotate: (id: string) => void;
  onPreview: (id: string) => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={page.id}
      dragListener={false}
      dragControls={controls}
      className="list-none"
      style={{ touchAction: 'pan-y' }}
      whileDrag={{ scale: 1.01, opacity: 0.92 }}
      aria-label={`Page ${position + 1}: ${page.name}`}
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
    </Reorder.Item>
  );
});

export function PageGrid({ pages, onMove, onReorder, onRemove, onRotate }: PageGridProps) {
  const ids = useMemo(() => pages.map((p) => p.id), [pages]);
  // Viewer keyed by page id, not index: reorder/remove while the modal
  // is open keeps showing the same page instead of sliding to a neighbor.
  const [viewerId, setViewerId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const viewerIndex = viewerId === null ? -1 : pages.findIndex((p) => p.id === viewerId);
  const viewing = viewerIndex < 0 ? null : pages[viewerIndex];

  useEffect(() => {
    if (!viewing) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    dialog?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setViewerId(null);
      } else if (event.key === 'Tab' && dialog) {
        const controls = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (!controls.length) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === dialog)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [viewing?.id]);

  // Stable preview callback: rows receive this reference (plus their
  // page id) instead of fresh per-row closures, so memo holds.
  const handlePreview = useCallback((id: string) => {
    setViewerId(id);
  }, []);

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
            onMove={onMove}
            onRemove={onRemove}
            onRotate={onRotate}
            onPreview={handlePreview}
          />
        ))}
      </Reorder.Group>

      <>
        {viewing !== null &&
          // Portaled to document.body: the tool card above us carries
          // `backdrop-filter` (glass), which per spec becomes the containing
          // block for in-tree `fixed` descendants — the backdrop then spans
          // the tall card and the dialog centers off-screen (F-19). The
          // portal escapes every ancestor, so `fixed inset-0` is always the
          // real viewport. `dvh` caps keep the mobile URL bar from cropping.
          // NOTE: no AnimatePresence here — this framer-motion version
          // swallows direct createPortal() children (dialog never mounts).
          // Enter is a 180ms fade+scale via plain motion initial/animate
          // (transform/opacity only); close unmounts instantly.
          createPortal(
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4"
              onClick={() => setViewerId(null)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0a0f18]/90 p-3 shadow-[0_24px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl outline-none sm:p-4"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                ref={dialogRef}
                tabIndex={-1}
                style={{ outline: 'none' }}
                aria-label={`Preview page ${viewerIndex + 1}: ${viewing.name}`}
              >
                <div className="mb-2 flex shrink-0 items-center justify-between gap-3 text-white/90">
                  <span className="min-w-0 font-display text-lg">
                    Page {viewerIndex + 1}
                    <span className="ml-2 text-xs font-normal text-white/55">{viewing.name}</span>
                  </span>
                  <button
                    onClick={() => setViewerId(null)}
                    className="min-h-[44px] shrink-0 rounded-full border border-white/15 bg-white/10 px-4 py-1 text-sm text-white/80 transition-colors hover:bg-white/20"
                  >
                    Close
                  </button>
                </div>
                <div className="flex h-[calc(92dvh-7rem)] min-h-0 items-center justify-center overflow-hidden rounded-xl bg-black/30 p-1">
                  <PreviewFull page={viewing} position={viewerIndex} />
                </div>
              </motion.div>
            </motion.div>,
            document.body,
          )}
      </>
    </>
  );
}

/** Full-size modal preview with the same self-healing source as rows.
 *  A CSS rotate does not change layout bounds, so quarter-turned pages are
 *  sized from the transposed box: the layout box is capped to (available
 *  height × aspect) and the rotated visual therefore fills — never clips —
 *  the viewer area. Unknown dims fall back to plain contain sizing. */
function PreviewFull({ page, position }: { page: ImagePage; position: number }) {
  const { src, failed, onError } = usePreviewSrc(page, 'full');
  if (failed) {
    return (
      <div className="flex h-64 w-full flex-col items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] text-center text-white/70">
        <span className="font-display text-base">Preview unavailable</span>
        <span className="max-w-xs truncate px-4 text-xs text-white/55">{page.name}</span>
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
