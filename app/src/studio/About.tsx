import { useEffect, useState } from 'react';
import { m } from 'framer-motion';
import { updateManager, usePwaUpdate } from '../pwa/usePwaUpdate';
import { formatIso } from '../utils/format';
import {
  useTheme,
  THEMES,
  THEME_META,
  THEME_MOTION_DURATION_MS,
  prefersReducedMotion,
  requestThemeChange,
  type ThemeId,
} from './theme';
import InstallCard from './InstallCard';
import { DEV_NOTES } from './devNotes';
import { RELEASE_NOTES } from './releaseNotes';

declare const __FOLIO_VERSION__: string;
declare const __FOLIO_BUILD_TIME__: string;

const ease = [0.22, 1, 0.36, 1] as const;

/** Theme-aware chrome: one shared surface language per theme. Dark-glass
    keeps its exact glass; OG Paper / OG Ink reproduce 729994b editorial
    surfaces (paper card + brass hairlines, ink card + brass hairlines). */
function glassClass(theme: ThemeId): string {
  if (theme === 'og-paper')
    return 'relative overflow-hidden rounded-3xl border border-paper-300 bg-paper-50 shadow-soft';
  if (theme === 'og-ink')
    return 'relative overflow-hidden rounded-3xl border border-ink-700 bg-ink-800/50 shadow-soft';
  return (
    'relative overflow-hidden rounded-3xl border border-white/12 bg-white/[0.06] backdrop-blur-2xl ' +
    'shadow-[0_8px_32px_-12px_rgba(0,0,0,0.55)]'
  );
}

/** Nested, darker well for secondary information inside a card. */
function wellClass(theme: ThemeId): string {
  if (theme === 'og-paper') return 'rounded-2xl border border-paper-300 bg-paper-100';
  if (theme === 'og-ink') return 'rounded-2xl border border-ink-700 bg-ink-900/60';
  return 'rounded-2xl border border-white/10 bg-black/25';
}

const ENTRANCE = { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 } };

function badgeClass(theme: ThemeId): string {
  if (theme === 'og-paper')
    return (
      'inline-flex items-center rounded-full border border-paper-300 bg-paper-100 ' +
      'px-3 py-1 font-mono text-[11px] tabular-nums text-ink-500'
    );
  if (theme === 'og-ink')
    return (
      'inline-flex items-center rounded-full border border-ink-600 bg-ink-900 ' +
      'px-3 py-1 font-mono text-[11px] tabular-nums text-ink-300'
    );
  return (
    'inline-flex items-center rounded-full border border-white/12 bg-white/[0.06] ' +
    'px-3 py-1 font-mono text-[11px] tabular-nums text-white/70'
  );
}

function accentBadgeClass(theme: ThemeId): string {
  if (theme === 'og-paper')
    return (
      'inline-flex items-center rounded-full border border-brass-500/30 bg-brass-400/[0.12] ' +
      'px-3 py-1 font-mono text-xs text-brass-600'
    );
  if (theme === 'og-ink')
    return (
      'inline-flex items-center rounded-full border border-brass-400/30 bg-brass-400/[0.12] ' +
      'px-3 py-1 font-mono text-xs text-brass-300'
    );
  return (
    'inline-flex items-center rounded-full border border-cyan-300/30 bg-cyan-400/10 ' +
    'px-3 py-1 font-mono text-xs text-cyan-200'
  );
}

export type FolioChannel = 'production' | 'dev-preview' | 'local';

/**
 * Which channel this page is being served from (D36 dev-channel card).
 * Production is the one canonical host; localhost is a local build; every
 * other host — dev-folio-pdf.pages.dev, *.pages.dev previews, LAN origins —
 * is a dev preview. The card renders on every channel except production,
 * so a fresh load proves which build actually landed.
 */
export function folioChannel(hostname: string): FolioChannel {
  if (hostname === 'folio-pdf.pages.dev') return 'production';
  if (hostname === 'localhost' || hostname === '127.0.0.1') return 'local';
  return 'dev-preview';
}

/**
 * Display-version helper, kept for backward compatibility. Production strips
 * a trailing `· dev` suffix; every other channel keeps the version unchanged.
 */
export function versionTreeVersion(version: string, channel: FolioChannel): string {
  if (channel === 'production') return version.replace(/\s*·\s*dev\s*$/, '');
  return version;
}

const CHANNEL_BADGE: Record<Exclude<FolioChannel, 'production'>, string> = {
  'dev-preview': 'Dev preview',
  local: 'Local build',
};

function ClockIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3 1.8" />
    </svg>
  );
}

/**
 * Build-channel card — visible on every host EXCEPT production. Reuses the
 * update manager's own status line (no parallel SW bookkeeping) and the
 * append-only DEV_NOTES list so "did the update land?" is answerable from
 * the page itself: version + build stamp + the latest shipped wave.
 */
function DevChannelCard() {
  const state = usePwaUpdate();
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const channel = folioChannel(typeof window !== 'undefined' ? window.location.hostname : '');
  // Hooks run unconditionally; production (or an empty notes list) renders
  // nothing at all — hence the early return AFTER the hooks above.
  if (channel === 'production' || !DEV_NOTES[0]) return null;
  const version = typeof __FOLIO_VERSION__ !== 'undefined' ? __FOLIO_VERSION__ : '1.1.0';
  const buildTime = typeof __FOLIO_BUILD_TIME__ !== 'undefined' ? __FOLIO_BUILD_TIME__ : '';
  const h2 =
    'font-display text-base font-semibold tracking-tight ' +
    (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white');
  const channelPill =
    'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] ' +
    (isPaper
      ? 'border-paper-300 bg-paper-100 text-ink-500'
      : isInk
        ? 'border-ink-600 bg-ink-900 text-ink-300'
        : 'border-white/12 bg-white/[0.07] text-white/70');
  const eyebrow =
    'text-[10px] font-semibold uppercase tracking-[0.12em] ' +
    (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/65');
  const bodySm =
    'mt-1 text-sm leading-relaxed ' +
    (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60');
  const topRule =
    'pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent ' +
    (isPaper || isInk ? 'via-brass-400/40' : 'via-cyan-300/40') +
    ' to-transparent';
  const prodLink =
    'underline underline-offset-4 transition-colors ' +
    (isPaper
      ? 'text-ink-700 decoration-paper-300 hover:text-brass-600 hover:decoration-brass-400/40'
      : isInk
        ? 'text-paper-100/75 decoration-ink-600 hover:text-brass-300 hover:decoration-brass-400/40'
        : 'text-white/75 decoration-white/20 hover:text-cyan-200 hover:decoration-cyan-300/40');
  return (
    <m.section
      data-dev-channel={channel}
      id="build-channel"
      initial={ENTRANCE.initial}
      animate={ENTRANCE.animate}
      transition={{ duration: 0.45, ease, delay: 0.05 }}
      aria-label="Build channel"
      className={`mb-5 scroll-mt-24 p-5 sm:p-6 ${glassClass(theme)}`}
    >
      <span aria-hidden className={topRule} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={h2}>Build channel</h2>
            <span className={channelPill}>{CHANNEL_BADGE[channel]}</span>
          </div>
          <p className={bodySm}>
            A non-production build. This card exists so a fresh load proves which update actually
            landed.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={accentBadgeClass(theme)}>v{version}</span>
        <time
          dateTime={buildTime || undefined}
          className={`${badgeClass(theme)} inline-flex items-center gap-1.5`}
        >
          <ClockIcon
            className={isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/65'}
          />
          Built {buildTime ? formatIso(buildTime) : '— time unavailable'}
        </time>
      </div>

      <div className={`mt-3 px-3.5 py-3 ${wellClass(theme)}`}>
        <p className={eyebrow}>Service worker</p>
        <p
          className={
            'mt-1 text-xs leading-relaxed ' +
            (isPaper ? 'text-ink-700' : isInk ? 'text-paper-100' : 'text-white/70')
          }
          role="status"
        >
          {state.statusText}
        </p>
      </div>

      <div className="mt-4">
        <p className={eyebrow}>Shipped waves — this build and the one before</p>
        <NotesPair entries={DEV_NOTES} changelogBranch="dev" />
      </div>

      <p
        className={
          'mt-4 text-xs leading-relaxed ' +
          (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65')
        }
      >
        This preview build may change daily. Production is{' '}
        <a
          href="https://folio-pdf.pages.dev"
          target="_blank"
          rel="noopener noreferrer"
          className={prodLink}
        >
          folio-pdf.pages.dev
        </a>
        .
      </p>
    </m.section>
  );
}

/**
 * Same-page scroll for the what's-changed link: keeps the hash route intact
 * (a bare #fragment navigation would route away from About, whose router is
 * hashchange-only) and scrolls to the target card instead.
 */
function scrollToId(event: { preventDefault: () => void }, id: string) {
  const target = document.getElementById(id);
  if (target) {
    event.preventDefault();
    target.scrollIntoView?.({ block: 'start' });
  }
}

/** Shared shape of the two note lists: release notes and dev waves. */
type NotesEntry = { build: string; date: string; notes: string[] };

const NOTE_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** "2026-11-30" → "Nov 30, 2026". Anything unexpected renders unchanged. */
export function formatNoteDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const month = NOTE_MONTHS[Number(match[2]) - 1];
  if (!month) return iso;
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

const CHANGELOG_BASE = 'https://github.com/SUMANTHXT900/folio/blob';

/**
 * One release: current or the one before it. `current` carries the cyan
 * tint and full-strength copy; `previous` is deliberately quieter so the
 * pair reads as "this is new, that is what you had".
 */
function NoteCard({ entry, tone }: { entry: NotesEntry; tone: 'current' | 'previous' }) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const isCurrent = tone === 'current';
  const card =
    'rounded-2xl border px-4 py-3 ' +
    (isCurrent
      ? isPaper
        ? 'border-brass-500/25 bg-brass-400/[0.07]'
        : isInk
          ? 'border-brass-400/25 bg-brass-400/[0.07]'
          : 'border-cyan-300/25 bg-cyan-400/[0.07]'
      : isPaper
        ? 'border-paper-300 bg-paper-100'
        : isInk
          ? 'border-ink-700 bg-ink-900/50'
          : 'border-white/10 bg-white/[0.03]');
  const label =
    'inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] ' +
    (isCurrent
      ? isPaper
        ? 'text-brass-600'
        : isInk
          ? 'text-brass-300'
          : 'text-cyan-200'
      : isPaper
        ? 'text-ink-400'
        : isInk
          ? 'text-ink-300'
          : 'text-white/65');
  const dot =
    'h-1.5 w-1.5 rounded-full shadow-sm ' + (isPaper || isInk ? 'bg-brass-400' : 'bg-cyan-300');
  const build =
    'mt-1 font-mono text-xs ' +
    (isCurrent
      ? isPaper
        ? 'font-semibold text-ink-900'
        : isInk
          ? 'font-semibold text-paper-100'
          : 'font-semibold text-cyan-100'
      : isPaper
        ? 'text-ink-500'
        : isInk
          ? 'text-ink-300'
          : 'text-white/65');
  const noteText =
    'flex gap-2.5 text-sm leading-relaxed ' +
    (isCurrent
      ? isPaper
        ? 'text-ink-700'
        : isInk
          ? 'text-paper-100/80'
          : 'text-white/70'
      : isPaper
        ? 'text-ink-500'
        : isInk
          ? 'text-ink-300'
          : 'text-white/55');
  const bullet =
    'mt-[7px] h-1 w-1 shrink-0 rounded-full ' +
    (isCurrent
      ? isPaper || isInk
        ? 'bg-brass-400/70'
        : 'bg-cyan-300/70'
      : isPaper
        ? 'bg-paper-400'
        : isInk
          ? 'bg-ink-600'
          : 'bg-white/20');
  return (
    <div data-note-tone={tone} className={card}>
      <div className="flex items-center gap-2">
        <span className={label}>
          {isCurrent && <span aria-hidden className={dot} />}
          {isCurrent ? 'Current' : 'Previous'}
        </span>
        <span
          className={
            'ml-auto font-mono text-[11px] tabular-nums ' +
            (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/65')
          }
        >
          {formatNoteDate(entry.date)}
        </span>
      </div>
      <p className={build}>{entry.build}</p>
      <ul className="mt-2 space-y-1.5">
        {entry.notes.map((note) => (
          <li key={note.slice(0, 24)} className={noteText}>
            <span aria-hidden className={bullet} />
            <span className="text-pretty">{note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Exactly two entries: the release you are on and the one before it. User
 * direction (2026-11-30): an About page that unfolds every shipped version
 * reads like a changelog, not an update summary — show the current/previous
 * pair and keep the rest one honest link away. The note arrays stay
 * append-only data; this only renders their head.
 */
function NotesPair({
  entries,
  changelogBranch,
}: {
  entries: readonly NotesEntry[];
  changelogBranch: 'dev' | 'main';
}) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const current = entries[0];
  const previous = entries[1];
  if (!current) return null;
  const link =
    'mt-2 inline-flex min-h-[44px] items-center gap-1 text-xs underline underline-offset-4 transition-colors ' +
    (isPaper
      ? 'text-ink-500 decoration-paper-300 hover:text-brass-600 hover:decoration-brass-400/40'
      : isInk
        ? 'text-ink-300 decoration-ink-600 hover:text-brass-300 hover:decoration-brass-400/40'
        : 'text-white/65 decoration-white/20 hover:text-cyan-200 hover:decoration-cyan-300/40');
  return (
    <div className="mt-2">
      <div className={`grid gap-2 ${previous ? 'sm:grid-cols-2' : ''}`}>
        <NoteCard entry={current} tone="current" />
        {previous && <NoteCard entry={previous} tone="previous" />}
      </div>
      <a
        href={`${CHANGELOG_BASE}/${changelogBranch}/docs/CHANGELOG.md`}
        target="_blank"
        rel="noopener noreferrer"
        className={link}
      >
        Every earlier release is in the changelog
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
          <path d="M7 17 17 7M9 7h8v8" />
        </svg>
      </a>
    </div>
  );
}

/**
 * What's-changed notes below the update buttons, in the same glass chrome
 * as the card. Non-production hosts link down to the Build channel card —
 * DevChannelCard renders DEV_NOTES there, never duplicated here. Production
 * renders RELEASE_NOTES head (current + previous) as a two-up pair; an empty
 * list falls back to an honest line instead of dev-wave copy (which must
 * never pose as production release notes). Never fetched at runtime.
 */
function UpdateNotes({ channel }: { channel: FolioChannel }) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const chrome = `mt-4 ${wellClass(theme)} px-4 py-1`;
  const downLink =
    'group inline-flex min-h-[44px] items-center gap-1.5 text-sm transition-colors ' +
    (isPaper
      ? 'text-ink-700 hover:text-brass-600'
      : isInk
        ? 'text-paper-100/80 hover:text-brass-300'
        : 'text-white/70 hover:text-cyan-200');
  const downUnderline =
    'underline underline-offset-4 ' +
    (isPaper
      ? 'decoration-paper-300 group-hover:decoration-brass-400/40'
      : isInk
        ? 'decoration-ink-600 group-hover:decoration-brass-400/40'
        : 'decoration-white/20 group-hover:decoration-cyan-300/40');
  if (channel !== 'production') {
    return (
      <div aria-label="What changed" className={chrome}>
        <a
          href="#build-channel"
          onClick={(event) => scrollToId(event, 'build-channel')}
          className={downLink}
        >
          <span className={downUnderline}>
            See what&apos;s new in the Build channel card below.
          </span>
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className="shrink-0 transition-transform duration-300 group-hover:translate-y-0.5"
          >
            <path d="M12 5v14M5 12l7 7 7-7" />
          </svg>
        </a>
      </div>
    );
  }
  const notes = Array.isArray(RELEASE_NOTES) ? RELEASE_NOTES : [];
  const version = typeof __FOLIO_VERSION__ !== 'undefined' ? __FOLIO_VERSION__ : '1.1.0';
  if (!notes[0]) {
    return (
      <div aria-label="What changed" className={`${chrome} py-3`}>
        <p
          className={
            'text-sm leading-relaxed ' +
            (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60')
          }
        >
          Update installed (v{version}). What&apos;s-new notes aren&apos;t included with this build.
        </p>
      </div>
    );
  }
  return (
    <div aria-label="What changed" className={`${wellClass(theme)} mt-4 px-4 py-3.5`}>
      <p
        className={
          'text-[10px] font-semibold uppercase tracking-[0.12em] ' +
          (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/65')
        }
      >
        What changed — this release and the one before
      </p>
      <NotesPair entries={notes} changelogBranch="main" />
    </div>
  );
}

/** App updates: checks for a worker and explains when it is waiting. */
function UpdateCard() {
  const state = usePwaUpdate();
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const busy = state.phase === 'checking' || state.phase === 'applying';
  const disabled = !state.canCheck || busy;
  const version = typeof __FOLIO_VERSION__ !== 'undefined' ? __FOLIO_VERSION__ : '1.1.0';
  const buildTime = typeof __FOLIO_BUILD_TIME__ !== 'undefined' ? __FOLIO_BUILD_TIME__ : '';

  // Version proof (the manager's additive `updatedFrom`: the pre-apply
  // running version, bare like "1.9.5" — the leading-v strip keeps the
  // render correct even if a producer ever stores it prefixed). A
  // same-version compare, an empty value, or a missing field (older
  // snapshot shape) proves nothing, so all three render nothing.
  const rawFrom: unknown = state.updatedFrom;
  const updatedFrom = typeof rawFrom === 'string' ? rawFrom.replace(/^v/i, '') : null;
  const proof =
    state.phase === 'up-to-date' &&
    updatedFrom !== null &&
    updatedFrom !== '' &&
    updatedFrom !== version
      ? `Updated v${updatedFrom} → v${version}`
      : null;

  const label =
    state.phase === 'checking' ? 'Checking…' : state.phase === 'applying' ? 'Updating…' : 'Update';

  return (
    <m.section
      id="app-updates"
      initial={ENTRANCE.initial}
      animate={ENTRANCE.animate}
      transition={{ duration: 0.45, ease }}
      aria-label="App updates"
      className={`mb-5 scroll-mt-24 p-5 sm:p-6 ${glassClass(theme)}`}
    >
      <span
        aria-hidden
        className={
          'pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent to-transparent ' +
          (isPaper || isInk ? 'via-brass-400/50' : 'via-cyan-300/50')
        }
      />
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2
            className={
              'font-display text-base font-semibold tracking-tight ' +
              (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white')
            }
          >
            App updates
          </h2>
          <p
            className={
              'mt-1 text-sm leading-relaxed ' +
              (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60')
            }
            role="status"
          >
            {state.statusText}
          </p>
          {state.offlineReady === false &&
            state.phase !== 'local' &&
            state.phase !== 'unsupported' && (
              <p
                className={
                  'mt-1 text-sm leading-relaxed ' +
                  (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/50')
                }
              >
                Offline setup has not completed yet.
              </p>
            )}
          {proof !== null && (
            <p
              className={
                'mt-1 font-mono text-xs ' +
                (isPaper ? 'text-brass-600' : isInk ? 'text-brass-300/80' : 'text-cyan-200/80')
              }
            >
              {proof}
            </p>
          )}
        </div>
        <span className={accentBadgeClass(theme)}>v{version}</span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <m.button
          type="button"
          onClick={() => void updateManager.applyUpdate()}
          disabled={disabled}
          whileHover={disabled ? undefined : { y: -1 }}
          whileTap={disabled ? undefined : { scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 420, damping: 30 }}
          className={
            'group inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-sm font-semibold shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-40 ' +
            (isPaper
              ? 'bg-ink-900 text-paper-50 hover:bg-ink-800 focus-visible:ring-brass-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-paper-50'
              : isInk
                ? 'bg-paper-50 text-ink-900 hover:bg-paper-200 focus-visible:ring-brass-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-900'
                : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black')
          }
        >
          {busy ? (
            <span
              aria-hidden
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink-950/25 border-t-ink-950"
            />
          ) : (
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
              className="transition-transform duration-500 group-hover:rotate-180"
            >
              <path d="M21 12a9 9 0 1 1-2.6-6.35" />
              <path d="M21 3v5h-5" />
            </svg>
          )}
          {label}
        </m.button>
        <time
          dateTime={buildTime || undefined}
          className={`${badgeClass(theme)} inline-flex items-center gap-1.5`}
        >
          <ClockIcon
            className={isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/65'}
          />
          Built {buildTime ? formatIso(buildTime) : '— time unavailable'}
        </time>
      </div>

      <UpdateNotes
        channel={folioChannel(typeof window !== 'undefined' ? window.location.hostname : '')}
      />
    </m.section>
  );
}

/** Appearance — the same 3-option theme picker as the header gear,
    for users who look inside About first. Synced via useTheme. */
function AppearanceCard() {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  // Explicit-only cue: animate solely for picks initiated in this About picker;
  // cross-tab/programmatic/boot stay statically synced (duration 0). layoutId
  // is retained so a first local pick after static sync still travels; motion
  // itself is gated + live reduced motion. Wrappers stay unclipped for visible
  // travel; rings/layering preserved. Latest local pick wins.
  // One-shot intent: a stale local id must never re-arm travel. Any live
  // theme divergence (local Ink then external Paper) invalidates it, as does
  // live reduced motion (prevents replay when the preference flips back).
  const [lastLocalPick, setLastLocalPick] = useState<ThemeId | null>(null);
  const [reduceMotion, setReduceMotion] = useState<boolean>(() => {
    try {
      return prefersReducedMotion();
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let mql: MediaQueryList | null = null;
    const onChange = (event: MediaQueryListEvent) => setReduceMotion(event.matches);
    try {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReduceMotion(mql.matches);
      mql.addEventListener?.('change', onChange);
    } catch {
      // Non-browser test env — stays at initial value.
    }
    return () => {
      try {
        mql?.removeEventListener?.('change', onChange);
      } catch {
        // Ignore teardown failures.
      }
    };
  }, []);
  useEffect(() => {
    if (lastLocalPick !== null && theme !== lastLocalPick) setLastLocalPick(null);
  }, [theme, lastLocalPick]);
  useEffect(() => {
    if (reduceMotion && lastLocalPick !== null) setLastLocalPick(null);
  }, [reduceMotion, lastLocalPick]);
  return (
    <m.section
      initial={ENTRANCE.initial}
      animate={ENTRANCE.animate}
      transition={{ duration: 0.45, ease }}
      aria-label="Appearance"
      className={`mb-5 scroll-mt-24 p-5 sm:p-6 ${glassClass(theme)}`}
    >
      <h2
        className={
          'font-display text-base font-semibold tracking-tight ' +
          (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white')
        }
      >
        Appearance
      </h2>
      <p
        className={
          'mt-1 text-sm leading-relaxed ' +
          (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60')
        }
      >
        Pick the Folio look. It applies instantly and stays on this device.
      </p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Theme">
        {THEMES.map((id) => {
          const meta = THEME_META[id];
          const active = id === theme;
          const highlightClass = isPaper
            ? 'folio-pick-highlight rounded-xl border border-brass-500/50 bg-brass-400/[0.12]'
            : isInk
              ? 'folio-pick-highlight rounded-xl border border-brass-400/50 bg-brass-400/[0.12]'
              : 'folio-pick-highlight rounded-xl border border-cyan-300/60 bg-cyan-400/[0.12]';
          const shouldAnimatePick =
            lastLocalPick !== null && lastLocalPick === theme && !reduceMotion;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (id !== theme) setLastLocalPick(id);
                else setLastLocalPick(null);
                requestThemeChange(id, { allowMotion: true });
              }}
              className={
                'relative flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ' +
                (active
                  ? isPaper
                    ? 'border-brass-500/50 bg-brass-400/[0.12] ring-2 ring-brass-400/50'
                    : isInk
                      ? 'border-brass-400/50 bg-brass-400/[0.12] ring-2 ring-brass-400/50'
                      : 'border-cyan-300/50 bg-cyan-400/[0.12] ring-2 ring-cyan-300/40'
                  : isPaper
                    ? 'border-paper-300 bg-paper-100 hover:border-paper-400'
                    : isInk
                      ? 'border-ink-700 bg-ink-900/60 hover:border-ink-600'
                      : 'border-white/10 bg-white/[0.04] hover:border-white/25')
              }
            >
              {active && (
                <m.span
                  aria-hidden
                  data-pick-highlight="about"
                  data-pick-variant="full"
                  data-pick-animated={shouldAnimatePick ? 'true' : 'false'}
                  layoutId="folio-about-pick"
                  transition={{
                    duration: shouldAnimatePick ? THEME_MOTION_DURATION_MS / 1000 : 0,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className={highlightClass}
                />
              )}
              <span aria-hidden className="relative flex shrink-0 -space-x-1">
                {meta.swatches.map((hex) => (
                  <span
                    key={hex}
                    className="h-5 w-5 rounded-full border border-black/10"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </span>
              <span className="relative min-w-0">
                <span
                  className={
                    'block text-sm font-semibold ' +
                    (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white')
                  }
                >
                  {meta.label}
                  {active ? ' ✓' : ''}
                </span>
                <span
                  className={
                    'block truncate text-xs ' +
                    (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/55')
                  }
                >
                  {meta.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </m.section>
  );
}

export default function About() {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const backLink =
    'group inline-flex min-h-[44px] items-center gap-2 text-sm transition-colors ' +
    (isPaper
      ? 'text-ink-500 hover:text-ink-900'
      : isInk
        ? 'text-ink-300 hover:text-paper-100'
        : 'text-white/65 hover:text-white');
  const backCircle =
    'flex h-7 w-7 items-center justify-center rounded-full border transition-[transform,border-color] group-hover:-translate-x-0.5 ' +
    (isPaper
      ? 'border-paper-300 bg-paper-100 group-hover:border-brass-400/60'
      : isInk
        ? 'border-ink-700 bg-ink-900 group-hover:border-brass-400/40'
        : 'border-white/12 bg-white/[0.05] group-hover:border-cyan-300/40');
  const h1 =
    'mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl ' +
    (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white');
  const sub =
    'mt-1.5 max-w-xl text-sm leading-relaxed text-pretty ' +
    (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65');
  return (
    <div className="mx-auto max-w-2xl py-2">
      {/* Header — a single back-link, then the name and the one promise the
          page is actually about. No landing chrome on a references page. */}
      <m.header
        initial={ENTRANCE.initial}
        animate={ENTRANCE.animate}
        transition={{ duration: 0.4, ease }}
        className="mb-6"
      >
        <a href="#/" className={backLink}>
          <span className={backCircle}>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </span>
          All tools
        </a>
        <h1 className={h1}>About Folio</h1>
        <p className={sub}>Private PDF tools that run entirely on this device.</p>
      </m.header>

      {/* App updates — one Update button (F-13). The worker check runs on
          every launch and auto-applies; the button runs the same check on
          demand. Version + build stamp prove which build actually landed. */}
      <UpdateCard />

      {/* Appearance — the in-page theme picker (mirrors the header gear). */}
      <AppearanceCard />

      {/* Install app — home-screen entry (PWA installability). Chromium
          spends the stashed beforeinstallprompt; iOS gets manual steps;
          installed apps see proof copy, never a button. */}
      <InstallCard />

      {/* Dev channel — visible on every host except production (D36). The
          card itself returns null on folio-pdf.pages.dev, so production
          stays identical to before. */}
      <DevChannelCard />

      {/* Privacy — the note stays a note: what leaves the device, and what
          does not. Files never leave the device. */}
      <m.section
        initial={ENTRANCE.initial}
        animate={ENTRANCE.animate}
        transition={{ duration: 0.45, ease, delay: 0.1 }}
        aria-label="Privacy"
        className={`p-5 sm:p-6 ${glassClass(theme)}`}
      >
        <div className="flex items-start gap-3">
          <span
            className={
              'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ' +
              (isPaper
                ? 'border-paper-300 bg-paper-100 text-brass-600'
                : isInk
                  ? 'border-ink-700 bg-ink-900 text-brass-300'
                  : 'border-white/12 bg-white/[0.05] text-cyan-200')
            }
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </span>
          <div className="min-w-0">
            <h2
              className={
                'font-display text-base font-semibold tracking-tight ' +
                (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white')
              }
            >
              Private by design
            </h2>
            <p
              className={
                'mt-1 text-sm leading-relaxed ' +
                (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60')
              }
            >
              Every tool runs on your device with a local engine — files are read in the browser and
              stay on your device. No accounts, works offline.
            </p>
          </div>
        </div>
        <div
          className={
            'mt-3 border-t pt-3 text-xs leading-relaxed ' +
            (isPaper
              ? 'border-paper-300 text-ink-500'
              : isInk
                ? 'border-ink-700 text-ink-300'
                : 'border-white/8 text-white/65')
          }
        >
          When you&apos;re online, Folio loads a cookieless Cloudflare analytics script that counts
          visits only — no cookies, no personal data, and nothing about your documents.{' '}
          <a
            href="https://github.com/SUMANTHXT900/folio"
            target="_blank"
            rel="noopener noreferrer"
            className={
              'underline underline-offset-4 transition-colors ' +
              (isPaper
                ? 'text-ink-700 decoration-paper-300 hover:text-brass-600 hover:decoration-brass-400/40'
                : isInk
                  ? 'text-paper-100/75 decoration-ink-600 hover:text-brass-300 hover:decoration-brass-400/40'
                  : 'text-white/75 decoration-white/20 hover:text-cyan-200 hover:decoration-cyan-300/40')
            }
          >
            Open source
          </a>
          .
        </div>
      </m.section>

      {/* developer strip — credit and the one attribution that has to be
          here; the global footer already carries the profile links. */}
      <m.footer
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.2 }}
        className={
          'mt-8 flex flex-col items-center gap-2 border-t pt-5 text-center ' +
          (isPaper ? 'border-paper-300' : isInk ? 'border-ink-700' : 'border-white/10')
        }
      >
        <p
          className={
            'text-xs ' + (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65')
          }
        >
          Built by{' '}
          <span
            className={
              'font-medium ' +
              (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white/80')
            }
          >
            Sai Sumanth Giduthuri
          </span>{' '}
          · ECE @ GITAM
        </p>
        <p
          className={
            'text-[11px] ' + (isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/65')
          }
        >
          Scanning by scanic (MIT) — detector assets self-hosted, runs on-device.
        </p>
      </m.footer>
    </div>
  );
}
