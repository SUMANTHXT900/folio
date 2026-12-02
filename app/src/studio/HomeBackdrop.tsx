/**
 * Home backdrop — dark gradient with flattened cyan light streaks and dot grid.
 *
 * Purely decorative (`aria-hidden`, `pointer-events-none`, no animation) and
 * flattened to minimal compositor layers for mobile GPU performance.
 */
export default function HomeBackdrop({ fixed = false }: { fixed?: boolean }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none overflow-hidden ${fixed ? 'fixed inset-0 z-0' : 'absolute inset-0'}`}
      style={{
        background: 'radial-gradient(100% 100% at 0% 0%, rgb(46, 46, 46) 0%, rgb(0, 0, 0) 100%)',
      }}
    >
      {/* Flattened skewed cyan streaks */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background: 'linear-gradient(rgb(0, 207, 255) 0%, rgba(0, 207, 255, 0) 100%)',
          maskImage:
            'linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 18%, rgba(0, 0, 0, 0.55) 28%, rgba(0, 0, 0, 0.25) 40%, rgb(0, 0, 0) 53%, rgba(0, 0, 0, 0.16) 67%, rgb(0, 0, 0) 78%, rgba(0, 0, 0, 0.4) 88%, rgba(0, 0, 0, 0) 97%)',
          WebkitMaskImage:
            'linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 18%, rgba(0, 0, 0, 0.55) 28%, rgba(0, 0, 0, 0.25) 40%, rgb(0, 0, 0) 53%, rgba(0, 0, 0, 0.16) 67%, rgb(0, 0, 0) 78%, rgba(0, 0, 0, 0.4) 88%, rgba(0, 0, 0, 0) 97%)',
          transform: 'skewX(45deg)',
        }}
      />
      {/* Top-left highlight + dot grid combined in one layer */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(60% 45% at 20% 0%, rgba(148,163,184,0.2) 0%, transparent 100%), radial-gradient(circle at 1px 1px, rgba(255,255,255,0.1) 1px, transparent 0)',
          backgroundSize: '100% 100%, 20px 20px',
        }}
      />
    </div>
  );
}
