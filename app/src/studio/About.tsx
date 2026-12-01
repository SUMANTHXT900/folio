import { motion } from 'framer-motion';
import { updateManager, usePwaUpdate } from '../pwa/usePwaUpdate';
import { formatIso } from '../utils/format';
import InstallCard from './InstallCard';
import { DEV_NOTES } from './devNotes';
import { RELEASE_NOTES } from './releaseNotes';

declare const __FOLIO_VERSION__: string;
declare const __FOLIO_BUILD_TIME__: string;

const ease = [0.22, 1, 0.36, 1] as const;

/** One shared glass surface for every card on this page. */
const GLASS =
  'relative overflow-hidden rounded-3xl border border-white/12 bg-white/[0.06] backdrop-blur-2xl ' +
  'shadow-[0_8px_32px_-12px_rgba(0,0,0,0.55)]';

/** Nested, darker well for secondary information inside a glass card. */
const WELL = 'rounded-2xl border border-white/10 bg-black/20';

const ENTRANCE = { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 } };

const BADGE =
  'inline-flex items-center rounded-full border border-white/12 bg-white/[0.05] ' +
  'px-3 py-1 font-mono text-[11px] tabular-nums text-white/50';

const ACCENT_BADGE =
  'inline-flex items-center rounded-full border border-cyan-300/30 bg-cyan-400/10 ' +
  'px-3 py-1 font-mono text-xs text-cyan-200';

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
      initial={ENTRANCE.initial}
      animate={ENTRANCE.animate}
      transition={{ duration: 0.45, ease, delay: 0.05 }}
      aria-label="Build channel"
      className={`mb-5 scroll-mt-24 p-5 sm:p-6 ${GLASS}`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/40 to-transparent"
      />
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold tracking-tight text-white">
              Build channel
            </h2>
            <span className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.07] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/70">
              {CHANNEL_BADGE[channel]}
            </span>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-white/60">
            A non-production build. This card exists so a fresh load proves which update actually
            landed.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={ACCENT_BADGE}>v{version}</span>
        <time
          dateTime={buildTime || undefined}
          className={`${BADGE} inline-flex items-center gap-1.5`}
        >
          <ClockIcon className="text-white/50" />
          Built {buildTime ? formatIso(buildTime) : '— time unavailable'}
        </time>
      </div>

      <div className={`mt-3 px-3.5 py-3 ${WELL}`}>
        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-white/50">
          Service worker
        </p>
        <p className="mt-1 text-xs leading-relaxed text-white/60" role="status">
          {state.statusText}
        </p>
      </div>

      <div className="mt-4">
        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-white/50">
          Shipped waves — this build and the one before
        </p>
        <NotesPair entries={DEV_NOTES} changelogBranch="dev" />
      </div>

      <p className="mt-4 text-xs leading-relaxed text-white/50">
        This preview build may change daily. Production is{' '}
        <a
          href="https://folio-pdf.pages.dev"
          target="_blank"
          rel="noopener noreferrer"
          className="text-white/60 underline decoration-white/20 underline-offset-4 transition-colors hover:text-cyan-200 hover:decoration-cyan-300/40"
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
 * One release: current or the one before it. `current` carries the cyan
 * tint and full-strength copy; `previous` is deliberately quieter so the
 * pair reads as "this is new, that is what you had".
 */
function NoteCard({ entry, tone }: { entry: NotesEntry; tone: 'current' | 'previous' }) {
  const isCurrent = tone === 'current';
  return (
    <div
      data-note-tone={tone}
      className={
        'rounded-2xl border px-4 py-3 ' +
        (isCurrent ? 'border-cyan-300/25 bg-cyan-400/[0.07]' : 'border-white/10 bg-white/[0.03]')
      }
    >
      <div className="flex items-center gap-2">
        <span
          className={
            'inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] ' +
            (isCurrent ? 'text-cyan-200' : 'text-white/50')
          }
        >
          {isCurrent && (
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-sm" />
          )}
          {isCurrent ? 'Current' : 'Previous'}
        </span>
        <span className="ml-auto font-mono text-[11px] tabular-nums text-white/60">
          {formatNoteDate(entry.date)}
        </span>
      </div>
      <p
        className={
          'mt-1 font-mono text-xs ' + (isCurrent ? 'font-semibold text-cyan-100' : 'text-white/50')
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
              (isCurrent ? 'text-white/70' : 'text-white/55')
            }
          >
            <span
              aria-hidden
              className={
                'mt-[7px] h-1 w-1 shrink-0 rounded-full ' +
                (isCurrent ? 'bg-cyan-300/70' : 'bg-white/20')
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
        className="mt-2 inline-flex min-h-[44px] items-center gap-1 text-xs text-white/50 underline decoration-white/15 underline-offset-4 transition-colors hover:text-cyan-200 hover:decoration-cyan-300/40"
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
  const chrome = `mt-4 ${WELL} px-4 py-1`;
  if (channel !== 'production') {
    return (
      <div aria-label="What changed" className={chrome}>
        <a
          href="#build-channel"
          onClick={(event) => scrollToId(event, 'build-channel')}
          className="group inline-flex min-h-[44px] items-center gap-1.5 text-sm text-white/70 transition-colors hover:text-cyan-200"
        >
          <span className="underline decoration-white/20 underline-offset-4 group-hover:decoration-cyan-300/40">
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
        <p className="text-sm leading-relaxed text-white/60">
          Update installed (v{version}). What&apos;s-new notes aren&apos;t included with this build.
        </p>
      </div>
    );
  }
  return (
    <div aria-label="What changed" className={`${WELL} mt-4 px-4 py-3.5`}>
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-white/50">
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
    <motion.section
      id="app-updates"
      initial={ENTRANCE.initial}
      animate={ENTRANCE.animate}
      transition={{ duration: 0.45, ease }}
      aria-label="App updates"
      className={`mb-5 scroll-mt-24 p-5 sm:p-6 ${GLASS}`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/50 to-transparent"
      />
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-semibold tracking-tight text-white">
            App updates
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-white/60" role="status">
            {state.statusText}
          </p>
          {state.offlineReady === false &&
            state.phase !== 'local' &&
            state.phase !== 'unsupported' && (
              <p className="mt-1 text-sm leading-relaxed text-white/50">
                Offline setup has not completed yet.
              </p>
            )}
          {proof !== null && <p className="mt-1 font-mono text-xs text-cyan-200/80">{proof}</p>}
        </div>
        <span className={ACCENT_BADGE}>v{version}</span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <motion.button
          type="button"
          onClick={() => void updateManager.applyUpdate()}
          disabled={disabled}
          whileHover={disabled ? undefined : { y: -1 }}
          whileTap={disabled ? undefined : { scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 420, damping: 30 }}
          className="group inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-300 px-5 text-sm font-semibold text-ink-950 shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-colors hover:bg-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:opacity-40"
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
        </motion.button>
        <time
          dateTime={buildTime || undefined}
          className={`${BADGE} inline-flex items-center gap-1.5`}
        >
          <ClockIcon className="text-white/50" />
          Built {buildTime ? formatIso(buildTime) : '— time unavailable'}
        </time>
      </div>

      <UpdateNotes
        channel={folioChannel(typeof window !== 'undefined' ? window.location.hostname : '')}
      />
    </motion.section>
  );
}

export default function About() {
  return (
    <div className="mx-auto max-w-2xl py-2">
      {/* Header — a single back-link, then the name and the one promise the
          page is actually about. No landing chrome on a references page. */}
      <motion.header
        initial={ENTRANCE.initial}
        animate={ENTRANCE.animate}
        transition={{ duration: 0.4, ease }}
        className="mb-6"
      >
        <a
          href="#/"
          className="group inline-flex min-h-[44px] items-center gap-2 text-sm text-white/50 transition-colors hover:text-white"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/12 bg-white/[0.05] transition-[transform,border-color] group-hover:-translate-x-0.5 group-hover:border-cyan-300/40">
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
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          About Folio
        </h1>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-white/60 text-pretty">
          Private PDF tools that run entirely on this device.
        </p>
      </motion.header>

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

      {/* Privacy — the note stays a note: what leaves the device, and what
          does not. Files never leave the device. */}
      <motion.section
        initial={ENTRANCE.initial}
        animate={ENTRANCE.animate}
        transition={{ duration: 0.45, ease, delay: 0.1 }}
        aria-label="Privacy"
        className={`p-5 sm:p-6 ${GLASS}`}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/[0.05] text-cyan-200">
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
            <h2 className="font-display text-base font-semibold tracking-tight text-white">
              Private by design
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-white/60">
              Every tool runs on your device with a local engine — files are read in the browser and
              stay on your device. No accounts, works offline.
            </p>
          </div>
        </div>
        <div className="mt-3 border-t border-white/8 pt-3 text-xs leading-relaxed text-white/50">
          When you&apos;re online, Folio loads a cookieless Cloudflare analytics script that counts
          visits only — no cookies, no personal data, and nothing about your documents.{' '}
          <a
            href="https://github.com/SUMANTHXT900/folio"
            target="_blank"
            rel="noopener noreferrer"
            className="text-white/60 underline decoration-white/20 underline-offset-4 transition-colors hover:text-cyan-200 hover:decoration-cyan-300/40"
          >
            Open source
          </a>
          .
        </div>
      </motion.section>

      {/* developer strip — credit and the one attribution that has to be
          here; the global footer already carries the profile links. */}
      <motion.footer
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.2 }}
        className="mt-8 flex flex-col items-center gap-2 border-t border-white/10 pt-5 text-center"
      >
        <p className="text-xs text-white/50">
          Built by <span className="font-medium text-white/70">Sai Sumanth Giduthuri</span> · ECE @
          GITAM
        </p>
        <p className="text-[11px] text-white/60">
          Scanning by scanic (MIT) — detector assets self-hosted, runs on-device.
        </p>
      </motion.footer>
    </div>
  );
}
