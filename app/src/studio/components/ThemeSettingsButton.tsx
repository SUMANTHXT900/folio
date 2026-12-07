import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import {
  DEFAULT_THEME,
  THEME_META,
  THEME_MOTION_DURATION_MS,
  THEMES,
  prefersReducedMotion,
  requestThemeChange,
  useTheme,
  type ThemeId,
} from '../theme';
import { FOCUS_RING } from './ui';

/**
 * Compact 44x44 header gear trigger + focus-managed theme popover.
 *
 * - Esc closes and restores focus to the gear button.
 * - Clicking outside closes (and restores focus when clicking non-focusable chrome).
 * - Safe at 320px viewports (`fixed inset-x-3` on phones, anchored `sm:right-0 sm:w-80` above 640px).
 * - Selecting a card calls `requestThemeChange` immediately with zero page reload.
 *   Motion is armed only when `allowMotion` (StudioApp's Home/About route) is
 *   true; tool-route picks commit the same instant store state with no fade.
 */
export default function ThemeSettingsButton({ allowMotion = false }: { allowMotion?: boolean }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const dialogId = useId();
  // Explicit-only pick motion: the traveling cue animates solely for a theme
  // picked by pointer/keyboard inside THIS picker instance (including the tool
  // edge variant). Cross-tab, programmatic, boot, and same-as-current states
  // keep the settled highlight statically (duration 0) at the live theme.
  // `layoutId` stays to preserve the shared pair so a first local pick after
  // static sync still travels; motion itself is gated by transition duration
  // + live reduced motion. Latest local pick wins; no measurement, no stack.
  // One-shot intent: a stale local id must never re-arm travel. Any live
  // theme divergence (local Ink then external Paper) invalidates it, as do
  // popover close and live reduced motion (prevents replay on reopen or
  // when the preference flips back).
  const [lastLocalPick, setLastLocalPick] = useState<ThemeId | null>(null);
  const [reduceMotion, setReduceMotion] = useState<boolean>(() => {
    try {
      return prefersReducedMotion();
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let mql: MediaQueryList | null = null;
    const onChange = (event: MediaQueryListEvent) => setReduceMotion(event.matches);
    try {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReduceMotion(mql.matches);
      mql.addEventListener?.('change', onChange);
    } catch {
      // Non-browser test env — stays at initial value.
    }
    return () => {
      try {
        mql?.removeEventListener?.('change', onChange);
      } catch {
        // Ignore teardown failures.
      }
    };
  }, []);
  useEffect(() => {
    if (lastLocalPick !== null && theme !== lastLocalPick) setLastLocalPick(null);
  }, [theme, lastLocalPick]);
  useEffect(() => {
    if (reduceMotion && lastLocalPick !== null) setLastLocalPick(null);
  }, [reduceMotion, lastLocalPick]);
  useEffect(() => {
    if (!open && lastLocalPick !== null) setLastLocalPick(null);
  }, [open, lastLocalPick]);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cardRefs = useRef<Partial<Record<ThemeId, HTMLButtonElement | null>>>({});
  const themeRef = useRef(theme);
  themeRef.current = theme;

  // Focus the currently active theme card when the popover opens.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      cardRefs.current[themeRef.current]?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Escape and outside-pointer dismissal.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || containerRef.current?.contains(target)) return;
      setOpen(false);
      if (
        !(target instanceof HTMLElement) ||
        !target.closest('a,button,input,select,textarea,[tabindex]:not([tabindex="-1"])')
      ) {
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const triggerClass = isPaper
    ? open
      ? 'bg-paper-200 text-ink-900 border-paper-300'
      : 'border-transparent text-ink-500 hover:text-ink-900 hover:bg-paper-200/70'
    : isInk
      ? open
        ? 'bg-ink-800 text-paper-100 border-ink-700'
        : 'border-transparent text-ink-300 hover:text-paper-100 hover:bg-ink-800/70'
      : open
        ? 'bg-white/15 text-white border-white/20'
        : 'border-transparent text-white/65 hover:text-white hover:bg-white/10';

  const popoverClass = isPaper
    ? 'border-paper-300 bg-paper-50 text-ink-900 shadow-soft'
    : isInk
      ? 'border-ink-700 bg-ink-900 text-paper-100 shadow-soft'
      : 'border-white/15 bg-[#0a0f18]/95 text-white shadow-[0_18px_48px_rgba(0,0,0,0.65)] backdrop-blur-xl';

  const subtitleClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const headerBorderClass = isPaper
    ? 'border-paper-200'
    : isInk
      ? 'border-ink-800'
      : 'border-white/10';

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Appearance settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border transition-colors ${triggerClass} ${FOCUS_RING}`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>

      <AnimatePresence>
        {open && (
          <m.div
            id={dialogId}
            role="dialog"
            aria-modal="false"
            aria-label="Appearance"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className={`fixed inset-x-3 top-[66px] z-50 rounded-2xl border p-3.5 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 ${popoverClass}`}
          >
            <div
              className={`mb-2.5 flex items-center justify-between border-b pb-2 ${headerBorderClass}`}
            >
              <div>
                <p className="font-display text-sm font-semibold">Appearance</p>
                <p className={`text-[11px] ${subtitleClass}`}>Saved locally on this device</p>
              </div>
              <button
                type="button"
                aria-label="Close appearance settings"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={`inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-sm transition-colors ${
                  isPaper
                    ? 'text-ink-500 hover:bg-paper-200 hover:text-ink-900'
                    : isInk
                      ? 'text-ink-300 hover:bg-ink-800 hover:text-paper-100'
                      : 'text-white/60 hover:bg-white/10 hover:text-white'
                } ${FOCUS_RING}`}
              >
                <span aria-hidden>×</span>
              </button>
            </div>

            <div className="space-y-2" role="group" aria-label="Theme options">
              {THEMES.map((id) => {
                const meta = THEME_META[id];
                const isActive = theme === id;
                const [bgSwatch, inkSwatch, accentSwatch] = meta.swatches;

                const cardClass = isActive
                  ? isPaper
                    ? 'border-brass-500 bg-brass-400/10 ring-2 ring-brass-400/50'
                    : isInk
                      ? 'border-brass-400 bg-brass-400/12 ring-2 ring-brass-400/50'
                      : 'border-cyan-300/60 bg-cyan-400/[0.12] ring-2 ring-cyan-300/40'
                  : isPaper
                    ? 'border-paper-300 bg-paper-100/60 hover:border-brass-400/50 hover:bg-paper-200/70'
                    : isInk
                      ? 'border-ink-700 bg-ink-800/50 hover:border-brass-400/50 hover:bg-ink-800'
                      : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]';

                const badgeClass = isPaper
                  ? 'border-paper-300 bg-paper-50 text-ink-500'
                  : isInk
                    ? 'border-ink-700 bg-ink-800 text-ink-300'
                    : 'border-white/15 bg-white/[0.06] text-white/70';

                const checkClass = isPaper
                  ? 'bg-brass-500 text-white'
                  : isInk
                    ? 'bg-brass-400 text-ink-950'
                    : 'bg-cyan-300 text-ink-950';

                // Coordinated traveling selection cue (signature motion): the
                // soft surface slides between options via a shared layoutId
                // (transform-only, 300ms, same ease as the backdrop sweep).
                // Full-card glow on Home/About; a light constrained edge bar
                // on tool routes (no large wash over PDFs). Static
                // border/ring on the button carries instant readability; the
                // highlight is decorative (`aria-hidden`, pointer-events-none
                // via CSS) so focus and the open popover never move. Wrappers
                // stay unclipped (no overflow-hidden) so the cue remains
                // visible while its transform starts outside the destination;
                // rings/layering are preserved via rounded borders + relative
                // content above the absolute cue. Motion is explicit-only:
                // `lastLocalPick` gates the 300ms travel to picks initiated in
                // this picker (including edge); all other paths render the
                // settled highlight with duration 0.
                const highlightId = allowMotion
                  ? 'folio-header-pick-full'
                  : 'folio-header-pick-edge';
                const highlightClass = allowMotion
                  ? isPaper
                    ? 'folio-pick-highlight rounded-xl border border-brass-500/50 bg-brass-400/[0.12]'
                    : isInk
                      ? 'folio-pick-highlight rounded-xl border border-brass-400/50 bg-brass-400/[0.12]'
                      : 'folio-pick-highlight rounded-xl border border-cyan-300/60 bg-cyan-400/[0.12]'
                  : isPaper
                    ? 'folio-pick-highlight-edge bg-brass-500/70'
                    : isInk
                      ? 'folio-pick-highlight-edge bg-brass-400/80'
                      : 'folio-pick-highlight-edge bg-cyan-300/80';
                const shouldAnimatePick =
                  lastLocalPick !== null && lastLocalPick === theme && !reduceMotion;

                return (
                  <button
                    key={id}
                    ref={(el) => {
                      cardRefs.current[id] = el;
                    }}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      if (id !== theme) setLastLocalPick(id);
                      else setLastLocalPick(null);
                      requestThemeChange(id, { allowMotion });
                    }}
                    className={`relative flex min-h-[44px] w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${cardClass} ${FOCUS_RING}`}
                  >
                    {isActive && (
                      <m.span
                        aria-hidden
                        data-pick-highlight="header"
                        data-pick-variant={allowMotion ? 'full' : 'edge'}
                        data-pick-animated={shouldAnimatePick ? 'true' : 'false'}
                        layoutId={highlightId}
                        transition={{
                          duration: shouldAnimatePick ? THEME_MOTION_DURATION_MS / 1000 : 0,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className={highlightClass}
                      />
                    )}
                    {/* Live mini swatch from THEME_META.swatches */}
                    <span
                      aria-hidden
                      className="relative flex h-9 w-11 shrink-0 flex-col justify-between rounded-lg border border-black/15 p-1.5 shadow-sm ring-1 ring-white/15"
                      style={{ backgroundColor: bgSwatch }}
                    >
                      <span
                        className="block h-1.5 w-6 rounded-full"
                        style={{ backgroundColor: inkSwatch }}
                      />
                      <span className="flex items-center justify-between gap-1">
                        <span
                          className="block h-1.5 w-4 rounded-full opacity-60"
                          style={{ backgroundColor: inkSwatch }}
                        />
                        <span
                          className="block h-2 w-2 rounded-full"
                          style={{ backgroundColor: accentSwatch }}
                        />
                      </span>
                    </span>

                    <span className="relative min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold leading-tight">{meta.label}</span>
                        {id === DEFAULT_THEME && (
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${badgeClass}`}
                          >
                            Default
                          </span>
                        )}
                      </span>
                      <span className={`mt-0.5 block text-xs leading-snug ${subtitleClass}`}>
                        {meta.description}
                      </span>
                    </span>

                    <span
                      className="relative flex w-5 shrink-0 items-center justify-center"
                      aria-hidden
                    >
                      {isActive && (
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full ${checkClass}`}
                        >
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
