/**
 * ScanicReview — processed-FIRST review card for one scanned page.
 *
 * Single-canvas contract: the result view (`[data-crop-result]`) shows ONLY
 * the ML auto-crop result (`warpedUrl`) as exactly one
 * `img[data-crop-result-img]` — never the bare photo beside it. While
 * detection or warp runs, the queued photo paints immediately with a
 * separate status label. "Use original" swaps that single canvas to the
 * photo with an explicit "Original photo — unprocessed" label (verdict
 * state, not a second canvas). There is no `[data-detect-overlay]` in the
 * result view and no enhance/filter pipeline, so no such buttons exist.
 *
 * Adjust mode (`[data-crop-adjust]`) shows the original photo + SVG quad +
 * EIGHT handles: 4 corners `[data-crop-handle="tl|tr|br|bl"]`
 * (role=slider, arrows 1px / Shift-10px, pointer drag) and 4 edge midpoints
 * `[data-crop-handle-mid="top|right|bottom|left"]`. A midpoint drag
 * translates its WHOLE edge rigidly — both adjacent corners by one clamped
 * delta (clamp the DELTA so both corners stay in bounds, edge never shears),
 * then convexity-checked like a corner move (D32 semantics). Apply emits the
 * 8-point quad as 4 corners — midpoints are derived, never stored.
 *
 * Content-box-exact overlay: the photo renders `object-contain` (never
 * cropped), so a wide/tall frame letterboxes it. The SVG quad + handles are
 * positioned STRICTLY inside the computed `object-contain` content rect
 * (`containContentRect` from frame box + natural aspect — the single source
 * of truth shared by render positioning and `clientToImage` drag mapping),
 * never full-frame %. The overlay is GATED on the measured rect: with no
 * content rect yet, no SVG/handles render (the old %-fallback positioned
 * handles on black-bar pixels and drifted — L-25). Handle hit targets stay
 * 44px (a11y) while the visual dot scales with display size. The quad maps
 * 1:1 to displayed pixels.
 *
 * Compact action bar: Apply and Cancel in adjust mode, plus labeled buttons
 * for Adjust / Reset, Re-detect, Use original / Use auto-crop, and Discard.
 * Controls remain real buttons with 44px targets (`[data-redetect]` kept).
 *
 * Runtime-dependency-free: no scanic worker/client import (type-only
 * `ScanicCorners` from `./scan/index`), pointer drag on the overlay
 * coordinate space with clamp + convex-guard (pointermove coalesced to one
 * update per animation frame, flushed synchronously on release), arrow-key
 * stepping on all handles (1px, Shift = 10px). The loupe source-bitmap
 * cache is LRU-capped (3, evicted bitmaps released). The parent portals
 * this card; no portals, no `AnimatePresence` inside.
 *
 * DOM contract (E2E continuity):
 * - result `[data-crop-result]` + EXACTLY ONE `img [data-crop-result-img]`
 *   (`key={warpedUrl}` reactive src),
 * - adjust `[data-crop-adjust]` (original photo + SVG quad + 8 handles),
 * - progress `p [data-review-progress]`, re-detect `[data-redetect]`.
 */

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { ScanicCorners } from './scan/index';
import { scanPageLayout, type ScanPageSize } from './scan/scanPageLayout';
import { useTheme } from '../theme';

export interface ScanicReviewProps {
  preparedPage?: { url: string; width: number; height: number; dpi?: number };
  pageSize?: ScanPageSize;
  onPageSizeChange?: (size: ScanPageSize) => void;
  invalid?: boolean;
  photoUrl: string;
  imageWidth: number;
  imageHeight: number;
  corners: ScanicCorners | null;
  warpedUrl: string | null;
  /** A crop render failed/timed out; the photo stays with an honest chip. */
  warpFailed: boolean;
  detecting: boolean;
  note: string | null;
  pageLabel: string;
  progressLabel: string;
  /**
   * Parent-owned verdict — the single source of truth for warped-vs-original.
   * The card never keeps its own copy: it renders from this prop and reports
   * taps through `onUseOriginal`, so a toggle-back from the parent can never
   * desync the hero (a local flag would stick on the photo forever).
   */
  verdict: 'warped' | 'original';
  onAdjustApply(corners: ScanicCorners): void;
  onUseOriginal(): void;
  onDiscard(): void;
  onRedetect(): void;
  redetecting: boolean;
  /**
   * Optional batch navigation for adjust mode. When present, adjust mode
   * shows a "Next page" button (`[data-adjust-next]`) beside Apply with a
   * dirty-draft guard: an un-applied draft is auto-kept (same emission as
   * Apply) before navigating — never silently dropped. Degenerate dims
   * skip the keep (Apply itself is disabled there).
   */
  onNextPage?(): void;
  onAdjustingChange?(adjusting: boolean): void;
}

type HandleKey = 'tl' | 'tr' | 'br' | 'bl';
type CornerName = keyof ScanicCorners;
type MidEdge = 'top' | 'right' | 'bottom' | 'left';

const HANDLE_TO_CORNER: Record<HandleKey, CornerName> = {
  tl: 'topLeft',
  tr: 'topRight',
  br: 'bottomRight',
  bl: 'bottomLeft',
};

const CORNER_LABEL: Record<CornerName, string> = {
  topLeft: 'Top-left corner',
  topRight: 'Top-right corner',
  bottomRight: 'Bottom-right corner',
  bottomLeft: 'Bottom-left corner',
};

/** Each midpoint owns its whole edge: both adjacent corners move together. */
const EDGE_CORNERS: Record<MidEdge, [CornerName, CornerName]> = {
  top: ['topLeft', 'topRight'],
  right: ['topRight', 'bottomRight'],
  bottom: ['bottomRight', 'bottomLeft'],
  left: ['bottomLeft', 'topLeft'],
};

const MID_LABEL: Record<MidEdge, string> = {
  top: 'Top edge',
  right: 'Right edge',
  bottom: 'Bottom edge',
  left: 'Left edge',
};

const MID_EDGES: MidEdge[] = ['top', 'right', 'bottom', 'left'];

function fullFrameCorners(w: number, h: number): ScanicCorners {
  const width = Math.max(1, Math.floor(w) || 0) || 1;
  const height = Math.max(1, Math.floor(h) || 0) || 1;
  return {
    topLeft: { x: 0, y: 0 },
    topRight: { x: width, y: 0 },
    bottomRight: { x: width, y: height },
    bottomLeft: { x: 0, y: height },
  };
}

function cloneCorners(corners: ScanicCorners): ScanicCorners {
  return {
    topLeft: { ...corners.topLeft },
    topRight: { ...corners.topRight },
    bottomRight: { ...corners.bottomRight },
    bottomLeft: { ...corners.bottomLeft },
  };
}

/**
 * `object-contain` content rect of the photo inside its frame — the single
 * source of truth shared by overlay render positioning and `clientToImage`
 * drag mapping. Never reads black bars as photo pixels.
 */
export function containContentRect(
  frameW: number,
  frameH: number,
  naturalW: number,
  naturalH: number,
): { left: number; top: number; width: number; height: number } {
  const fw = Math.max(0, frameW);
  const fh = Math.max(0, frameH);
  const nw = Math.max(1, naturalW);
  const nh = Math.max(1, naturalH);
  if (fw === 0 || fh === 0) return { left: 0, top: 0, width: fw, height: fh };
  const scale = Math.min(fw / nw, fh / nh);
  const width = nw * scale;
  const height = nh * scale;
  return { left: (fw - width) / 2, top: (fh - height) / 2, width, height };
}

/** Strictly convex (same-sign turns, non-zero area) in TL→TR→BR→BL order. */
function isConvexQuad(corners: ScanicCorners): boolean {
  const pts = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft];
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function clampPoint(x: number, y: number, w: number, h: number): { x: number; y: number } {
  return {
    x: Math.min(Math.max(Math.round(x), 0), Math.max(1, w)),
    y: Math.min(Math.max(Math.round(y), 0), Math.max(1, h)),
  };
}

export const LOUPE_SIZE = 96;
export const LOUPE_ZOOM = 2.5;
const LOUPE_OFFSET = 16;

/**
 * The sample stays centered even at an image edge. Canvas clips the
 * out-of-bounds source area, leaving padding around the true crosshair.
 */
export function loupeSourceRect(
  cornerX: number,
  cornerY: number,
  loupeSize: number = LOUPE_SIZE,
  zoom: number = LOUPE_ZOOM,
): { sx: number; sy: number; sw: number; sh: number } {
  const size = Math.max(1, loupeSize);
  const z = zoom > 0 ? zoom : 1;
  const span = size / z;
  return { sx: cornerX - span / 2, sy: cornerY - span / 2, sw: span, sh: span };
}

/**
 * Loupe frame position: above-left of the active display point (clear of
 * the finger), clamped inside the hero frame.
 */
export function loupePosition(
  displayX: number,
  displayY: number,
  frameW: number,
  frameH: number,
  size: number = LOUPE_SIZE,
  offset: number = LOUPE_OFFSET,
): { left: number; top: number } {
  if (frameW <= 0 || frameH <= 0) return { left: 8, top: 8 };
  const maxLeft = Math.max(0, frameW - size);
  const maxTop = Math.max(0, frameH - size);
  return {
    left: Math.min(Math.max(displayX - size - offset, 0), maxLeft),
    top: Math.min(Math.max(displayY - size - offset, 0), maxTop),
  };
}

function quadPointsAttr(corners: ScanicCorners): string {
  return (
    `${corners.topLeft.x},${corners.topLeft.y} ` +
    `${corners.topRight.x},${corners.topRight.y} ` +
    `${corners.bottomRight.x},${corners.bottomRight.y} ` +
    `${corners.bottomLeft.x},${corners.bottomLeft.y}`
  );
}

export default function ScanicReview({
  preparedPage,
  pageSize = 'fit',
  onPageSizeChange,
  invalid = false,
  photoUrl,
  imageWidth,
  imageHeight,
  corners,
  warpedUrl,
  warpFailed,
  detecting,
  note,
  pageLabel,
  progressLabel,
  onAdjustApply,
  onUseOriginal,
  onDiscard,
  onRedetect,
  redetecting,
  onAdjustingChange,
  verdict,
  onNextPage,
}: ScanicReviewProps) {
  const { theme } = useTheme();
  const isOg = theme !== 'dark-glass';
  const [adjusting, setAdjusting] = useState(false);
  const [draft, setDraft] = useState<ScanicCorners | null>(null);
  const [frameBox, setFrameBox] = useState<{ w: number; h: number } | null>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const photoImgRef = useRef<HTMLImageElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCacheRef = useRef(new Map<string, HTMLImageElement>());
  const [grabbed, setGrabbed] = useState<{
    kind: 'corner' | 'mid';
    key: HandleKey | MidEdge;
  } | null>(null);
  const [focusedHandle, setFocusedHandle] = useState<{
    kind: 'corner' | 'mid';
    key: HandleKey | MidEdge;
  } | null>(null);
  const pointerDrag = useRef<{
    pointerId: number;
    kind: 'corner' | 'mid';
    key: HandleKey | MidEdge;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const midDragRef = useRef<{
    edge: MidEdge;
    startX: number;
    startY: number;
    snapshot: ScanicCorners;
  } | null>(null);
  /**
   * rAF-throttled drag moves: pointermove can fire 100+/s; only the latest
   * point per frame reaches `moveCorner`/`moveMid`. `pointerUp`/`pointerCancel`
   * flush synchronously so the released position is never a frame behind.
   */
  const moveRafRef = useRef(0);
  const pendingCornerRef = useRef<{ key: HandleKey; x: number; y: number } | null>(null);
  const pendingMidRef = useRef<{ edge: MidEdge; x: number; y: number } | null>(null);

  // New page = fresh seed: leave no adjust state behind. The warped/original
  // verdict lives in the parent (`verdict` prop) — never mirrored locally.
  useEffect(() => {
    setAdjusting(false);
    setDraft(null);
    setGrabbed(null);
    setFocusedHandle(null);
  }, [photoUrl]);
  // Measure the adjust frame so the overlay can use content-box-exact rects.
  // ResizeObserver + window resize cover real browsers; the every-render
  // check catches letterboxed mocks applied after mount in tests.
  useEffect(() => {
    if (!adjusting) {
      setFrameBox(null);
      return;
    }
    const host = heroRef.current;
    const read = (): void => {
      const el = heroRef.current;
      if (el === null) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setFrameBox((prev) => {
          if (
            prev !== null &&
            Math.abs(prev.w - rect.width) < 0.5 &&
            Math.abs(prev.h - rect.height) < 0.5
          ) {
            return prev;
          }
          return { w: rect.width, h: rect.height };
        });
      }
    };
    read();
    const onResize = (): void => {
      read();
    };
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && host !== null) {
      ro = new ResizeObserver(onResize);
      ro.observe(host);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [adjusting]);

  // Re-check after every render while adjusting (test mocks + layout shifts).
  useEffect(() => {
    if (!adjusting) return;
    const host = heroRef.current;
    if (host === null) return;
    const rect = host.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setFrameBox((prev) => {
        if (
          prev !== null &&
          Math.abs(prev.w - rect.width) < 0.5 &&
          Math.abs(prev.h - rect.height) < 0.5
        ) {
          return prev;
        }
        return { w: rect.width, h: rect.height };
      });
    }
  });

  const safeW = imageWidth > 0 ? imageWidth : 1;
  const safeH = imageHeight > 0 ? imageHeight : 1;
  const degenerateDims = imageWidth <= 0 || imageHeight <= 0;

  // Single-source rect: live DOM read in render, frameBox state as fallback —
  // render and clientToImage drag mapping always agree (no stale-state drift).
  const liveRect = heroRef.current?.getBoundingClientRect();
  const renderBox =
    liveRect !== undefined && liveRect.width > 0 && liveRect.height > 0
      ? { w: liveRect.width, h: liveRect.height }
      : frameBox;
  const contentRect =
    renderBox !== null && renderBox.w > 0 && renderBox.h > 0
      ? containContentRect(renderBox.w, renderBox.h, safeW, safeH)
      : null;
  const contentMin = contentRect !== null ? Math.min(contentRect.width, contentRect.height) : 0;
  // Small-circle visuals (14-16px): thin solid cyan rings with a 2-3px
  // center micro-dot. The 44px invisible hit target lives on the button.
  const handleVisual = Math.min(16, Math.max(14, contentMin * 0.07));
  const handleDot = 3;

  const enterAdjust = () => {
    setDraft(cloneCorners(corners ?? fullFrameCorners(safeW, safeH)));
    setAdjusting(true);
    onAdjustingChange?.(true);
    setGrabbed(null);
    setFocusedHandle(null);
  };
  const cancelAdjust = () => {
    setAdjusting(false);
    onAdjustingChange?.(false);
    setDraft(null);
    setGrabbed(null);
    setFocusedHandle(null);
  };

  const moveCorner = (key: HandleKey, x: number, y: number) => {
    const corner = HANDLE_TO_CORNER[key];
    setDraft((prev) => {
      if (prev === null) return prev;
      const clamped = clampPoint(x, y, safeW, safeH);
      const next: ScanicCorners = { ...cloneCorners(prev), [corner]: clamped };
      // Convex-guard: reject moves that fold or collapse the quad.
      if (!isConvexQuad(next)) return prev;
      return next;
    });
  };

  const stepCorner = (key: HandleKey, dx: number, dy: number) => {
    const corner = HANDLE_TO_CORNER[key];
    setDraft((prev) => {
      if (prev === null) return prev;
      const p = prev[corner];
      const clamped = clampPoint(p.x + dx, p.y + dy, safeW, safeH);
      const next: ScanicCorners = { ...cloneCorners(prev), [corner]: clamped };
      if (!isConvexQuad(next)) return prev;
      return next;
    });
  };

  /**
   * Clamp a WHOLE-EDGE delta so BOTH corners stay in bounds. Clamping the
   * delta (not each corner) keeps the edge rigid — it never shears.
   */
  const clampEdgeDelta = (
    c1: { x: number; y: number },
    c2: { x: number; y: number },
    dx: number,
    dy: number,
  ): { dx: number; dy: number } => {
    const dxMin = -Math.min(c1.x, c2.x);
    const dxMax = safeW - Math.max(c1.x, c2.x);
    const dyMin = -Math.min(c1.y, c2.y);
    const dyMax = safeH - Math.max(c1.y, c2.y);
    return {
      dx: Math.min(Math.max(Math.round(dx), dxMin), dxMax),
      dy: Math.min(Math.max(Math.round(dy), dyMin), dyMax),
    };
  };

  /** Midpoint drag: rigid whole-edge translate from the drag-start snapshot. */
  const moveMid = (edge: MidEdge, x: number, y: number) => {
    const drag = midDragRef.current;
    if (drag === null || drag.edge !== edge) return;
    const [n1, n2] = EDGE_CORNERS[edge];
    const c1 = drag.snapshot[n1];
    const c2 = drag.snapshot[n2];
    const c = clampEdgeDelta(c1, c2, x - drag.startX, y - drag.startY);
    setDraft((prev) => {
      if (prev === null) return prev;
      const next = cloneCorners(prev);
      next[n1] = { x: c1.x + c.dx, y: c1.y + c.dy };
      next[n2] = { x: c2.x + c.dx, y: c2.y + c.dy };
      // Convex-guard: reject moves that fold or collapse the quad.
      if (!isConvexQuad(next)) return prev;
      return next;
    });
  };

  /** Midpoint keyboard nudge: same rigid translate, one step at a time. */
  const stepMid = (edge: MidEdge, dx: number, dy: number) => {
    const [n1, n2] = EDGE_CORNERS[edge];
    setDraft((prev) => {
      if (prev === null) return prev;
      const c = clampEdgeDelta(prev[n1], prev[n2], dx, dy);
      if (c.dx === 0 && c.dy === 0) return prev;
      const next = cloneCorners(prev);
      next[n1] = { x: prev[n1].x + c.dx, y: prev[n1].y + c.dy };
      next[n2] = { x: prev[n2].x + c.dx, y: prev[n2].y + c.dy };
      if (!isConvexQuad(next)) return prev;
      return next;
    });
  };

  /**
   * Applies the latest pending drag point (if any) and parks the rAF slot.
   * Pointer-up/cancel call this synchronously; the rAF callback calls it on
   * the next frame. Latest-point-wins: intermediate moves collapse.
   */
  const flushPendingMoves = () => {
    if (moveRafRef.current !== 0) {
      try {
        cancelAnimationFrame(moveRafRef.current);
      } catch {
        // No rAF in this environment — the pending point still applies below.
      }
      moveRafRef.current = 0;
    }
    const corner = pendingCornerRef.current;
    pendingCornerRef.current = null;
    if (corner !== null) moveCorner(corner.key, corner.x, corner.y);
    const mid = pendingMidRef.current;
    pendingMidRef.current = null;
    if (mid !== null) moveMid(mid.edge, mid.x, mid.y);
  };

  /** Queue a corner point: at most one state update per animation frame. */
  const queueCornerMove = (key: HandleKey, x: number, y: number) => {
    pendingCornerRef.current = { key, x, y };
    if (moveRafRef.current !== 0) return;
    if (typeof requestAnimationFrame !== 'function') {
      flushPendingMoves();
      return;
    }
    moveRafRef.current = requestAnimationFrame(() => {
      moveRafRef.current = 0;
      flushPendingMoves();
    });
  };

  /** Queue a midpoint point: same one-update-per-frame coalescing. */
  const queueMidMove = (edge: MidEdge, x: number, y: number) => {
    pendingMidRef.current = { edge, x, y };
    if (moveRafRef.current !== 0) return;
    if (typeof requestAnimationFrame !== 'function') {
      flushPendingMoves();
      return;
    }
    moveRafRef.current = requestAnimationFrame(() => {
      moveRafRef.current = 0;
      flushPendingMoves();
    });
  };

  // A drag never outlives the card: drop any queued point on unmount.
  useEffect(
    () => () => {
      pendingCornerRef.current = null;
      pendingMidRef.current = null;
      if (moveRafRef.current !== 0) {
        try {
          cancelAnimationFrame(moveRafRef.current);
        } catch {
          // Best-effort only.
        }
        moveRafRef.current = 0;
      }
    },
    [],
  );

  const clientToImage = (clientX: number, clientY: number): { x: number; y: number } => {
    const host = heroRef.current;
    if (host === null) return { x: 0, y: 0 };
    const rect = host.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    // SAME content rect as render: never map black-bar pixels to image space.
    const content = containContentRect(rect.width, rect.height, safeW, safeH);
    if (content.width === 0 || content.height === 0) return { x: 0, y: 0 };
    const cx = clientX - rect.left - content.left;
    const cy = clientY - rect.top - content.top;
    return {
      x: (cx / content.width) * safeW,
      y: (cy / content.height) * safeH,
    };
  };

  const applyDraft = () => {
    if (draft !== null) onAdjustApply(cloneCorners(draft));
    setAdjusting(false);
    onAdjustingChange?.(false);
    setDraft(null);
    setGrabbed(null);
    setFocusedHandle(null);
    // A fresh warp follows: the processed result is the hero again.
    // (No local verdict flag to clear — the parent owns the verdict and
    // re-warps on Apply, so the hero follows the fresh `warpedUrl`.)
  };

  const chooseOriginal = () => {
    setAdjusting(false);
    onAdjustingChange?.(false);
    setDraft(null);
    onUseOriginal();
  };

  const redetect = () => {
    onRedetect();
  };

  const verdictDisabled = detecting || invalid;

  const midPoint = (edge: MidEdge): { x: number; y: number } | null => {
    if (draft === null) return null;
    const [n1, n2] = EDGE_CORNERS[edge];
    return {
      x: (draft[n1].x + draft[n2].x) / 2,
      y: (draft[n1].y + draft[n2].y) / 2,
    };
  };

  const downOnHandle = (
    event: ReactPointerEvent<HTMLButtonElement>,
    initialKey: HandleKey | MidEdge,
  ) => {
    if (!draft || pointerDrag.current || (event.button !== undefined && event.button !== 0)) return;
    event.preventDefault();
    const pointer = clientToImage(event.clientX, event.clientY);
    const handles = [
      ...(Object.keys(HANDLE_TO_CORNER) as HandleKey[]).map((key) => ({
        kind: 'corner' as const,
        key,
        point: draft[HANDLE_TO_CORNER[key]],
      })),
      ...(Object.keys(EDGE_CORNERS) as MidEdge[]).map((key) => ({
        kind: 'mid' as const,
        key,
        point: midPoint(key)!,
      })),
    ];
    let handle = handles.find(({ key }) => key === initialKey)!;
    const distance = (candidate: typeof handle) =>
      Math.hypot(pointer.x - candidate.point.x, pointer.y - candidate.point.y);
    // In overlapping 44px hit areas, the closest visible handle wins.
    if (contentRect && (distance(handle) * contentRect.width) / safeW <= 32) {
      for (const candidate of handles)
        if (distance(candidate) < distance(handle)) handle = candidate;
    }
    const { kind, key, point } = handle;
    pointerDrag.current = {
      pointerId: event.pointerId,
      kind,
      key,
      offsetX: point.x - pointer.x,
      offsetY: point.y - pointer.y,
    };
    if (kind === 'mid')
      midDragRef.current = {
        edge: key as MidEdge,
        startX: pointer.x,
        startY: pointer.y,
        snapshot: cloneCorners(draft),
      };
    setGrabbed({ kind, key });
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A pointer released during the same gesture may no longer be capturable.
    }
  };

  const moveHandle = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { x, y } = clientToImage(event.clientX, event.clientY);
    if (drag.kind === 'corner')
      queueCornerMove(drag.key as HandleKey, x + drag.offsetX, y + drag.offsetY);
    else queueMidMove(drag.key as MidEdge, x, y);
  };

  const endHandle = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!pointerDrag.current || pointerDrag.current.pointerId !== event.pointerId) return;
    flushPendingMoves();
    midDragRef.current = null;
    pointerDrag.current = null;
    setGrabbed(null);
  };

  /**
   * Loupe source-bitmap cache cap: one live page is all the lens ever needs;
   * 3 covers remount slack (StrictMode, page trips) without retaining a
   * gallery of decoded bitmaps. Eviction releases the bitmap (`src = ''`)
   * so the bytes are collectable immediately, not on image GC.
   */
  const SOURCE_CACHE_CAP = 3;

  function releaseSourceImage(img: HTMLImageElement): void {
    try {
      img.src = '';
    } catch {
      // Release is best-effort; the map entry is dropped regardless.
    }
  }

  function pruneSourceCache(cache: Map<string, HTMLImageElement>): void {
    while (cache.size > SOURCE_CACHE_CAP) {
      const oldest = cache.keys().next();
      if (oldest.done) return;
      const evicted = cache.get(oldest.value);
      cache.delete(oldest.value);
      if (evicted !== undefined) releaseSourceImage(evicted);
    }
  }

  const overlaySvgStyle: CSSProperties | undefined =
    contentRect !== null
      ? {
          left: contentRect.left,
          top: contentRect.top,
          width: contentRect.width,
          height: contentRect.height,
        }
      : undefined;

  // Handle positions share the gated content rect (no %-fallback — bars are
  // never photo pixels, so % positioning would drift off-image). Callers
  // render only when `contentRect` exists.
  const handlePosStyle = (x: number, y: number): CSSProperties => {
    const rect = contentRect ?? { left: 0, top: 0, width: 0, height: 0 };
    return {
      left: rect.left + (x / safeW) * rect.width,
      top: rect.top + (y / safeH) * rect.height,
      touchAction: 'none',
    };
  };

  // Loupe: visible while any handle is grabbed OR has keyboard focus.
  const loupeHandle = grabbed ?? focusedHandle;
  const loupeImagePoint: { x: number; y: number } | null =
    adjusting && draft !== null && loupeHandle !== null
      ? loupeHandle.kind === 'corner'
        ? draft[HANDLE_TO_CORNER[loupeHandle.key as HandleKey]]
        : midPoint(loupeHandle.key as MidEdge)
      : null;
  const loupeDisplayPoint: { x: number; y: number } | null =
    loupeImagePoint !== null && contentRect !== null
      ? {
          x: contentRect.left + (loupeImagePoint.x / safeW) * contentRect.width,
          y: contentRect.top + (loupeImagePoint.y / safeH) * contentRect.height,
        }
      : null;
  const loupeBox =
    loupeImagePoint !== null
      ? renderBox !== null && loupeDisplayPoint !== null
        ? loupePosition(loupeDisplayPoint.x, loupeDisplayPoint.y, renderBox.w, renderBox.h)
        : { left: 8, top: 8 }
      : null;

  // Cache the source bitmap per photoUrl (LRU-capped, evicted bitmaps
  // released); jsdom-safe (never throws).
  useEffect(() => {
    try {
      if (sourceCacheRef.current.has(photoUrl)) return;
      if (typeof Image === 'undefined') return;
      const img = new Image();
      img.src = photoUrl;
      sourceCacheRef.current.set(photoUrl, img);
      pruneSourceCache(sourceCacheRef.current);
    } catch {
      // No-cache fallback: draw directly from the rendered photo element.
    }
  }, [photoUrl]);

  // The card remounts per page (`key` on the parent): release every cached
  // bitmap on unmount so no decoded page outlives its review.
  useEffect(
    () => () => {
      for (const img of sourceCacheRef.current.values()) releaseSourceImage(img);
      sourceCacheRef.current.clear();
    },
    [],
  );

  // Loupe lens inputs as primitives so the paint effect below can scope its
  // dependency list exactly (no whole-object deps, no every-render paints).
  const loupePX = loupeImagePoint?.x ?? null;
  const loupePY = loupeImagePoint?.y ?? null;

  // Paint the 0.6x zoom centered EXACTLY on the active corner. Guards make
  // jsdom / no-canvas environments degrade to lens-frame-with-crosshair.
  // Scoped deps: repaints only when the photo, the lens target, or the image
  // size actually change — not on every parent render.
  useEffect(() => {
    if (loupeHandle === null || loupePX === null || loupePY === null) return;
    try {
      // Resolve pixels first so jsdom (naturalWidth 0) returns before
      // touching canvas at all — no getContext noise, no crash.
      const cached = sourceCacheRef.current.get(photoUrl);
      const rendered = photoImgRef.current;
      const source =
        cached !== undefined && cached.complete && cached.naturalWidth > 0 ? cached : rendered;
      if (source === null || source === undefined) return;
      const natW = source.naturalWidth ?? 0;
      const natH = source.naturalHeight ?? 0;
      if (natW === 0 || natH === 0) return;
      const canvas = loupeCanvasRef.current;
      if (canvas === null) return;
      if (typeof canvas.getContext !== 'function') return;
      let ctx: CanvasRenderingContext2D | null = null;
      try {
        ctx = canvas.getContext('2d');
      } catch {
        return;
      }
      if (ctx === null || ctx === undefined) return;
      // Draft corners live in source pixel space (safeW/safeH == natural
      // size); scale to the bitmap's actual natural size for exact centering.
      const scaleX = natW / safeW;
      const scaleY = natH / safeH;
      const r = loupeSourceRect(
        (loupePX as number) * scaleX,
        (loupePY as number) * scaleY,
        LOUPE_SIZE,
        (LOUPE_ZOOM * (contentRect?.width ?? natW)) / natW,
      );
      try {
        const pixels = Math.round(LOUPE_SIZE * Math.min(3, window.devicePixelRatio || 1));
        if (canvas.width !== pixels || canvas.height !== pixels) {
          canvas.width = pixels;
          canvas.height = pixels;
        }
        ctx.clearRect(0, 0, pixels, pixels);
        ctx.drawImage(source, r.sx, r.sy, r.sw, r.sh, 0, 0, pixels, pixels);
      } catch {
        // Canvas without bitmap support (jsdom): keep the lens frame.
      }
    } catch {
      // Never crash the review card for a magnifier failure.
    }
  }, [photoUrl, loupeHandle, loupePX, loupePY, safeW, safeH, contentRect?.width]);

  // WYSIWYG safety: review mat stays dark in all 3 themes; only interactive
  // accents, handles, and primary actions switch cyan -> brass in OG themes.
  const pageSizeBtnClass = isOg
    ? 'min-h-11 rounded-lg border border-white/20 px-4 aria-pressed:border-brass-400 aria-pressed:text-brass-300'
    : 'min-h-11 rounded-lg border border-white/20 px-4 aria-pressed:border-cyan-300 aria-pressed:text-cyan-200';
  const handleFocusRingClass = isOg
    ? 'focus-visible:ring-brass-400/60'
    : 'focus-visible:ring-cyan-300/60';
  const handleRingClass = isOg ? 'border-brass-400/80' : 'border-cyan-300/60';
  const handleDotClass = isOg ? 'bg-brass-400' : 'bg-cyan-300';
  const loupeBorderClass = isOg ? 'border-brass-400/70' : 'border-cyan-300/60';
  const loupeCrosshairClass = isOg ? 'bg-brass-400/90' : 'bg-cyan-300/90';
  const loupeCenterClass = isOg ? 'bg-brass-400' : 'bg-cyan-300';
  const primaryApplyClass = isOg
    ? 'bg-brass-400 px-5 py-2.5 text-sm font-semibold text-ink-950 transition-colors hover:bg-brass-300'
    : 'bg-cyan-300 px-5 py-2.5 text-sm font-semibold text-ink-950 transition-colors hover:bg-cyan-200';
  const actionBtnHoverClass = isOg
    ? 'hover:border-brass-400/50 hover:bg-white/10'
    : 'hover:border-cyan-300/40 hover:bg-white/10';
  const actionIconHoverClass = isOg ? 'group-hover:text-brass-300' : 'group-hover:text-cyan-200';

  // Single scroller: the parent review queue (`[data-scan-queue]`) owns the
  // only scroll container — this card never nests its own (no max-h, no
  // overflow, no padding of its own; the queue's padding + safe-area apply).
  return (
    <div
      className="space-y-3 text-white"
      style={{ colorScheme: 'dark' }}
      onKeyDown={(event) => {
        if (adjusting && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancelAdjust();
        }
      }}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {focusedHandle && loupeImagePoint
          ? `${Math.round((loupeImagePoint.x / safeW) * 100)} percent across, ${Math.round((loupeImagePoint.y / safeH) * 100)} percent down`
          : ''}
      </span>
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-medium text-white">{pageLabel}</p>
        <p
          data-review-progress
          aria-label={progressLabel}
          className="text-xs tabular-nums text-white/65"
        >
          {progressLabel}
        </p>
      </div>

      {/* Single canvas: adjust mode edits the photo; otherwise the result view
          shows ONLY the warped auto-crop (one img, never a second canvas). */}
      {!adjusting && onPageSizeChange && (
        <fieldset className="flex items-center gap-2 text-sm">
          <legend className="sr-only">PDF page size</legend>
          {(['fit', 'standard'] as const).map((size) => (
            <button
              key={size}
              type="button"
              aria-pressed={size === pageSize}
              onClick={() => onPageSizeChange(size)}
              className={pageSizeBtnClass}
            >
              {size === 'fit' ? 'Fit image' : 'A4'}
            </button>
          ))}
        </fieldset>
      )}
      {invalid ? (
        <p role="alert" className="border border-red-400/30 bg-red-500/10 p-4 text-sm text-red-200">
          {note ?? 'This image could not be prepared. Remove it and add a replacement.'}
        </p>
      ) : adjusting && draft !== null ? (
        <div className="bg-black/40 p-6">
          <div ref={heroRef} data-crop-adjust className="relative bg-ink-950">
            <img
              ref={photoImgRef}
              src={photoUrl}
              alt="Original photo with adjustable crop outline"
              className="block max-h-[50dvh] w-full object-contain"
              draggable={false}
            />
            {/* Gated on the measured content rect (L-25): no rect, no
              overlay — the %-fallback is deleted, so handles can never sit
              on black-bar pixels. The hero photo still renders underneath,
              so measurement proceeds. */}
            {contentRect !== null && (
              <svg
                viewBox={`0 0 ${safeW} ${safeH}`}
                preserveAspectRatio="none"
                aria-hidden={false}
                aria-label="Adjustable crop outline"
                style={overlaySvgStyle}
                className="pointer-events-none absolute"
              >
                <path
                  d={
                    `M0 0H${safeW}V${safeH}H0Z ` +
                    `M${draft.topLeft.x} ${draft.topLeft.y}` +
                    `L${draft.topRight.x} ${draft.topRight.y}` +
                    `L${draft.bottomRight.x} ${draft.bottomRight.y}` +
                    `L${draft.bottomLeft.x} ${draft.bottomLeft.y}Z`
                  }
                  fill="rgba(0, 0, 0, 0.55)"
                  fillRule="evenodd"
                />
                <polygon
                  points={quadPointsAttr(draft)}
                  fill="none"
                  stroke="black"
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                />
                <polygon
                  points={quadPointsAttr(draft)}
                  fill="none"
                  stroke="white"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}
            {contentRect !== null && (
              <div className="absolute inset-0">
                {(Object.keys(HANDLE_TO_CORNER) as HandleKey[]).map((key) => {
                  const corner = HANDLE_TO_CORNER[key];
                  const point = draft[corner];
                  const pctX = safeW > 0 ? Math.round((point.x / safeW) * 100) : 0;
                  const pctY = safeH > 0 ? Math.round((point.y / safeH) * 100) : 0;
                  return (
                    <button
                      key={key}
                      type="button"
                      data-crop-handle={key}
                      aria-label={`${CORNER_LABEL[corner]}, ${pctX} percent across, ${pctY} percent down. Use arrow keys to move.`}
                      style={handlePosStyle(point.x, point.y)}
                      className={`absolute inline-flex h-11 w-11 min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-transparent text-white focus:outline-none focus-visible:ring-2 ${handleFocusRingClass}`}
                      onPointerDown={(e) => downOnHandle(e, key)}
                      onPointerMove={moveHandle}
                      onPointerUp={endHandle}
                      onPointerCancel={endHandle}
                      onLostPointerCapture={endHandle}
                      onFocus={() => setFocusedHandle({ kind: 'corner', key })}
                      onBlur={() =>
                        setFocusedHandle((prev) =>
                          prev !== null && prev.kind === 'corner' && prev.key === key ? null : prev,
                        )
                      }
                      onKeyDown={(e) => {
                        const delta = e.shiftKey ? 10 : 1;
                        if (e.key === 'ArrowLeft') {
                          e.preventDefault();
                          stepCorner(key, -delta, 0);
                        } else if (e.key === 'ArrowRight') {
                          e.preventDefault();
                          stepCorner(key, delta, 0);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          stepCorner(key, 0, -delta);
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          stepCorner(key, 0, delta);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelAdjust();
                        }
                      }}
                    >
                      <span
                        aria-hidden
                        className={`inline-flex items-center justify-center rounded-full border border-solid bg-white/[0.06] shadow-soft ${handleRingClass}`}
                        style={{ width: handleVisual, height: handleVisual }}
                      >
                        <span
                          aria-hidden
                          className={`rounded-full ${handleDotClass}`}
                          style={{ width: handleDot, height: handleDot }}
                        />
                      </span>
                    </button>
                  );
                })}
                {MID_EDGES.map((edge) => {
                  const mid = midPoint(edge);
                  if (mid === null) return null;
                  const pctX = safeW > 0 ? Math.round((mid.x / safeW) * 100) : 0;
                  const pctY = safeH > 0 ? Math.round((mid.y / safeH) * 100) : 0;
                  return (
                    <button
                      key={`mid-${edge}`}
                      type="button"
                      data-crop-handle-mid={edge}
                      aria-label={`${MID_LABEL[edge]}, ${pctX} percent across, ${pctY} percent down. Use arrow keys to move.`}
                      style={handlePosStyle(mid.x, mid.y)}
                      className={`absolute inline-flex h-11 w-11 min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md bg-transparent text-white focus:outline-none focus-visible:ring-2 ${handleFocusRingClass}`}
                      onPointerDown={(e) => downOnHandle(e, edge)}
                      onPointerMove={moveHandle}
                      onPointerUp={endHandle}
                      onPointerCancel={endHandle}
                      onLostPointerCapture={endHandle}
                      onFocus={() => setFocusedHandle({ kind: 'mid', key: edge })}
                      onBlur={() =>
                        setFocusedHandle((prev) =>
                          prev !== null && prev.kind === 'mid' && prev.key === edge ? null : prev,
                        )
                      }
                      onKeyDown={(e) => {
                        const delta = e.shiftKey ? 10 : 1;
                        if (e.key === 'ArrowLeft') {
                          e.preventDefault();
                          stepMid(edge, -delta, 0);
                        } else if (e.key === 'ArrowRight') {
                          e.preventDefault();
                          stepMid(edge, delta, 0);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          stepMid(edge, 0, -delta);
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          stepMid(edge, 0, delta);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelAdjust();
                        }
                      }}
                    >
                      <span
                        aria-hidden
                        className={`inline-flex items-center justify-center rounded-full border border-solid bg-white/[0.06] shadow-soft ${handleRingClass}`}
                        style={{ width: handleVisual, height: handleVisual }}
                      >
                        <span
                          aria-hidden
                          className={`rounded-full ${handleDotClass}`}
                          style={{ width: handleDot, height: handleDot }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {loupeBox !== null && loupeImagePoint !== null && (
              <div
                data-loupe
                aria-hidden="true"
                className={`pointer-events-none absolute z-10 overflow-hidden rounded-full border-2 bg-ink-950 shadow-soft ${loupeBorderClass}`}
                style={{
                  left: loupeBox.left,
                  top: loupeBox.top,
                  width: LOUPE_SIZE,
                  height: LOUPE_SIZE,
                }}
              >
                <canvas
                  ref={loupeCanvasRef}
                  width={LOUPE_SIZE}
                  height={LOUPE_SIZE}
                  className="block h-full w-full rounded-full"
                />
                <div data-loupe-crosshair className="pointer-events-none absolute inset-0">
                  <div
                    className={`absolute left-1/2 top-0 h-full w-px -translate-x-1/2 ${loupeCrosshairClass}`}
                  />
                  <div
                    className={`absolute left-0 top-1/2 h-px w-full -translate-y-1/2 ${loupeCrosshairClass}`}
                  />
                  <div
                    className={`absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${loupeCenterClass}`}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      ) : preparedPage && !detecting ? (
        <OutputPage image={preparedPage} size={pageSize} />
      ) : (
        <div
          data-crop-result
          className="relative w-full max-h-[45dvh] bg-ink-950 p-4"
          style={{ aspectRatio: `${safeW} / ${safeH}` }}
        >
          {detecting ? (
            <>
              {/* Paint the queued photo immediately; detection then swaps to
                  the processed result. A blank dark box made review entry feel
                  slower than the work actually was. */}
              <img
                key="detecting-photo"
                data-crop-result-img
                src={photoUrl}
                alt="Photo being processed"
                className="absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] object-contain opacity-70"
                draggable={false}
              />
            </>
          ) : verdict === 'original' ? (
            <>
              <img
                key="original"
                data-crop-result-img
                src={photoUrl}
                alt="Original photo — unprocessed"
                className="absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] object-contain"
                draggable={false}
              />
            </>
          ) : warpedUrl !== null ? (
            <>
              <img
                key={warpedUrl}
                data-crop-result-img
                src={warpedUrl}
                alt="Auto-crop result preview"
                className="absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] object-contain"
                draggable={false}
              />
            </>
          ) : corners === null ? (
            // No detection and no warp yet: show the ORIGINAL photo as the
            // single canvas (same one-img contract) with the honest caption.
            // A review with no image is a dead end — waitForResultImg,
            // adjust seeding, and the user's own eyes all need pixels.
            // (Distinct from the Use-original verdict above: no chip here.)
            <>
              <img
                key="photo-fallback"
                data-crop-result-img
                src={photoUrl}
                alt="Original photo — no auto-crop found"
                className="absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] object-contain"
                draggable={false}
              />
            </>
          ) : (
            <>
              {/* Corners exist but the warp is still running: keep the photo
                  visible with an honest status chip instead of a blank box. */}
              <img
                key="warp-pending-photo"
                data-crop-result-img
                src={photoUrl}
                alt="Photo being processed"
                className="absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] object-contain opacity-70"
                draggable={false}
              />
            </>
          )}
        </div>
      )}
      {!invalid &&
        !adjusting &&
        (detecting || verdict === 'original' || corners === null || warpedUrl === null) && (
          <p
            data-crop-status
            role={
              detecting || (verdict !== 'original' && corners !== null && warpedUrl === null)
                ? 'status'
                : undefined
            }
            className="text-xs font-medium text-white/65"
          >
            {detecting
              ? 'Detecting crop…'
              : verdict === 'original'
                ? 'Original photo — unprocessed'
                : corners === null
                  ? 'Auto-detect found no page — adjust to crop manually.'
                  : warpFailed
                    ? 'Auto-crop failed — use original'
                    : 'Processing auto-crop…'}
          </p>
        )}
      {!invalid && note !== null && <p className="text-xs text-white/65">{note}</p>}

      {adjusting && (
        <p className="text-xs text-white/65">
          Drag a handle or focus one and use the arrow keys (Shift for larger steps). Escape
          cancels.
        </p>
      )}

      <div className="space-y-2">
        {adjusting && onNextPage === undefined && (
          <button
            type="button"
            onClick={applyDraft}
            disabled={degenerateDims}
            className={`inline-flex min-h-[44px] w-full items-center justify-center rounded-xl disabled:opacity-40 ${primaryApplyClass}`}
          >
            Apply
          </button>
        )}
        {adjusting && onNextPage !== undefined && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={applyDraft}
              disabled={degenerateDims}
              className={`inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl disabled:opacity-40 ${primaryApplyClass}`}
            >
              Apply
            </button>
            <button
              type="button"
              data-adjust-next
              aria-label="Next page"
              onClick={() => {
                // Dirty-draft guard: never silently drop an un-applied
                // adjust — auto-keep the draft (the same emission as
                // Apply) before navigating. Degenerate dims skip the keep
                // (Apply itself is disabled there: nothing keepable).
                if (draft !== null && !degenerateDims) {
                  const baseline = corners ?? fullFrameCorners(safeW, safeH);
                  if (JSON.stringify(draft) !== JSON.stringify(baseline)) {
                    onAdjustApply(cloneCorners(draft));
                  }
                }
                cancelAdjust();
                onNextPage?.();
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/15 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              Next page
            </button>
          </div>
        )}
        {adjusting && (
          <button
            type="button"
            onClick={cancelAdjust}
            className="min-h-[44px] w-full text-sm font-medium text-white"
          >
            Cancel
          </button>
        )}
        <div
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          role="group"
          aria-label="Review actions"
        >
          {!adjusting ? (
            <button
              type="button"
              aria-label="Adjust corners"
              disabled={verdictDisabled || degenerateDims}
              onClick={enterAdjust}
              className={`inline-flex h-11 min-h-[44px] w-full min-w-[44px] group items-center justify-center rounded-xl border border-white/15 text-white transition-colors disabled:opacity-40 ${actionBtnHoverClass}`}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`h-5 w-5 transition-colors ${actionIconHoverClass}`}
              >
                <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                <path d="M2 6h14a2 2 0 0 1 2 2v14" />
              </svg>
              <span className="ml-2 text-xs">Adjust corners</span>
            </button>
          ) : (
            <button
              type="button"
              aria-label="Reset to auto"
              disabled={corners === null}
              title={
                corners === null ? 'No auto-detection for this page' : 'Reseed from auto-detection'
              }
              onClick={() => {
                if (corners !== null) setDraft(cloneCorners(corners));
              }}
              className={`inline-flex h-11 min-h-[44px] w-full min-w-[44px] group items-center justify-center rounded-xl border border-white/15 text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${actionBtnHoverClass}`}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`h-5 w-5 transition-colors ${actionIconHoverClass}`}
              >
                <path d="M3 12a9 9 0 1 0 2.64-6.36" />
                <path d="M3 3v6h6" />
              </svg>
              <span className="ml-2 text-xs">Reset to auto</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Re-detect"
            data-redetect
            disabled={redetecting || adjusting}
            onClick={redetect}
            className={`inline-flex h-11 min-h-[44px] w-full min-w-[44px] group items-center justify-center rounded-xl border border-white/15 text-white transition-colors disabled:cursor-wait disabled:opacity-40 ${actionBtnHoverClass}`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={`h-5 w-5 transition-colors ${actionIconHoverClass}`}
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
            <span className="ml-2 text-xs">Re-detect</span>
          </button>
          <button
            type="button"
            aria-label={verdict === 'original' ? 'Use auto-crop' : 'Use original'}
            disabled={verdictDisabled || adjusting}
            onClick={chooseOriginal}
            className={`inline-flex h-11 min-h-[44px] w-full min-w-[44px] group items-center justify-center rounded-xl border border-white/15 text-white transition-colors disabled:opacity-40 ${actionBtnHoverClass}`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={`h-5 w-5 transition-colors ${actionIconHoverClass}`}
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="9" cy="9" r="2" />
              <path d="m21 15-4.5-4.5L6 21" />
            </svg>
            <span className="ml-2 text-xs">
              {verdict === 'original' ? 'Use auto-crop' : 'Use original'}
            </span>
          </button>
          <button
            type="button"
            aria-label={invalid ? 'Remove unreadable page' : 'Discard'}
            disabled={adjusting}
            onClick={onDiscard}
            className="inline-flex h-11 min-h-[44px] w-full min-w-[44px] items-center justify-center rounded-xl border border-red-400/30 text-red-200 transition-colors hover:bg-red-500/10 disabled:opacity-40"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-5 w-5"
            >
              <path d="M3 6h18" />
              <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
            </svg>
            <span className="ml-2 text-xs">{invalid ? 'Remove page' : 'Discard'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function OutputPage({
  image,
  size,
}: {
  image: NonNullable<ScanicReviewProps['preparedPage']>;
  size: ScanPageSize;
}) {
  const page = scanPageLayout(image.width, image.height, size, image.dpi);
  return (
    <div data-crop-result className="grid place-items-center bg-neutral-800 p-4">
      <div
        data-output-page={size}
        className="relative max-w-full bg-white outline outline-1 outline-white/50"
        style={{
          width: `min(100%, ${(45 * page.width) / page.height}dvh)`,
          aspectRatio: `${page.width} / ${page.height}`,
        }}
      >
        <img
          data-crop-result-img
          src={image.url}
          alt="PDF page preview"
          draggable={false}
          className="absolute block"
          style={{
            left: `${(100 * page.x) / page.width}%`,
            top: `${(100 * page.y) / page.height}%`,
            width: `${(100 * page.imageWidth) / page.width}%`,
            height: `${(100 * page.imageHeight) / page.height}%`,
          }}
        />
      </div>
    </div>
  );
}
