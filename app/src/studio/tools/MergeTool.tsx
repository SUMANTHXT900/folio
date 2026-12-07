import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Reorder, m, useDragControls, useReducedMotion, type DragControls } from 'framer-motion';
import {
  Button,
  ErrorBlock,
  IntakeAlert,
  Progress,
  StageLine,
  ToolHeading,
  continueStaggerDelay,
  formatBytes,
} from '../components/ui';
import ContinueCard from '../components/ContinueCard';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { runStudioOperation, type StudioOutput, type StudioJob } from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';
import { useTheme } from '../theme';

/** Total input budget for one merge (engine + memory guard). */
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const ENTER_LIMIT = 24;
const ENTER_SPRING = { type: 'spring', stiffness: 360, damping: 36 } as const;
const LAYOUT_SPRING = { type: 'spring', stiffness: 460, damping: 40 } as const;

const MERGE_ICON = (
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
    <path d="M3 6h18M3 12h12M3 18h6" />
  </svg>
);

function UploadIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M21 15v3a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-3" />
      <polyline points="16 8 12 4 8 8" />
      <line x1="12" x2="12" y1="4" y2="16" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function DocIcon() {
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
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

/* One merge row: drag starts ONLY from the handle (dragListener={false}).
   The item keeps `touch-action: pan-y` so vertical page scroll works on
   touch. Mirrors the PageGrid/RearrangeTool pattern. */
const MergeDragRow = memo(function MergeDragRow({
  file,
  index,
  dimmed,
  onRemove,
  onMoveKey,
  onDragStart,
  onDragEnd,
}: {
  file: { id: string; name: string; sizeBytes: number; pageCount: number };
  index: number;
  dimmed: boolean;
  onRemove: (id: string) => void;
  onMoveKey: (index: number, dir: -1 | 1) => void;
  onDragStart: (id: string) => void;
  onDragEnd: (id: string) => void;
}) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const controls = useDragControls();
  const draggingRef = useRef(false);
  const animateEnter = !reduceMotion && index < ENTER_LIMIT;
  const dragShadow =
    theme === 'og-paper'
      ? '0 16px 32px -12px rgba(23,19,14,0.2)'
      : '0 20px 40px -16px rgba(0,0,0,0.85)';

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        onDragEnd(file.id);
      }
    };
  }, [file.id, onDragEnd]);

  return (
    <Reorder.Item
      value={file.id}
      dragListener={false}
      dragControls={controls}
      dragElastic={reduceMotion ? 0 : 0.05}
      dragTransition={{ bounceStiffness: 520, bounceDamping: 42 }}
      className="list-none relative rounded-2xl"
      style={{ touchAction: 'pan-y' }}
      animate={{ opacity: dimmed ? 0.58 : 1 }}
      transition={{
        layout: reduceMotion ? { duration: 0.01 } : LAYOUT_SPRING,
        opacity: { duration: reduceMotion ? 0.01 : 0.15 },
      }}
      whileDrag={
        reduceMotion
          ? undefined
          : {
              scale: 1.015,
              boxShadow: dragShadow,
            }
      }
      onDragStart={() => {
        draggingRef.current = true;
        onDragStart(file.id);
      }}
      onDragEnd={() => {
        draggingRef.current = false;
        onDragEnd(file.id);
      }}
      onPointerCancel={() => {
        if (draggingRef.current) {
          draggingRef.current = false;
          onDragEnd(file.id);
        }
      }}
    >
      {/* Entrance runs on an inner wrapper so it never fights the reorder
          layout transform framer-motion owns on the item itself. Critically
          damped: a list that fades in should not carry momentum. */}
      <m.div
        initial={animateEnter ? { opacity: 0, y: 6 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={
          animateEnter ? { ...ENTER_SPRING, delay: continueStaggerDelay(index) } : { duration: 0 }
        }
      >
        <MergeRow
          file={file}
          index={index}
          onRemove={onRemove}
          onMoveKey={onMoveKey}
          dragControls={controls}
        />
      </m.div>
    </Reorder.Item>
  );
});

const MergeRow = memo(function MergeRow({
  file,
  index,
  onRemove,
  onMoveKey,
  dragControls,
}: {
  file: { id: string; name: string; sizeBytes: number; pageCount: number };
  index: number;
  onRemove: (id: string) => void;
  onMoveKey: (index: number, dir: -1 | 1) => void;
  dragControls: DragControls;
}) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const rowClass = isPaper
    ? 'border-paper-300 bg-paper-50 hover:border-paper-400 hover:bg-paper-50 shadow-soft'
    : isInk
      ? 'border-ink-700 bg-ink-800/70 hover:border-ink-600 hover:bg-ink-800'
      : 'border-white/10 bg-white/[0.05] hover:border-white/20 hover:bg-white/[0.08]';

  const handleClass = isPaper
    ? 'text-ink-400 hover:bg-paper-200 hover:text-brass-600 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60 focus-visible:ring-offset-1 focus-visible:ring-offset-paper-50'
    : isInk
      ? 'text-ink-300 hover:bg-ink-700 hover:text-brass-300 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60 focus-visible:ring-offset-1 focus-visible:ring-offset-ink-800'
      : 'text-white/50 hover:bg-white/[0.06] hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-1 focus-visible:ring-offset-black';

  const indexClass = isPaper ? 'text-brass-600' : isInk ? 'text-brass-300' : 'text-white/50';
  const iconClass = isPaper
    ? 'border-brass-500/20 bg-brass-400/15 text-brass-600'
    : isInk
      ? 'border-brass-400/25 bg-brass-400/15 text-brass-300'
      : 'border-white/10 bg-white/[0.05] text-cyan-200/80';
  const nameClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const metaClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const removeClass = isPaper
    ? 'text-ink-500 hover:bg-red-50 hover:text-red-700 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60 focus-visible:ring-offset-1 focus-visible:ring-offset-paper-50'
    : isInk
      ? 'text-ink-300 hover:bg-red-950/40 hover:text-red-300 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60 focus-visible:ring-offset-1 focus-visible:ring-offset-ink-800'
      : 'text-white/50 hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-1 focus-visible:ring-offset-black';

  return (
    <div
      className={`flex items-center gap-2 rounded-2xl border px-2 py-1.5 transition-colors sm:gap-3 sm:py-2.5 sm:pl-3 ${rowClass}`}
    >
      {/* Drag handle — the ONLY touch point that starts a drag. The rest of
          the row keeps the page's vertical scroll (pan-y). Keyboard: a real
          button (Tab-reachable) — arrows nudge, Enter/Space moves later.
          Pointer drag is unchanged. */}
      <button
        type="button"
        onPointerDown={(e) => dragControls.start(e)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onMoveKey(index, -1);
          } else if (
            e.key === 'ArrowDown' ||
            e.key === 'ArrowRight' ||
            e.key === 'Enter' ||
            e.key === ' '
          ) {
            e.preventDefault();
            onMoveKey(index, 1);
          }
        }}
        className={`flex w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 cursor-grab touch-none items-center justify-center rounded-lg transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.95] active:cursor-grabbing motion-reduce:transition-none ${handleClass}`}
        aria-label={`Reorder ${file.name}: arrow keys move, Enter moves later`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden
        >
          <circle cx="12" cy="6" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="12" cy="18" r="1.6" />
        </svg>
      </button>
      <span className={`w-5 shrink-0 text-center font-mono text-[13px] tabular-nums ${indexClass}`}>
        {index + 1}
      </span>
      <span
        className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border sm:flex ${iconClass}`}
      >
        <DocIcon />
      </span>
      <div className="flex-1 min-w-0">
        <p className={`truncate text-sm font-medium ${nameClass}`}>{file.name}</p>
        <p className={`mt-0.5 font-mono text-[11px] tabular-nums ${metaClass}`}>
          {formatBytes(file.sizeBytes)} · {file.pageCount} pages
        </p>
      </div>
      <button
        type="button"
        onClick={() => onRemove(file.id)}
        className={`flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.95] motion-reduce:transition-none ${removeClass}`}
        aria-label={`Remove ${file.name}`}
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
          aria-hidden
        >
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
});

/* Glass drop target. Local to this tool: it keeps the studio's white-on-glass
   language with a taller, merge-first surface, and it keeps the exact title +
   input `aria-label` the tests and E2E depend on. */
function MergeDropSurface({ onFiles }: { onFiles: (files: File[]) => void }) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const [over, setOver] = useState(false);
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const isOg = isPaper || isInk;

  const surfaceClass = isOg
    ? over
      ? 'border-brass-400 bg-brass-400/[0.08] shadow-[0_0_0_5px_color-mix(in_srgb,var(--color-brass-400)_16%,transparent)]'
      : isPaper
        ? 'border-brass-500/35 bg-paper-50/70 hover:border-brass-400/60 hover:bg-paper-50'
        : 'border-brass-400/25 bg-ink-800/40 hover:border-brass-400/60 hover:bg-ink-800/60'
    : over
      ? 'border-cyan-300/60 bg-cyan-400/[0.07]'
      : 'border-white/25 bg-white/[0.04] backdrop-blur-xl hover:border-cyan-300/40 hover:bg-white/[0.07]';

  const iconBoxClass = isPaper
    ? 'border-black/5 bg-ink-900 text-paper-50 shadow-sm'
    : isInk
      ? 'border-white/10 bg-paper-100 text-ink-900 shadow-sm'
      : 'border-white/15 bg-white/[0.08] text-cyan-200 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.7)]';

  const titleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const hintClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const ctaClass = isPaper
    ? 'bg-ink-900 font-medium text-paper-50 shadow-sm'
    : isInk
      ? 'bg-paper-50 font-medium text-ink-900 shadow-sm'
      : 'bg-cyan-300 font-semibold text-ink-950 shadow-sm';
  const pillClass = isPaper
    ? 'border-brass-500/20 bg-brass-400/[0.07] text-ink-500'
    : isInk
      ? 'border-brass-400/20 bg-brass-400/[0.09] text-ink-300'
      : 'border-white/10 bg-white/[0.05] text-white/60';

  return (
    <m.div
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0.01 } : ENTER_SPRING}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length) onFiles(dropped);
      }}
      className={`relative flex min-h-[300px] w-full flex-col items-center justify-center gap-4 overflow-hidden rounded-3xl border-2 border-dashed p-8 text-center transition-colors sm:min-h-[380px] sm:p-12 ${surfaceClass}`}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 ${isPaper ? 'opacity-[0.05]' : isInk ? 'opacity-[0.07]' : 'opacity-[0.06]'}`}
        style={{
          backgroundImage: isOg
            ? 'radial-gradient(circle at 1px 1px, var(--color-brass-500) 1px, transparent 0)'
            : 'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      />
      <m.span
        animate={over && !reduceMotion ? { y: -3, scale: 1.05 } : { y: 0, scale: 1 }}
        transition={
          reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 400, damping: 28 }
        }
        className={`relative flex h-14 w-14 items-center justify-center rounded-2xl border ${iconBoxClass}`}
      >
        <UploadIcon />
      </m.span>
      <div className="relative">
        <p className={`font-display text-lg font-semibold ${titleClass}`}>Drop your PDFs here</p>
        <p className={`mt-1 text-sm ${hintClass}`}>or pick files — up to 100 MB total per merge.</p>
      </div>
      <span
        aria-hidden
        className={`relative inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm ${ctaClass}`}
      >
        <DocIcon />
        Select PDFs
      </span>
      <span
        className={`relative inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] ${pillClass}`}
      >
        <LockIcon />
        PDF only · stays on this device
      </span>
      <input
        type="file"
        accept="application/pdf"
        multiple
        aria-label="Select PDFs"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          if (picked.length) onFiles(picked);
          e.target.value = '';
        }}
      />
    </m.div>
  );
}

/* One batch stat: a small tile in the mobile 3-up strip, a plain labelled
   row in the desktop rail. Same DOM, no duplicated values. */
function Stat({ label, value }: { label: string; value: string | number }) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const boxClass = isPaper
    ? 'border-paper-300/70 bg-paper-100/70'
    : isInk
      ? 'border-ink-700 bg-ink-900/60'
      : 'border-white/10 bg-white/[0.04]';
  const dtClass = isPaper
    ? 'text-ink-500'
    : isInk
      ? 'text-ink-300'
      : 'text-white/55 lg:text-white/50';
  const ddClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  return (
    <div
      className={`rounded-xl border px-2.5 py-1.5 lg:flex lg:items-baseline lg:justify-between lg:gap-3 lg:rounded-none lg:border-0 lg:bg-transparent lg:px-0 lg:py-0 ${boxClass}`}
    >
      <dt
        className={`text-[10px] font-medium uppercase tracking-[0.12em] lg:text-sm lg:normal-case lg:tracking-normal ${dtClass}`}
      >
        {label}
      </dt>
      <dd className={`mt-0.5 font-mono text-sm tabular-nums lg:mt-0 ${ddClass}`}>{value}</dd>
    </div>
  );
}

const FACTS: { title: string; body: string }[] = [
  {
    title: 'Order is yours',
    body: 'Rows merge from top to bottom. Drag a row’s handle, or focus it and press ↑ / ↓.',
  },
  {
    title: 'Stays on this device',
    body: 'The PDFs are read and written in this browser. Only the app shell uses the network.',
  },
  {
    title: 'Batch limit',
    body: 'Up to 100 MB of input per merge. Split a very large set into two runs.',
  },
];

function MergeFacts() {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const asideClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 shadow-soft backdrop-blur'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 shadow-soft backdrop-blur'
      : 'border-white/10 bg-white/[0.05] shadow-[0_8px_32px_rgba(0,0,0,0.28)] backdrop-blur-xl';
  const headingClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65';
  const dotClass = isPaper ? 'bg-brass-500' : isInk ? 'bg-brass-300' : 'bg-cyan-300/70';
  const titleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white/85';
  const bodyClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const tipClass = isPaper
    ? 'border-paper-200 text-ink-500'
    : isInk
      ? 'border-ink-700 text-ink-300'
      : 'border-white/10 text-white/60';

  return (
    <m.aside
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0.01 } : { ...ENTER_SPRING, delay: 0.06 }}
      className={`flex flex-col rounded-3xl border p-5 ${asideClass}`}
    >
      <h2 className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${headingClass}`}>
        Before you merge
      </h2>
      <ul className="mt-3.5 space-y-3.5">
        {FACTS.map((fact) => (
          <li key={fact.title} className="flex gap-3">
            <span
              aria-hidden
              className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`}
            />
            <div className="min-w-0">
              <p className={`text-sm font-medium ${titleClass}`}>{fact.title}</p>
              <p className={`mt-0.5 text-xs leading-relaxed ${bodyClass}`}>{fact.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className={`mt-auto border-t pt-3 text-[11px] leading-relaxed ${tipClass}`}>
        Tip: you can drop files straight onto the panel.
      </p>
    </m.aside>
  );
}

/* ------------------------------------------------------------------ */
/* Cross-tool handoff (D-TOOLS-1): the shared `ContinueCard` + service  */
/* pending-transfer slot (`services/folio.ts`) own the completion and   */
/* staging side; this tool only consumes on mount (shared `usePendingTransfer` */
/* hook below) and passes its raw engine outputs through. Naming stays at   */
/* the existing `smartOutputName` call site, unchanged.                      */
/* ------------------------------------------------------------------ */

export default function MergeTool() {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const {
    files,
    setFiles,
    addFiles,
    remove,
    clear,
    notice,
    opening,
    error: filesError,
  } = usePdfFiles(MAX_TOTAL_BYTES);
  const moreInputRef = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState<{
    outputs: StudioOutput[];
    sourceName: string;
    /** Engine `StudioResult.durationMs` — display-only (D4), owned by the card's summary line. */
    durationMs: number;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [fraction, setFraction] = useState<number | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const handleDragStart = useCallback((id: string) => {
    setDraggingId(id);
  }, []);
  const handleDragEnd = useCallback((id: string) => {
    setDraggingId((curr) => (curr === id ? null : curr));
  }, []);
  const jobRef = useRef<StudioJob | null>(null);
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom, setContinuedFrom } = usePendingTransfer(
    setFiles,
    'multi',
  );

  useEffect(() => {
    if (working) {
      setDraggingId(null);
      return;
    }
    setDraggingId((curr) => (curr !== null && files.some((f) => f.id === curr) ? curr : null));
  }, [working, files]);

  useEffect(() => {
    if (draggingId === null) return;
    const cancel = () => setDraggingId(null);
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, [draggingId]);

  const activeDraggingId =
    !working && draggingId !== null && files.some((f) => f.id === draggingId) ? draggingId : null;

  const handleRemove = useCallback(
    (id: string) => {
      claimedRef.current = claimedRef.current.filter((d) => d.id !== id);
      setDraggingId((curr) => (curr === id ? null : curr));
      remove(id);
      // Stale-result discipline (Split/Rearrange/Metadata parity): the
      // completion card and any error describe the previous file set.
      setDone(null);
      setError(null);
    },
    [remove],
  );

  const handleClear = useCallback(() => {
    claimedRef.current = [];
    setContinuedFrom(null);
    setDraggingId(null);
    clear();
    setDone(null);
    setError(null);
  }, [clear]);

  // Keyboard reorder for the drag handles (AUD-4): swap the row at `index`
  // one step in `dir`. Out-of-range nudges keep the previous array.
  const moveFileKey = useCallback(
    (index: number, dir: -1 | 1) => {
      setFiles((prev) => {
        const j = index + dir;
        if (index < 0 || index >= prev.length || j < 0 || j >= prev.length) return prev;
        const next = [...prev];
        const a = next[index];
        const b = next[j];
        if (a === undefined || b === undefined) return prev;
        next[index] = b;
        next[j] = a;
        return next;
      });
    },
    [setFiles],
  );

  const onMerge = async () => {
    if (files.length < 2) return;
    if (files.reduce((sum, file) => sum + file.sizeBytes, 0) > MAX_TOTAL_BYTES) {
      setError(
        new Error(
          'These PDFs exceed the 100 MB total merge limit. Remove a file or use smaller PDFs.',
        ),
      );
      return;
    }
    ranRef.current = true;
    setWorking(true);
    setDone(null);
    setError(null);
    setFraction(null);
    try {
      const job = runStudioOperation(
        'pdf.merge',
        files.map((f) => f.id),
        {},
        {
          onProgress: (p) => {
            setStage(p.label);
            setFraction(p.fraction);
          },
        },
      );
      jobRef.current = job;
      const result = await job.done;
      jobRef.current = null;
      const out = result.outputs[0];
      if (out === undefined) throw new Error('Merge produced no output.');
      // Existing naming, unchanged: the smart `merge` default from the input
      // names. It doubles as the handoff `sourceName`, and labels the single
      // output so the ContinueCard download branch and the handed-off record
      // name the file exactly as the old DownloadCard did (Images parity).
      const sourceName = smartOutputName(
        'merge',
        files.map((f) => f.name),
      );
      setDone({
        outputs: [{ ...out, name: sourceName }],
        sourceName,
        durationMs: result.durationMs,
      });
    } catch (e: unknown) {
      const code = e instanceof Error ? (e as { code?: string }).code : undefined;
      if (code === 'CANCELLED') {
        setError(cancelledError('merge'));
      } else {
        setError(e);
      }
    } finally {
      setWorking(false);
      setStage(null);
      setFraction(null);
      jobRef.current = null;
    }
  };

  const onCancel = async () => {
    try {
      await jobRef.current?.cancel();
    } catch {
      // The job settles the UI via onMerge's catch/finally.
    }
  };

  const handleBackToEdit = useCallback(() => {
    setDone(null);
  }, []);

  // Cancel the running job when the user navigates away
  useCancelOnUnmount(jobRef);

  const totalBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const totalPages = files.reduce((sum, file) => sum + file.pageCount, 0);

  const openingClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 text-ink-300'
      : 'border-white/10 bg-white/[0.05] text-white/60';
  const listHeaderClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white/80';
  const pageCountBadgeClass = isPaper
    ? 'border-paper-300 bg-paper-50 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-800 text-ink-300'
      : 'border-white/10 bg-white/[0.06] text-white/55';
  const clearAllClass = isPaper
    ? 'text-ink-500 hover:bg-red-50 hover:text-red-700 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60'
    : isInk
      ? 'text-ink-300 hover:bg-red-950/30 hover:text-red-300 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60'
      : 'text-white/55 hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60';
  const infoBannerClass = isPaper
    ? 'border-brass-500/25 bg-brass-400/[0.07] text-brass-600'
    : isInk
      ? 'border-brass-400/25 bg-brass-400/[0.07] text-brass-300'
      : 'border-cyan-300/25 bg-cyan-400/[0.07] text-cyan-100/80';
  const infoDotClass = isPaper ? 'bg-brass-500' : isInk ? 'bg-brass-300' : 'bg-cyan-300';
  const addMoreClass = isPaper
    ? 'border-brass-500/40 text-ink-700 hover:border-brass-400/60 hover:bg-brass-400/[0.07] hover:text-ink-900 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60'
    : isInk
      ? 'border-brass-400/30 text-paper-100 hover:border-brass-400/60 hover:bg-brass-400/[0.08] hover:text-paper-50 folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60'
      : 'border-white/25 text-white/75 hover:border-cyan-300/40 hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60';
  const mutedTextClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const mutedSubtleClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const usedBytesClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/50';
  const railCardClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/80 shadow-soft backdrop-blur'
    : isInk
      ? 'border-ink-700 bg-ink-800/60 shadow-soft backdrop-blur'
      : 'border-white/10 bg-white/[0.05] shadow-[0_8px_32px_rgba(0,0,0,0.3)] backdrop-blur-xl';
  const orderCardClass = isPaper
    ? 'border-paper-300/70 bg-paper-50/70'
    : isInk
      ? 'border-ink-700 bg-ink-800/40'
      : 'border-white/10 bg-white/[0.04]';
  const railHeadingClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65';
  const dividerClass = isPaper ? 'border-paper-200' : isInk ? 'border-ink-700' : 'border-white/10';

  return (
    <div className="pb-4">
      <ToolHeading
        icon={MERGE_ICON}
        name="Merge PDFs"
        desc="Combine two or more PDFs into one file. Drag a row to set the order first."
      />

      {filesError && <IntakeAlert message={filesError} />}

      {opening && (
        <p role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm ${openingClass}`}>
          Opening PDFs…
        </p>
      )}

      {files.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-stretch lg:gap-8">
          <MergeDropSurface onFiles={addFiles} />
          <MergeFacts />
        </div>
      ) : (
        <>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-8">
            <div className="min-w-0">
              {/* file list header */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <p className={`text-sm font-medium ${listHeaderClass}`}>
                  {files.length < 2
                    ? '1 file selected — add one more PDF to merge'
                    : `${files.length} files selected — ready to merge`}
                </p>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-1 font-mono text-[11px] tabular-nums ${pageCountBadgeClass}`}
                  >
                    {totalPages} pages
                  </span>
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={working}
                    className={`min-h-[44px] rounded-lg px-3 text-xs transition-colors disabled:pointer-events-none disabled:opacity-40 ${clearAllClass}`}
                  >
                    Clear all
                  </button>
                </div>
              </div>

              {continuedFrom && (
                <p
                  className={`mb-3 flex items-start gap-2 rounded-xl border px-4 py-2.5 text-xs leading-relaxed ${infoBannerClass}`}
                >
                  <span
                    aria-hidden
                    className={`mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${infoDotClass}`}
                  />
                  <span>
                    Continued from{' '}
                    {continuedFrom.producedBy.charAt(0).toUpperCase() +
                      continuedFrom.producedBy.slice(1)}{' '}
                    — {continuedFrom.sourceName} is loaded below by reference (not re-uploaded).
                  </span>
                </p>
              )}

              {/* Stable id values: framer-motion diffs values by identity —
                  object values break reorder after any state refresh that
                  rebuilds handles; ids survive it. */}
              <fieldset disabled={working}>
                <Reorder.Group
                  axis="y"
                  values={files.map((f) => f.id)}
                  onReorder={(ids) => {
                    if (working) return;
                    setFiles((prev) => {
                      const byId = new Map(prev.map((f) => [f.id, f] as const));
                      return ids
                        .map((id) => byId.get(id))
                        .filter((f): f is (typeof prev)[number] => f !== undefined);
                    });
                  }}
                  className="flex flex-col gap-2"
                >
                  {files.map((f, i) => (
                    <MergeDragRow
                      key={f.id}
                      file={f}
                      index={i}
                      dimmed={activeDraggingId !== null && activeDraggingId !== f.id}
                      onRemove={handleRemove}
                      onMoveKey={moveFileKey}
                      onDragStart={handleDragStart}
                      onDragEnd={handleDragEnd}
                    />
                  ))}
                </Reorder.Group>
              </fieldset>

              {/* add more */}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <m.button
                  type="button"
                  disabled={opening || working}
                  onClick={() => moreInputRef.current?.click()}
                  whileHover={reduceMotion || opening || working ? undefined : { y: -1 }}
                  whileTap={reduceMotion || opening || working ? undefined : { scale: 0.985 }}
                  transition={
                    reduceMotion
                      ? { duration: 0.01 }
                      : { type: 'spring', stiffness: 400, damping: 28 }
                  }
                  className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-2.5 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 ${addMoreClass}`}
                >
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
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  Add more PDFs
                </m.button>
                <input
                  ref={moreInputRef}
                  type="file"
                  accept="application/pdf"
                  multiple
                  hidden
                  onChange={(e) => {
                    const fs = Array.from(e.target.files || []);
                    if (fs.length) addFiles(fs);
                    e.target.value = '';
                  }}
                />
                <span className={`text-xs ${usedBytesClass}`}>
                  {formatBytes(totalBytes)} of 100 MB used
                </span>
              </div>

              {notice && (
                <p
                  className={`mt-3 flex items-start gap-2 rounded-xl border px-4 py-2.5 text-xs leading-relaxed ${infoBannerClass}`}
                >
                  <span
                    aria-hidden
                    className={`mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${infoDotClass}`}
                  />
                  <span>{notice}</span>
                </p>
              )}
            </div>

            {/* Batch rail: summary + the one action that commits the merge. */}
            <m.aside
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduceMotion ? { duration: 0.01 } : { ...ENTER_SPRING, delay: 0.04 }}
              className="space-y-3 lg:sticky lg:top-24"
            >
              <div className={`rounded-2xl border p-4 ${railCardClass}`}>
                <h2
                  className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${railHeadingClass}`}
                >
                  Batch
                </h2>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-sm lg:grid-cols-1">
                  <Stat label="Files" value={files.length} />
                  <Stat label="Pages" value={totalPages} />
                  <Stat label="Size" value={formatBytes(totalBytes)} />
                </dl>
                <div className={`mt-3 flex flex-col gap-2 border-t pt-3 ${dividerClass}`}>
                  <Button
                    onClick={onMerge}
                    disabled={files.length < 2 || working || opening}
                    className="w-full whitespace-nowrap"
                  >
                    {working ? (
                      'Merging…'
                    ) : (
                      <>
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden
                        >
                          <path d="M3 6h18M3 12h12M3 18h6" />
                        </svg>
                        Merge {files.length} files
                      </>
                    )}
                  </Button>
                  {working && (
                    <Button variant="ghost" onClick={onCancel} className="w-full">
                      Cancel
                    </Button>
                  )}
                  {files.length < 2 && !working && (
                    <p className={`text-xs leading-relaxed ${mutedTextClass}`}>
                      Add another PDF to continue.
                    </p>
                  )}
                </div>

                {/* Single busy pattern: determinate Progress when a fraction is
                    known, otherwise the staged line — never both. */}
                {working && fraction !== null && (
                  <Progress value={fraction * 100} label={stage ?? undefined} />
                )}
                {working && fraction === null && stage !== null && <StageLine stage={stage} />}
              </div>

              <div className={`rounded-2xl border p-4 ${orderCardClass}`}>
                <h2
                  className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${railHeadingClass}`}
                >
                  Order
                </h2>
                <p className={`mt-2 text-xs leading-relaxed ${mutedSubtleClass}`}>
                  The first row becomes the start of the merged file. Move rows with the handle, or
                  with ↑ / ↓ while a handle has focus.
                </p>
              </div>

              <p className={`px-1 text-xs leading-relaxed ${mutedSubtleClass}`}>
                Files stay on this device. Only the app shell uses the network.
              </p>
            </m.aside>
          </div>

          {error !== null && <ErrorBlock error={error} />}
          {done && (
            <ContinueCard
              outputs={done.outputs}
              sourceName={done.sourceName}
              producedBy="merge"
              onBackToEdit={handleBackToEdit}
              durationMs={done.durationMs}
            />
          )}
        </>
      )}
    </div>
  );
}
