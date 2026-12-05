import { installPrompt, usePwaInstall } from '../pwa/usePwaInstall';
import { useTheme } from './theme';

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
  const { theme } = useTheme();
  if (state.installed || state.dismissed) return null;
  if (!state.canPrompt && state.platform !== 'ios') return null;

  const isPaper = theme === 'og-paper';
  const isOg = theme !== 'dark-glass';

  const action =
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 min-h-[44px] text-sm font-semibold shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 ' +
    (isPaper
      ? 'bg-ink-900 text-paper-50 hover:bg-ink-800 focus-visible:ring-brass-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-paper-100'
      : theme === 'og-ink'
        ? 'bg-paper-50 text-ink-900 hover:bg-paper-200 focus-visible:ring-brass-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950'
        : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black');

  return (
    <div
      role="region"
      aria-label="Install Folio"
      className={
        'mb-4 flex flex-wrap items-center gap-2.5 rounded-2xl border px-4 py-3 backdrop-blur-xl sm:flex-nowrap sm:gap-3 ' +
        (isPaper
          ? 'border-paper-300 bg-paper-50/70'
          : theme === 'og-ink'
            ? 'border-ink-700 bg-ink-800/40'
            : 'border-white/15 bg-white/[0.06]')
      }
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className={
            'hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border sm:flex ' +
            (isPaper
              ? 'border-paper-300 bg-paper-100 text-brass-600'
              : theme === 'og-ink'
                ? 'border-ink-700 bg-ink-800 text-brass-300'
                : 'border-white/12 bg-white/[0.05] text-cyan-200')
          }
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
        <p
          className={
            'min-w-0 flex-1 text-sm font-medium ' +
            (isPaper ? 'text-ink-900' : theme === 'og-ink' ? 'text-paper-100' : 'text-white')
          }
        >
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
          className={
            'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl transition-colors active:scale-[0.94] ' +
            (isPaper
              ? 'text-ink-500 hover:bg-paper-200 hover:text-ink-900'
              : isOg
                ? 'text-ink-300 hover:bg-ink-800 hover:text-paper-100'
                : 'text-white/65 hover:bg-white/[0.06] hover:text-white')
          }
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
