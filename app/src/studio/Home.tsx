import { m, useMotionValue, useSpring } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import InstallBanner from './InstallBanner';
import { TOOL_LIST, type ToolId } from './StudioApp';
import { useTheme } from './theme';
import { getMostUsedId, recordToolOpen } from './toolUsage';
import { useNavigationReducedMotion } from './useNavigationReducedMotion';

const ICONS: Record<string, React.ReactNode> = {
  merge: (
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
      <path d="M3 6h18M3 12h6M3 18h6" />
    </svg>
  ),
  split: (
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
      <path d="M12 3v18" />
      <circle cx="6" cy="6" r="3" />
      <circle cx="18" cy="6" r="3" />
    </svg>
  ),
  rearrange: (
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
      <path d="M3 8l6-5-6 5zm0 0 6 5M21 16l-6 5 6-5zm0 0-6-5" />
    </svg>
  ),
  rotate: (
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
      <path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.75 1 6.4 2.6L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  ),
  compress: (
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
      <path d="M8 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M8 3l6 6m0 0V3H8m0 0v6h6" />
    </svg>
  ),
  metadata: (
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
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="13" y2="17" />
    </svg>
  ),
  images: (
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
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.5-3.5a2 2 0 0 0-3 0L6 20" />
    </svg>
  ),
};

/* Single frosted tile treatment for every tool — hue is never used to tell
   tools apart. Compress stays dimmed by opacity, not by color. */

const DESCRIPTIONS: Record<string, string> = {
  merge: 'Combine two or more PDFs into one document. Set the order first.',
  split: 'Keep the pages you pick, or extract exact page ranges.',
  rearrange: 'Reorder pages with drag or arrows, then save.',
  rotate: 'Rotate single pages or the whole file in 90 degree steps.',
  compress: 'Reserved for a future update — not available yet.',
  metadata: 'Read and edit titles, authors, and dates.',
  images: 'Turn JPEG and PNG images into a PDF.',
};

const HOME_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const HOME_CARD_DURATION = 0.18;
export const HOME_PRESS_DURATION = 0.09;

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.02, delayChildren: 0 } },
};
const iconV = {
  hidden: { opacity: 0, scale: 0.95 },
  show: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.16, ease: HOME_EASE },
  },
};
const cardV = {
  // Subtle, fast entrance without overshoot or initial delay; tap feedback
  // stays crisp (90ms) and immediate navigation never gates on animation.
  hidden: { opacity: 0, y: 8 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: HOME_CARD_DURATION, ease: HOME_EASE },
  },
  flash: {
    scale: 0.98,
    transition: { duration: HOME_PRESS_DURATION, ease: HOME_EASE },
  },
};

/* Compress is an engine Phase-2 placeholder (see CompressTool): its card
   stays visible but disabled — it never records usage and can never move
   to the top of the usage ordering, which is picked from enabled tools
   only. */
const DISABLED_IDS: ReadonlySet<string> = new Set(['compress']);

/* Interactive card: subtle pointer tilt (springs only on leave so tilt settles
   from the live value) plus crisp hover/press feedback. Disabled cards stay
   static — they never invite interaction. */
function ToolCard({
  tool,
  cardClass,
  flashActive,
  reduceMotion,
  shortcut,
  body,
}: {
  tool: { id: ToolId; name: string; tagline: string };
  cardClass: string;
  flashActive: boolean;
  reduceMotion: boolean;
  shortcut: number | null;
  body: React.ReactNode;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const rx = useMotionValue(0);
  const ry = useMotionValue(0);
  const srx = useSpring(rx, { stiffness: 360, damping: 36 });
  const sry = useSpring(ry, { stiffness: 360, damping: 36 });
  useEffect(() => {
    if (!reduceMotion) return;
    rx.jump(0);
    ry.jump(0);
    srx.jump(0);
    sry.jump(0);
    if (ref.current) ref.current.style.transform = '';
  }, [reduceMotion, rx, ry, srx, sry]);
  return (
    <m.a
      ref={ref}
      href={`#/${tool.id}`}
      title={shortcut !== null ? `${tool.name} (shortcut: ${shortcut})` : tool.name}
      // v1 limitation: only taps on these cards record usage —
      // direct-URL and bookmark visits to a tool never count.
      onClick={() => recordToolOpen(tool.id)}
      variants={reduceMotion ? undefined : cardV}
      initial={reduceMotion ? false : undefined}
      whileHover={
        reduceMotion ? undefined : { y: -2, transition: { duration: 0.12, ease: HOME_EASE } }
      }
      whileTap={
        reduceMotion
          ? undefined
          : { scale: 0.98, transition: { duration: HOME_PRESS_DURATION, ease: HOME_EASE } }
      }
      animate={reduceMotion ? { opacity: 1 } : flashActive ? 'flash' : 'show'}
      transition={reduceMotion ? { duration: 0 } : undefined}
      onMouseMove={
        reduceMotion
          ? undefined
          : (e) => {
              const r = ref.current?.getBoundingClientRect();
              if (!r) return;
              ry.set(((e.clientX - r.left) / r.width - 0.5) * 4);
              rx.set(-((e.clientY - r.top) / r.height - 0.5) * 4);
            }
      }
      onMouseLeave={
        reduceMotion
          ? undefined
          : () => {
              rx.set(0);
              ry.set(0);
            }
      }
      transformTemplate={reduceMotion ? () => '' : undefined}
      style={
        reduceMotion
          ? { opacity: 1, transform: 'none' }
          : { rotateX: srx, rotateY: sry, transformPerspective: 900 }
      }
      className={cardClass}
    >
      {body}
    </m.a>
  );
}

export default function Home() {
  const { theme } = useTheme();
  const reduceMotion = useNavigationReducedMotion();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  // Usage-based ordering with one editorial rule: the most-opened tool
  // leads; Images always sits second unless usage promoted it to first.
  // Zero usage still has a hero — Merge, the documented default (D23) — so
  // a fresh device never shows an anchorless grid.
  const [ordered] = useState(() => {
    const enabledIds = TOOL_LIST.map((t) => t.id).filter((id) => !DISABLED_IDS.has(id));
    const topId = getMostUsedId(enabledIds);
    const top = TOOL_LIST.find((t) => t.id === topId) ?? null;
    const images = TOOL_LIST.find((t) => t.id === 'images')!;
    let tools: typeof TOOL_LIST;
    if (!top) {
      const merge = TOOL_LIST.find((t) => t.id === 'merge')!;
      tools = [merge, images, ...TOOL_LIST.filter((t) => t.id !== 'merge' && t.id !== 'images')];
    } else if (top.id === 'images') {
      tools = [top, ...TOOL_LIST.filter((t) => t.id !== top.id)];
    } else {
      tools = [top, images, ...TOOL_LIST.filter((t) => t.id !== top.id && t.id !== 'images')];
    }
    return { tools, topId: top?.id ?? null };
  });
  // Numbered shortcuts follow the visible enabled order. No modifiers,
  // never inside a form field — typing in Metadata must never teleport.
  const enabledIds: ToolId[] = ordered.tools
    .filter((t) => !DISABLED_IDS.has(t.id))
    .map((t) => t.id);
  const enabledRef = useRef<ToolId[]>(enabledIds);
  enabledRef.current = enabledIds;
  // Keyboard-open flash: the pressed card pulses so keyboard input gets
  // the same visible acknowledgement a tap does.
  const [flashId, setFlashId] = useState<ToolId | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable)
      )
        return;
      const n = Number.parseInt(e.key, 10);
      if (Number.isNaN(n) || n < 1 || n > enabledRef.current.length) return;
      const id = enabledRef.current[n - 1];
      if (!id) return;
      recordToolOpen(id);
      setFlashId(id);
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlashId(null), 120);
      window.location.hash = `#/${id}`;
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  const shortcutFor = (id: ToolId): number | null => {
    const i = enabledIds.indexOf(id);
    return i === -1 ? null : i + 1;
  };

  return (
    <div className="py-8 sm:py-12">
      {/* header — compact, white on dark, no landing chrome. No
          overflow clipping on this root: it would break sticky
          positioning of the app header above. */}
      <section className="max-w-2xl mb-8 sm:mb-10 px-0.5">
        <div>
          <h1
            className={
              'font-display text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.05] text-balance ' +
              (isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white')
            }
          >
            PDF tools that stay on your device
          </h1>
          <p
            className={
              'mt-2.5 text-[15px] leading-relaxed max-w-xl text-pretty ' +
              (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/70')
            }
          >
            Your documents never leave your device; only the app shell, update check, and cookieless
            visit counting use the network.
          </p>
        </div>
      </section>

      {/* install banner — renders only when installable, undismissed, not installed */}
      <InstallBanner />

      {/* tinted dark tool grid */}
      <m.ul
        aria-label="Tools"
        variants={container}
        initial={reduceMotion ? false : 'hidden'}
        animate="show"
        className="grid grid-cols-2 lg:grid-cols-3 auto-rows-[minmax(150px,auto)] gap-3 sm:gap-4"
      >
        {ordered.tools.map((tool) => {
          const Comp = ICONS[tool.id];
          const isHero = ordered.topId !== null && tool.id === ordered.topId;
          const disabled = DISABLED_IDS.has(tool.id);
          const shortcut = shortcutFor(tool.id);
          const cardClass =
            'group relative overflow-hidden rounded-3xl border transition-colors duration-150 flex flex-col justify-between h-full w-full min-h-[150px] p-4 sm:p-6 ' +
            (isPaper
              ? 'border-paper-300 bg-paper-50 shadow-soft'
              : isInk
                ? 'border-ink-700 bg-ink-800/50 shadow-soft'
                : 'border-white/20 bg-white/[0.12] backdrop-blur-2xl shadow-[0_8px_32px_rgba(0,0,0,0.36)]') +
            (disabled ? 'cursor-not-allowed ' : '') +
            (flashId === tool.id
              ? isPaper || isInk
                ? 'border-brass-400/60 '
                : 'border-cyan-300/60 '
              : '');
          const hoverClass = isPaper
            ? 'hover:border-brass-400/60 hover:shadow-[0_8px_40px_rgba(201,122,31,0.15)]'
            : isInk
              ? 'hover:border-brass-400/40 hover:shadow-[0_8px_40px_rgba(0,0,0,0.45)]'
              : 'hover:border-cyan-300/40 hover:shadow-[0_8px_40px_rgba(0,207,255,0.15)]';
          const fullCardClass = cardClass + ' ' + hoverClass;
          const iconHoverMotionClass = reduceMotion
            ? ''
            : ' group-hover:scale-105 group-hover:-rotate-3';
          const iconBoxClass =
            'rounded-2xl flex items-center justify-center border w-11 h-11 transition-transform duration-150 motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:group-hover:rotate-0 motion-reduce:group-hover:transform-none ' +
            (disabled
              ? isPaper
                ? 'text-ink-400 bg-paper-100 border-paper-300'
                : isInk
                  ? 'text-ink-300 bg-ink-900 border-ink-700'
                  : 'text-white/60 bg-white/[0.04] border-white/10 backdrop-blur-md'
              : isPaper
                ? 'text-ink-900 bg-ink-900/[0.04] border-paper-300' + iconHoverMotionClass
                : isInk
                  ? 'text-paper-100 bg-paper-100/[0.06] border-ink-600' + iconHoverMotionClass
                  : 'text-white bg-white/[0.08] border-white/15 backdrop-blur-md' +
                    iconHoverMotionClass);
          const badgeClass =
            'hidden sm:inline-flex rounded-md border px-1.5 py-0.5 font-mono text-[11px] ' +
            (isPaper
              ? 'border-paper-300 bg-paper-100 text-ink-500'
              : isInk
                ? 'border-ink-600 bg-ink-900 text-ink-300'
                : 'border-white/15 bg-white/[0.07] text-white/65');
          const heroBadgeClass =
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] shadow-sm ' +
            (isPaper
              ? 'bg-brass-400/[0.12] border-brass-500/30 text-ink-900'
              : isInk
                ? 'bg-brass-400/[0.12] border-brass-400/30 text-brass-300'
                : 'bg-cyan-400/15 border-cyan-300/30 text-cyan-200');
          const soonBadgeClass =
            'inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] ' +
            (isPaper
              ? 'bg-paper-100 border-paper-300 text-ink-500'
              : isInk
                ? 'bg-ink-900 border-ink-600 text-ink-300'
                : 'bg-white/10 border-white/15 text-white/75');
          const titleClass =
            'font-display font-semibold tracking-tight text-xl ' +
            (disabled
              ? isPaper
                ? 'text-ink-400'
                : isInk
                  ? 'text-ink-300'
                  : 'text-white/80'
              : isPaper
                ? 'text-ink-900'
                : isInk
                  ? 'text-paper-100'
                  : 'text-white');
          const descClass =
            'text-sm mt-1.5 leading-relaxed max-w-xs text-pretty ' +
            (isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/65');
          const cardBody = (
            <>
              <div className="relative flex items-start justify-between gap-3">
                <m.div
                  variants={reduceMotion ? undefined : iconV}
                  initial={reduceMotion ? false : undefined}
                  animate={reduceMotion ? { opacity: 1 } : undefined}
                  transition={reduceMotion ? { duration: 0 } : undefined}
                  transformTemplate={reduceMotion ? () => '' : undefined}
                  style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
                  className={iconBoxClass}
                >
                  {Comp}
                </m.div>
                <div className="flex items-center gap-1.5">
                  {shortcut !== null && !disabled ? (
                    <span aria-hidden className={badgeClass}>
                      {shortcut}
                    </span>
                  ) : null}
                  {isHero ? (
                    <span className={heroBadgeClass}>
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        aria-hidden
                      >
                        <path d="M12 2l2.9 6.26L21 9.27l-4.5 4.39L17.8 20 12 16.77 6.2 20l1.3-6.34L3 9.27l6.1-1.01L12 2z" />
                      </svg>
                      Most used
                    </span>
                  ) : disabled ? (
                    <span className={soonBadgeClass}>Soon</span>
                  ) : null}
                </div>
              </div>

              <div className="relative mt-auto pt-8">
                <h2 className={titleClass}>{tool.name}</h2>
                <p id={`tool-desc-${tool.id}`} className={descClass}>
                  {DESCRIPTIONS[tool.id] ?? tool.tagline}
                </p>
              </div>
            </>
          );
          if (disabled) {
            // Reserved tool: deliberately NOT focusable (no tab stop to a
            // dead end). AT users still hear the name + "not available yet"
            // description via the virtual cursor; Tab skips straight past.
            return (
              <li key={tool.id} className={isHero ? 'col-span-2' : ''}>
                <m.div
                  variants={reduceMotion ? undefined : cardV}
                  initial={reduceMotion ? false : undefined}
                  animate={reduceMotion ? { opacity: 1 } : undefined}
                  transition={reduceMotion ? { duration: 0 } : undefined}
                  transformTemplate={reduceMotion ? () => '' : undefined}
                  style={reduceMotion ? { opacity: 1, transform: 'none' } : undefined}
                  aria-disabled="true"
                  aria-describedby={`tool-desc-${tool.id}`}
                  title="Reserved for a future update"
                  className={cardClass}
                >
                  {cardBody}
                </m.div>
              </li>
            );
          }
          return (
            <li key={tool.id} className={isHero ? 'col-span-2' : ''}>
              <ToolCard
                tool={tool}
                cardClass={fullCardClass}
                flashActive={flashId === tool.id}
                reduceMotion={reduceMotion}
                shortcut={shortcut}
                body={cardBody}
              />
            </li>
          );
        })}
      </m.ul>
    </div>
  );
}
