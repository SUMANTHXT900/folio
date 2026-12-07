import { useEffect, useState, useRef, type ReactNode, lazy, Suspense, useMemo } from 'react';
import React from 'react';
import { LazyMotion, MotionConfig, m } from 'framer-motion';
import Home from './Home';
import HomeBackdrop from './HomeBackdrop';
import ThemeSettingsButton from './components/ThemeSettingsButton';
import { FOCUS_RING } from './components/ui';
import { applyThemeToDom, readStoredTheme, useTheme, type ThemeId } from './theme';
import { useNavigationReducedMotion } from './useNavigationReducedMotion';
import { updateManager, usePwaUpdate } from '../pwa/usePwaUpdate';

// lazy tools — keep hash routing snappy by code-splitting per tool
const About = lazy(() => import('./About'));
const MergeTool = lazy(() => import('./tools/MergeTool'));
const SplitTool = lazy(() => import('./tools/SplitTool'));
const RearrangeTool = lazy(() => import('./tools/RearrangeTool'));
const RotateTool = lazy(() => import('./tools/RotateTool'));
const CompressTool = lazy(() => import('./tools/CompressTool'));
const MetadataTool = lazy(() => import('./tools/MetadataTool'));
const ImagesTool = lazy(() => import('./tools/ImagesTool'));

export type ToolId =
  'merge' | 'split' | 'rearrange' | 'rotate' | 'compress' | 'metadata' | 'images';

/** How long a lazy tool chunk may take before the fallback admits it is
    stalled (additive: the spinner copy below never changes). */
export const TOOL_FALLBACK_STALL_MS = 10000;

export function ToolFallback({ label = 'Loading tool…' }: { label?: string } = {}) {
  const { theme } = useTheme();
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const id = globalThis.setTimeout(() => setStalled(true), TOOL_FALLBACK_STALL_MS);
    return () => globalThis.clearTimeout(id);
  }, []);

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const spinnerClass = isPaper
    ? 'border-paper-300 border-t-brass-500'
    : isInk
      ? 'border-ink-700 border-t-brass-500'
      : 'border-white/10 border-t-cyan-300';
  const labelClass = isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/60';
  const boxClass = isPaper
    ? 'border-brass-400/40 bg-brass-400/[0.07]'
    : isInk
      ? 'border-brass-400/40 bg-brass-400/[0.07]'
      : 'border-cyan-300/30 bg-cyan-400/10';
  const boxTextClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const reloadBtnClass = isPaper
    ? 'bg-ink-900 text-paper-50 hover:bg-ink-800 font-medium'
    : isInk
      ? 'bg-paper-50 text-ink-900 hover:bg-paper-200 font-medium'
      : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200 font-semibold';

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16">
      <span aria-hidden className={`w-8 h-8 rounded-full border-2 animate-spin ${spinnerClass}`} />
      <p className={`text-sm ${labelClass}`}>{label}</p>
      {stalled && (
        <div
          role="alert"
          className={`mt-2 max-w-sm rounded-xl border px-4 py-3 text-center ${boxClass}`}
        >
          <p className={`text-sm ${boxTextClass}`}>
            Loading is taking longer than expected — a new app version may have been released while
            this page was open.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`mt-2 rounded-xl px-4 py-2 min-h-[44px] text-sm shadow-sm transition-colors ${reloadBtnClass} ${FOCUS_RING}`}
          >
            Reload app
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Stale-chunk detector for lazy routes. Keep in sync with `STALE_CHUNK_RE`
 * in `studio/components/ui.tsx` (`isStaleChunkError`) — both must catch the
 * `ChunkLoadError` / `Loading chunk … failed` shapes, not just the dynamic
 * `import()` failure strings.
 */
export const ROUTE_CHUNK_RE =
  /Failed to fetch dynamically imported module|Loading chunk [\w-]+ failed|ChunkLoadError|Importing a module script failed|error loading dynamically imported module/i;

export function isRouteChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return ROUTE_CHUNK_RE.test(message);
}

/* Error boundary — a failed lazy-chunk import (stale SW, interrupted fetch,
   back/forward cache restore) previously blanked the whole app. Now we show
   a recovery card that reloads the route cleanly. */
class RouteErrorBoundary extends React.Component<
  { children: ReactNode; resetKey: string; theme: ThemeId },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      const isChunk = isRouteChunkError(this.state.error);
      const { theme } = this.props;
      const isPaper = theme === 'og-paper';
      const isInk = theme === 'og-ink';

      const badgeClass = isPaper
        ? 'bg-brass-400/15 text-brass-600'
        : isInk
          ? 'bg-brass-400/15 text-brass-300'
          : 'bg-cyan-400/15 text-cyan-200';
      const titleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
      const bodyClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
      const homeBtnClass = isPaper
        ? 'border-paper-300 text-ink-700 hover:bg-paper-200'
        : isInk
          ? 'border-ink-700 text-paper-100 hover:bg-ink-800'
          : 'border-white/15 text-white/70 hover:bg-white/10';
      const reloadBtnClass = isPaper
        ? 'bg-ink-900 text-paper-50 hover:bg-ink-800 font-medium'
        : isInk
          ? 'bg-paper-50 text-ink-900 hover:bg-paper-200 font-medium'
          : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200 font-semibold';

      return (
        <div className="flex flex-col items-center justify-center gap-4 py-20 px-4 text-center">
          <span className={`w-12 h-12 rounded-2xl flex items-center justify-center ${badgeClass}`}>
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
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" x2="12" y1="9" y2="13" />
              <line x1="12" x2="12.01" y1="17" y2="17.01" />
            </svg>
          </span>
          <div>
            <p className={`font-display text-lg font-semibold ${titleClass}`}>
              This view hit a snag
            </p>
            <p className={`text-sm mt-1 max-w-sm ${bodyClass}`}>
              {isChunk
                ? 'A new app version was released while this page was open.'
                : 'Something went wrong while rendering this view.'}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#/';
              }}
              className={`rounded-xl border px-4 py-2 min-h-[44px] text-sm font-medium transition-colors ${homeBtnClass} ${FOCUS_RING}`}
            >
              Go home
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className={`rounded-xl px-4 py-2 min-h-[44px] text-sm shadow-sm transition-colors ${reloadBtnClass} ${FOCUS_RING}`}
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash.replace(/^#\/?/, '').replace(/\/$/, '');
}

/**
 * Route scroll progress bar. Measured directly rather than through
 * `useScroll`/`useSpring`: framer's first measurement on a lazy route can
 * land before the document has grown (or after it shrank), which left the
 * bar at full width until the first scroll event. A rAF-throttled read is
 * always current, and writing `transform` on the node keeps the paint
 * compositor-only (no React re-render per frame, #21).
 */
const ROUTE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const ROUTE_ENTER_DURATION = 0.18;
export const ROUTE_ENTER_Y = 6;

export function routeEntranceTransition(reducedMotion: boolean): {
  duration: number;
  ease: [number, number, number, number];
} {
  return {
    duration: reducedMotion ? 0 : ROUTE_ENTER_DURATION,
    ease: ROUTE_EASE,
  };
}

function ScrollProgress({ route }: { route: string }) {
  const { theme } = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const p = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
      if (ref.current) ref.current.style.transform = `scaleX(${p})`;
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [route]);

  const barGradient =
    theme === 'dark-glass'
      ? 'bg-gradient-to-r from-cyan-400 via-cyan-300 to-transparent'
      : 'bg-gradient-to-r from-brass-500 via-brass-400 to-forest-400';

  return (
    <div
      ref={ref}
      aria-hidden
      style={{ transform: 'scaleX(0)' }}
      className={`fixed top-0 left-0 right-0 h-[2px] ${barGradient} origin-left z-[60] pointer-events-none transition-transform duration-150 ease-out motion-reduce:transition-none`}
    />
  );
}

const loadMotionFeatures = () => import('./motionFeatures').then((mod) => mod.default);

export default function StudioApp() {
  const route = useHashRoute();
  const reduceMotion = useNavigationReducedMotion();
  const id = route as ToolId;
  const isAbout = route === 'about';
  const isHome = !route;
  const isTool = (
    ['merge', 'split', 'rearrange', 'rotate', 'compress', 'metadata', 'images'] as string[]
  ).includes(id);

  // Sync theme dataset, `.dark` class, and meta[name=theme-color] — DOM ONLY.
  // theme-init.js owns the real pre-paint boot; the first pass here re-reads
  // storage to cover jsdom/tests plus any in-memory staleness, later passes
  // apply live theme changes. Persistence lives in `setTheme`/`applyTheme`;
  // this effect never writes to localStorage (no cross-tab write-back loop).
  const { theme } = useTheme();
  const themeSeeded = useRef(false);
  useEffect(() => {
    if (!themeSeeded.current) {
      themeSeeded.current = true;
      applyThemeToDom(readStoredTheme());
    } else {
      applyThemeToDom(theme);
    }
  }, [theme]);

  // PWA update manager: register the worker once, then check immediately —
  // a fresh deploy must be detected on first paint, not on the next manual
  // tap. The check is passive (a waiting worker only surfaces the toast;
  // it never reloads a tab), and checkForUpdates no-ops on local,
  // unsupported, or offline hosts. Throttled visibilitychange rechecks in
  // the manager cover tabs left open across deploys.
  useEffect(() => {
    updateManager.init();
    void updateManager.checkForUpdates();
  }, []);

  // memoize rendered page node — avoids re-creating on unrelated state changes
  const pageNode = useMemo(() => {
    if (isTool) {
      const map: Record<string, ReactNode> = {
        merge: <MergeTool />,
        split: <SplitTool />,
        rearrange: <RearrangeTool />,
        rotate: <RotateTool />,
        compress: <CompressTool />,
        metadata: <MetadataTool />,
        images: <ImagesTool />,
      };
      return (
        <RouteErrorBoundary resetKey={route} theme={theme}>
          <Suspense fallback={<ToolFallback />}>{map[id]}</Suspense>
        </RouteErrorBoundary>
      );
    }
    if (isAbout) {
      return (
        <RouteErrorBoundary resetKey={route} theme={theme}>
          <Suspense fallback={<ToolFallback label="Loading About…" />}>
            <About />
          </Suspense>
        </RouteErrorBoundary>
      );
    }
    return (
      <RouteErrorBoundary resetKey={route} theme={theme}>
        <Home />
      </RouteErrorBoundary>
    );
  }, [id, isTool, isAbout, route, theme]);

  // The bottom nav exists only inside tools — reserve page space for it only there.
  const showMobileNav = !isHome && isTool;

  return (
    <LazyMotion features={loadMotionFeatures}>
      <MotionConfig reducedMotion="user">
        <div
          className={
            'relative min-h-screen flex flex-col' + (showMobileNav ? ' pb-[92px] sm:pb-0' : '')
          }
        >
          {/* Full-viewport themed backdrop on every route: home and tools share one
              canvas. Fixed + z-0; chrome layers above carry their own z-index, and
              main + footer below are lifted to z-[1] so content paints above it.
              The wash dissolves only after an explicit local pick on Home/About
              (`allowMotion` reuses this component's route — no second hash read). */}
          <HomeBackdrop fixed allowMotion={isHome || isAbout} />
          {!isHome && <ScrollProgress route={route} />}

          {/* Header — transparent over the home backdrop (no scrolled glass
              there; the background must stay visible). Tools keep the glass. */}
          <Header overlay={isHome} isAbout={isAbout} allowMotion={isHome || isAbout} />

          {/* Global update toast — renders on every route, but only while a
              waiting worker exists, so clean loads and E2E stay untouched. */}
          <UpdateToast offsetForMobileNav={showMobileNav} />

          {/* Immediate destination mount with zero exit-wait: leaving tools
              unmount and cancel/cleanup synchronously while exactly one tool
              workspace stays mounted. */}
          <m.main
            key={route || 'home'}
            initial={reduceMotion ? false : { opacity: 0, y: ROUTE_ENTER_Y }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            transition={routeEntranceTransition(reduceMotion)}
            transformTemplate={reduceMotion ? () => '' : undefined}
            style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
            className="flex-1 relative z-[1]"
          >
            <Page>{pageNode}</Page>
          </m.main>

          <Footer />
          {showMobileNav && <MobileNav route={route} />}
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}

function Page({ children }: { children: ReactNode }) {
  return <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-10">{children}</div>;
}

/**
 * Global update toast: appears on every screen the moment a waiting worker
 * exists (already waiting on load, or freshly installed). Compact and
 * non-blocking — dismiss hides it for the session so mid-merge, mid-split,
 * or mid-scan work is never yanked away. Update now applies the worker and
 * lands on `#/about` (see updateManager.activateWaiting); background checks
 * never reach this button on their own.
 */
function UpdateToast({ offsetForMobileNav = false }: { offsetForMobileNav?: boolean }) {
  const { theme } = useTheme();
  const state = usePwaUpdate();
  const [dismissed, setDismissed] = useState(false);
  if (state.phase !== 'waiting' || dismissed) return null;
  const bottomPos = offsetForMobileNav
    ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] sm:bottom-6'
    : 'bottom-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-6';

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const cardClass = isPaper
    ? 'border-brass-500/30 bg-paper-50 shadow-soft'
    : isInk
      ? 'border-brass-400/25 bg-ink-800 shadow-soft'
      : 'border-white/15 bg-black/80 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.5)]';
  const titleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const bodyClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const updateBtnClass = isPaper
    ? 'bg-ink-900 text-paper-50 hover:bg-ink-800 font-medium'
    : isInk
      ? 'bg-paper-50 text-ink-900 hover:bg-paper-200 font-medium'
      : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200 font-semibold';
  const dismissBtnClass = isPaper
    ? 'border-paper-300 text-ink-500 hover:bg-paper-200/60'
    : isInk
      ? 'border-ink-700 text-ink-300 hover:bg-ink-700/60'
      : 'border-white/15 text-white/60 hover:bg-white/10';

  return (
    <div
      role="status"
      aria-label="App update ready"
      className={`fixed ${bottomPos} inset-x-4 sm:inset-x-auto sm:right-6 sm:max-w-sm z-50 rounded-2xl border p-4 ${cardClass}`}
    >
      <p className={`text-sm font-medium ${titleClass}`}>A Folio update is ready</p>
      <p className={`mt-0.5 text-xs leading-relaxed ${bodyClass}`}>
        Your open work is safe until you update — one tap reloads onto the new version.
      </p>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void updateManager.applyUpdate()}
          className={`rounded-xl px-4 py-2 min-h-[44px] text-sm shadow-sm transition-colors ${updateBtnClass} ${FOCUS_RING}`}
        >
          Update now
        </button>
        <button
          type="button"
          aria-label="Dismiss update notification"
          onClick={() => setDismissed(true)}
          className={`rounded-xl border px-3 py-2 min-h-[44px] min-w-[44px] text-sm transition-colors ${dismissBtnClass} ${FOCUS_RING}`}
        >
          <span aria-hidden>×</span>
        </button>
      </div>
    </div>
  );
}

function Header({
  overlay,
  isAbout,
  allowMotion,
}: {
  overlay: boolean;
  isAbout: boolean;
  allowMotion: boolean;
}) {
  const { theme } = useTheme();
  const reduceMotion = useNavigationReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setScrolled(!entry.isIntersecting);
      },
      { threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const isOg = isPaper || isInk;

  const headerSurfaceClass = scrolled
    ? isPaper
      ? 'glass bg-paper-100/85 border-paper-300/70 shadow-soft'
      : isInk
        ? 'glass bg-ink-950/85 border-ink-800/70 shadow-soft'
        : overlay
          ? 'bg-black/25 backdrop-blur-2xl border-white/5'
          : 'glass bg-black/40 backdrop-blur-2xl border-white/10'
    : 'bg-transparent border-transparent';

  const logoTileClass = isPaper
    ? 'bg-ink-900 ring-1 ring-black/5'
    : isInk
      ? 'bg-paper-100 ring-1 ring-white/10'
      : 'bg-white ring-1 ring-white/20';

  const brandTitleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const brandSubClass = isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/60';

  const aboutLinkClass = isPaper
    ? isAbout
      ? 'text-ink-900 font-medium bg-paper-200/60'
      : 'text-ink-500 hover:text-ink-900 hover:bg-paper-200/60'
    : isInk
      ? isAbout
        ? 'text-paper-100 font-medium bg-ink-800/70'
        : 'text-ink-300 hover:text-paper-100 hover:bg-ink-800/70'
      : isAbout
        ? 'text-white font-medium bg-white/10'
        : 'text-white/60 hover:text-white hover:bg-white/[0.06]';

  return (
    <>
      <div
        ref={sentinelRef}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 h-2 w-px"
      />
      <header
        className={`sticky top-0 z-40 border-b transition-colors duration-300 ${headerSurfaceClass}`}
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-2">
          <a
            href="#/"
            className={`inline-flex min-h-[44px] min-w-[44px] items-center gap-2.5 group rounded-xl ${FOCUS_RING}`}
          >
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shadow-sm transition-transform duration-100 group-hover:rotate-3 group-hover:scale-105 group-active:scale-95 motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:group-hover:rotate-0 motion-reduce:group-active:scale-100 ${logoTileClass}`}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
                <rect
                  x="2.5"
                  y="2"
                  width="4"
                  height="16"
                  rx="1"
                  className={isOg ? 'fill-brass-400' : 'fill-cyan-300'}
                />
                <rect
                  x="8"
                  y="2"
                  width="4"
                  height="16"
                  rx="1"
                  className={isOg ? 'fill-brass-300' : 'fill-cyan-400'}
                />
                <rect
                  x="13.5"
                  y="2"
                  width="4"
                  height="16"
                  rx="1"
                  className={isOg ? 'fill-brass-500' : 'fill-cyan-600'}
                />
              </svg>
            </span>
            <div className="hidden sm:block">
              <span
                className={`font-display text-[17px] font-semibold leading-none tracking-tight ${brandTitleClass}`}
              >
                Folio
              </span>
              <span
                aria-hidden
                className={`block text-[11px] leading-none mt-0.5 tracking-wide ${brandSubClass}`}
              >
                private PDF tools
              </span>
            </div>
            <span className="sr-only sm:hidden">Folio</span>
          </a>

          <nav className="flex items-center gap-1.5" aria-label="Primary">
            <m.a
              href="#/about"
              whileHover={reduceMotion ? undefined : { y: -1 }}
              whileTap={reduceMotion ? undefined : { scale: 0.97 }}
              transition={{ duration: 0.1, ease: ROUTE_EASE }}
              aria-current={isAbout ? 'page' : undefined}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm transition-colors duration-150 px-3 py-2 ${aboutLinkClass} ${FOCUS_RING}`}
            >
              About
            </m.a>
            <ThemeSettingsButton allowMotion={allowMotion} />
          </nav>
        </div>
      </header>
    </>
  );
}

function Footer() {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const footerBorderClass = isPaper
    ? 'border-paper-200/70'
    : isInk
      ? 'border-ink-800/70'
      : 'border-white/10';
  const textClass = isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/60';
  const lockBadgeClass = isPaper
    ? 'bg-forest-500/10 border-forest-500/15 text-forest-600'
    : isInk
      ? 'bg-forest-500/15 border-forest-500/15 text-forest-300'
      : 'bg-cyan-400/10 border-cyan-300/20 text-cyan-200';
  const linkHoverClass = isPaper
    ? 'hover:text-ink-900'
    : isInk
      ? 'hover:text-paper-100'
      : 'hover:text-white';
  const versionPillClass = isPaper
    ? 'border-paper-200 bg-paper-50 text-ink-400'
    : isInk
      ? 'border-ink-700 bg-ink-800 text-ink-300'
      : 'border-white/10 bg-white/[0.06] text-white/60';
  const versionDotClass = isPaper || isInk ? 'bg-forest-500' : 'bg-cyan-300';

  return (
    <footer className={`relative z-[1] border-t py-6 mt-8 mb-2 sm:mb-0 ${footerBorderClass}`}>
      <div
        className={`max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs ${textClass}`}
      >
        <div className="flex items-center gap-2">
          <span
            className={`w-7 h-7 rounded-full border flex items-center justify-center ${lockBadgeClass}`}
          >
            <LockIcon />
          </span>
          <span>100% in-browser — files never leave your device.</span>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <a
            href="#/about"
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2 transition-colors ${linkHoverClass}`}
          >
            About
          </a>
          <a
            href="https://www.linkedin.com/in/sai-sumanth-giduthuri-0a9956329/"
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2 transition-colors ${linkHoverClass}`}
          >
            LinkedIn
          </a>
          <a
            href="https://github.com/SUMANTHXT900/folio"
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2 transition-colors ${linkHoverClass}`}
          >
            GitHub
          </a>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ${versionPillClass}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${versionDotClass}`} /> v{__FOLIO_VERSION__}
          </span>
        </div>
      </div>
    </footer>
  );
}

export const TOOL_LIST: { id: ToolId; name: string; tagline: string }[] = [
  { id: 'merge', name: 'Merge', tagline: 'Combine PDFs into one' },
  { id: 'split', name: 'Split', tagline: 'Extract pages or break apart' },
  { id: 'rearrange', name: 'Rearrange', tagline: 'Reorder pages' },
  { id: 'rotate', name: 'Rotate', tagline: 'Fix page orientation' },
  {
    id: 'compress',
    name: 'Compress',
    tagline: 'Reserved for a future update — not available yet.',
  },
  { id: 'metadata', name: 'Metadata', tagline: 'Read & edit properties' },
  { id: 'images', name: 'Images', tagline: 'Build a PDF from images' },
];

/* Mobile bottom nav — only shown inside tools (home already IS the nav).
   Single-row horizontal strip: 8 destinations never fit a fixed grid,
   so this scrolls (snap) instead of wrapping into space-stealing rows.
   Compress is engine-Phase-2 reserved: it renders as a disabled,
   non-focusable item (parity with the Home card) — never a link to the
   reserved id. The edge fade drops while focus is inside (focus-within)
   and focused items scroll into view, so keyboard users never lose the
   focus ring under the mask. */
export function MobileNav({ route }: { route: string }) {
  const { theme } = useTheme();
  const reduceMotion = useNavigationReducedMotion();
  const active = route as ToolId;

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const navClass = isPaper
    ? 'glass bg-paper-100/92 border-paper-300/60'
    : isInk
      ? 'glass bg-ink-950/92 border-ink-800/60'
      : 'glass bg-black/40 backdrop-blur-2xl border-white/10';
  const idleTextClass = isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/60';
  const activePillClass =
    isPaper || isInk
      ? 'bg-brass-400/12 border border-brass-400/20'
      : 'bg-cyan-400/15 border border-cyan-300/25';
  const activeTextClass = isPaper
    ? 'text-brass-600 font-semibold'
    : isInk
      ? 'text-brass-300 font-semibold'
      : 'text-cyan-200 font-semibold';

  return (
    <nav
      className={`sm:hidden fixed bottom-0 inset-x-0 z-50 border-t pb-[env(safe-area-inset-bottom)] ${navClass}`}
      aria-label="Tools"
    >
      <div
        onFocus={(e) => {
          const el = e.target as HTMLElement | null;
          if (el && el !== e.currentTarget && typeof el.scrollIntoView === 'function') {
            try {
              el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
            } catch {
              // scrollIntoView options unsupported — the item stays reachable by scroll.
            }
          }
        }}
        className="flex gap-1 overflow-x-auto px-2 py-1.5 snap-x scroll-px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,transparent,black_16px,black_calc(100%-16px),transparent)] focus-within:[mask-image:none]"
      >
        <a
          href="#/"
          className="relative flex shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-xl px-3.5 py-1.5 min-h-[56px] min-w-[62px] transition-transform duration-100 active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100"
          aria-label="All tools"
        >
          <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${idleTextClass}`}>
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 10.5 12 3l9 7.5" />
              <path d="M5 9.5V21h14V9.5" />
            </svg>
          </span>
          <span className={`text-[10px] ${idleTextClass}`}>Home</span>
        </a>
        {TOOL_LIST.map((t) => {
          if (t.id === 'compress') {
            // Reserved id: no link (parity with the disabled Home card) —
            // a span keeps it visible but out of the tab order entirely.
            return (
              <span
                key={t.id}
                aria-disabled="true"
                title="Reserved for a future update"
                className="relative flex shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-xl px-3.5 py-1.5 min-h-[56px] min-w-[62px] opacity-60 saturate-50 cursor-not-allowed"
              >
                <span
                  className={`relative w-8 h-8 rounded-lg flex items-center justify-center ${idleTextClass}`}
                >
                  {ICONS_MOBILE[t.id]}
                </span>
                <span className={`relative text-[10px] leading-none ${idleTextClass}`}>
                  {t.name}
                </span>
              </span>
            );
          }
          const isActive = active === t.id;
          return (
            <a
              key={t.id}
              href={`#/${t.id}`}
              className="relative flex shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-xl px-3.5 py-1.5 min-h-[56px] min-w-[62px] transition-transform duration-100 active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100"
              aria-current={isActive ? 'page' : undefined}
            >
              {isActive && (
                <m.span
                  layoutId={reduceMotion ? undefined : 'mobile-active'}
                  className={`absolute inset-x-0.5 inset-y-0 rounded-xl ${activePillClass}`}
                  transition={
                    reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 40 }
                  }
                />
              )}
              <span
                className={
                  'relative w-8 h-8 rounded-lg flex items-center justify-center transition-colors duration-150 ' +
                  (isActive ? activeTextClass : idleTextClass)
                }
              >
                {ICONS_MOBILE[t.id]}
              </span>
              <span
                className={
                  'relative text-[10px] leading-none transition-colors duration-150 ' +
                  (isActive ? activeTextClass : idleTextClass)
                }
              >
                {t.name}
              </span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

const ICONS_MOBILE: Record<ToolId, React.ReactNode> = {
  merge: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 6h18M3 12h12M3 18h6" />
    </svg>
  ),
  split: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3v18" />
      <circle cx="6" cy="6" r="3" />
      <circle cx="18" cy="6" r="3" />
    </svg>
  ),
  rearrange: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 8l6-5-6 5zm0 0 6 5M21 16l-6 5 6-5zm0 0-6-5" />
    </svg>
  ),
  rotate: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.75 1 6.4 2.6L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  ),
  compress: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M8 3l6 6m0 0V3H8m0 0v6h6" />
    </svg>
  ),
  metadata: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
    </svg>
  ),
  images: (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.5-3.5a2 2 0 0 0-3 0L6 20" />
    </svg>
  ),
};

function LockIcon() {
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
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}
