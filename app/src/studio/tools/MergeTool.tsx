import { memo, useCallback, useRef, useState } from 'react';
import { Reorder, useDragControls, type DragControls } from 'framer-motion';
import {
  ToolHeading,
  DropZone,
  Button,
  StageLine,
  Progress,
  ErrorBlock,
  formatBytes,
} from '../components/ui';
import ContinueCard from '../components/ContinueCard';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { runStudioOperation, type StudioOutput, type StudioJob } from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';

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
      whileDrag={{ scale: 1.015, boxShadow: '0 12px 28px -12px rgba(23,19,14,0.25)' }}
    >
      <MergeRow
        file={file}
        index={index}
        onRemove={onRemove}
        onMoveKey={onMoveKey}
        dragControls={controls}
      />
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
    <div className="flex items-center gap-3 rounded-xl border border-paper-300 dark:border-ink-700 bg-paper-50 dark:bg-ink-800 px-2 pl-3 py-3 select-none">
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
        className="flex w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-ink-300 dark:text-ink-500 hover:text-brass-500 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60 focus-visible:ring-offset-1 focus-visible:ring-offset-paper-50 dark:focus-visible:ring-offset-ink-800"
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
      <span className="w-6 text-sm font-mono text-brass-600 dark:text-brass-300 shrink-0 tabular-nums">
        {index + 1}
      </span>
      <span className="w-9 h-9 rounded-lg bg-brass-400/15 text-brass-600 dark:text-brass-300 hidden sm:flex items-center justify-center shrink-0">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-ink-900 dark:text-paper-100 truncate">{file.name}</p>
        <p className="text-xs text-ink-400 dark:text-ink-300">
          {formatBytes(file.sizeBytes)} · {file.pageCount} pages
        </p>
      </div>
      <button
        onClick={() => onRemove(file.id)}
        className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-ink-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60 focus-visible:ring-offset-1 focus-visible:ring-offset-paper-50 dark:focus-visible:ring-offset-ink-800"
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
        >
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
});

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
  } = usePdfFiles(100 * 1024 * 1024);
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
    if (files.reduce((sum, file) => sum + file.sizeBytes, 0) > 100 * 1024 * 1024) {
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

  return (
    <div>
      <ToolHeading
        icon={MERGE_ICON}
        name="Merge PDFs"
        desc="Combine two or more PDF files into a single document. Drag rows to set the order before merging."
      />

      {filesError && (
        <p role="alert" className="mt-4 text-sm text-red-500">
          {filesError}
        </p>
      )}

      {opening && <p role="status">Opening PDFs…</p>}
      {files.length === 0 ? (
        <DropZone
          accept="application/pdf"
          multiple
          onFiles={addFiles}
          title="Drop your PDFs here"
          cta="Select PDFs"
        />
      ) : (
        <>
          {/* file list */}
          <div className="mb-4 flex items-center justify-between">
            <p className="text-sm font-medium text-ink-700 dark:text-paper-100">
              {files.length < 2
                ? '1 file selected — add one more PDF to merge'
                : `${files.length} files selected — ready to merge`}
            </p>
            <button
              onClick={handleClear}
              disabled={working}
              className="text-xs text-ink-400 hover:text-red-500 dark:text-ink-300 transition-colors px-3 min-h-[44px] rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60"
            >
              Clear all
            </button>
          </div>

          {continuedFrom && (
            <p className="mb-3 text-xs text-brass-600 dark:text-brass-300 bg-brass-400/[0.07] rounded-xl px-4 py-2.5 border border-brass-500/25">
              Continued from{' '}
              {continuedFrom.producedBy.charAt(0).toUpperCase() + continuedFrom.producedBy.slice(1)}{' '}
              — {continuedFrom.sourceName} is loaded below by reference (not re-uploaded).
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
              className="flex flex-col gap-2 mb-6"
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

          {/* actions */}
          <div className="flex items-center gap-3">
            <Button onClick={onMerge} disabled={files.length < 2 || working || opening}>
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
                  >
                    <path d="M3 6h18M3 12h12M3 18h6" />
                  </svg>
                  Merge {files.length} files
                </>
              )}
            </Button>
            {working ? (
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={opening}
                  onClick={() => moreInputRef.current?.click()}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-brass-500/40 dark:border-brass-400/30 text-ink-600 dark:text-paper-100 px-5 py-2.5 text-sm font-medium hover:bg-brass-400/[0.07] hover:border-brass-400/60 transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60"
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
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  Add more
                </button>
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
              </>
            )}
          </div>

          {/* Single busy pattern: determinate Progress when a fraction is
              known, otherwise the staged StageLine — never both. */}
          {working &&
            (fraction !== null ? (
              <div className="mt-3">
                <Progress value={fraction * 100} label={stage ?? undefined} />
              </div>
            ) : (
              stage !== null && <StageLine stage={stage} />
            ))}

          {notice && (
            <p className="mt-3 text-xs text-brass-600 dark:text-brass-300 bg-brass-400/[0.07] rounded-xl px-4 py-2.5 border border-brass-500/25">
              {notice}
            </p>
          )}

          {files.length < 2 && !working && (
            <p className="mt-3 text-xs text-ink-400 dark:text-ink-300">
              Add at least one more PDF to merge.
            </p>
          )}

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
