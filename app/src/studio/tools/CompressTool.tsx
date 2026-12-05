import { m } from 'framer-motion';
import { ToolHeading, DropZone, FileChip } from '../components/ui';
import { usePdfFiles } from '../hooks/usePdfFiles';
import { useTheme } from '../theme';

const LEVELS = [
  { label: 'Best quality', hint: 'Not available yet.' },
  { label: 'Balanced', hint: 'Not available yet.' },
  {
    label: 'Maximum compression',
    hint: 'Not available yet.',
  },
] as const;

/**
 * Compress tool (Phase 2 placeholder — §37).
 *
 * The file picker and level selector are fully functional Studio UI,
 * but PDF compression/optimization belongs to a future phase: there is
 * deliberately no backend wired to the action. The button stays
 * disabled with an explicit future-functionality note rather than a
 * fake implementation.
 */
export default function CompressTool() {
  const { theme } = useTheme();
  const { files, setFiles, addFiles } = usePdfFiles();
  const file = files[0] ?? null;

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  /* One theme-native surface for every panel in this tool; no accent fill —
     Compress is reserved, so it must never look actionable. */
  const panelClass = isPaper
    ? 'relative overflow-hidden rounded-2xl border border-paper-300/70 bg-paper-50/80 backdrop-blur shadow-soft'
    : isInk
      ? 'relative overflow-hidden rounded-2xl border border-ink-700 bg-ink-800/60 backdrop-blur shadow-soft'
      : 'relative overflow-hidden rounded-2xl border border-white/[0.12] bg-white/[0.05] backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.32)]';
  const sectionLabelClass = isPaper
    ? 'text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-500'
    : isInk
      ? 'text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-300'
      : 'text-[11px] font-semibold uppercase tracking-[0.16em] text-white/70';
  const iconBoxClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300'
      : 'border-white/10 bg-white/[0.05] text-white/55';
  const headingClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white/85';
  const soonBadgeClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300'
      : 'border-white/15 bg-white/[0.08] text-white/70';
  const lockedBadgeClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-ink-300'
      : 'border-white/15 bg-white/[0.06] text-white/70';
  const bodyClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65';
  const levelBtnClass = isPaper
    ? 'border-paper-300 bg-paper-100/60'
    : isInk
      ? 'border-ink-700 bg-ink-900/50'
      : 'border-white/10 bg-white/[0.03]';
  const levelTitleClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100/80' : 'text-white/80';
  const levelRadioClass = isPaper
    ? 'border-paper-300'
    : isInk
      ? 'border-ink-600'
      : 'border-white/20';
  const disabledCtaClass = isPaper
    ? 'border-paper-300 bg-paper-100 text-ink-500'
    : isInk
      ? 'border-ink-700 bg-ink-900/60 text-ink-300'
      : 'border-white/20 bg-white/[0.04] text-white/65';

  return (
    <div className="py-6">
      <ToolHeading
        icon={<CompressIcon />}
        name="Compress"
        desc="Reserved for a future update — not available yet."
      />

      {!file && (
        <DropZone
          accept="application/pdf"
          multiple={false}
          onFiles={(f) => addFiles(f)}
          title="Drop a PDF to compress"
          cta="Select PDF"
        />
      )}

      {file && (
        <div className="space-y-4">
          <FileChip
            name={file.name}
            size={file.sizeBytes}
            onRemove={() => {
              setFiles([]);
            }}
          />

          {/* Reserved notice: says what this screen is and why nothing moves.
              No accent, no hover — a disabled surface should never invite a tap. */}
          <m.section
            aria-labelledby="compress-reserved-heading"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            className={`${panelClass} p-4 sm:p-5`}
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${iconBoxClass}`}
              >
                <LockIcon />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="compress-reserved-heading"
                    className={`text-sm font-semibold ${headingClass}`}
                  >
                    Nothing to run yet
                  </h2>
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${soonBadgeClass}`}
                  >
                    Soon
                  </span>
                </div>
                <p className={`mt-1 text-xs leading-relaxed ${bodyClass}`}>
                  Compress is reserved for a future update. This screen shows the planned controls
                  only — no file is being shrunk and no bytes are being written.
                </p>
              </div>
            </div>
          </m.section>

          <m.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.06 }}
            className={`${panelClass} p-4 sm:p-5`}
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <p id="compress-level-heading" className={sectionLabelClass}>
                Compression level
              </p>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${lockedBadgeClass}`}
              >
                <LockIcon size={10} /> Locked
              </span>
            </div>
            {/* Levels are preview-only while Compress is reserved: every
                option is disabled with its reason, so picking one can never
                pretend to change the (non-existent) output. */}
            <p id="compress-level-note" className={`mb-3 text-xs leading-relaxed ${bodyClass}`}>
              Not available yet — these options do nothing until Compress ships.
            </p>
            <div
              className="grid gap-2"
              role="radiogroup"
              aria-labelledby="compress-level-heading"
              aria-describedby="compress-level-note"
              aria-disabled="true"
            >
              {LEVELS.map((lv) => (
                <button
                  key={lv.label}
                  type="button"
                  disabled
                  title="Not available yet — selection does nothing"
                  aria-describedby="compress-level-note"
                  className={`flex min-h-[56px] w-full cursor-not-allowed items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left ${levelBtnClass}`}
                >
                  <span className="min-w-0">
                    <span className={`block text-sm font-medium ${levelTitleClass}`}>
                      {lv.label}
                    </span>
                    <span className={`block text-xs ${bodyClass}`}>{lv.hint}</span>
                  </span>
                  <span
                    aria-hidden
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${levelRadioClass}`}
                  />
                </button>
              ))}
            </div>
          </m.section>

          <m.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 34, delay: 0.12 }}
            className="space-y-2"
          >
            <button
              type="button"
              disabled
              className={`flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-dashed px-5 py-2.5 text-sm font-medium ${disabledCtaClass}`}
            >
              <LockIcon size={14} />
              Compress
            </button>
            <p className={`text-center text-xs ${bodyClass}`}>
              Not available yet. This action stays disabled rather than pretending to work.
            </p>
          </m.div>
        </div>
      )}
    </div>
  );
}

function LockIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function CompressIcon() {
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
      <path d="M8 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M8 3l6 6m0 0V3H8m0 0v6h6" />
    </svg>
  );
}
