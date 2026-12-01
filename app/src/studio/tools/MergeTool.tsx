import { memo, useCallback, useRef, useState } from 'react';
import { motion, Reorder, useDragControls, type DragControls } from 'framer-motion';
import {
  Button,
  ErrorBlock,
  Progress,
  StageLine,
  ToolHeading,
  formatBytes,
} from '../components/ui';
import ContinueCard from '../components/ContinueCard';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { runStudioOperation, type StudioOutput, type StudioJob } from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';

/** Total input budget for one merge (engine + memory guard). */
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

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
  onRemove,
  onMoveKey,
}: {
  file: { id: string; name: string; sizeBytes: number; pageCount: number };
  index: number;
  onRemove: (id: string) => void;
  onMoveKey: (index: number, dir: -1 | 1) => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={file.id}
      dragListener={false}
      dragControls={controls}
      className="list-none relative"
      style={{ touchAction: 'pan-y' }}
      whileDrag={{
        scale: 1.02,
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.85)',
      }}
    >
      {/* Entrance runs on an inner wrapper so it never fights the reorder
          layout transform framer-motion owns on the item itself. Critically
          damped: a list that fades in should not carry momentum. */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          type: 'spring',
          stiffness: 320,
          damping: 34,
          delay: Math.min(index * 0.05, 0.25),
        }}
      >
        <MergeRow
          file={file}
          index={index}
          onRemove={onRemove}
          onMoveKey={onMoveKey}
          dragControls={controls}
        />
      </motion.div>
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
  return (
    <div className="group flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.06] px-2 py-1.5 backdrop-blur-xl transition-colors hover:border-white/20 hover:bg-white/[0.09] sm:gap-3 sm:py-2.5 sm:pl-3">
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
        className="flex w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-white/[0.06] hover:text-cyan-200 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-1 focus-visible:ring-offset-black"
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
          className="transition-transform duration-300 group-hover:scale-110"
        >
          <circle cx="12" cy="6" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="12" cy="18" r="1.6" />
        </svg>
      </button>
      <span className="w-5 shrink-0 text-center font-mono text-[13px] tabular-nums text-white/50">
        {index + 1}
      </span>
      <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-cyan-200/80 transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-105 sm:flex">
        <DocIcon />
      </span>
      <div className="flex-1 min-w-0">
        <p className="truncate text-sm font-medium text-white">{file.name}</p>
        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-white/55">
          {formatBytes(file.sizeBytes)} · {file.pageCount} pages
        </p>
      </div>
      <button
        type="button"
        onClick={() => onRemove(file.id)}
        className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-1 focus-visible:ring-offset-black"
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
          className="transition-transform duration-200 group-hover:rotate-90"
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
  const [over, setOver] = useState(false);
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}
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
      className={
        'group relative flex min-h-[300px] w-full flex-col items-center justify-center gap-4 overflow-hidden rounded-3xl border-2 border-dashed p-8 text-center transition-colors sm:min-h-[380px] sm:p-12 ' +
        (over
          ? 'border-cyan-300/60 bg-cyan-400/[0.07]'
          : 'border-white/25 bg-white/[0.05] backdrop-blur-xl hover:border-cyan-300/40 hover:bg-white/[0.07]')
      }
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      />
      {/* sheen sweep — transform/opacity only */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 -translate-x-[140%] -skew-x-12 bg-gradient-to-r from-transparent via-white/10 to-transparent opacity-0 transition-all duration-700 ease-out group-hover:translate-x-[140%] group-hover:opacity-100"
      />
      <motion.span
        animate={over ? { y: -4, scale: 1.06 } : { y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 400, damping: 24 }}
        className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.08] text-cyan-200 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.7)] backdrop-blur-md"
      >
        <UploadIcon />
      </motion.span>
      <div className="relative">
        <p className="font-display text-lg font-semibold text-white">Drop your PDFs here</p>
        <p className="mt-1 text-sm text-white/55">or pick files — up to 100 MB total per merge.</p>
      </div>
      <span
        aria-hidden
        className="relative inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-medium text-ink-950 shadow-sm"
      >
        <DocIcon />
        Select PDFs
      </span>
      <span className="relative inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[11px] text-white/55">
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
    </motion.div>
  );
}

/* One batch stat: a small tile in the mobile 3-up strip, a plain labelled
   row in the desktop rail. Same DOM, no duplicated values. */
function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 lg:flex lg:items-baseline lg:justify-between lg:gap-3 lg:rounded-none lg:border-0 lg:bg-transparent lg:px-0 lg:py-0">
      <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-white/55 lg:text-sm lg:normal-case lg:tracking-normal lg:text-white/50">
        {label}
      </dt>
      <dd className="mt-0.5 font-mono text-sm tabular-nums text-white lg:mt-0">{value}</dd>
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
  return (
    <motion.aside
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.08 }}
      className="flex flex-col rounded-3xl border border-white/10 bg-white/[0.05] p-5 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.28)]"
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
        Before you merge
      </p>
      <ul className="mt-3.5 space-y-3.5">
        {FACTS.map((fact) => (
          <li key={fact.title} className="flex gap-3">
            <span
              aria-hidden
              className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300/70"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-white/85">{fact.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-white/55">{fact.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-auto border-t border-white/10 pt-3 text-[11px] leading-relaxed text-white/50">
        Tip: you can drop files straight onto the panel.
      </p>
    </motion.aside>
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
  const jobRef = useRef<StudioJob | null>(null);
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom, setContinuedFrom } = usePendingTransfer(
    setFiles,
    'multi',
  );

  const handleRemove = useCallback(
    (id: string) => {
      claimedRef.current = claimedRef.current.filter((d) => d.id !== id);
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

  return (
    <div className="pb-4">
      <ToolHeading
        icon={MERGE_ICON}
        name="Merge PDFs"
        desc="Combine two or more PDFs into one file. Drag a row to set the order first."
      />

      {filesError && (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-red-500/30 bg-red-500/[0.08] px-4 py-3 text-sm text-red-200"
        >
          {filesError}
        </p>
      )}

      {opening && (
        <p
          role="status"
          className="mb-4 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm text-white/60"
        >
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
                <p className="text-sm font-medium text-white/80">
                  {files.length < 2
                    ? '1 file selected — add one more PDF to merge'
                    : `${files.length} files selected — ready to merge`}
                </p>
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 font-mono text-[11px] tabular-nums text-white/55">
                    {totalPages} pages
                  </span>
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={working}
                    className="min-h-[44px] rounded-lg px-3 text-xs text-white/55 transition-colors hover:bg-white/[0.08] hover:text-white disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              {continuedFrom && (
                <p className="mb-3 flex items-start gap-2 rounded-xl border border-cyan-300/25 bg-cyan-400/[0.07] px-4 py-2.5 text-xs leading-relaxed text-cyan-100/80">
                  <span
                    aria-hidden
                    className="mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300"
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
                      onRemove={handleRemove}
                      onMoveKey={moveFileKey}
                    />
                  ))}
                </Reorder.Group>
              </fieldset>

              {/* add more */}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <motion.button
                  type="button"
                  disabled={opening || working}
                  onClick={() => moreInputRef.current?.click()}
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.985 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 28 }}
                  className="group inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-dashed border-white/25 px-4 py-2.5 text-sm font-medium text-white/70 transition-colors hover:border-cyan-300/40 hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60"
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
                    className="transition-transform duration-300 group-hover:rotate-90"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  Add more PDFs
                </motion.button>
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
                <span className="text-xs text-white/50">
                  {formatBytes(totalBytes)} of 100 MB used
                </span>
              </div>

              {notice && (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-cyan-300/25 bg-cyan-400/[0.07] px-4 py-2.5 text-xs leading-relaxed text-cyan-100/80">
                  <span
                    aria-hidden
                    className="mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300"
                  />
                  <span>{notice}</span>
                </p>
              )}
            </div>

            {/* Batch rail: summary + the one action that commits the merge. */}
            <motion.aside
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.05 }}
              className="space-y-3 lg:sticky lg:top-24"
            >
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.3)]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
                  Batch
                </p>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-sm lg:grid-cols-1">
                  <Stat label="Files" value={files.length} />
                  <Stat label="Pages" value={totalPages} />
                  <Stat label="Size" value={formatBytes(totalBytes)} />
                </dl>
                <div className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-3">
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
                    <p className="text-xs leading-relaxed text-white/55">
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

              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
                  Order
                </p>
                <p className="mt-2 text-xs leading-relaxed text-white/55">
                  The first row becomes the start of the merged file. Move rows with the handle, or
                  with ↑ / ↓ while a handle has focus.
                </p>
              </div>

              <p className="px-1 text-xs leading-relaxed text-white/50">
                Files stay on this device. Only the app shell uses the network.
              </p>
            </motion.aside>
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
