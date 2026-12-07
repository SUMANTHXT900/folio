/**
 * ContinueCard — the post-completion "what's next" card.
 *
 * After a tool finishes, the user either downloads the output(s) or
 * continues working with them in another tool. This card owns that fork:
 *
 * - Summary line first: engine duration + page counts + output size. Every
 *   value is a prop carried from the `StudioResult` (output `pageCount` /
 *   `byteLength`, `durationMs`) — displayed, never computed (D4).
 * - "Use in another tool" opens a filtered tool picker. Targets are
 *   `merge | split | rearrange | rotate | metadata` only — `images` is
 *   NEVER a v1 target, though `images` IS a valid `producedBy`. Tool
 *   names/taglines mirror `TOOL_LIST` in `StudioApp.tsx` (duplicated, not
 *   imported — importing `StudioApp` would drag `Home`/`About` into every
 *   tool chunk).
 * - "Download" renders the existing `DownloadCard` (single output) or
 *   `MultiDownloadCard` (multi output) with sourceName-chained naming:
 *   single outputs take `smartOutputName(producedBy-kind, [sourceName])`
 *   when the producer maps to a smart-name kind, else the sanitized engine
 *   output name; split parts fall back to
 *   `smartSplitPartName(sourceName, i+1, i+1)` per row.
 * - Split multi-output continues per part ("Continue with this part") or
 *   as a whole ("Continue with all N as merge inputs"). A multi-file
 *   subset can only continue into Merge, so the other targets disable with
 *   a visible reason while it is selected.
 *
 * Service seam (frozen contract): on target pick the card calls
 * `adoptOutputsAsDocs(outputs subset, sourceName)`, then
 * `setPendingTransfer(docs, sourceName, producedBy)`, then navigates via
 * `window.location.hash = '#/' + target`. Both live in
 * `services/folio.ts` (zero-copy pending transfer, D5); the card imports
 * them statically and tests mock them at the module boundary. Adopt
 * failures surface honestly in an `ErrorBlock` (friendly message + code,
 * never "something went wrong" alone).
 *
 * Motion: the open branch renders as a keyed `m.div` that mounts and
 * unmounts immediately (no exit-wait gate), sliding directionally by
 * subtle x-offset (`+12px` forward / Use → Download, `-12px` Download →
 * Use) at 190ms (`CONTINUE_EASE`). Picker rows enter over 180ms with a
 * capped 100ms stagger. `useReducedMotion` sets `initial={false}` so
 * content renders visible and unblocked with zero offset/stagger and
 * static labels. No portals anywhere in this card.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { m } from 'framer-motion';
import {
  Button,
  Card,
  CONTINUE_EASE,
  CONTINUE_REDUCED_DURATION,
  ErrorBlock,
  FOCUS_RING,
  ResultMeta,
  formatBytes,
} from './ui';
import { DownloadCard, MultiDownloadCard, type DownloadPart } from './DownloadCard';
import {
  sanitizeFileName,
  smartOutputName,
  smartSplitPartName,
  stripPdfExt,
  type SmartNameKind,
} from './downloadNaming';
import {
  adoptOutputsAsDocs,
  formatDurationMs,
  setPendingTransfer,
  studioShareAvailable,
} from '../services/folio';
import type { StudioOutput } from '../services/folio';
import { useTheme } from '../theme';
import { useNavigationReducedMotion } from '../useNavigationReducedMotion';

export interface ContinueCardProps {
  /** Completed engine outputs (page counts + sizes displayed, never computed). */
  outputs: StudioOutput[];
  /** Input name the outputs derive from (drives chained download names). */
  sourceName: string;
  /** Producing tool id (`merge | split | rearrange | rotate | metadata | images`). */
  producedBy: string;
  /** Returns to the tool's edit state (re-run / adjust inputs). */
  onBackToEdit: () => void;
  /**
   * Engine duration from `StudioResult.durationMs` — displayed only (D4).
   * Additive optional: the frozen contract lists the four props above;
   * the required summary line needs the duration from somewhere, and this
   * keeps it a display-only prop instead of UI computation.
   */
  durationMs?: number;
}

/** v1 continuation targets: images is NEVER a target (valid producer only). */
export type ContinueTarget = 'merge' | 'split' | 'rearrange' | 'rotate' | 'metadata';

const CONTINUE_TARGETS: ReadonlyArray<{ id: ContinueTarget; name: string; tagline: string }> = [
  { id: 'merge', name: 'Merge', tagline: 'Combine with other PDFs' },
  { id: 'split', name: 'Split', tagline: 'Extract pages or break apart' },
  { id: 'rearrange', name: 'Rearrange', tagline: 'Reorder pages' },
  { id: 'rotate', name: 'Rotate', tagline: 'Fix page orientation' },
  { id: 'metadata', name: 'Metadata', tagline: 'Read and edit properties' },
];

const PRODUCER_NAME: Record<string, string> = {
  merge: 'Merge',
  split: 'Split',
  rearrange: 'Rearrange',
  rotate: 'Rotate',
  metadata: 'Metadata',
  images: 'Images',
};

/** Producers with a smart-name kind reuse the download-naming policy. */
const SMART_KIND: Record<string, SmartNameKind> = {
  merge: 'merge',
  rearrange: 'rearrange',
  rotate: 'rotate',
  metadata: 'metadata',
  images: 'images',
};

/**
 * Each smart-name kind stamps exactly once. Continuing from a file that
 * already carries THIS producer's stamp is idempotent (`x-rearranged.pdf`
 * stays `x-rearranged.pdf`, never `x-rearranged-rearranged.pdf`) — the same
 * rule merge always had. Other producers' stamps still chain exactly
 * (`report-merged-rearranged.pdf` stays correct). Images derives names from
 * inputs with no fixed stamp, and the single-input path is already
 * idempotent, so there is nothing to strip for it.
 */
const KIND_OWN_SUFFIX: Record<SmartNameKind, string | null> = {
  merge: '-merged',
  rearrange: '-rearranged',
  rotate: '-rotated',
  metadata: '-metadata',
  images: null,
};

const EASE: [number, number, number, number] = CONTINUE_EASE;
export const CONTINUE_CARD_STEP_DURATION = 0.19;
export const CONTINUE_CARD_STEP_X = 12;
export const CONTINUE_CARD_ROW_DURATION = 0.18;
const ROW_STAGGER_STEP = 0.025;
const ROW_STAGGER_CAP = 0.1;

/** Step-transition builder (pure, unit-tested): 190ms crisp ease, reduced-motion collapses to 0.01s. */
export function continueStepTransition(reducedMotion: boolean): {
  duration: number;
  ease: [number, number, number, number];
} {
  return {
    duration: reducedMotion ? CONTINUE_REDUCED_DURATION : CONTINUE_CARD_STEP_DURATION,
    ease: CONTINUE_EASE,
  };
}

/** Directional step initial state (pure, unit-tested): false under reduced motion so content stays visible. */
export function continueStepInitial(
  direction: 1 | -1,
  reducedMotion: boolean,
): false | { opacity: number; x: number } {
  return reducedMotion ? false : { opacity: 0, x: direction * CONTINUE_CARD_STEP_X };
}

/** Picker-row delay builder (pure, unit-tested): capped stagger, zero under reduced motion. */
export function continueRowDelay(index: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : Math.min(index * ROW_STAGGER_STEP, ROW_STAGGER_CAP);
}

/* ---------- summary + naming (display only, never computed) ---------- */

function summaryLines(
  outputs: StudioOutput[],
  durationMs: number | undefined,
): Array<string | null | undefined | false> {
  const duration = durationMs !== undefined ? `Completed in ${formatDurationMs(durationMs)}` : null;
  if (outputs.length === 1) {
    const out = outputs[0];
    return [
      out.pageCount !== null && out.pageCount !== undefined
        ? `${out.pageCount} page${out.pageCount === 1 ? '' : 's'}`
        : null,
      formatBytes(out.byteLength),
      duration,
    ];
  }
  return [
    `${outputs.length} files`,
    ...outputs.map((out, i) =>
      out.pageCount !== null && out.pageCount !== undefined
        ? `Part ${i + 1} — ${out.pageCount} pages`
        : `Part ${i + 1}`,
    ),
    duration,
  ];
}

function singleSuggestion(producedBy: string, sourceName: string, outputName: string): string {
  const kind = SMART_KIND[producedBy];
  if (kind !== undefined) {
    // Strip this producer's own stamp before the smart-name policy
    // re-applies it — idempotent restamps, exact cross-producer chains
    // (see KIND_OWN_SUFFIX). Other producers' suffixes are never touched.
    const base = stripPdfExt(sourceName.trim());
    const own = KIND_OWN_SUFFIX[kind];
    const unstamped = own !== null ? base.replace(new RegExp(`${own}$`, 'i'), '') : base;
    return smartOutputName(kind, [unstamped === '' ? sourceName : unstamped]);
  }
  const raw = outputName.trim() !== '' ? outputName : sourceName;
  return sanitizeFileName(raw, sourceName);
}

function partLabel(output: StudioOutput, index: number): string {
  return output.name.trim() !== '' ? output.name : `Part ${index + 1}`;
}

export function ContinueCard({
  outputs,
  sourceName,
  producedBy,
  onBackToEdit,
  durationMs,
}: ContinueCardProps) {
  const { theme } = useTheme();
  const [branch, setBranch] = useState<'choose' | 'use' | 'download'>('choose');
  const [stepDir, setStepDir] = useState<1 | -1>(1);
  // Multi-output subset: null = all parts; otherwise the picked indices.
  const [picked, setPicked] = useState<number[] | null>(null);
  const [adopting, setAdopting] = useState<ContinueTarget | null>(null);
  const [adoptError, setAdoptError] = useState<unknown>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [shareable] = useState<boolean>(() => {
    try {
      return studioShareAvailable();
    } catch {
      return false;
    }
  });
  const reduceMotion = useNavigationReducedMotion();

  const headingRef = useRef<HTMLHeadingElement>(null);
  const useTriggerRef = useRef<HTMLButtonElement>(null);
  const downloadTriggerRef = useRef<HTMLButtonElement>(null);
  // Esc-collapse target: set by the key handler before collapsing so the
  // post-collapse effect can return focus to the trigger that opened the
  // branch (instead of the heading, which owns step-open focus).
  const focusAfterCollapse = useRef<HTMLButtonElement | null>(null);

  // Mount: keyboard users land on the heading (asserted in tests).
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  // Step change: opening a branch moves focus to the heading so screen
  // readers announce the new step. Collapsing via its own toggle leaves
  // focus where it is (the pressed trigger); collapsing via Esc returns
  // focus to the trigger that opened the branch (see below).
  useEffect(() => {
    if (branch === 'choose') {
      if (focusAfterCollapse.current !== null) {
        focusAfterCollapse.current.focus();
        focusAfterCollapse.current = null;
      }
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [branch]);

  // Esc collapses the open branch and returns focus to its trigger.
  useEffect(() => {
    if (branch === 'choose') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      focusAfterCollapse.current =
        branch === 'use' ? useTriggerRef.current : downloadTriggerRef.current;
      setBranch('choose');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [branch]);

  // A new completion (new outputs identity) resets the picked subset and
  // any prior adopt error in one pass — a stale part index must never
  // point at a different file after a re-run. The open branch stays put
  // (DownloadCard resets itself internally; the picker re-derives).
  useEffect(() => {
    setPicked(null);
    setAdoptError(null);
  }, [outputs]);

  const blobs = useMemo(
    () =>
      outputs.map(
        (out) => new Blob([out.bytes as unknown as BlobPart], { type: 'application/pdf' }),
      ),
    [outputs],
  );

  const parts: DownloadPart[] = useMemo(
    () =>
      outputs.map((out, i) => ({
        // Stable per-position key (never byteLength: equal-size outputs and
        // re-runs collide on it, freezing stale row state — see PartRow's
        // resync effect in DownloadCard, which owns content updates).
        key: `part-${i}`,
        blob: blobs[i],
        suggestedName:
          out.name.trim() !== ''
            ? sanitizeFileName(out.name, sourceName)
            : smartSplitPartName(sourceName, i + 1, i + 1),
      })),
    [outputs, blobs, sourceName],
  );

  const meta = useMemo(() => summaryLines(outputs, durationMs), [outputs, durationMs]);
  const producer = PRODUCER_NAME[producedBy] ?? producedBy;

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const headingTextClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const subtitleTextClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const mutedTextClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/50';
  const subHeadingClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white';

  if (outputs.length === 0) {
    return (
      <Card className="mt-5">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className={`inline-block font-display text-lg font-semibold tracking-tight ${headingTextClass} ${FOCUS_RING}`}
        >
          No output to continue with
        </h2>
        <p className={`mt-1 text-sm ${subtitleTextClass}`}>
          The operation finished without producing a file.
        </p>
        <div className="mt-4">
          <Button variant="ghost" onClick={onBackToEdit} className="min-h-[44px]">
            Back to edit
          </Button>
        </div>
      </Card>
    );
  }

  const isMulti = outputs.length > 1;
  const allIndices = outputs.map((_, i) => i);
  const subset: number[] = !isMulti ? [0] : (picked ?? allIndices);
  const chosen: StudioOutput[] = subset
    .map((i) => outputs[i])
    .filter((out): out is StudioOutput => out !== undefined);
  // A multi-file subset only makes sense as merge inputs.
  const mergeOnly = isMulti && subset.length > 1;
  const subsetLabel =
    subset.length === 1 && isMulti
      ? `Part ${subset[0] + 1}`
      : `${subset.length} file${subset.length === 1 ? '' : 's'}`;
  // Status detail: multi-file subsets name themselves; a single output
  // needs no qualifier ("Preparing Rotate…", not "…with 1 file…").
  const subsetDetail =
    chosen.length > 1 ? ` with ${chosen.length} files` : isMulti ? ` with ${subsetLabel}` : '';

  const toggleBranch = (next: 'use' | 'download') => {
    if (branch === next) {
      setBranch('choose');
      return;
    }
    // Download -> Use moves left across the toggle pair (-1);
    // choose -> branch and Use -> Download move right (+1).
    setStepDir(branch === 'download' && next === 'use' ? -1 : 1);
    setBranch(next);
  };

  const handlePick = async (target: ContinueTarget) => {
    if (adopting !== null) return;
    const targetName = CONTINUE_TARGETS.find((t) => t.id === target)?.name ?? target;
    setAdoptError(null);
    setAdopting(target);
    setStatus(`Preparing ${targetName}${subsetDetail}…`);
    try {
      const docs = await adoptOutputsAsDocs(chosen, sourceName);
      setPendingTransfer(docs, sourceName, producedBy);
      window.location.hash = `#/${target}`;
    } catch (error) {
      setAdoptError(error);
    } finally {
      setAdopting(null);
      setStatus(null);
    }
  };

  const singleName = singleSuggestion(producedBy, sourceName, outputs[0].name);
  // Accessible target names: "Continue <part> in <Tool>". Single outputs
  // name no part ("Continue in Rotate"); multi-output subsets name the
  // picked part or the file count ("Continue Part 2 in Split",
  // "Continue 2 files in Merge").
  const targetAriaLabel = (targetName: string): string => {
    if (!isMulti) return `Continue in ${targetName}`;
    if (subset.length === 1) return `Continue Part ${(subset[0] ?? 0) + 1} in ${targetName}`;
    return `Continue ${subset.length} files in ${targetName}`;
  };
  // Directional step entrance (190ms, immediate mount with no exit-wait).
  // Reduced motion keeps content visible immediately (initial={false}).
  const stepTransition = continueStepTransition(reduceMotion);
  const stepInitial = continueStepInitial(stepDir, reduceMotion);
  const rowTransition = (
    index: number,
  ): { duration: number; ease: typeof EASE; delay: number } => ({
    duration: reduceMotion ? CONTINUE_REDUCED_DURATION : CONTINUE_CARD_ROW_DURATION,
    ease: EASE,
    delay: continueRowDelay(index, reduceMotion),
  });
  const rowInitial = reduceMotion ? false : { opacity: 0, y: 4 };

  const toggleBase = `inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium transition-[transform,background-color,border-color,color] duration-100 min-h-[44px] active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 ${FOCUS_RING}`;
  const toggleActive = isPaper
    ? 'border border-brass-400/50 bg-brass-400/15 text-ink-900'
    : isInk
      ? 'border border-brass-400/45 bg-brass-400/15 text-paper-50'
      : 'border border-cyan-300/40 bg-cyan-400/[0.14] text-cyan-100';
  const toggleIdle = isPaper
    ? 'border border-paper-300 bg-paper-50/70 text-ink-700 hover:border-brass-400/40 hover:bg-paper-200 hover:text-ink-900'
    : isInk
      ? 'border border-ink-700 bg-ink-800/40 text-paper-100 hover:border-brass-400/40 hover:bg-ink-800 hover:text-paper-50'
      : 'border border-white/15 bg-white/[0.04] text-white/70 hover:border-white/25 hover:bg-white/[0.08] hover:text-white';

  const allMergeBtnClass = isPaper
    ? 'border-brass-400/40 bg-brass-400/10 text-ink-900 hover:bg-brass-400/20'
    : isInk
      ? 'border-brass-400/35 bg-brass-400/10 text-brass-200 hover:bg-brass-400/20'
      : 'border-cyan-300/30 bg-cyan-400/[0.08] text-cyan-100 hover:bg-cyan-400/[0.14]';

  const partRowClass = isPaper
    ? 'border-paper-300/80 bg-paper-50/70 hover:border-paper-400'
    : isInk
      ? 'border-ink-700 bg-ink-800/40 hover:border-ink-600'
      : 'border-white/10 bg-white/[0.04] hover:border-white/20';

  const partSelectedBtnClass = isPaper
    ? 'bg-ink-900 text-paper-50'
    : isInk
      ? 'bg-paper-50 text-ink-900'
      : 'border border-cyan-300/40 bg-cyan-400/[0.14] text-cyan-100';

  const partIdleBtnClass = isPaper
    ? 'border border-paper-300 text-ink-700 hover:border-brass-400/40 hover:bg-brass-400/[0.08]'
    : isInk
      ? 'border border-ink-700 text-paper-100 hover:border-brass-400/40 hover:bg-ink-800'
      : 'border border-white/15 text-white/70 hover:border-cyan-300/40 hover:bg-white/[0.06] hover:text-white';

  const targetBtnClass = isPaper
    ? 'border-paper-300 bg-paper-50/70 hover:border-brass-400/40 hover:bg-brass-400/[0.07] disabled:hover:border-paper-300 disabled:hover:bg-paper-50/70'
    : isInk
      ? 'border-ink-700 bg-ink-800/40 hover:border-brass-400/40 hover:bg-ink-800 disabled:hover:border-ink-700 disabled:hover:bg-ink-800/40'
      : 'border-white/12 bg-white/[0.03] hover:border-cyan-300/40 hover:bg-white/[0.07] disabled:hover:border-white/12 disabled:hover:bg-white/[0.03]';

  const dividerClass = isPaper
    ? 'border-paper-200/70'
    : isInk
      ? 'border-ink-700/60'
      : 'border-white/10';

  return (
    <Card className="mt-5">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className={`inline-block font-display text-lg font-semibold tracking-tight ${headingTextClass} ${FOCUS_RING}`}
      >
        Done — what&apos;s next?
      </h2>
      <p className={`mt-1 min-w-0 truncate text-sm ${subtitleTextClass}`} title={sourceName}>
        {producer} from {sourceName} — use it in another tool or download it.
      </p>
      <ResultMeta lines={meta} />

      <div
        className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2"
        role="group"
        aria-label="Next step"
      >
        <button
          ref={useTriggerRef}
          type="button"
          aria-expanded={branch === 'use'}
          onClick={() => toggleBranch('use')}
          className={`${toggleBase} ${branch === 'use' ? toggleActive : toggleIdle}`}
        >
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
            <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
          </svg>
          Use in another tool
        </button>
        <button
          ref={downloadTriggerRef}
          type="button"
          aria-expanded={branch === 'download'}
          onClick={() => toggleBranch('download')}
          className={`${toggleBase} ${branch === 'download' ? toggleActive : toggleIdle}`}
        >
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
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" x2="12" y1="15" y2="3" />
          </svg>
          Download
        </button>
      </div>

      {branch === 'use' && (
        <m.div
          key="continue-use"
          role="group"
          aria-label="Use in another tool"
          initial={stepInitial}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
          transition={stepTransition}
          transformTemplate={reduceMotion ? () => '' : undefined}
          style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
        >
          {isMulti && (
            <div className="mt-4">
              <h3 className={`text-sm font-semibold ${subHeadingClass}`}>Which files continue?</h3>
              <button
                type="button"
                aria-pressed={subset.length === outputs.length}
                disabled={adopting !== null}
                onClick={() => setPicked(null)}
                className={`mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-[transform,background-color,border-color,color] duration-100 active:scale-[0.985] disabled:opacity-40 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100 ${allMergeBtnClass} ${FOCUS_RING}`}
              >
                Continue with all {outputs.length} as merge inputs
              </button>
              <ul className="mt-2 space-y-2">
                {outputs.map((out, i) => {
                  const selected = subset.length === 1 && subset[0] === i;
                  return (
                    <m.li
                      key={`part-${i}`}
                      initial={rowInitial}
                      animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                      transition={rowTransition(i)}
                      transformTemplate={reduceMotion ? () => '' : undefined}
                      style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
                      className={`flex min-w-0 flex-col items-stretch gap-2 rounded-xl border px-3 py-2.5 transition-colors sm:flex-row sm:flex-wrap sm:items-center ${partRowClass}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm font-medium ${headingTextClass}`}>
                          {partLabel(out, i)}
                        </span>
                        <span className={`block text-xs tabular-nums ${mutedTextClass}`}>
                          {out.pageCount !== null && out.pageCount !== undefined
                            ? `${out.pageCount} pages · `
                            : ''}
                          {formatBytes(out.byteLength)}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-pressed={selected}
                        aria-label={`Continue with this part (${partLabel(out, i)})`}
                        disabled={adopting !== null}
                        onClick={() => setPicked([i])}
                        className={`inline-flex min-h-[44px] w-full shrink-0 items-center justify-center rounded-lg px-3 py-2 text-[13px] font-semibold transition-[transform,background-color,border-color,color] duration-100 active:scale-[0.985] disabled:opacity-40 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100 sm:w-auto ${FOCUS_RING} ${
                          selected ? partSelectedBtnClass : partIdleBtnClass
                        }`}
                      >
                        Continue with this part
                      </button>
                    </m.li>
                  );
                })}
              </ul>
            </div>
          )}

          <h3 className={`mt-4 text-sm font-semibold ${subHeadingClass}`}>
            Pick a tool{isMulti ? ` for ${subsetLabel}` : ''}
          </h3>
          {mergeOnly && (
            <p className={`mt-1 text-xs leading-relaxed ${mutedTextClass}`}>
              Multiple files can continue into Merge only — pick a single part above for the other
              tools.
            </p>
          )}
          <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CONTINUE_TARGETS.map((target, i) => {
              const disabled = (mergeOnly && target.id !== 'merge') || adopting !== null;
              const busy = adopting === target.id;
              return (
                <m.li
                  key={target.id}
                  initial={rowInitial}
                  animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                  transition={rowTransition(i)}
                  transformTemplate={reduceMotion ? () => '' : undefined}
                  style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={targetAriaLabel(target.name)}
                    onClick={() => void handlePick(target.id)}
                    className={`flex min-h-[44px] w-full flex-col items-start gap-0.5 rounded-xl border px-4 py-2.5 text-left transition-[transform,background-color,border-color,color] duration-100 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100 ${targetBtnClass} ${FOCUS_RING}`}
                  >
                    <span className={`text-sm font-semibold ${headingTextClass}`}>
                      {target.name}
                      {busy ? '…' : ''}
                    </span>
                    <span className={`text-xs ${mutedTextClass}`}>
                      {busy ? `Preparing${subsetDetail}…` : target.tagline}
                    </span>
                  </button>
                </m.li>
              );
            })}
          </ul>

          {/* Reserved status slot: sized to the tallest status state (the
              longest "Preparing <Tool> with <detail>…" wraps to two
              text-xs lines at 360px), so the async adopting announcement
              never shifts layout. Single live region (polite); adopt
              failures use ErrorBlock's alert role. */}
          <p aria-live="polite" className={`mt-2 min-h-[32px] text-xs ${mutedTextClass}`}>
            {status}
          </p>
          {adoptError !== null && <ErrorBlock error={adoptError} />}
        </m.div>
      )}

      {branch === 'download' && (
        <m.div
          key="continue-download"
          role="group"
          aria-label="Download"
          initial={stepInitial}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
          transition={stepTransition}
          transformTemplate={reduceMotion ? () => '' : undefined}
          style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
        >
          {isMulti ? (
            <MultiDownloadCard parts={parts} shareable={shareable} />
          ) : (
            <DownloadCard blob={blobs[0]} suggestedName={singleName} shareable={shareable} />
          )}
        </m.div>
      )}

      <div
        className={`mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap ${dividerClass}`}
      >
        <Button variant="ghost" onClick={onBackToEdit} className="min-h-[44px] w-full sm:w-auto">
          Back to edit
        </Button>
      </div>
    </Card>
  );
}

export default ContinueCard;
