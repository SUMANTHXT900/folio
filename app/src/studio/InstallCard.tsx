import { motion } from 'framer-motion';
import { installPrompt, usePwaInstall } from '../pwa/usePwaInstall';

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
  const busy = state.busy;

  return (
    <motion.section
      id="install-app"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
      aria-label="Install app"
      className="relative mb-5 scroll-mt-24 overflow-hidden rounded-3xl border border-white/12 bg-white/[0.06] p-5 shadow-[0_8px_32px_-12px_rgba(0,0,0,0.55)] backdrop-blur-2xl sm:p-6"
    >
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          className={
            'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ' +
            (state.installed
              ? 'border-cyan-300/30 bg-cyan-400/10 text-cyan-200'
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
          <h2 className="font-display text-base font-semibold tracking-tight text-white">
            Install app
          </h2>
          {state.installed ? (
            <p className="mt-1 text-sm leading-relaxed text-white/60" role="status">
              Installed — Folio opens from your home screen and works fully offline.
            </p>
          ) : state.canPrompt ? (
            <p className="mt-1 text-sm leading-relaxed text-white/60" role="status">
              Add Folio to your home screen so it opens like an app, offline, without the browser.
            </p>
          ) : state.platform === 'ios' ? (
            <p className="mt-1 text-sm leading-relaxed text-white/60" role="status">
              iPhones install from Safari, not from a button here.
            </p>
          ) : (
            <p className="mt-1 text-sm leading-relaxed text-white/60" role="status">
              This browser can install Folio from its own menu.
            </p>
          )}
          {state.outcome === 'accepted' && (
            <p className="mt-1 font-mono text-xs text-cyan-200/80">
              Added — look for Folio on your home screen.
            </p>
          )}
          {state.outcome === 'dismissed' && (
            // One-shot prompt lifecycle: Chromium spends the stashed
            // beforeinstallprompt on the first prompt() and never re-fires
            // it in the same visit, so there is no in-place retry here —
            // the browser menu path below is the honest fallback.
            <p className="mt-1 font-mono text-xs text-white/50">
              Install prompt dismissed — install anytime from your browser menu.
            </p>
          )}
        </div>
        {!state.installed && state.canPrompt && (
          <motion.button
            type="button"
            onClick={() => void installPrompt.promptInstall()}
            disabled={busy}
            whileHover={busy ? undefined : { y: -1 }}
            whileTap={busy ? undefined : { scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-cyan-300 px-5 text-sm font-semibold text-ink-950 shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-colors hover:bg-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
          >
            <InstallIcon />
            {busy ? 'Installing…' : 'Install app'}
          </motion.button>
        )}
      </div>

      {!state.installed && !state.canPrompt && state.platform === 'ios' && (
        <ol className="mt-4 list-decimal space-y-2 rounded-2xl border border-white/10 bg-black/20 py-3.5 pl-9 pr-4 text-sm leading-relaxed text-white/60 marker:font-mono marker:text-xs marker:text-cyan-300/70">
          <li>Tap the Share button in Safari&apos;s toolbar.</li>
          <li>Tap Add to Home Screen, then Add.</li>
          <li>Open Folio from your home screen — it works fully offline.</li>
        </ol>
      )}
      {!state.installed && !state.canPrompt && state.platform !== 'ios' && (
        <p className="mt-4 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm leading-relaxed text-white/55">
          Open your browser menu and choose Install, Install app, or Add to Home Screen.
        </p>
      )}
    </motion.section>
  );
}
