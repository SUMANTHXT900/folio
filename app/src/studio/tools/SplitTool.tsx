import { useEffect, useState, useMemo, memo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Button, Card, ErrorBlock, FileChip, Progress, ToolHeading } from '../components/ui';
import ContinueCard from '../components/ContinueCard';
import { smartSplitPartName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { usePageThumbs } from '../hooks/usePageThumbs';
import { useVisibleThumbs } from '../hooks/useVisibleThumbs';
import {
  runStudioOperation,
  thumbGridBox,
  type StudioOutput,
  type StudioJob,
} from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';

const PAGE_LIMIT = 24;

function SplitIcon() {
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
      <path d="M12 3v18" />
      <circle cx="6" cy="6" r="3" />
      <circle cx="18" cy="6" r="3" />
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

const ThumbTile = memo(function ThumbTile({
  src,
  index,
  kept,
  onToggle,
  onPreview,
}: {
  src: string;
  index: number;
  kept: boolean;
  onToggle: (i: number) => void;
  onPreview: (i: number) => void;
}) {
  // Gesture split (RearrangeTool parity): the thumbnail opens the large
  // page preview; only the explicit keep/remove pill toggles selection.
  // This keeps preview clicks from ever disturbing the kept count.
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}
      className={
        'group relative overflow-hidden rounded-xl border transition-[border-color,opacity] ' +
        (kept
          ? 'border-white/15 bg-white/[0.04] hover:border-cyan-300/45'
          : 'border-white/10 bg-white/[0.02] opacity-45 saturate-0 hover:opacity-70')
      }
    >
      <button
        type="button"
        onClick={() => onPreview(index)}
        aria-label={`Preview Page ${index + 1}`}
        className="block w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-300/60"
      >
        {src ? (
          <img
            src={src}
            alt={`Page ${index + 1}`}
            loading="eager"
            decoding="async"
            className="aspect-[3/4] w-full bg-white object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="aspect-[3/4] w-full animate-pulse bg-white/[0.06]" />
        )}
      </button>
      {kept && (
        <span
          aria-hidden
          className="pointer-events-none absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-md bg-cyan-300 text-ink-950 shadow-sm"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
      )}
      <button
        type="button"
        onClick={() => onToggle(index)}
        aria-label={`${kept ? 'Remove' : 'Keep'} Page ${index + 1}`}
        className={
          'absolute inset-x-0 bottom-0 flex min-h-[44px] items-center justify-center text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-300/70 ' +
          (kept
            ? 'bg-black/70 text-white/90 hover:bg-black/80'
            : 'bg-black/75 text-white/55 hover:bg-black/85')
        }
      >
        {kept ? `Page ${index + 1}` : 'removed'}
      </button>
    </motion.div>
  );
});

/* Glass drop target, local to this tool. Single-file intake keeps the exact
   title + input label the tests and E2E rely on. */
function SplitDropSurface({ onFiles }: { onFiles: (files: File[]) => void }) {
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
        <p className="font-display text-lg font-semibold text-white">Drop a PDF to split</p>
        <p className="mt-1 text-sm text-white/55">Pick one file — page previews render here.</p>
      </div>
      <span
        aria-hidden
        className="relative inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-medium text-ink-950 shadow-sm"
      >
        <DocIcon />
        Select PDF
      </span>
      <span className="relative inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[11px] text-white/55">
        <LockIcon />
        PDF only · stays on this device
      </span>
      <input
        type="file"
        accept="application/pdf"
        aria-label="Select PDF"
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

const FACTS: { title: string; body: string }[] = [
  {
    title: 'Keep or extract',
    body: 'Switch off the pages you don’t need, or type ranges and get one PDF per range.',
  },
  {
    title: 'Previews render here',
    body: 'Page thumbnails are drawn in this browser, so switching modes stays instant.',
  },
  {
    title: 'Stays on this device',
    body: 'The PDF never leaves this browser. Only the app shell uses the network.',
  },
];

function SplitFacts() {
  return (
    <motion.aside
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.08 }}
      className="flex flex-col rounded-3xl border border-white/10 bg-white/[0.05] p-5 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.28)]"
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
        Two ways to split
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
        Tip: a tap on a thumbnail only previews it — the kept count stays as it was.
      </p>
    </motion.aside>
  );
}

function FileCard({
  file,
  onRemove,
}: {
  file: { name: string; sizeBytes: number; pageCount: number };
  onRemove: () => void;
}) {
  return <FileChip name={file.name} size={file.sizeBytes} onRemove={onRemove} />;
}

/* One output stat: a small tile in the mobile 3-up strip, a plain labelled
   row in the desktop rail. Same DOM, no duplicated values. */
function Stat({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string | number;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 lg:flex lg:items-baseline lg:justify-between lg:gap-3 lg:rounded-none lg:border-0 lg:bg-transparent lg:px-0 lg:py-0">
      <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-white/55 lg:text-sm lg:normal-case lg:tracking-normal lg:text-white/50">
        {label}
      </dt>
      <dd
        className={
          'mt-0.5 font-mono text-sm tabular-nums lg:mt-0 ' +
          (accent ? 'text-cyan-200/90' : 'text-white')
        }
      >
        {value}
      </dd>
    </div>
  );
}

function ModeSwitch({
  mode,
  onChange,
}: {
  mode: 'pick' | 'ranges';
  onChange: (mode: 'pick' | 'ranges') => void;
}) {
  return (
    <div
      role="group"
      aria-label="Split mode"
      className="inline-flex w-full rounded-2xl border border-white/10 bg-white/[0.05] p-1 backdrop-blur-xl sm:w-auto"
    >
      {(['pick', 'ranges'] as const).map((value) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onChange(value)}
            aria-pressed={active}
            className={
              'relative min-h-[44px] flex-1 rounded-xl px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 sm:flex-none ' +
              (active ? 'text-ink-950' : 'text-white/50 hover:text-white/85')
            }
          >
            {active && (
              <motion.span
                layoutId="split-mode-pill"
                className="absolute inset-0 rounded-xl bg-white shadow-sm"
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              />
            )}
            <span className="relative">{value === 'pick' ? 'Pick pages' : 'By ranges'}</span>
          </button>
        );
      })}
    </div>
  );
}

function parseRanges(text: string): [number, number][] {
  return text
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p): [number, number] => {
      if (p.includes('-')) {
        const [a, b] = p.split('-').map((x) => parseInt(x, 10));
        return [a, b];
      }
      const n = parseInt(p, 10);
      return [n, n];
    })
    .filter(([a, b]) => !isNaN(a) && !isNaN(b));
}

export default function SplitTool() {
  const {
    files,
    addFiles,
    remove,
    setFiles,
    error: filesError,
    busy,
    opening,
    setBusy,
    setError,
  } = usePdfFiles();
  const file = files[0] ?? null;
  const { thumbs, load, fillAll, loading, progress, renderPreview, requestPages } = usePageThumbs();
  const [count, setCount] = useState(0);
  const [keep, setKeep] = useState<boolean[]>([]);
  const [mode, setMode] = useState<'pick' | 'ranges'>('pick');
  const [ranges, setRanges] = useState('');
  const [result, setResult] = useState<{
    outputs: StudioOutput[];
    sourceName: string;
    /** Engine `StudioResult.durationMs` — display-only (D4), owned by the card's summary line. */
    durationMs: number;
  } | null>(null);
  const [opError, setOpError] = useState<unknown>(null);
  const [preview, setPreview] = useState<number | null>(null);
  // Preview-dialog focus discipline (AUD-6): the Close button takes focus
  // on open, Escape closes, and focus returns to the opener on close.
  const previewCloseRef = useRef<HTMLButtonElement>(null);
  const previewPrevFocusRef = useRef<Element | null>(null);
  const isPreviewOpen = preview !== null;
  useEffect(() => {
    if (!isPreviewOpen) return;
    previewPrevFocusRef.current = document.activeElement;
    previewCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreview(null);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const prev = previewPrevFocusRef.current as HTMLElement | null;
      if (prev && document.contains(prev)) prev.focus();
    };
  }, [isPreviewOpen]);
  // Full-res preview URL per 1-based page number (F-23): the pick-grid
  // thumbs render at grid tier (~grid box), sharp in tiles but far too
  // small for the preview dialog — the dialog borrows the full-res render
  // (RearrangeTool parity) with the grid thumb as the loading fallback.
  // Service-owned borrows: never revoke, just drop the entry (the service
  // purges on close/evict).
  const [hiRes, setHiRes] = useState<Record<number, string>>({});
  const hiResRef = useRef(hiRes);
  hiResRef.current = hiRes;
  useEffect(() => {
    if (preview === null || !file) return;
    const pageNum = preview + 1;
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
  }, [preview, file, renderPreview]);
  const [showAll, setShowAll] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const jobRef = useRef<StudioJob | null>(null);
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom } = usePendingTransfer(setFiles, 'single');

  // Cancel the running job when the user navigates away.
  useCancelOnUnmount(jobRef);

  useEffect(() => {
    setResult(null);
    setOpError(null);
    setShowAll(false);
    setHiRes({});
    if (!file) {
      setKeep([]);
      setCount(0);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Pick-grid tier (F-23): tiles display far above list size, so the
        // window box is grid-derived — never the 64px-based list default.
        const t = await load(file.id, file.pageCount, PAGE_LIMIT, thumbGridBox());
        if (cancelled) return;
        setCount(t.length);
        setKeep(new Array(t.length).fill(true));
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

  const toggle = useCallback((i: number) => {
    setKeep((prev) => prev.map((v, idx) => (idx === i ? !v : v)));
  }, []);

  const keepCount = useMemo(() => keep.filter(Boolean).length, [keep]);
  const visibleThumbs = useMemo(() => {
    if (thumbs.length <= 30 || showAll) return thumbs;
    return thumbs.slice(0, PAGE_LIMIT);
  }, [thumbs, showAll]);
  const hiddenCount = thumbs.length - visibleThumbs.length;
  const visibleThumbsRef = useVisibleThumbs(thumbs, loading, requestPages, `${showAll}:${mode}`);
  const rangeCount = mode === 'ranges' ? parseRanges(ranges).length : 0;

  async function handleCreate() {
    if (!file) return;
    ranRef.current = true;
    setBusy(true);
    setError(null);
    setOpError(null);
    setResult(null);
    setFraction(null);
    setStage(null);
    try {
      if (mode === 'pick') {
        const kept = keep.map((v, i) => (v ? i + 1 : -1)).filter((i) => i >= 0);
        if (kept.length === 0) throw new Error('Select at least one page to keep');
        const job = runStudioOperation(
          'pdf.extract_pages',
          [file.id],
          { pages: kept },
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
        if (first === undefined) throw new Error('Split produced no output.');
        // Raw engine output by reference, labelled with the existing
        // smart part name — it doubles as the handoff `sourceName` feed:
        // `sourceName` stays the verbatim input name so the next tool
        // chains its smart name from the original, never stacked.
        setResult({
          sourceName: file.name,
          outputs: [
            { ...first, name: smartSplitPartName(file.name, kept[0], kept[kept.length - 1]) },
          ],
          durationMs: out.durationMs,
        });
      } else {
        const parsed = parseRanges(ranges);
        if (parsed.length === 0) throw new Error('Enter at least one page or range');
        const ranged = parsed
          .map(([a, b]) => ({
            range: [a, b] as [number, number],
            pages: rangeToList(a, b, file.pageCount),
          }))
          .filter((r) => r.pages.length > 0);
        if (ranged.length === 0)
          throw new Error(`Those pages are outside this ${file.pageCount}-page document.`);
        const job = runStudioOperation(
          'pdf.split',
          [file.id],
          { parts: ranged.map((r) => ({ pages: r.pages })) },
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
        if (out.outputs.length === 1) {
          const first = out.outputs[0];
          if (first === undefined) throw new Error('Split produced no output.');
          const [a, b] = ranged[0]?.range ?? [1, 1];
          setResult({
            sourceName: file.name,
            outputs: [{ ...first, name: smartSplitPartName(file.name, a, b) }],
            durationMs: out.durationMs,
          });
        } else {
          // Atomicity preserved: this single `pdf.split` call commits all
          // parts together — outputs surface only after every part
          // succeeds, never partially.
          const parts: StudioOutput[] = out.outputs.map((o, i) => {
            const [a, b] = ranged[Math.min(i, ranged.length - 1)]?.range ?? [1, 1];
            return { ...o, name: smartSplitPartName(file.name, a, b) };
          });
          setResult({ sourceName: file.name, outputs: parts, durationMs: out.durationMs });
        }
      }
    } catch (e) {
      jobRef.current = null;
      const code = (e as { code?: string }).code;
      if (code === 'CANCELLED') {
        setOpError(cancelledError('split'));
      } else {
        setOpError(e);
      }
    } finally {
      setBusy(false);
      setFraction(null);
      setStage(null);
    }
  }

  const onCancel = async () => {
    try {
      await jobRef.current?.cancel();
    } catch {
      // The job settles the UI via handleCreate's catch/finally.
    }
  };

  const handleBackToEdit = useCallback(() => {
    setResult(null);
  }, []);

  return (
    <div className="pb-4">
      <ToolHeading
        icon={<SplitIcon />}
        name="Split"
        desc="Drop a PDF, then keep the pages you need — or pull out exact ranges."
      />

      {filesError && (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-red-500/30 bg-red-500/[0.08] px-4 py-3 text-sm text-red-200"
        >
          {filesError}
        </p>
      )}

      {!file && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-stretch lg:gap-8">
          <SplitDropSurface onFiles={(f) => addFiles(f)} />
          <SplitFacts />
        </div>
      )}

      {file && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-8">
          <div className="min-w-0 space-y-4">
            {continuedFrom && (
              <p className="flex items-start gap-2 rounded-xl border border-cyan-300/25 bg-cyan-400/[0.07] px-4 py-2.5 text-xs leading-relaxed text-cyan-100/80">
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

            <FileCard
              file={file}
              onRemove={() => {
                claimedRef.current = claimedRef.current.filter((d) => d.id !== file.id);
                remove(file.id);
                setResult(null);
                setOpError(null);
              }}
            />

            <ModeSwitch mode={mode} onChange={setMode} />

            {mode === 'pick' && (
              <>
                {loading && (
                  <Card className="flex flex-col items-center gap-3 text-center">
                    <span aria-hidden className="relative h-10 w-10">
                      <span className="absolute inset-0 rounded-full border-[3px] border-white/10" />
                      <motion.span
                        animate={{ rotate: 360 }}
                        transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
                        className="absolute inset-0 rounded-full border-[3px] border-transparent border-t-cyan-300"
                      />
                    </span>
                    <p className="text-sm text-white/55">Rendering pages…</p>
                    {progress && progress.total > 0 && progress.done < progress.total && (
                      <div className="w-full max-w-xs">
                        <Progress
                          value={(progress.done / progress.total) * 100}
                          label={`${progress.done} of ${progress.total} pages`}
                        />
                      </div>
                    )}
                  </Card>
                )}
                {!loading && (
                  <Card>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-white/70">
                        Tap a page to preview it. Tap its label to keep or remove it.
                      </p>
                      <span className="rounded-full border border-cyan-300/25 bg-cyan-400/[0.08] px-2.5 py-1 font-mono text-[11px] tabular-nums text-cyan-200/90">
                        {keepCount}/{count} kept
                      </span>
                    </div>
                    <div
                      ref={visibleThumbsRef}
                      className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3"
                    >
                      {visibleThumbs.map((src, i) => (
                        <div key={i} data-thumb-page={i + 1}>
                          <ThumbTile
                            key={i}
                            src={src}
                            index={i}
                            kept={keep[i]}
                            onToggle={toggle}
                            onPreview={setPreview}
                          />
                        </div>
                      ))}
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAll(true);
                            if (thumbs.length <= 400) void fillAll();
                          }}
                          className="flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-white/20 text-sm text-white/50 transition-colors hover:border-cyan-300/40 hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60"
                        >
                          <span className="font-mono text-lg">+{hiddenCount}</span>
                          <span className="px-1 text-center text-xs leading-tight">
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
                      <p className="mt-3 text-xs text-white/55">
                        Showing {PAGE_LIMIT} of {thumbs.length} pages — choose “Show all” for the
                        rest.
                      </p>
                    )}
                    {showAll && thumbs.length > 30 && (
                      <button
                        type="button"
                        onClick={() => setShowAll(false)}
                        className="mt-3 inline-flex min-h-[44px] items-center rounded-lg px-3 text-xs text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60"
                      >
                        Show less
                      </button>
                    )}
                  </Card>
                )}
              </>
            )}

            {mode === 'ranges' && (
              <Card>
                <label
                  htmlFor="split-ranges"
                  className="mb-2 block text-sm font-medium text-white/80"
                >
                  Pages to extract
                </label>
                <input
                  id="split-ranges"
                  value={ranges}
                  onChange={(e) => setRanges(e.target.value)}
                  placeholder="e.g. 1-3, 5, 8-10"
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black/25 px-4 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/60 focus:border-cyan-300/50 focus-visible:ring-2 focus-visible:ring-cyan-300/40"
                />
                <p className="mt-2 text-xs leading-relaxed text-white/55">
                  Separate ranges with commas. Each range becomes its own PDF.
                </p>
              </Card>
            )}
          </div>

          {/* Selection rail: what commits, and the one button that does it. */}
          <motion.aside
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.05 }}
            className="space-y-3 lg:sticky lg:top-24"
          >
            <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.3)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">
                Output
              </p>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-sm lg:grid-cols-1">
                <Stat label="Pages" value={count} />
                <Stat
                  label={mode === 'pick' ? 'Kept' : 'Ranges'}
                  value={mode === 'pick' ? keepCount : rangeCount}
                  accent
                />
                <Stat label="PDFs" value={mode === 'pick' ? (keepCount > 0 ? 1 : 0) : rangeCount} />
              </dl>
              {!result && (
                <div className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-3">
                  <Button onClick={handleCreate} disabled={busy} className="w-full">
                    {busy
                      ? 'Working…'
                      : mode === 'pick'
                        ? `Create PDF · ${keepCount} page${keepCount === 1 ? '' : 's'}`
                        : 'Extract pages'}
                  </Button>
                  {busy && (
                    <Button variant="ghost" onClick={onCancel} className="w-full">
                      Cancel
                    </Button>
                  )}
                  {mode === 'pick' && keepCount === 0 && !busy && !loading && (
                    <p className="text-xs leading-relaxed text-white/55">
                      Keep at least one page to create a PDF.
                    </p>
                  )}
                </div>
              )}
              {busy && fraction !== null && (
                <Progress value={fraction * 100} label={stage ?? 'Working…'} />
              )}
            </div>

            <p className="px-1 text-xs leading-relaxed text-white/50">
              Previews and pages are handled in this browser. The file stays on this device.
            </p>
          </motion.aside>
        </div>
      )}

      {opening && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm text-white/60"
        >
          Opening PDF…
        </p>
      )}
      {opError !== null && <ErrorBlock error={opError} />}
      {result && (
        <ContinueCard
          outputs={result.outputs}
          sourceName={result.sourceName}
          producedBy="split"
          onBackToEdit={handleBackToEdit}
          durationMs={result.durationMs}
        />
      )}

      <>
        {preview !== null &&
          // Portaled to document.body: a glass ancestor carries
          // `backdrop-filter`, which would become the containing block for an
          // in-tree `fixed` overlay (F-19). The portal escapes every ancestor
          // so `fixed inset-0` is always the real viewport. `dvh` caps keep
          // the mobile URL bar from cropping.
          // NOTE: no AnimatePresence here — this framer-motion version
          // swallows direct createPortal() children (dialog never mounts).
          // Enter is a 180ms fade+scale via plain motion initial/animate
          // (transform/opacity only); close unmounts instantly.
          // AUD-5 (F-18 parity): the dialog mounts for any requested preview
          // — a missing/failed thumb renders an explicit "Preview
          // unavailable" panel, never a silent no-op.
          createPortal(
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
              onClick={() => setPreview(null)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={`Preview Page ${preview + 1}`}
              >
                <div className="mb-2 flex shrink-0 items-center justify-between gap-3">
                  <span className="font-display text-lg text-white">Page {preview + 1}</span>
                  <button
                    ref={previewCloseRef}
                    type="button"
                    onClick={() => setPreview(null)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/15 bg-white/[0.08] px-4 text-sm text-white/85 backdrop-blur-xl transition-colors hover:border-cyan-300/40 hover:bg-white/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60"
                  >
                    Close
                  </button>
                </div>
                {(hiRes[preview + 1] ?? thumbs[preview]) ? (
                  <>
                    <img
                      src={hiRes[preview + 1] ?? thumbs[preview]}
                      alt={
                        hiRes[preview + 1]
                          ? `Page ${preview + 1} (full resolution)`
                          : `Page ${preview + 1}`
                      }
                      loading="eager"
                      decoding="async"
                      className={
                        'max-h-[78dvh] w-full rounded-2xl border border-white/10 bg-white object-contain shadow-2xl' +
                        (hiRes[preview + 1] ? '' : ' opacity-80')
                      }
                    />
                    {!hiRes[preview + 1] && (
                      <p className="mt-2 text-center text-xs text-white/60">
                        Rendering full-resolution view…
                      </p>
                    )}
                  </>
                ) : (
                  <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.06] text-center text-white/80 backdrop-blur-xl">
                    <span className="font-display text-base">Preview unavailable</span>
                    <span className="max-w-xs px-4 text-xs opacity-70">
                      Page {preview + 1} could not be rendered.
                    </span>
                  </div>
                )}
              </motion.div>
            </motion.div>,
            document.body,
          )}
      </>
    </div>
  );
}

/** Expands an inclusive 1-based range into a page list, validated against
 * the open document: endpoints clamp to `1..pageCount`, empty/outside
 * ranges yield `[]`, and length can never exceed `pageCount` (the engine
 * clamp stays the final backstop, but the UI never sends it megabytes of
 * redundant page numbers for a `1-999999` typo). */
function rangeToList(a: number, b: number, pageCount: number): number[] {
  if (!Number.isInteger(pageCount) || pageCount < 1) return [];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return [];
  const start = Math.min(Math.max(1, Math.min(a, b)), pageCount);
  const end = Math.max(1, Math.min(Math.max(a, b), pageCount));
  if (start > end) return [];
  const out: number[] = [];
  for (let i = start; i <= end && out.length < pageCount; i += 1) out.push(i);
  return out;
}
