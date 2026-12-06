import { useEffect, useRef, useState } from 'react';
import { getPendingBackdropMotion, prefersReducedMotion, useTheme } from './theme';

/**
 * Home backdrop — theme-aware ambient canvas.
 *
 * - `dark-glass`: dark gradient with flattened cyan light streaks and dot grid.
 * - `og-paper`: 729994b warm paper wash (`paper-100` + brass/forest radials).
 * - `og-ink`: 729994b dark editorial wash (`ink-950` + brass/forest radials).
 *
 * Purely decorative (`aria-hidden`, `pointer-events-none`, no animation by
 * default) and flattened to minimal compositor layers for mobile GPU
 * performance. The destination wash dissolves (~180ms opacity-only,
 * `folio-backdrop-enter`) only when a different theme was just chosen
 * through a local picker on an in-scope route with motion enabled: the store
 * armed motion for that pick (`getPendingBackdropMotion`), the armed theme
 * matches the live theme, and `allowMotion` (StudioApp's `isHome || isAbout`)
 * is currently true. Boot/pre-paint mounts, reduced-motion picks, cross-tab
 * and programmatic applies, same-as-current picks, and route-only navigation
 * take the static path — a completed or canceled fade never replays because
 * each armed sequence is consumed once on `animationend`, `animationcancel`,
 * reduced-motion activation, or scope leave.
 */
export default function HomeBackdrop({
  fixed = false,
  allowMotion = false,
}: {
  fixed?: boolean;
  allowMotion?: boolean;
}) {
  const { theme } = useTheme();
  const posClass = `pointer-events-none overflow-hidden ${fixed ? 'fixed inset-0 z-0' : 'absolute inset-0'}`;
  // Mount baseline: the first paint is always static (pre-paint boot must
  // never fade), and any pick armed before this instance mounted is already
  // seen so it cannot replay on mount.
  const seenSeqRef = useRef<number>(getPendingBackdropMotion()?.seq ?? 0);
  const [consumedSeq, setConsumedSeq] = useState<number>(seenSeqRef.current);
  const pending = getPendingBackdropMotion();
  const pendingSeq = pending?.seq ?? null;
  const reducedMotion = prefersReducedMotion();
  // Active fade lifetime: once an armed sequence starts animating, incidental
  // same-theme in-scope rerenders (parent state, Home<->About route change)
  // keep the class so the ~180ms dissolve runs to `animationend` instead of
  // cancelling mid-flight. The sequence is consumed on `animationend`,
  // `animationcancel`, live reduced-motion activation, or leaving scope
  // (`allowMotion` false) — returning or restoring motion with no new pick
  // stays static. A finished/canceled fade never replays; a new local pick
  // (new seq) supersedes the old without decoupling the wash from the live
  // theme (`pending.theme === theme`).
  const activeSeq =
    allowMotion &&
    !reducedMotion &&
    pending !== null &&
    pending.inScopeAtPick &&
    pending.theme === theme &&
    pendingSeq !== null &&
    pendingSeq > seenSeqRef.current &&
    pendingSeq > consumedSeq
      ? pendingSeq
      : null;
  const shouldAnimate = activeSeq !== null;
  // Leaving Home/About (or rendering under reduced motion) cancels the active
  // fade and consumes the arming so a return/restore with no new pick stays
  // static (no replay).
  useEffect(() => {
    if ((!allowMotion || reducedMotion) && pendingSeq !== null && pendingSeq > seenSeqRef.current) {
      seenSeqRef.current = pendingSeq;
      setConsumedSeq((prev) => (prev >= pendingSeq ? prev : pendingSeq));
    }
  }, [allowMotion, reducedMotion, pendingSeq]);
  // Consume the sequence belonging to this active wash element when its
  // dissolve finishes (`animationend`), cancels (`animationcancel`), or is
  // interrupted by a live `prefers-reduced-motion: reduce` toggle. Capture
  // `activeSeq` per element/effect rather than reading global pending state
  // so an older element's event can never mark a newer pick seen.
  // Native listeners (not React `onAnimationEnd`): jsdom has no
  // `AnimationEvent` constructor so synthetic handlers never fire there,
  // while native events fire in both jsdom and real Chromium.
  const washRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = washRef.current;
    if (!el || activeSeq === null) return;
    const consume = () => {
      if (activeSeq > seenSeqRef.current) seenSeqRef.current = activeSeq;
      el.classList.remove('folio-backdrop-enter');
      setConsumedSeq((prev) => (prev >= activeSeq ? prev : activeSeq));
    };
    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    if (mql?.matches) {
      consume();
      return;
    }
    const onAnimationDone = (event: Event) => {
      if (event.target !== el) return;
      consume();
    };
    const onMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches) consume();
    };
    el.addEventListener('animationend', onAnimationDone);
    el.addEventListener('animationcancel', onAnimationDone);
    mql?.addEventListener?.('change', onMotionChange);
    return () => {
      el.removeEventListener('animationend', onAnimationDone);
      el.removeEventListener('animationcancel', onAnimationDone);
      mql?.removeEventListener?.('change', onMotionChange);
    };
  }, [activeSeq, theme]);
  const fadeClass = shouldAnimate ? ' folio-backdrop-enter' : '';

  if (theme === 'og-paper') {
    return (
      <div
        key={theme}
        ref={washRef}
        aria-hidden
        data-theme-backdrop="og-paper"
        className={posClass + fadeClass}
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
        key={theme}
        ref={washRef}
        aria-hidden
        data-theme-backdrop="og-ink"
        className={posClass + fadeClass}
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
      key={theme}
      ref={washRef}
      aria-hidden
      data-theme-backdrop="dark-glass"
      className={posClass + fadeClass}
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
