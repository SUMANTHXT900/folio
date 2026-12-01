import { useCallback, useEffect, useState, useRef } from 'react';
import { motion } from 'framer-motion';
import { ToolHeading, DropZone, FileChip, Button, Progress, ErrorBlock } from '../components/ui';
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

/* Dark glass surface, hairline border, one soft shadow. */
const PANEL =
  'relative overflow-hidden rounded-2xl border border-white/[0.12] bg-white/[0.06] backdrop-blur-2xl shadow-[0_8px_32px_rgba(0,0,0,0.32)]';

const SECTION_LABEL = 'text-[11px] font-semibold uppercase tracking-[0.16em] text-white/55';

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
  return (
    <div className={mono ? 'sm:col-span-2' : ''}>
      <div className="mb-1.5 flex min-h-[44px] items-center justify-between gap-2 sm:min-h-0">
        <label htmlFor={id} className="block text-xs font-medium text-white/60">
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
          <span className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-white/55 transition-colors hover:border-white/25 peer-checked:border-cyan-300/50 peer-checked:bg-cyan-400/[0.12] peer-checked:text-cyan-200 peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-300/60 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-black sm:min-h-[32px] sm:py-1">
            Clear
          </span>
        </label>
      </div>
      <input
        id={id}
        className={`w-full rounded-xl border bg-white/[0.04] px-3.5 py-2 min-h-[44px] text-sm text-white outline-none transition-colors placeholder:text-white/60 hover:border-white/25 focus:border-cyan-300/60 focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:outline-none focus-visible:ring-offset-1 focus-visible:ring-offset-black ${
          cleared ? 'border-dashed border-white/20 opacity-45' : 'border-white/10'
        } ${mono ? 'font-mono text-[13px]' : ''}`}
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

  return (
    <div className="py-6">
      <ToolHeading
        icon={ICON}
        name="Metadata"
        desc="Read and edit the title, author, dates, and other document properties."
      />

      {opening && (
        <p role="status" className="text-sm text-white/50">
          Opening PDF…
        </p>
      )}
      {filesError && (
        <p role="alert" className="mt-4 text-sm text-red-400">
          {filesError}
        </p>
      )}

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
            <p className="rounded-xl border border-cyan-300/25 bg-cyan-400/[0.07] px-4 py-2.5 text-xs leading-relaxed text-cyan-100/90">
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
              <p role="status" className="mt-3 text-xs text-white/50">
                {previewError}
              </p>
            )}

            <motion.section
              aria-labelledby="studio-meta-current-heading"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 34 }}
              className={`${PANEL} mt-4 p-4 sm:p-5`}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="studio-meta-current-heading" className={SECTION_LABEL}>
                  Current properties
                </h2>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-white/55">
                  <LockIcon size={10} /> Read-only
                </span>
              </div>
              {reading ? (
                <p className="flex items-center gap-2 text-sm text-white/50" role="status">
                  <motion.span
                    aria-hidden
                    animate={{ opacity: [0.35, 1, 0.35] }}
                    transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                    className="h-1.5 w-1.5 rounded-full bg-cyan-300"
                  />
                  Reading…
                </p>
              ) : meta ? (
                <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                  {rows.map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-baseline justify-between gap-3 border-b border-white/[0.07] py-1.5 last:border-0"
                    >
                      <dt className="shrink-0 text-xs text-white/55">{label}</dt>
                      <dd className="truncate text-right text-xs text-white/85" title={value}>
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-xs text-white/55">No metadata yet.</p>
              )}
            </motion.section>

            <motion.section
              aria-labelledby="studio-meta-edit-heading"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.06 }}
              className={`${PANEL} mt-4 p-4 sm:p-5`}
            >
              <h2 id="studio-meta-edit-heading" className={`${SECTION_LABEL} mb-1`}>
                Edit properties
              </h2>
              <p className="mb-4 text-xs leading-relaxed text-white/55">
                Blank means leave unchanged. To remove a value, tick Clear — empty values can’t be
                saved. Dates use{' '}
                <span className="font-mono text-white/60">YYYY-MM-DD HH:MM:SS +HHMM</span>.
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
            </motion.section>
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
            <p className="text-xs text-white/55">
              No changes yet — edit a field or tick Clear to remove a value.
            </p>
          )}
          {working && fraction !== null && (
            <div className="w-full max-w-xs">
              <Progress value={fraction * 100} label={stage ?? 'Working…'} />
            </div>
          )}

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
