import { useTheme } from './theme';

/**
 * Home backdrop — theme-aware ambient canvas.
 *
 * - `dark-glass`: dark gradient with flattened cyan light streaks and dot grid.
 * - `og-paper`: 729994b warm paper wash (`paper-100` + brass/forest radials).
 * - `og-ink`: 729994b dark editorial wash (`ink-950` + brass/forest radials).
 *
 * Purely decorative (`aria-hidden`, `pointer-events-none`, no animation) and
 * flattened to minimal compositor layers for mobile GPU performance.
 */
export default function HomeBackdrop({ fixed = false }: { fixed?: boolean }) {
  const { theme } = useTheme();
  const posClass = `pointer-events-none overflow-hidden ${fixed ? 'fixed inset-0 z-0' : 'absolute inset-0'}`;

  if (theme === 'og-paper') {
    return (
      <div
        aria-hidden
        data-theme-backdrop="og-paper"
        className={posClass}
        style={{
          backgroundColor: '#f7f3eb',
          backgroundImage:
            'radial-gradient(60rem 60rem at 85% -10%, color-mix(in srgb, #d9902d 9%, transparent), transparent 60%), radial-gradient(50rem 50rem at -10% 110%, color-mix(in srgb, #43614b 7%, transparent), transparent 55%)',
        }}
      >
        {/* paper grain above the flat wash — same SVG recipe as the body grain,
            one static layer, no blur, no animation (P1 Gate 1). */}
        <div
          className="absolute inset-0 opacity-[0.05]"
          style={{
            backgroundImage:
              "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E\")",
          }}
        />
      </div>
    );
  }

  if (theme === 'og-ink') {
    return (
      <div
        aria-hidden
        data-theme-backdrop="og-ink"
        className={posClass}
        style={{
          backgroundColor: '#17130e',
          backgroundImage:
            'radial-gradient(60rem 60rem at 85% -10%, color-mix(in srgb, #c97a1f 12%, transparent), transparent 60%), radial-gradient(50rem 50rem at -10% 110%, color-mix(in srgb, #2e4534 12%, transparent), transparent 55%)',
        }}
      >
        {/* ink grain above the flat wash — one static layer, no blur, no animation. */}
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E\")",
          }}
        />
      </div>
    );
  }

  return (
    <div
      aria-hidden
      data-theme-backdrop="dark-glass"
      className={posClass}
      style={{
        background: 'radial-gradient(100% 100% at 0% 0%, rgb(46, 46, 46) 0%, rgb(0, 0, 0) 100%)',
      }}
    >
      {/* skewed fading cyan streaks */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background: 'linear-gradient(rgb(0, 207, 255) 0%, rgba(0, 207, 255, 0) 100%)',
          mask: 'linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 20%, rgba(0, 0, 0, 0) 36%, rgb(0, 0, 0) 55%, rgba(0, 0, 0, 0.13) 67%, rgb(0, 0, 0) 78%, rgba(0, 0, 0, 0) 97%)',
          transform: 'skewX(45deg)',
        }}
      />
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background: 'linear-gradient(rgb(0, 207, 255) 0%, rgba(0, 207, 255, 0) 100%)',
          mask: 'linear-gradient(90deg, rgba(0, 0, 0, 0) 11%, rgb(0, 0, 0) 25%, rgba(0, 0, 0, 0.55) 41%, rgba(0, 0, 0, 0.13) 67%, rgb(0, 0, 0) 78%, rgba(0, 0, 0, 0) 97%)',
          transform: 'skewX(45deg)',
        }}
      />
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background: 'linear-gradient(rgb(0, 207, 255) 0%, rgba(0, 207, 255, 0) 100%)',
          mask: 'linear-gradient(90deg, rgba(0, 0, 0, 0) 9%, rgb(0, 0, 0) 20%, rgba(0, 0, 0, 0.55) 28%, rgba(0, 0, 0, 0.424) 40%, rgb(0, 0, 0) 48%, rgba(0, 0, 0, 0.267) 54%, rgba(0, 0, 0, 0.13) 78%, rgb(0, 0, 0) 88%, rgba(0, 0, 0, 0) 97%)',
          transform: 'skewX(45deg)',
        }}
      />
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background: 'linear-gradient(rgb(0, 207, 255) 0%, rgba(0, 207, 255, 0) 100%)',
          mask: 'linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 17%, rgba(0, 0, 0, 0.55) 26%, rgb(0, 0, 0) 35%, rgba(0, 0, 0, 0) 47%, rgba(0, 0, 0, 0.13) 69%, rgb(0, 0, 0) 79%, rgba(0, 0, 0, 0) 97%)',
          transform: 'skewX(45deg)',
        }}
      />
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background: 'linear-gradient(rgb(0, 207, 255) 0%, rgba(0, 207, 255, 0) 100%)',
          mask: 'linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 20%, rgba(0, 0, 0, 0.55) 27%, rgb(0, 0, 0) 42%, rgba(0, 0, 0, 0) 48%, rgba(0, 0, 0, 0.13) 67%, rgb(0, 0, 0) 74%, rgb(0, 0, 0) 82%, rgba(0, 0, 0, 0.47) 88%, rgba(0, 0, 0, 0) 97%)',
          transform: 'skewX(45deg)',
        }}
      />
      {/* dot grid */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.5) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      />
      {/* soft top-left highlight */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(60% 45% at 20% 0%, rgba(148,163,184,0.2) 0%, transparent 100%)',
        }}
      />
    </div>
  );
}
