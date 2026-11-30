import { useEffect, useState, useMemo, memo, useCallback, useRef } from 'react';
import {
  ToolHeading,
  DropZone,
  FileChip,
  Button,
  Spinner,
  Progress,
  ErrorBlock,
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

const RotateTile = memo(function RotateTile({
  src,
  idx,
  angle,
  disabled,
  onSpin,
}: {
  src: string;
  idx: number;
  angle: number;
  disabled: boolean;
  onSpin: (idx: number, dir: 1 | -1) => void;
}) {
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
      className="flex flex-col items-center gap-2"
    >
      <div
        className={`flex w-full items-center justify-center overflow-hidden rounded-lg border-2 border-paper-300 dark:border-ink-700 bg-white relative ${
          sideways ? 'aspect-[4/3]' : 'aspect-[3/4]'
        }`}
      >
        {src ? (
          <img
            src={src}
            alt={`Page ${idx + 1}`}
            loading="lazy"
            decoding="async"
            style={{ transform: `rotate(${angle}deg)` }}
            className="max-h-full max-w-full object-contain transition-transform"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-xs text-ink-400 dark:text-ink-300 animate-pulse">
            …
          </span>
        )}
      </div>
      <div className="flex items-center gap-1">
        <button
          onClick={() => onSpin(idx, -1)}
          disabled={disabled}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg border border-paper-300 dark:border-ink-700 flex items-center justify-center text-sm hover:bg-paper-200 dark:hover:bg-ink-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60"
          aria-label={`Rotate left (page ${idx + 1})`}
        >
          ↺
        </button>
        <span className="w-6 text-center text-xs font-medium text-ink-400 dark:text-ink-300">
          {idx + 1}
        </span>
        <button
          onClick={() => onSpin(idx, 1)}
          disabled={disabled}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg border border-paper-300 dark:border-ink-700 flex items-center justify-center text-sm hover:bg-paper-200 dark:hover:bg-ink-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60"
          aria-label={`Rotate right (page ${idx + 1})`}
        >
          ↻
        </button>
      </div>
    </div>
  );
});

export default function RotateTool() {
  const { files, addFiles, remove, setFiles, opening, error: filesError } = usePdfFiles();
  const file = files[0] ?? null;
  const { thumbs, load, fillAll, loading, progress, requestPages } = usePageThumbs();
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom } = usePendingTransfer(setFiles, 'single');

  useEffect(() => {
    // File-swap discipline (Split/Rearrange/Metadata parity): a new input
    // drops the previous rotation state, completion, and error.
    setRot({});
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
  }, []);

  const spinAll = useCallback((delta: number) => {
    setAllRot((a) => (((a + delta) % 4) + 4) % 4);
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

  return (
    <div>
      <ToolHeading
        icon={ICON}
        name="Rotate pages"
        desc="Rotate individual pages or the whole document."
      />

      {opening && <p role="status">Opening PDF…</p>}
      {filesError && (
        <p role="alert" className="mt-4 text-sm text-red-500">
          {filesError}
        </p>
      )}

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
            <p className="mb-4 text-xs text-brass-600 dark:text-brass-300 bg-brass-400/[0.07] rounded-xl px-4 py-2.5 border border-brass-500/25">
              Continued from{' '}
              {continuedFrom.producedBy.charAt(0).toUpperCase() + continuedFrom.producedBy.slice(1)}{' '}
              — {continuedFrom.sourceName} is loaded below by reference (not re-uploaded).
            </p>
          )}
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <div className="flex-none">
              <FileChip
                name={file.name}
                size={file.sizeBytes}
                onRemove={() => {
                  if (working) return;
                  setRot({});
                  setAllRot(0);
                  setDone(null);
                  setError(null);
                  claimedRef.current = claimedRef.current.filter((d) => d.id !== file.id);
                  remove(file.id);
                }}
              />
            </div>
            <Button
              variant="ghost"
              onClick={() => {
                setRot((r) => {
                  const next = { ...r };
                  thumbs.forEach((_, idx) => {
                    next[idx] = ((((next[idx] || 0) + allRot) % 4) + 4) % 4;
                  });
                  return next;
                });
                setAllRot(0);
              }}
              disabled={working || !allRot}
            >
              Apply all
            </Button>
            <Button variant="ghost" onClick={() => spinAll(1)} disabled={working}>
              ↻ All +90°
            </Button>
            <Button variant="ghost" onClick={() => spinAll(-1)} disabled={working}>
              ↺ All −90°
            </Button>
          </div>

          {allRot !== 0 && (
            <p className="text-xs text-brass-500 mb-3">
              +{allRot * 90}° to every page. Press “Apply all” to preview, or “Download rotated
              PDF”.
            </p>
          )}

          {loading && (
            <div className="flex items-center gap-2 text-sm text-ink-400 dark:text-ink-300">
              <Spinner /> Rendering previews…
            </div>
          )}

          {!loading && thumbs.length > 0 && (
            <>
              <div
                ref={visibleThumbsRef}
                className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4"
              >
                {visibleIndices.map((idx) => {
                  const angle = (rot[idx] || 0) * 90;
                  return (
                    <div key={idx} data-thumb-page={idx + 1}>
                      <RotateTile
                        key={idx}
                        src={thumbs[idx]}
                        idx={idx}
                        angle={angle}
                        disabled={working}
                        onSpin={spinOne}
                      />
                    </div>
                  );
                })}
                {hiddenCount > 0 && (
                  <button
                    onClick={() => {
                      setShowAll(true);
                      if (thumbs.length <= 400) void fillAll();
                    }}
                    className="rounded-lg border-2 border-dashed border-paper-300 dark:border-ink-700 flex flex-col items-center justify-center gap-1 aspect-[3/4] text-sm text-ink-500 hover:border-brass-400 hover:text-brass-600 transition-colors"
                  >
                    <span className="text-lg">+{hiddenCount}</span>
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
                <p className="text-xs text-ink-400 dark:text-ink-300 mt-3">
                  Showing {PAGE_LIMIT} of {thumbs.length} pages — click “Show all” for the rest.
                </p>
              )}
              {showAll && thumbs.length > 30 && (
                <button
                  onClick={() => setShowAll(false)}
                  className="mt-3 min-h-[44px] px-3 inline-flex items-center text-xs text-ink-400 dark:text-ink-300 hover:text-ink-700 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60"
                >
                  Show less
                </button>
              )}
            </>
          )}

          <div className="mt-8 flex items-center gap-3">
            <Button onClick={onDownload} disabled={working || thumbs.length === 0 || !hasRotation}>
              Download rotated PDF
            </Button>
            {working ? (
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : (
              <button
                onClick={() => {
                  setRot({});
                  setAllRot(0);
                }}
                className="ml-1 min-h-[44px] px-2 inline-flex items-center text-sm text-ink-400 dark:text-ink-300 hover:text-ink-900 dark:hover:text-paper-100 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass-400/60"
              >
                Reset
              </button>
            )}
          </div>
          {!working && !hasRotation && thumbs.length > 0 && (
            <p className="mt-2 text-xs text-ink-400 dark:text-ink-300">
              No rotation selected — spin a page or use All ±90° to enable the download.
            </p>
          )}
          {/* Single busy pattern: determinate Progress when a fraction is
              known, otherwise the staged Spinner — never both. */}
          {working &&
            (fraction !== null ? (
              <div className="mt-3 w-full max-w-xs">
                <Progress value={fraction * 100} label={stage ?? 'Rotating…'} />
              </div>
            ) : (
              <Spinner label={stage ?? 'Rotating…'} />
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
