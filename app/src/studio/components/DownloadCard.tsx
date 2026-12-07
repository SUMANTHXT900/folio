/**
 * Naming-first download cards (feature-wide).
 *
 * Tools used to auto-download with an inline-invented filename the moment
 * a job finished. Now every completion renders a `DownloadCard` instead:
 * a Smart / Custom toggle, an editable filename, and a Download anchor
 * whose `download` attribute always carries the exact final name — the
 * download triggers with what the user sees, never a generic fallback.
 * After the first download click, the familiar `DoneBanner` takes over
 * (save again + share with the same exact name — the click is a user
 * gesture, the strongest save signal the browser exposes).
 *
 * - Smart: input pre-filled from the input file names (`downloadNaming`),
 *   with a one-tap reset to the suggestion.
 * - Custom: blank slate with a placeholder; `.pdf` is appended
 *   automatically and illegal characters are sanitized on the way out.
 *
 * `MultiDownloadCard` is the split multi-part equivalent: one editable
 * row per part plus a Download-all button.
 */
import { useEffect, useRef, useState } from 'react';
import { m } from 'framer-motion';
import { sanitizeFileName } from './downloadNaming';
import { studioShare } from '../services/folio';
import { useTheme } from '../theme';
import { DoneBanner, FIELD_INPUT, FOCUS_RING } from './ui';

const CUSTOM_PLACEHOLDER = 'my-document';

/** Press feedback for anchors (transform-only, never a layout change).
 * 100ms tween on release: the `:active` scale lands on pointer-down, so the
 * download action itself is never gated on motion. Gated on `motion-safe`
 * with a `scale`-covering transition (Tailwind 4 individual property), so
 * OS reduced motion stays static. */
const PRESS =
  'transition-[scale,background-color] duration-100 motion-safe:active:scale-[0.97] motion-reduce:transition-none';

function DownloadIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" x2="15.42" y1="13.51" y2="17.49" />
      <line x1="15.41" x2="8.59" y1="6.51" y2="10.49" />
    </svg>
  );
}

function useObjectUrl(blob: Blob): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
    };
  }, [blob]);
  return url;
}

function ModeToggle({
  mode,
  onChange,
}: {
  mode: 'smart' | 'custom';
  onChange: (mode: 'smart' | 'custom') => void;
}) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const groupClass = isPaper
    ? 'gap-1 rounded-xl border border-paper-300 bg-paper-100 p-1'
    : isInk
      ? 'gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1'
      : 'gap-0.5 rounded-xl border border-white/10 bg-black/25 p-0.5';

  const activeClass = isPaper
    ? 'border border-transparent bg-brass-400 text-ink-900 shadow-sm'
    : isInk
      ? 'border border-transparent bg-brass-400 text-ink-950 shadow-sm'
      : 'border border-cyan-300/25 bg-cyan-300/15 text-cyan-200';

  const idleClass = isPaper
    ? 'border border-transparent text-ink-500 hover:bg-brass-400/15'
    : isInk
      ? 'border border-transparent text-ink-300 hover:bg-brass-400/15'
      : 'border border-transparent text-white/60 hover:bg-white/[0.06] hover:text-white/85';

  const btn = (value: 'smart' | 'custom', label: string) => {
    const active = mode === value;
    return (
      <m.button
        key={value}
        type="button"
        aria-label={`${label} name`}
        aria-pressed={active}
        onClick={() => onChange(value)}
        whileTap={{ scale: 0.95 }}
        transition={{ type: 'tween', duration: 0.1, ease: 'easeOut' }}
        className={`rounded-lg px-3 min-h-[44px] text-xs font-semibold transition-colors ${FOCUS_RING} ${
          active ? activeClass : idleClass
        }`}
      >
        {label}
      </m.button>
    );
  };
  return (
    <div role="group" aria-label="Naming mode" className={`inline-flex items-center ${groupClass}`}>
      {btn('smart', 'Smart')}
      {btn('custom', 'Custom')}
    </div>
  );
}

const FIELD = `font-mono ${FIELD_INPUT}`;

export function DownloadCard({
  blob,
  suggestedName,
  shareable = false,
  title = 'Name your PDF',
}: {
  /** Completed output bytes. */
  blob: Blob;
  /** Smart default from the input names (`downloadNaming.smartOutputName`). */
  suggestedName: string;
  /** Whether the Web Share path is available on this device. */
  shareable?: boolean;
  /** Card heading. */
  title?: string;
}) {
  const { theme } = useTheme();
  const [card, setCard] = useState({
    mode: 'smart' as 'smart' | 'custom',
    text: suggestedName,
    downloaded: false,
    shared: false,
  });
  const url = useObjectUrl(blob);

  // A new completion (new blob/suggestion) resets the card in ONE state
  // update — a single render, never four staggered setter passes.
  useEffect(() => {
    setCard({ mode: 'smart', text: suggestedName, downloaded: false, shared: false });
  }, [blob, suggestedName]);

  const finalName = sanitizeFileName(
    card.text.trim() === '' ? suggestedName : card.text,
    suggestedName,
  );

  if (card.downloaded) {
    return <DoneBanner name={finalName} blob={blob} shareable={shareable} url={url} />;
  }

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const panelClass = isPaper
    ? 'mt-5 rounded-xl border border-brass-400/40 bg-brass-400/[0.07] px-4 py-3.5'
    : isInk
      ? 'mt-5 rounded-xl border border-brass-400/35 bg-brass-400/[0.07] px-4 py-3.5'
      : 'mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-4 backdrop-blur-xl';
  const titleClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white';
  const hintClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/50';
  const savesClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const savesNameClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white/70';
  const primaryBtnClass = isPaper
    ? 'bg-ink-900 text-paper-50 shadow-sm hover:bg-ink-800'
    : isInk
      ? 'bg-paper-50 text-ink-900 shadow-sm hover:bg-paper-200'
      : 'bg-cyan-300 text-ink-950 shadow-[0_2px_8px_rgba(0,0,0,0.35)] hover:bg-cyan-200 focus-visible:ring-offset-2';
  const shareBtnClass = isPaper
    ? 'border-paper-300 text-ink-700 hover:border-brass-400/40 hover:bg-paper-200'
    : isInk
      ? 'border-ink-700 text-paper-100 hover:border-brass-400/40 hover:bg-ink-800'
      : 'border-white/15 text-white/75 hover:border-cyan-300/40 hover:bg-white/[0.06] hover:text-white';

  return (
    <div className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-sm font-semibold ${titleClass}`}>{title}</p>
        <ModeToggle
          mode={card.mode}
          onChange={(next) => {
            setCard((prev) => ({
              ...prev,
              mode: next,
              text: next === 'smart' ? suggestedName : '',
            }));
          }}
        />
      </div>
      <p className={`mt-1.5 text-xs leading-relaxed ${hintClass}`}>
        {card.mode === 'smart'
          ? 'Based on your file names — tweak it or switch to Custom.'
          : 'Your own name — “.pdf” is added automatically.'}
      </p>
      <input
        type="text"
        aria-label="File name"
        value={card.text}
        placeholder={card.mode === 'custom' ? CUSTOM_PLACEHOLDER : suggestedName}
        onChange={(e) => setCard((prev) => ({ ...prev, text: e.target.value }))}
        maxLength={120}
        autoComplete="off"
        spellCheck={false}
        className={`mt-2.5 ${FIELD}`}
      />
      <p className={`mt-1.5 truncate font-mono text-[11px] ${savesClass}`}>
        Saves as: <span className={`font-semibold ${savesNameClass}`}>{finalName}</span>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {url && (
          <a
            href={url}
            download={finalName}
            aria-label="Download PDF"
            onClick={() => setCard((prev) => ({ ...prev, downloaded: true }))}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold min-h-[44px] ${FOCUS_RING} ${primaryBtnClass} ${PRESS}`}
          >
            <DownloadIcon />
            Download
          </a>
        )}
        {shareable && (
          <m.button
            type="button"
            whileTap={{ scale: 0.97 }}
            transition={{ type: 'tween', duration: 0.1, ease: 'easeOut' }}
            onClick={async () => {
              const r = await studioShare(blob, finalName);
              if (r === 'shared') setCard((prev) => ({ ...prev, shared: true }));
            }}
            className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors min-h-[44px] ${shareBtnClass} ${FOCUS_RING}`}
          >
            <ShareIcon />
            {card.shared ? 'Shared' : 'Share…'}
          </m.button>
        )}
      </div>
    </div>
  );
}

export interface DownloadPart {
  /** Stable row key (part index is fine). */
  key: string;
  blob: Blob;
  suggestedName: string;
}

function PartRow({
  part,
  index,
  shareable,
  anchorRef,
}: {
  part: DownloadPart;
  index: number;
  shareable: boolean;
  anchorRef: (el: HTMLAnchorElement | null) => void;
}) {
  const { theme } = useTheme();
  const [text, setText] = useState(part.suggestedName);
  // A new completion reuses the stable row (same key) — resync the editable
  // text instead of keeping a stale name (the single-DownloadCard reset
  // pattern above: one state update, never a remount).
  useEffect(() => {
    setText(part.suggestedName);
  }, [part.suggestedName, part.blob]);
  const url = useObjectUrl(part.blob);
  const finalName = sanitizeFileName(
    text.trim() === '' ? part.suggestedName : text,
    part.suggestedName,
  );

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const rowClass = isPaper
    ? 'border-paper-300 bg-paper-50 hover:border-paper-400'
    : isInk
      ? 'border-ink-700 bg-ink-900/60 hover:border-ink-600'
      : 'border-white/10 bg-black/20 hover:border-white/20';
  const saveClass =
    isPaper || isInk
      ? 'bg-forest-600 hover:bg-forest-500 text-white'
      : 'border border-cyan-300/35 bg-cyan-400/[0.08] text-cyan-200 hover:bg-cyan-400/[0.16]';
  const savesClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const savesNameClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white/70';

  return (
    <div className={`rounded-xl border px-3 py-2.5 transition-colors ${rowClass}`}>
      <div className="flex items-center gap-2">
        <input
          type="text"
          aria-label={`File name part ${index + 1}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          className={`min-w-0 flex-1 font-mono text-[13px] ${FIELD_INPUT}`}
        />
        {url && (
          <a
            ref={anchorRef}
            href={url}
            download={finalName}
            aria-label={`Download part ${index + 1}`}
            data-download-part={index}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold transition-[scale,background-color] duration-100 motion-safe:active:scale-[0.97] motion-reduce:transition-none min-h-[44px] ${FOCUS_RING} ${saveClass}`}
          >
            <DownloadIcon />
            Save
          </a>
        )}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className={`truncate font-mono text-[11px] ${savesClass}`}>
          Saves as: <span className={`font-semibold ${savesNameClass}`}>{finalName}</span>
        </p>
        {shareable && <PartShare blob={part.blob} finalName={finalName} index={index} />}
      </div>
    </div>
  );
}

function PartShare({ blob, finalName, index }: { blob: Blob; finalName: string; index: number }) {
  const { theme } = useTheme();
  const [shared, setShared] = useState(false);
  const shareClass =
    theme === 'og-paper'
      ? 'text-forest-600 hover:underline'
      : theme === 'og-ink'
        ? 'text-forest-300 hover:underline'
        : 'text-cyan-200/80 hover:text-cyan-100';

  return (
    <button
      type="button"
      aria-label={`Share part ${index + 1}`}
      onClick={async () => {
        const r = await studioShare(blob, finalName);
        if (r === 'shared') setShared(true);
      }}
      className={`inline-flex shrink-0 items-center gap-1 px-1 text-xs font-medium transition-colors min-h-[44px] ${FOCUS_RING} ${shareClass}`}
    >
      {shared ? 'Shared' : 'Share…'}
    </button>
  );
}

export function MultiDownloadCard({
  parts,
  shareable = false,
  title = 'Name your PDFs',
}: {
  parts: DownloadPart[];
  shareable?: boolean;
  title?: string;
}) {
  const { theme } = useTheme();
  const anchorsRef = useRef<Array<HTMLAnchorElement | null>>([]);
  // Honest post-click state: an anchor click is fire-and-forget — no browser
  // API reports whether the file actually landed — so this records only that
  // the downloads were STARTED (and how many anchors were live when clicked),
  // never that all parts "saved". The single-output card keeps its
  // click-to-banner path; only it treats a user-gesture click as a save.
  const [started, setStarted] = useState(false);
  const [startedCount, setStartedCount] = useState(0);

  // A new completion resets the started notice in one pass (same pattern as
  // the single DownloadCard above) — a stale notice must never survive a
  // re-run.
  useEffect(() => {
    setStarted(false);
    setStartedCount(0);
  }, [parts]);

  const downloadAll = async () => {
    let clicked = 0;
    for (const anchor of anchorsRef.current) {
      if (anchor !== null && anchor !== undefined) {
        anchor.click();
        clicked += 1;
      }
      // Functional multi-download throttle (browsers gate rapid successive
      // downloads): not motion, and each anchor still fires immediately.
      await new Promise((r) => setTimeout(r, 400));
    }
    setStartedCount(clicked);
    setStarted(true);
  };

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const panelClass = isPaper
    ? 'mt-5 rounded-xl border border-brass-400/40 bg-brass-400/[0.07] px-4 py-3.5'
    : isInk
      ? 'mt-5 rounded-xl border border-brass-400/35 bg-brass-400/[0.07] px-4 py-3.5'
      : 'mt-5 rounded-2xl border border-white/12 bg-white/[0.05] p-4 backdrop-blur-xl';
  const titleClass = isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white';
  const hintClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/50';
  const allBtnClass =
    isPaper || isInk
      ? 'bg-forest-600 hover:bg-forest-500 text-white shadow-sm'
      : 'bg-cyan-300 text-ink-950 shadow-[0_2px_8px_rgba(0,0,0,0.35)] hover:bg-cyan-200';
  const statusClass = isPaper ? 'text-forest-600' : isInk ? 'text-forest-300' : 'text-cyan-200/80';

  return (
    <div className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-sm font-semibold ${titleClass}`}>{title}</p>
        <m.button
          type="button"
          onClick={() => void downloadAll()}
          aria-label="Download all parts"
          whileTap={{ scale: 0.97 }}
          transition={{ type: 'tween', duration: 0.1, ease: 'easeOut' }}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors min-h-[44px] ${allBtnClass} ${FOCUS_RING}`}
        >
          <DownloadIcon />
          Download all ({parts.length})
        </m.button>
      </div>
      <p className={`mt-1.5 text-xs leading-relaxed ${hintClass}`}>
        Names come from your file and page ranges — edit any row before saving.
      </p>
      <div className="mt-2.5 space-y-2">
        {parts.map((part, i) => (
          <PartRow
            key={part.key}
            part={part}
            index={i}
            shareable={shareable}
            anchorRef={(el) => {
              anchorsRef.current[i] = el;
            }}
          />
        ))}
      </div>
      {started && (
        <p className={`mt-2 text-xs leading-relaxed ${statusClass}`} role="status">
          {startedCount >= parts.length
            ? `Downloads started for all ${parts.length} parts — check your downloads shelf; tap any row’s Save again if one didn’t come through.`
            : `Started ${startedCount} of ${parts.length} downloads — tap any row’s Save again for the rest.`}
        </p>
      )}
    </div>
  );
}
