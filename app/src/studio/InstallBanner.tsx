import { installPrompt, usePwaInstall } from '../pwa/usePwaInstall';

/**
 * Install banner — the phone install entry point. Renders only when the app
 * is NOT installed, the banner was NOT dismissed, and there is an honest
 * path forward: a stashed `beforeinstallprompt` (Chromium phones/desktops)
 * or iOS (Share → Add to Home Screen steps live in About). iOS links to
 * About instead of a dead button; Chromium spends the stashed prompt.
 * Dismissal persists in localStorage.
 */
export default function InstallBanner() {
  const state = usePwaInstall();
  if (state.installed || state.dismissed) return null;
  if (!state.canPrompt && state.platform !== 'ios') return null;

  const action =
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-cyan-300 px-4 min-h-[44px] text-sm font-semibold text-ink-950 shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-[transform,background-color] duration-150 hover:bg-cyan-200 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

  return (
    <div
      role="region"
      aria-label="Install Folio"
      className="mb-4 flex flex-wrap items-center gap-2.5 rounded-2xl border border-white/15 bg-white/[0.06] px-4 py-3 backdrop-blur-xl sm:flex-nowrap sm:gap-3"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/[0.05] text-cyan-200 sm:flex"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3v11" />
            <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
            <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
        <p className="min-w-0 flex-1 text-sm font-medium text-white">
          Install Folio to open it offline.
        </p>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {state.canPrompt ? (
          <button
            type="button"
            onClick={() => void installPrompt.promptInstall()}
            disabled={state.busy}
            className={action}
          >
            {state.busy ? 'Installing…' : 'Install'}
          </button>
        ) : (
          <a href="#/about" className={action}>
            How to install
          </a>
        )}
        <button
          type="button"
          aria-label="Dismiss install suggestion"
          onClick={() => installPrompt.dismiss()}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white active:scale-[0.94]"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
