import { useCallback, useEffect, useState, useRef } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import {
  ToolHeading,
  DropZone,
  FileChip,
  Button,
  Progress,
  StageLine,
  ErrorBlock,
  FIELD_INPUT,
  IntakeAlert,
} from '../components/ui';
import { smartOutputName } from '../components/downloadNaming';
import { usePdfFiles } from '../hooks/usePdfFiles';
import ContinueCard from '../components/ContinueCard';
import {
  closeStudioDoc,
  openStudioBytes,
  runStudioOperation,
  type StudioOutput,
  type StudioJob,
} from '../services/folio';
import { usePendingTransfer } from './usePendingTransfer';
import { cancelledError, useCancelOnUnmount } from './studioJob';
import type { DocumentMetadataData, PdfDateData } from '../../types/engine';
import { parseMetadataDate } from '../../utils/parse';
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
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="9" y1="13" x2="15" y2="13" />
    <line x1="9" y1="17" x2="13" y2="17" />
  </svg>
);

function formatDate(date: PdfDateData): string {
  const pad = (v: number, w = 2): string => String(v).padStart(w, '0');
  const sign = date.tzOffsetMinutes < 0 ? '-' : '+';
  const mag = Math.abs(date.tzOffsetMinutes);
  const zone =
    date.tzOffsetMinutes === 0 ? '+0000' : `${sign}${pad(Math.floor(mag / 60))}${pad(mag % 60)}`;
  return `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)} ${pad(date.hour)}:${pad(date.minute)}:${pad(date.second)} ${zone}`;
}

const TEXT_FIELDS = [
  { key: 'title', label: 'Title' },
  { key: 'author', label: 'Author' },
  { key: 'subject', label: 'Subject' },
  { key: 'keywords', label: 'Keywords' },
  { key: 'creator', label: 'Creator' },
  { key: 'producer', label: 'Producer' },
] as const;

const DATE_FIELDS = [
  { key: 'creationDate', label: 'Creation date' },
  { key: 'modificationDate', label: 'Modification date' },
] as const;

/**
 * Client-side length convenience for the six free-text inputs. Never a
 * security boundary (client-side caps are trivially bypassed): the engine
 * rejects over-cap values with `INVALID_INPUT`, which is the real limit.
 */
const MAX_METADATA_TEXT_LENGTH = 500;

type TextKey = (typeof TEXT_FIELDS)[number]['key'];
type DateKey = (typeof DATE_FIELDS)[number]['key'];

/* One field cell: label + Clear toggle on the first line, input below. The
   Clear checkbox stays the same native control in the same DOM order (the
   suites index them), just restyled as a pill. */
function FieldCell({
  id,
  label,
  value,
  placeholder,
  mono = false,
  cleared,
  maxLength,
  onChange,
  onClear,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  cleared: boolean;
  maxLength?: number;
  onChange: (value: string) => void;
  onClear: (cleared: boolean) => void;
}) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const labelClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const clearPillClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-700 hover:border-paper-400 peer-checked:border-brass-500/50 peer-checked:bg-brass-400/15 peer-checked:text-ink-900 peer-focus-visible:ring-2 peer-focus-visible:ring-brass-600 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-paper-50'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300 hover:border-ink-600 peer-checked:border-brass-400/50 peer-checked:bg-brass-400/15 peer-checked:text-brass-300 peer-focus-visible:ring-2 peer-focus-visible:ring-brass-400/60 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-ink-800'
      : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 peer-checked:border-cyan-300/50 peer-checked:bg-cyan-400/[0.12] peer-checked:text-cyan-200 peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-300/60 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-black';
  const clearedInputClass = cleared
    ? isPaper
      ? 'border-dashed'
      : isInk
        ? 'border-dashed opacity-55'
        : 'border-dashed border-white/20 opacity-45'
    : '';

  return (
    <div className={mono ? 'sm:col-span-2' : ''}>
      <div className="mb-1.5 flex min-h-[44px] items-center justify-between gap-2 sm:min-h-0">
        <label htmlFor={id} className={`block text-xs font-medium ${labelClass}`}>
          {label}
        </label>
        <label className="flex cursor-pointer items-center">
          <input
            type="checkbox"
            className="peer sr-only"
            aria-label={`Clear ${label}`}
            checked={cleared}
            onChange={(e) => onClear(e.target.checked)}
          />
          <span
            className={`flex min-h-[44px] items-center gap-1.5 rounded-full border px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.97] motion-reduce:transition-none sm:min-h-[32px] sm:py-1 ${clearPillClass}`}
          >
            {cleared && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />}
            Clear
          </span>
        </label>
      </div>
      <input
        id={id}
        className={`${FIELD_INPUT} ${clearedInputClass} ${mono ? 'font-mono text-[13px]' : ''}`}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/**
 * Document properties tool: reads typed metadata through the Folio
 * engine and writes patches (set / clear / leave unchanged) back
 * through it. Minimum UI in the Studio design language — no XMP, no
 * custom keys (both unsupported by the engine, by design).
 */
export default function MetadataTool() {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion() ?? false;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const { files, setFiles, addFiles, remove, opening, error: filesError } = usePdfFiles();
  const file = files[0] ?? null;
  const [meta, setMeta] = useState<DocumentMetadataData | null>(null);
  const [reading, setReading] = useState(false);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState<{
    outputs: StudioOutput[];
    sourceName: string;
    /** Engine `StudioResult.durationMs` — display-only (D4), owned by the card's summary line. */
    durationMs: number;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [fraction, setFraction] = useState<number | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [texts, setTexts] = useState<Record<TextKey, string>>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: '',
    producer: '',
  });
  const [clears, setClears] = useState<Record<string, boolean>>({});
  const [dates, setDates] = useState<Record<DateKey, string>>({
    creationDate: '',
    modificationDate: '',
  });
  const jobRef = useRef<StudioJob | null>(null);
  const fileGenerationRef = useRef(0);
  // Shared pending-transfer intake (claim + gen-guarded back-out release).
  const { claimedRef, ranRef, continuedFrom } = usePendingTransfer(setFiles, 'single');

  // Cancel the running job when the user navigates away.
  useCancelOnUnmount(jobRef);

  useEffect(() => {
    const generation = ++fileGenerationRef.current;
    setPreviewError(null);
    setMeta(null);
    setTexts({ title: '', author: '', subject: '', keywords: '', creator: '', producer: '' });
    setDates({ creationDate: '', modificationDate: '' });
    setClears({});
    setDone(null);
    setError(null);
    if (!file)
      return () => {
        if (fileGenerationRef.current === generation) fileGenerationRef.current++;
      };
    let cancelled = false;
    (async () => {
      setReading(true);
      try {
        const job = runStudioOperation('pdf.read_metadata', [file.id], {});
        jobRef.current = job;
        const out = await job.done;
        jobRef.current = null;
        if (cancelled) return;
        const summary = out.summary;
        if (summary && 'metadata' in summary && !('pdfVersion' in summary)) {
          setMeta(summary.metadata);
        }
      } catch (e) {
        if (!cancelled) setError(e);
      } finally {
        if (!cancelled) setReading(false);
      }
    })();
    return () => {
      cancelled = true;
      if (fileGenerationRef.current === generation) fileGenerationRef.current++;
      void jobRef.current?.cancel();
    };
  }, [file]);

  const onSave = async () => {
    if (!file) return;
    ranRef.current = true;
    const generation = fileGenerationRef.current;
    setWorking(true);
    setPreviewError(null);
    setError(null);
    setDone(null);
    setFraction(null);
    setStage(null);
    try {
      // The engine rejects setting "" (L3) — a field with only blank
      // input and no Clear tick is almost certainly a removal attempt,
      // so reject it here with Clear guidance instead of silently
      // leaving it unchanged. Untouched fields stay "" and are skipped
      // below (leave-unchanged patch semantics, OPERATIONS.md).
      for (const { key, label } of TEXT_FIELDS) {
        if (!clears[key] && texts[key] !== '' && texts[key].trim() === '') {
          throw new Error(`"${label}" is blank — tick Clear to remove it, or leave it unchanged.`);
        }
      }
      for (const { key, label } of DATE_FIELDS) {
        if (!clears[key] && dates[key] !== '' && dates[key].trim() === '') {
          throw new Error(`"${label}" is blank — tick Clear to remove it, or leave it unchanged.`);
        }
      }
      const patch: Record<string, { op: 'set' | 'clear'; value?: unknown }> = {};
      for (const { key } of TEXT_FIELDS) {
        if (clears[key]) {
          patch[key] = { op: 'clear' };
        } else if (texts[key].trim() !== '') {
          patch[key] = { op: 'set', value: texts[key].trim() };
        }
      }
      for (const { key } of DATE_FIELDS) {
        const wireKey = key === 'creationDate' ? 'creation_date' : 'modification_date';
        if (clears[key]) {
          patch[wireKey] = { op: 'clear' };
        } else if (dates[key].trim() !== '') {
          const parsed = parseMetadataDate(dates[key]);
          if (!parsed.ok)
            throw new Error(
              `${key === 'creationDate' ? 'Creation date' : 'Modification date'}: ${parsed.error}`,
            );
          const d = parsed.date;
          patch[wireKey] = {
            op: 'set',
            value: {
              year: d.year,
              month: d.month,
              day: d.day,
              hour: d.hour,
              minute: d.minute,
              second: d.second,
              tz_offset_minutes: d.tzOffsetMinutes,
            },
          };
        }
      }
      const job = runStudioOperation(
        'pdf.set_metadata',
        [file.id],
        { patch },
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
      if (first === undefined) throw new Error('Metadata produced no output.');
      const name = smartOutputName('metadata', [file.name]);
      setDone({
        sourceName: file.name,
        outputs: [{ ...first, name }],
        durationMs: out.durationMs,
      });
      // Refresh the displayed properties from the written output.
      try {
        const temp = await openStudioBytes(`reread:${name}`, first.bytes);
        try {
          if (generation !== fileGenerationRef.current) return;
          const rereadJob = runStudioOperation('pdf.read_metadata', [temp.id], {});
          jobRef.current = rereadJob;
          const reread = await rereadJob.done;
          const summary = reread.summary;
          if (
            generation === fileGenerationRef.current &&
            summary &&
            'metadata' in summary &&
            !('pdfVersion' in summary)
          ) {
            setMeta(summary.metadata);
          }
        } finally {
          jobRef.current = null;
          await closeStudioDoc(temp.id);
        }
      } catch {
        // The saved output remains valid even if refreshing the preview fails.
        if (generation === fileGenerationRef.current) {
          setPreviewError(
            'Saved successfully, but the displayed properties could not be refreshed.',
          );
        }
      }
    } catch (e) {
      jobRef.current = null;
      const code = (e as { code?: string }).code;
      if (code === 'CANCELLED') {
        setError(cancelledError('metadata'));
      } else {
        setError(e);
      }
    } finally {
      setWorking(false);
      setFraction(null);
      setStage(null);
    }
  };

  const onCancel = async () => {
    try {
      await jobRef.current?.cancel();
    } catch {
      // The job settles the UI via onSave's catch/finally.
    }
  };

  const handleBackToEdit = useCallback(() => {
    setDone(null);
  }, []);

  // No-op honesty: an empty patch would "succeed" without changing a byte
  // — keep Save disabled with the reason inline instead of celebrating a
  // Done card for doing nothing. Any keystroke (even whitespace, which the
  // Clear-guidance error then explains) or Clear tick counts as a change.
  const hasChanges =
    TEXT_FIELDS.some(({ key }) => texts[key] !== '') ||
    DATE_FIELDS.some(({ key }) => dates[key] !== '') ||
    Object.values(clears).some(Boolean);

  const rows: Array<[string, string]> = meta
    ? [
        ['Title', meta.title ?? '—'],
        ['Author', meta.author ?? '—'],
        ['Subject', meta.subject ?? '—'],
        ['Keywords', meta.keywords ?? '—'],
        ['Creator', meta.creator ?? '—'],
        ['Producer', meta.producer ?? '—'],
        ['Creation date', meta.creationDate === null ? '—' : formatDate(meta.creationDate)],
        [
          'Modification date',
          meta.modificationDate === null ? '—' : formatDate(meta.modificationDate),
        ],
      ]
    : [];

  const panelClass = isPaper
    ? 'relative overflow-hidden rounded-2xl border border-paper-300/70 bg-paper-50/80 backdrop-blur shadow-soft'
    : isInk
      ? 'relative overflow-hidden rounded-2xl border border-ink-700 bg-ink-800/60 backdrop-blur shadow-soft'
      : 'relative overflow-hidden rounded-2xl border border-white/[0.12] bg-white/[0.05] backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.32)]';
  const sectionLabelClass = isPaper
    ? 'text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-500'
    : isInk
      ? 'text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-300'
      : 'text-[11px] font-semibold uppercase tracking-[0.16em] text-white/65';
  const statusMutedClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/50';
  const mutedClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/55';
  const continuedClass = isPaper
    ? 'border-brass-500/25 bg-brass-400/[0.07] text-brass-600'
    : isInk
      ? 'border-brass-400/25 bg-brass-400/[0.07] text-brass-300'
      : 'border-cyan-300/25 bg-cyan-400/[0.07] text-cyan-100/90';
  const readOnlyBadgeClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300'
      : 'border-white/10 bg-white/[0.04] text-white/55';
  const readingDotClass = isPaper ? 'bg-brass-500' : isInk ? 'bg-brass-300' : 'bg-cyan-300';
  const rowBorderClass = isPaper
    ? 'border-paper-200'
    : isInk
      ? 'border-ink-700/70'
      : 'border-white/[0.07]';
  const rowValueClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white/85';
  const dateExampleClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white/60';

  return (
    <div className="py-6">
      <ToolHeading
        icon={ICON}
        name="Metadata"
        desc="Read and edit the title, author, dates, and other document properties."
      />

      {opening && (
        <p role="status" className={`text-sm ${statusMutedClass}`}>
          Opening PDF…
        </p>
      )}
      {filesError && <IntakeAlert message={filesError} className="mt-4" />}

      {!file && (
        <DropZone
          accept="application/pdf"
          multiple={false}
          onFiles={(f) => addFiles(f)}
          title="Drop a PDF to inspect"
          cta="Select PDF"
        />
      )}

      {file && (
        <div className="space-y-4">
          {continuedFrom && (
            <p
              className={`rounded-xl border px-4 py-2.5 text-xs leading-relaxed ${continuedClass}`}
            >
              Continued from{' '}
              {continuedFrom.producedBy.charAt(0).toUpperCase() + continuedFrom.producedBy.slice(1)}{' '}
              — {continuedFrom.sourceName} is loaded below by reference (not re-uploaded).
            </p>
          )}
          <fieldset disabled={working}>
            <FileChip
              name={file.name}
              size={file.sizeBytes}
              onRemove={() => {
                // P5-1 class: removal goes through `remove` (frees bytes,
                // the rendering document, and URLs) — never a bare state reset.
                claimedRef.current = claimedRef.current.filter((d) => d.id !== file.id);
                remove(file.id);
                setDone(null);
                setMeta(null);
                setError(null);
              }}
            />

            {previewError && (
              <p role="status" className={`mt-3 text-xs ${statusMutedClass}`}>
                {previewError}
              </p>
            )}

            <m.section
              aria-labelledby="studio-meta-current-heading"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 360, damping: 36 }
              }
              className={`${panelClass} mt-4 p-4 sm:p-5`}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="studio-meta-current-heading" className={sectionLabelClass}>
                  Current properties
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${readOnlyBadgeClass}`}
                >
                  <LockIcon size={10} /> Read-only
                </span>
              </div>
              {reading ? (
                <p className={`flex items-center gap-2 text-sm ${statusMutedClass}`} role="status">
                  <m.span
                    aria-hidden
                    animate={reduceMotion ? undefined : { opacity: [0.35, 1, 0.35] }}
                    transition={
                      reduceMotion
                        ? undefined
                        : { duration: 1.2, repeat: Infinity, ease: 'easeInOut' }
                    }
                    className={`h-1.5 w-1.5 rounded-full ${readingDotClass}`}
                  />
                  Reading…
                </p>
              ) : meta ? (
                <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                  {rows.map(([label, value]) => (
                    <div
                      key={label}
                      className={`flex items-baseline justify-between gap-3 border-b py-1.5 last:border-0 ${rowBorderClass}`}
                    >
                      <dt className={`shrink-0 text-xs ${mutedClass}`}>{label}</dt>
                      <dd className={`truncate text-right text-xs ${rowValueClass}`} title={value}>
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className={`text-xs ${mutedClass}`}>No metadata yet.</p>
              )}
            </m.section>

            <m.section
              aria-labelledby="studio-meta-edit-heading"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduceMotion
                  ? { duration: 0.01 }
                  : { type: 'spring', stiffness: 360, damping: 36, delay: 0.05 }
              }
              className={`${panelClass} mt-4 p-4 sm:p-5`}
            >
              <h2 id="studio-meta-edit-heading" className={`${sectionLabelClass} mb-1`}>
                Edit properties
              </h2>
              <p className={`mb-4 text-xs leading-relaxed ${mutedClass}`}>
                Blank means leave unchanged. To remove a value, tick Clear — empty values can’t be
                saved. Dates use{' '}
                <span className={`font-mono ${dateExampleClass}`}>YYYY-MM-DD HH:MM:SS +HHMM</span>.
              </p>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                {TEXT_FIELDS.map(({ key, label }) => (
                  <FieldCell
                    key={key}
                    id={`studio-meta-${key}`}
                    label={label}
                    value={texts[key]}
                    cleared={!!clears[key]}
                    maxLength={MAX_METADATA_TEXT_LENGTH}
                    onChange={(value) => setTexts((p) => ({ ...p, [key]: value }))}
                    onClear={(cleared) => setClears((p) => ({ ...p, [key]: cleared }))}
                  />
                ))}
                {DATE_FIELDS.map(({ key, label }) => (
                  <FieldCell
                    key={key}
                    id={`studio-meta-${key}`}
                    label={label}
                    value={dates[key]}
                    placeholder="2026-01-23 09:30:00 +0530"
                    mono
                    cleared={!!clears[key]}
                    onChange={(value) => setDates((p) => ({ ...p, [key]: value }))}
                    onClear={(cleared) => setClears((p) => ({ ...p, [key]: cleared }))}
                  />
                ))}
              </div>
            </m.section>
          </fieldset>

          {!done && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button
                onClick={onSave}
                disabled={working || reading || !hasChanges}
                className="w-full sm:w-auto sm:min-w-52"
              >
                {working ? 'Saving…' : 'Save metadata'}
              </Button>
              {working && (
                <Button variant="ghost" onClick={onCancel} className="w-full sm:w-auto">
                  Cancel
                </Button>
              )}
            </div>
          )}
          {!done && !working && !reading && !hasChanges && (
            <p className={`text-xs ${mutedClass}`}>
              No changes yet — edit a field or tick Clear to remove a value.
            </p>
          )}
          {working && fraction !== null && (
            <div className="w-full max-w-xs">
              <Progress value={fraction * 100} label={stage ?? 'Working…'} />
            </div>
          )}
          {working && fraction === null && stage !== null && <StageLine stage={stage} />}

          {error !== null && <ErrorBlock error={error} />}
          {done && (
            <ContinueCard
              outputs={done.outputs}
              sourceName={done.sourceName}
              producedBy="metadata"
              onBackToEdit={handleBackToEdit}
              durationMs={done.durationMs}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LockIcon({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}
