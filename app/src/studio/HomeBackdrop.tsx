/**
 * Home backdrop — elegant dark gradient with skewed light streaks and a dot
 * grid (adapted from the 21st.dev "elegant dark pattern" for Folio).
 *
 * Adaptations (all deliberate, do not "restore" the original):
 * - Colocated here, not under a shadcn `@/components/ui` path: this repo has
 *   no `@` alias and no `cn` util, and adding shadcn scaffolding for one
 *   decorative layer would be pure overhead. Plain template strings instead.
 * - The remote 21st.dev noise PNG is dropped: our CSP (`img-src 'self' blob:
 *   data:`) would block it, it would fail the zero-failed-requests smoke
 *   gate, it phones a third-party host from a privacy app, and it breaks
 *   offline PWA. The CSS dot grid carries the texture alone.
 * - `bg-gradient-radial` is not a real Tailwind class (v3 or v4) — it would
 *   silently render nothing. The radial highlight is an inline gradient.
 * - Dual-tone: the pattern is inherently dark, so dark mode gets the full
 *   spec (charcoal radial + cyan streaks) while light mode gets the same
 *   structure in paper tones (soft brass radial, ink dots, no cyan).
 * - Purely decorative: `aria-hidden`, pointer-events-none, transform/opacity
 *   only, no animation — nothing to disable under reduced motion.
 */
export default function HomeBackdrop({ fixed = false }: { fixed?: boolean }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none overflow-hidden ${fixed ? 'fixed inset-0 z-0' : 'absolute inset-0'}`}
    >
      {/* ---- dark mode: full pattern spec ---- */}
      <div className="absolute inset-0 hidden dark:block">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(100% 100% at 0% 0%, rgb(46, 46, 46) 0%, rgb(0, 0, 0) 100%)',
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
        </div>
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
      {/* ---- light mode: same structure, paper tones ---- */}
      <div className="absolute inset-0 dark:hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(100% 100% at 0% 0%, rgba(180,137,67,0.14) 0%, transparent 70%)',
          }}
        />
        <div
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, rgba(28,25,23,0.10) 1px, transparent 0)',
            backgroundSize: '20px 20px',
          }}
        />
      </div>
    </div>
  );
}
