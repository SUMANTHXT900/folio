import { m } from 'framer-motion';
import { installPrompt, usePwaInstall } from '../pwa/usePwaInstall';
import { useTheme } from './theme';

const ease = [0.22, 1, 0.36, 1] as const;

function InstallIcon({ className = '' }: { className?: string }) {
  return (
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
      className={className}
    >
      <path d="M12 3v11" />
      <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

/**
 * Install app — the one explicit home-screen entry point (PWA installability).
 *
 * Chromium fires `beforeinstallprompt` once per session when the manifest +
 * service worker qualify; the store stashes it and this button spends it —
 * no automatic mini-bar, no surprise dialog. iOS Safari never fires that
 * event, so iOS gets honest Share → Add to Home Screen steps instead of a
 * dead button. An installed app (standalone display mode, iOS standalone,
 * or the `appinstalled` event) renders proof copy, never a button.
 */
export default function InstallCard() {
  const state = usePwaInstall();
  const { theme } = useTheme();
  const busy = state.busy;
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const cardClass =
    'relative mb-5 scroll-mt-24 overflow-hidden rounded-3xl border p-5 sm:p-6 ' +
    (isPaper
      ? 'border-paper-300 bg-paper-50 shadow-soft'
      : isInk
        ? 'border-ink-700 bg-ink-800/50 shadow-soft'
        : 'border-white/12 bg-white/[0.06] shadow-[0_8px_32px_-12px_rgba(0,0,0,0.55)] backdrop-blur-2xl');
  const headingClass =
    'font-display text-base font-semibold tracking-tight ' +
    (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white');
  const bodyClass =
    'mt-1 text-sm leading-relaxed ' +
    (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60');

  return (
    <m.section
      id="install-app"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
      aria-label="Install app"
      className={cardClass}
    >
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          className={
            'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ' +
            (state.installed
              ? isPaper
                ? 'border-brass-500/30 bg-brass-400/[0.12] text-brass-600'
                : isInk
                  ? 'border-brass-400/30 bg-brass-400/[0.12] text-brass-300'
                  : 'border-cyan-300/30 bg-cyan-400/10 text-cyan-200'
              : isPaper
                ? 'border-paper-300 bg-paper-100 text-ink-500'
                : isInk
                  ? 'border-ink-700 bg-ink-900 text-ink-300'
                  : 'border-white/12 bg-white/[0.05] text-white/60')
          }
        >
          {state.installed ? (
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          ) : (
            <InstallIcon />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={headingClass}>Install app</h2>
          {state.installed ? (
            <p className={bodyClass} role="status">
              Installed — Folio opens from your home screen and works fully offline.
            </p>
          ) : state.canPrompt ? (
            <p className={bodyClass} role="status">
              Add Folio to your home screen so it opens like an app, offline, without the browser.
            </p>
          ) : state.platform === 'ios' ? (
            <p className={bodyClass} role="status">
              iPhones install from Safari, not from a button here.
            </p>
          ) : (
            <p className={bodyClass} role="status">
              This browser can install Folio from its own menu.
            </p>
          )}
          {state.outcome === 'accepted' && (
            <p
              className={
                'mt-1 font-mono text-xs ' +
                (isPaper ? 'text-brass-600' : isInk ? 'text-brass-300/80' : 'text-cyan-200/80')
              }
            >
              Added — look for Folio on your home screen.
            </p>
          )}
          {state.outcome === 'dismissed' && (
            // One-shot prompt lifecycle: Chromium spends the stashed
            // beforeinstallprompt on the first prompt() and never re-fires
            // it in the same visit, so there is no in-place retry here —
            // the browser menu path below is the honest fallback.
            <p
              className={
                'mt-1 font-mono text-xs ' +
                (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65')
              }
            >
              Install prompt dismissed — install anytime from your browser menu.
            </p>
          )}
        </div>
        {!state.installed && state.canPrompt && (
          <m.button
            type="button"
            onClick={() => void installPrompt.promptInstall()}
            disabled={busy}
            whileHover={busy ? undefined : { y: -1 }}
            whileTap={busy ? undefined : { scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className={
              'inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto ' +
              (isPaper
                ? 'bg-ink-900 text-paper-50 hover:bg-ink-800 focus-visible:ring-brass-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-paper-50'
                : isInk
                  ? 'bg-paper-50 text-ink-900 hover:bg-paper-200 focus-visible:ring-brass-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-900'
                  : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black')
            }
          >
            <InstallIcon />
            {busy ? 'Installing…' : 'Install app'}
          </m.button>
        )}
      </div>

      {!state.installed && !state.canPrompt && state.platform === 'ios' && (
        <ol
          className={
            'mt-4 list-decimal space-y-2 rounded-2xl border py-3.5 pl-9 pr-4 text-sm leading-relaxed marker:font-mono marker:text-xs ' +
            (isPaper
              ? 'border-paper-300 bg-paper-100 text-ink-700 marker:text-brass-600'
              : isInk
                ? 'border-ink-700 bg-ink-900 text-ink-300 marker:text-brass-300/70'
                : 'border-white/10 bg-black/20 text-white/60 marker:text-cyan-300/70')
          }
        >
          <li>Tap the Share button in Safari&apos;s toolbar.</li>
          <li>Tap Add to Home Screen, then Add.</li>
          <li>Open Folio from your home screen — it works fully offline.</li>
        </ol>
      )}
      {!state.installed && !state.canPrompt && state.platform !== 'ios' && (
        <p
          className={
            'mt-4 rounded-2xl border px-4 py-3 text-sm leading-relaxed ' +
            (isPaper
              ? 'border-paper-300 bg-paper-100 text-ink-500'
              : isInk
                ? 'border-ink-700 bg-ink-900 text-ink-300'
                : 'border-white/10 bg-black/20 text-white/55')
          }
        >
          Open your browser menu and choose Install, Install app, or Add to Home Screen.
        </p>
      )}
    </m.section>
  );
}
