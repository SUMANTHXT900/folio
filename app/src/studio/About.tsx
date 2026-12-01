import { motion } from 'framer-motion';
import { updateManager, usePwaUpdate } from '../pwa/usePwaUpdate';
import { formatIso } from '../utils/format';
import { ToolHeading } from './components/ui';
import InstallCard from './InstallCard';
import { DEV_NOTES } from './devNotes';
import { RELEASE_NOTES } from './releaseNotes';

declare const __FOLIO_VERSION__: string;
declare const __FOLIO_BUILD_TIME__: string;

const ease = [0.22, 1, 0.36, 1] as const;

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

/**
 * Build-channel card — visible on every host EXCEPT production. Reuses the
 * update manager's own status line (no parallel SW bookkeeping) and the
 * append-only DEV_NOTES list so "did the update land?" is answerable from
 * the page itself: version + build stamp + the latest shipped wave.
 */
function DevChannelCard() {
  const state = usePwaUpdate();
  const channel = folioChannel(typeof window !== 'undefined' ? window.location.hostname : '');
  // Hooks run unconditionally; production (or an empty notes list) renders
  // nothing at all — hence the early return AFTER the hooks above.
  if (channel === 'production' || !DEV_NOTES[0]) return null;
  const version = typeof __FOLIO_VERSION__ !== 'undefined' ? __FOLIO_VERSION__ : '1.1.0';
  const buildTime = typeof __FOLIO_BUILD_TIME__ !== 'undefined' ? __FOLIO_BUILD_TIME__ : '';
  return (
    <motion.section
      data-dev-channel={channel}
      id="build-channel"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
      aria-label="Build channel"
      className="mb-6 rounded-2xl border border-brass-500/25 dark:border-brass-400/20 bg-brass-400/[0.05] dark:bg-brass-400/[0.07] p-5 shadow-soft"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold tracking-tight text-ink-900 dark:text-paper-100">
              Build channel
            </h2>
            <span className="inline-flex items-center rounded-full border border-brass-500/30 bg-brass-400/[0.12] px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-brass-600 dark:text-brass-300">
              {CHANNEL_BADGE[channel]}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-ink-500 dark:text-ink-300">
            A non-production build — this card exists so a fresh load proves which update actually
            landed.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full border border-brass-500/25 bg-brass-400/[0.08] px-3 py-1 font-mono text-xs text-brass-600 dark:text-brass-300">
          v{version}
        </span>
        <time
          dateTime={buildTime || undefined}
          className="inline-flex items-center rounded-full border border-paper-300 dark:border-ink-700 bg-paper-50/70 dark:bg-ink-800/60 px-3 py-1 font-mono text-xs text-ink-500 dark:text-ink-300"
        >
          Built {buildTime ? formatIso(buildTime) : '— time unavailable'}
        </time>
      </div>

      <div className="mt-3 rounded-xl bg-ink-900/[0.04] dark:bg-ink-950/60 p-3">
        <p className="text-[10px] font-medium uppercase tracking-wider text-ink-400 dark:text-ink-300">
          Service worker
        </p>
        <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-300" role="status">
          {state.statusText}
        </p>
      </div>

      <div className="mt-4">
        <p className="text-[10px] font-medium uppercase tracking-wider text-ink-400 dark:text-ink-300">
          Shipped waves — this build and the one before
        </p>
        <NotesPair entries={DEV_NOTES} changelogBranch="dev" />
      </div>

      <p className="mt-4 text-xs text-ink-400 dark:text-ink-300 leading-relaxed">
        This preview build may change daily — production is{' '}
        <a
          href="https://folio-pdf.pages.dev"
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-brass-400/60 underline-offset-2 hover:text-brass-600 dark:hover:text-brass-300 transition-colors"
        >
          folio-pdf.pages.dev
        </a>
        .
      </p>
    </motion.section>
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
 * One release: current or the one before it. `current` keeps the brass tint,
 * the brass label and full-strength copy; `previous` is deliberately quieter
 * so the pair reads as "this is new, that is what you had".
 */
function NoteCard({ entry, tone }: { entry: NotesEntry; tone: 'current' | 'previous' }) {
  const isCurrent = tone === 'current';
  return (
    <div
      data-note-tone={tone}
      className={
        'rounded-xl border px-3.5 py-3 ' +
        (isCurrent
          ? 'border-brass-400/45 bg-brass-400/[0.09]'
          : 'border-paper-300/70 bg-paper-50/60 dark:border-ink-700 dark:bg-ink-800/40')
      }
    >
      <div className="flex items-center gap-2">
        <span
          className={
            'inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] ' +
            (isCurrent ? 'text-brass-600 dark:text-brass-300' : 'text-ink-400 dark:text-ink-300')
          }
        >
          {isCurrent && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brass-500" />}
          {isCurrent ? 'Current' : 'Previous'}
        </span>
        <span className="ml-auto font-mono text-[11px] tabular-nums text-ink-400 dark:text-ink-300">
          {formatNoteDate(entry.date)}
        </span>
      </div>
      <p
        className={
          'mt-1 font-mono text-xs ' +
          (isCurrent
            ? 'font-semibold text-brass-600 dark:text-brass-300'
            : 'font-medium text-ink-500 dark:text-ink-300')
        }
      >
        {entry.build}
      </p>
      <ul className="mt-2 space-y-1.5">
        {entry.notes.map((note) => (
          <li
            key={note.slice(0, 24)}
            className={
              'flex gap-2.5 text-sm leading-relaxed ' +
              (isCurrent ? 'text-ink-600 dark:text-ink-300' : 'text-ink-400 dark:text-ink-300')
            }
          >
            <span
              aria-hidden
              className={
                'mt-[7px] h-1 w-1 shrink-0 rounded-full ' +
                (isCurrent ? 'bg-brass-500/70' : 'bg-ink-300/90 dark:bg-ink-500')
              }
            />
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
  const current = entries[0];
  const previous = entries[1];
  if (!current) return null;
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
        className="mt-2 inline-flex min-h-[44px] items-center gap-1 text-xs text-ink-400 underline decoration-paper-300 underline-offset-2 transition-colors hover:text-brass-600 dark:text-ink-300 dark:decoration-ink-700 dark:hover:text-brass-300"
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
 * What's-changed notes below the update buttons, in the same brass chrome
 * as the confirm panel. Non-production hosts link down to the Build channel
 * card — DevChannelCard renders DEV_NOTES there, never duplicated here.
 * Production renders RELEASE_NOTES head (current + previous) as a two-up
 * pair; an empty list falls back to an honest line instead of dev-wave copy
 * (which must never pose as production release notes). Never fetched at
 * runtime.
 */
function UpdateNotes({ channel }: { channel: FolioChannel }) {
  const chrome = 'mt-3 rounded-xl border border-brass-400/40 bg-brass-400/[0.07] px-4 py-3';
  if (channel !== 'production') {
    return (
      <div aria-label="What changed" className={chrome}>
        <a
          href="#build-channel"
          onClick={(event) => scrollToId(event, 'build-channel')}
          className="inline-flex min-h-[44px] items-center text-sm text-ink-700 underline decoration-brass-400/60 underline-offset-2 transition-colors hover:text-brass-600 dark:text-paper-100 dark:hover:text-brass-300"
        >
          See what&apos;s new in the Build channel card below.
        </a>
      </div>
    );
  }
  const notes = Array.isArray(RELEASE_NOTES) ? RELEASE_NOTES : [];
  const version = typeof __FOLIO_VERSION__ !== 'undefined' ? __FOLIO_VERSION__ : '1.1.0';
  if (!notes[0]) {
    return (
      <div aria-label="What changed" className={chrome}>
        <p className="text-sm leading-relaxed text-ink-500 dark:text-ink-300">
          Update installed (v{version}). What&apos;s-new notes aren&apos;t included with this build.
        </p>
      </div>
    );
  }
  return (
    <div aria-label="What changed" className={`${chrome} py-4`}>
      <p className="text-[10px] font-medium uppercase tracking-wider text-ink-400 dark:text-ink-300">
        What changed — this release and the one before
      </p>
      <NotesPair entries={notes} changelogBranch="main" />
    </div>
  );
}

/** App updates: checks for a worker and explains when it is waiting. */
function UpdateCard() {
  const state = usePwaUpdate();
  const busy = state.phase === 'checking' || state.phase === 'applying';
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

  return (
    <motion.section
      id="app-updates"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
      aria-label="App updates"
      className="mb-6 rounded-2xl border border-paper-300/70 dark:border-ink-700 bg-paper-50/85 dark:bg-ink-800/60 p-5 shadow-soft scroll-mt-24"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-semibold tracking-tight text-ink-900 dark:text-paper-100">
            App updates
          </h2>
          <p className="mt-0.5 text-sm text-ink-500 dark:text-ink-300" role="status">
            {state.statusText}
          </p>
          {state.offlineReady === false &&
            state.phase !== 'local' &&
            state.phase !== 'unsupported' && (
              <p className="mt-1 text-sm text-ink-500 dark:text-ink-300">
                Offline setup has not completed yet.
              </p>
            )}
          {proof !== null && (
            <p className="mt-1 font-mono text-xs text-ink-500 dark:text-ink-300">{proof}</p>
          )}
        </div>
        <span className="inline-flex items-center rounded-full border border-brass-500/25 bg-brass-400/[0.08] px-3 py-1 font-mono text-xs text-brass-600 dark:text-brass-300">
          v{version}
        </span>
        <time
          dateTime={buildTime || undefined}
          className="inline-flex items-center rounded-full border border-paper-300 dark:border-ink-700 bg-paper-50/70 dark:bg-ink-800/60 px-3 py-1 font-mono text-xs text-ink-500 dark:text-ink-300"
        >
          Built {buildTime ? formatIso(buildTime) : '— time unavailable'}
        </time>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void updateManager.checkForUpdates(true)}
          disabled={!state.canCheck || busy}
          className="rounded-xl bg-ink-900 dark:bg-paper-50 text-paper-50 dark:text-ink-900 px-4 py-2 min-h-[44px] text-sm font-medium shadow-sm hover:opacity-90 transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
        >
          {state.phase === 'checking'
            ? 'Checking…'
            : state.phase === 'applying'
              ? 'Updating…'
              : 'Update'}
        </button>
      </div>
      <UpdateNotes
        channel={folioChannel(typeof window !== 'undefined' ? window.location.hostname : '')}
      />
    </motion.section>
  );
}

export default function About() {
  return (
    <div className="py-2 mx-auto max-w-2xl">
      <ToolHeading
        icon={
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
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v4l2.5 2.5" />
          </svg>
        }
        name="About Folio"
        desc="Private PDF tools that run entirely on this device."
      />

      {/* App updates — one Update button (F-13). The worker check runs on
          every launch and auto-applies; the button runs the same check on
          demand. Version + build stamp prove which build actually landed. */}
      <UpdateCard />

      {/* Install app — home-screen entry (PWA installability). Chromium
          spends the stashed beforeinstallprompt; iOS gets manual steps;
          installed apps see proof copy, never a button. */}
      <InstallCard />

      {/* Dev channel — visible on every host except production (D36). The
          card itself returns null on folio-pdf.pages.dev, so production
          stays identical to before. */}
      <DevChannelCard />

      {/* Privacy — one line of proof, no timeline. Files never leave the device. */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease }}
        aria-label="Privacy"
        className="rounded-2xl border border-paper-300/70 dark:border-ink-700 bg-paper-50/85 dark:bg-ink-800/60 p-5 shadow-soft"
      >
        <h2 className="font-display text-base font-semibold tracking-tight text-ink-900 dark:text-paper-100">
          Private by design
        </h2>
        <p className="mt-1.5 text-sm text-ink-500 dark:text-ink-300 leading-relaxed">
          Every tool runs on your device with a local engine — files are read in the browser and
          never uploaded. No accounts, works offline. When you&apos;re online, Folio loads a
          cookieless Cloudflare analytics script that counts visits only — no cookies, no personal
          data, and nothing about your documents.{' '}
          <a
            href="https://github.com/SUMANTHXT900/folio"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-brass-400/60 underline-offset-2 hover:text-brass-600 dark:hover:text-brass-300 transition-colors"
          >
            Open source
          </a>
          .
        </p>
      </motion.section>

      {/* developer strip — one line: credit, links, scanic attribution. */}
      <motion.footer
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.2 }}
        className="mt-8 pt-5 border-t border-paper-200/80 dark:border-ink-800/80 flex flex-col items-center gap-2 text-center"
      >
        <p className="text-xs text-ink-400 dark:text-ink-300">
          Built by{' '}
          <span className="font-medium text-ink-600 dark:text-paper-100">
            Sai Sumanth Giduthuri
          </span>{' '}
          · ECE @ GITAM
        </p>
        <div className="flex items-center gap-4 text-xs">
          <a
            href="https://www.linkedin.com/in/sai-sumanth-giduthuri-0a9956329/"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-brass-600 dark:hover:text-brass-300 transition-colors"
          >
            LinkedIn
          </a>
          <a
            href="https://github.com/SUMANTHXT900"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-brass-600 dark:hover:text-brass-300 transition-colors"
          >
            GitHub
          </a>
          <a href="#/" className="hover:text-brass-600 dark:hover:text-brass-300 transition-colors">
            Folio
          </a>
        </div>
        <p className="text-[11px] text-ink-400 dark:text-ink-300">
          Scanning by scanic (MIT) — detector assets self-hosted, runs on-device.
        </p>
      </motion.footer>
    </div>
  );
}
