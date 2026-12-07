import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'framer-motion';
import { studioShare } from '../services/folio';
import { useTheme } from '../theme';
import { sanitizeFileName } from './downloadNaming';

export const FOCUS_RING =
  'folio-focus-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 focus-visible:ring-offset-1 focus-visible:ring-offset-black';

export const FIELD_INPUT =
  'folio-field w-full rounded-xl border border-white/15 bg-black/25 px-3.5 py-2 min-h-[44px] text-sm text-white outline-none transition-colors placeholder:text-white/60 hover:border-white/25 focus:border-cyan-300/60 ' +
  FOCUS_RING;

export function IntakeAlert({
  message,
  className = 'mb-4',
}: {
  message: string;
  className?: string;
}) {
  const { theme } = useTheme();
  const tone =
    theme === 'og-paper'
      ? 'border-red-600/30 bg-red-600/[0.06] text-red-700'
      : theme === 'og-ink'
        ? 'border-red-500/35 bg-red-600/10 text-red-300'
        : 'border-red-400/30 bg-red-500/10 text-red-200';
  return (
    <p role="alert" className={`${className} rounded-xl border px-4 py-3 text-sm ${tone}`}>
      {message}
    </p>
  );
}

/**
 * Portaled preview dialog shared by PageGrid, SplitTool, and RearrangeTool.
 * Portals to `document.body` so ancestor transforms/filters never capture
 * `position: fixed`, focuses the Close button on open, traps Tab/Shift+Tab
 * inside the dialog, closes on Escape or backdrop click, restores focus, and
 * locks body scroll while open (saved + restored, never forced to "").
 * Click-through protection is native: the panel stops propagation so only a
 * true backdrop click closes. Reveal is scrim fade (~180ms) + panel
 * rise/fade (~200ms, opacity/y/scale only); close itself stays instant —
 * no animation ever delays the action (callers unmount the portal directly,
 * so no exit transition runs). Transform motion is disabled automatically
 * for reduced-motion users by the app `MotionConfig` (`reducedMotion="user"`),
 * leaving the opacity crossfade intact.
 */
export function PreviewDialog({
  title,
  ariaLabel,
  onClose,
  children,
}: {
  title: React.ReactNode;
  ariaLabel: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // Scroll lock: the scrim covers the viewport, so freeze the page behind
    // it (plain overflow switch, not motion) and restore exactly on close.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      } else if (event.key === 'Tab' && dialog) {
        const controls = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (!controls.length) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === dialog)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  const backdropClass =
    theme === 'og-paper' ? 'bg-ink-950/45 backdrop-blur-sm' : 'bg-black/75 backdrop-blur-sm';
  const panelClass =
    theme === 'og-paper'
      ? 'border-paper-300 bg-paper-50 shadow-soft'
      : theme === 'og-ink'
        ? 'border-ink-700 bg-ink-900 shadow-soft'
        : 'border-white/15 bg-[#0a0f18]/95 shadow-[0_24px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl';
  const headerTextClass =
    theme === 'og-paper' ? 'text-ink-900' : theme === 'og-ink' ? 'text-paper-100' : 'text-white/90';
  const closeClass =
    theme === 'og-paper'
      ? 'border-paper-300 bg-paper-100 text-ink-700 hover:border-brass-400/40 hover:bg-paper-200'
      : theme === 'og-ink'
        ? 'border-ink-700 bg-ink-800 text-paper-100 hover:border-brass-400/40 hover:bg-ink-700'
        : 'border-white/15 bg-white/10 text-white/85 hover:border-cyan-300/40 hover:bg-white/20';

  return createPortal(
    <m.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 ${backdropClass}`}
      onClick={onClose}
    >
      <m.div
        ref={dialogRef}
        initial={{ opacity: 0, scale: 0.98, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className={`flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border p-3 outline-none sm:p-4 ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={ariaLabel}
      >
        <div className={`mb-2 flex shrink-0 items-center justify-between gap-3 ${headerTextClass}`}>
          <span className="min-w-0 font-display text-lg">{title}</span>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border px-4 py-1 text-sm transition-[scale,background-color] duration-100 motion-safe:active:scale-[0.97] motion-reduce:transition-none ${closeClass} ${FOCUS_RING}`}
          >
            Close
          </button>
        </div>
        {children}
      </m.div>
    </m.div>,
    document.body,
  );
}

export function Button({
  children,
  onClick,
  disabled,
  variant = 'primary',
  className = '',
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'ghost' | 'danger';
  className?: string;
  type?: 'button' | 'submit';
}) {
  const { theme } = useTheme();
  const base =
    theme === 'dark-glass'
      ? `inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none ${FOCUS_RING}`
      : `inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none ${FOCUS_RING}`;

  const stylesByTheme =
    theme === 'og-paper'
      ? {
          primary:
            'bg-ink-900 text-paper-50 hover:bg-ink-800 shadow-sm hover:shadow-md active:shadow-sm',
          ghost:
            'border border-paper-300 text-ink-700 hover:bg-paper-200 hover:border-brass-400/30',
          danger: 'border border-red-600/30 text-red-700 hover:bg-red-50',
        }
      : theme === 'og-ink'
        ? {
            primary:
              'bg-paper-50 text-ink-900 hover:bg-paper-200 shadow-sm hover:shadow-md active:shadow-sm',
            ghost:
              'border border-ink-700 text-paper-100 hover:bg-ink-800 hover:border-brass-400/30',
            danger: 'border border-red-500/40 text-red-300 hover:bg-red-950/30',
          }
        : {
            primary:
              'bg-cyan-300 text-ink-950 hover:bg-cyan-200 shadow-sm hover:shadow-md active:shadow-sm',
            ghost:
              'border border-white/15 font-medium text-white/80 hover:bg-white/10 hover:border-cyan-300/40',
            danger: 'border border-red-500/40 font-medium text-red-300 hover:bg-red-500/10',
          };

  return (
    <m.button
      type={type}
      onClick={onClick}
      disabled={disabled}
      whileHover={disabled ? undefined : { y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.97, y: 0 }}
      // Fast tween press (~100ms): the tap lands on pointer-down with no
      // spring overshoot, so the action itself is never delayed by motion.
      transition={{ type: 'tween', duration: 0.1, ease: 'easeOut' }}
      className={`${base} ${stylesByTheme[variant]} ${className}`}
    >
      {children}
    </m.button>
  );
}

export function DropZone({
  accept,
  multiple,
  onFiles,
  title = 'Drop your PDF here',
  hint = 'or pick a file. It stays on this device.',
  cta = 'Select file',
}: {
  accept?: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  title?: string;
  hint?: string;
  cta?: string;
}) {
  const { theme } = useTheme();
  const [over, setOver] = useState(false);

  const isOg = theme !== 'dark-glass';
  const isPaper = theme === 'og-paper';

  const containerClass = isOg
    ? `focus-within:border-brass-400/70 ${
        over
          ? 'border-brass-400 bg-brass-400/[0.08] shadow-[0_0_0_5px_color-mix(in_srgb,var(--color-brass-400)_16%,transparent)] scale-[1.005]'
          : isPaper
            ? 'border-brass-500/35 bg-paper-50/70 hover:bg-paper-50 hover:border-brass-400/60'
            : 'border-brass-400/25 bg-ink-800/40 hover:bg-ink-800/60 hover:border-brass-400/60'
      }`
    : `focus-within:border-cyan-300/70 ${
        over
          ? 'border-cyan-300/70 bg-cyan-400/[0.08] shadow-[0_0_0_5px_rgba(34,211,238,0.15)] scale-[1.005]'
          : 'border-white/20 bg-white/[0.04] backdrop-blur-xl hover:bg-white/[0.07] hover:border-cyan-300/40'
      }`;

  const iconBoxClass = isOg
    ? over
      ? 'bg-brass-400 text-ink-950 ring-brass-400/40'
      : isPaper
        ? 'bg-ink-900 text-paper-50 ring-black/5'
        : 'bg-paper-100 text-ink-900 ring-white/10'
    : over
      ? 'bg-cyan-300 text-ink-950 ring-cyan-300/40'
      : 'bg-white text-ink-950 ring-white/20';

  const titleClass = isPaper
    ? 'text-ink-900'
    : theme === 'og-ink'
      ? 'text-paper-100'
      : 'text-white';
  const hintClass = isPaper
    ? 'text-ink-500'
    : theme === 'og-ink'
      ? 'text-ink-300'
      : 'text-white/60';
  const releaseClass = isPaper
    ? 'text-brass-600'
    : theme === 'og-ink'
      ? 'text-brass-300'
      : 'text-cyan-200';
  const ctaClass = isPaper
    ? 'bg-ink-900 text-paper-50 font-medium'
    : theme === 'og-ink'
      ? 'bg-paper-50 text-ink-900 font-medium'
      : 'bg-cyan-300 text-ink-950 font-semibold';
  const pillClass = isPaper
    ? 'text-ink-500 border-brass-500/20 bg-brass-400/[0.07]'
    : theme === 'og-ink'
      ? 'text-ink-300 border-brass-400/20 bg-brass-400/[0.09]'
      : 'text-white/60 border-cyan-300/25 bg-cyan-400/[0.08]';

  return (
    <m.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(files);
      }}
      className={`group relative w-full overflow-hidden rounded-2xl border-2 border-dashed p-8 sm:p-14 flex flex-col items-center justify-center gap-4 text-center transition-colors ${containerClass}`}
    >
      {/* sheen sweep on hover — transform/opacity only, shortened so the
          decoration never outlasts the gesture; hidden entirely under
          reduced motion (MotionConfig covers framer motion, not this CSS). */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 -translate-x-[140%] -skew-x-12 bg-gradient-to-r from-transparent via-white/10 to-transparent opacity-0 transition-all duration-500 ease-out group-hover:translate-x-[140%] group-hover:opacity-100 motion-reduce:hidden"
      />
      {/* subtle grid */}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 ${isPaper ? 'opacity-[0.05]' : 'opacity-[0.07]'}`}
        style={{
          backgroundImage: isOg
            ? 'radial-gradient(circle at 1px 1px, var(--color-brass-500) 1px, transparent 0)'
            : 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.6) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      />

      <m.div
        animate={over ? { y: -3, scale: 1.06 } : { y: 0, scale: 1 }}
        transition={{ duration: 0.15, ease: 'easeOut' }}
        className={`relative w-14 h-14 rounded-2xl flex items-center justify-center shadow-sm ring-1 transition-colors ${iconBoxClass}`}
      >
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" x2="12" y1="3" y2="15" />
        </svg>
      </m.div>

      <div className="relative">
        <p className={`font-display text-lg font-semibold ${titleClass}`}>{title}</p>
        <p className={`text-sm mt-1 ${hintClass}`}>{hint}</p>
        <AnimatePresence>
          {over && (
            <m.p
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`text-xs font-semibold mt-1.5 tracking-wide uppercase ${releaseClass}`}
            >
              release to add
            </m.p>
          )}
        </AnimatePresence>
      </div>

      {/* CTA visual only (aria-hidden): the file input overlay below is the
          single labelled control — one tab-stop, identical mouse behavior. */}
      <span
        aria-hidden
        className={`relative inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm shadow-sm ${ctaClass}`}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        </svg>
        {cta}
      </span>

      <span
        className={`relative inline-flex items-center gap-1.5 text-[11px] rounded-full border px-3 py-1 ${pillClass}`}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        PDF only · processed locally · stays on this device
      </span>

      <input
        type="file"
        accept={accept}
        multiple={multiple}
        aria-label={cta}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
    </m.div>
  );
}

export function FileChip({
  name,
  size,
  onRemove,
}: {
  name: string;
  size: number;
  onRemove: () => void;
}) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const cardClass = isPaper
    ? 'border-paper-300/70 bg-paper-50'
    : isInk
      ? 'border-ink-700 bg-ink-800/60'
      : 'border-white/10 bg-white/[0.05] backdrop-blur-xl';
  const iconClass = isPaper
    ? 'bg-brass-400/15 text-brass-600'
    : isInk
      ? 'bg-brass-400/15 text-brass-300'
      : 'bg-cyan-400/15 text-cyan-200';
  const nameClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const sizeClass = isPaper ? 'text-ink-400' : isInk ? 'text-ink-300' : 'text-white/60';
  const removeClass = isPaper
    ? 'text-ink-400 hover:text-red-700 hover:bg-red-50'
    : isInk
      ? 'text-ink-300 hover:text-red-300 hover:bg-red-950/40'
      : 'text-white/60 hover:text-red-300 hover:bg-red-500/10 focus-visible:ring-offset-transparent';

  return (
    <m.div
      layout
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={`flex items-center gap-3 rounded-xl border px-4 py-3 shadow-sm ${cardClass}`}
    >
      <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${iconClass}`}>
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
      </span>
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium truncate ${nameClass}`}>{name}</p>
        <p className={`text-xs ${sizeClass}`}>{formatBytes(size)}</p>
      </div>
      <m.button
        onClick={onRemove}
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.92 }}
        transition={{ type: 'tween', duration: 0.1, ease: 'easeOut' }}
        className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center transition-colors ${FOCUS_RING} ${removeClass}`}
        aria-label={`Remove ${name}`}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </m.button>
    </m.div>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { theme } = useTheme();
  const trackClass =
    theme === 'og-paper'
      ? 'border-paper-200'
      : theme === 'og-ink'
        ? 'border-ink-700'
        : 'border-white/10';
  const arcClass = theme === 'dark-glass' ? 'border-t-cyan-300' : 'border-t-brass-500';
  const labelClass =
    theme === 'og-paper' ? 'text-ink-400' : theme === 'og-ink' ? 'text-ink-300' : 'text-white/60';

  // role="status" announces the loading text on mount (implicit
  // aria-live="polite"). No aria-busy: it would stay true forever and
  // suppress the very announcement this region exists for. The unlabeled
  // case keeps an sr-only name so the region is never an empty status.
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-4 py-10">
      <span aria-hidden className="relative w-10 h-10">
        <span className={`absolute inset-0 rounded-full border-[3px] ${trackClass}`} />
        <m.span
          animate={{ rotate: 360 }}
          transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
          className={`absolute inset-0 rounded-full border-[3px] border-transparent ${arcClass}`}
        />
      </span>
      {label ? (
        <p className={`text-sm ${labelClass}`}>{label}</p>
      ) : (
        <span className="sr-only">Loading</span>
      )}
    </div>
  );
}

export function ToolHeading({
  icon,
  name,
  desc,
}: {
  icon: React.ReactNode;
  name: string;
  desc: string;
}) {
  const { theme } = useTheme();
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const backClass = isPaper
    ? 'text-ink-500 hover:text-brass-600'
    : isInk
      ? 'text-ink-300 hover:text-brass-300'
      : 'text-white/65 hover:text-cyan-200';
  const backCircleClass = isPaper
    ? 'border-paper-200 bg-paper-50 group-hover:border-brass-400/40'
    : isInk
      ? 'border-ink-700 bg-ink-800 group-hover:border-brass-400/40'
      : 'border-white/15 bg-white/[0.06] group-hover:border-cyan-300/40';
  const iconBoxClass = isPaper
    ? 'bg-ink-900 text-paper-50 shadow-sm ring-black/5'
    : isInk
      ? 'bg-paper-50 text-ink-900 shadow-sm ring-white/10'
      : 'bg-white text-ink-950 shadow-md ring-white/20';
  const titleClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const descClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';

  return (
    <m.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="mb-8"
    >
      {/* single back-link (header no longer duplicates it) */}
      <a
        href="#/"
        className={`inline-flex min-h-[44px] items-center gap-1.5 text-sm transition-colors mb-3 group ${backClass}`}
      >
        <span
          className={`w-6 h-6 rounded-full border flex items-center justify-center group-hover:-translate-x-0.5 transition-[transform,border-color] ${backCircleClass}`}
        >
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
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </span>
        All tools
      </a>
      <div className="flex items-start gap-4">
        <m.div
          initial={{ scale: 0.9, rotate: -4 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ring-1 ${iconBoxClass}`}
        >
          {icon}
        </m.div>
        <div className="min-w-0">
          <h1
            className={`font-display text-2xl sm:text-3xl font-semibold tracking-tight ${titleClass}`}
          >
            {name}
          </h1>
          <p className={`text-sm mt-1 leading-relaxed max-w-xl ${descClass}`}>{desc}</p>
        </div>
      </div>
    </m.div>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { theme } = useTheme();
  const surfaceClass =
    theme === 'og-paper'
      ? 'border-paper-300/70 bg-paper-50/80 backdrop-blur shadow-soft'
      : theme === 'og-ink'
        ? 'border-ink-700 bg-ink-800/60 backdrop-blur shadow-soft'
        : 'border-white/10 bg-white/[0.05] backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.36)]';
  return (
    <m.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={`rounded-2xl border p-4 sm:p-6 ${surfaceClass} ${className}`}
    >
      {children}
    </m.div>
  );
}

/* Determinate progress bar (compress) + staged status line (fast ops) */
export function Progress({ value, label }: { value: number; label?: string }) {
  const { theme } = useTheme();
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const labelClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const pctClass = isPaper ? 'text-brass-600' : isInk ? 'text-brass-300' : 'text-cyan-200';
  const trackClass = isPaper ? 'bg-paper-200' : isInk ? 'bg-ink-700' : 'bg-white/10';
  const fillClass =
    theme === 'dark-glass'
      ? 'bg-gradient-to-r from-cyan-400 to-cyan-300'
      : 'bg-gradient-to-r from-brass-500 to-brass-300';

  return (
    <div className="mt-4" role="status" aria-live="polite">
      <div className="flex items-center justify-between mb-1.5">
        <span className={`text-xs font-medium ${labelClass}`}>{label ?? 'Working…'}</span>
        <span className={`text-xs font-mono tabular-nums ${pctClass}`}>{pct}%</span>
      </div>
      <div className={`h-1.5 rounded-full overflow-hidden ${trackClass}`}>
        {/* scaleX keeps the animation compositor-only (#21). The fill is the
            ONLY gradient layer, so determinate progress reads honestly. */}
        <m.div
          className={`h-full w-full rounded-full origin-left ${fillClass}`}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: pct / 100 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          style={{ transformOrigin: 'left' }}
        />
      </div>
    </div>
  );
}

/* Result metadata: subtle user-facing completion lines (counts, size, duration).
   Never shows job ids, timestamps, or event counts — those stay in Testbench. */
export function ResultMeta({ lines }: { lines: Array<string | null | undefined | false> }) {
  const { theme } = useTheme();
  const shown = lines.filter((line): line is string => typeof line === 'string' && line.length > 0);
  if (shown.length === 0) return null;
  const textClass =
    theme === 'og-paper' ? 'text-ink-400' : theme === 'og-ink' ? 'text-ink-300' : 'text-white/60';
  return <p className={`mt-3 text-xs tabular-nums ${textClass}`}>{shown.join(' · ')}</p>;
}

/* Structured error block: friendly primary message + secondary engine detail.
   Never dumps raw JSON. Cancellation is rendered by callers, not here. */
/**
 * Detects a stale code-split chunk: the open page belongs to an older
 * deployment whose hashed chunks no longer exist on hosting (typically
 * right after a release, when a new service worker has cleaned old
 * precaches). Retrying the operation can never succeed — only a reload
 * to the current shell helps. Keep in sync with the lazy-route
 * recovery copy in `StudioApp.tsx` (`RouteErrorBoundary`).
 */
const STALE_CHUNK_RE =
  /Failed to fetch dynamically imported module|Loading chunk [\w-]+ failed|ChunkLoadError|Importing a module script failed|error loading dynamically imported module/i;

export function isStaleChunkError(error: unknown): boolean {
  if (error === null || error === undefined) return false;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : '';
  return STALE_CHUNK_RE.test(message);
}

/**
 * Secondary engine detail is diagnostic, never layout: cap long values
 * (filenames, engine messages, raw chunk URLs) so one runaway string can't
 * blow the card. The full value stays available via `title`. Primary
 * messages and codes are never truncated.
 */
const MAX_ERROR_SECONDARY_LENGTH = 240;

function truncateErrorSecondary(value: string): string {
  if (value.length <= MAX_ERROR_SECONDARY_LENGTH) return value;
  return `${value.slice(0, MAX_ERROR_SECONDARY_LENGTH - 1)}…`;
}

export function ErrorBlock({
  error,
  fallback = 'Something went wrong. Please try again.',
}: {
  error: unknown;
  fallback?: string;
}) {
  const { theme } = useTheme();
  if (error === null || error === undefined) return null;

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';

  const boxClass = isPaper
    ? 'border-red-600/30 bg-red-600/[0.06]'
    : isInk
      ? 'border-red-500/35 bg-red-600/[0.08]'
      : 'border-red-400/30 bg-red-500/10';
  const staleHeadingClass = isPaper ? 'text-ink-900' : isInk ? 'text-paper-100' : 'text-white';
  const secondaryClass = isPaper ? 'text-ink-500' : isInk ? 'text-ink-300' : 'text-white/60';
  const codeClass = isPaper ? 'text-ink-400' : isInk ? 'text-ink-300/80' : 'text-white/60';
  const primaryErrorClass = isPaper ? 'text-red-700' : isInk ? 'text-red-300' : 'text-red-200';
  const reloadBtnClass = isPaper
    ? 'bg-ink-900 text-paper-50 hover:bg-ink-800'
    : isInk
      ? 'bg-paper-50 text-ink-900 hover:bg-paper-200'
      : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200';

  if (isStaleChunkError(error)) {
    const raw = error instanceof Error ? error.message : fallback;
    const shownRaw = truncateErrorSecondary(raw);
    return (
      <div className={`mt-5 rounded-xl border px-4 py-3.5 ${boxClass}`} role="alert">
        <p className={`text-sm font-medium ${staleHeadingClass}`}>
          A new version of Folio was released while this page was open.
        </p>
        <p className={`mt-1 text-sm ${secondaryClass}`}>
          Reload to continue with the latest version, then try again.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={`mt-2 min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${reloadBtnClass} ${FOCUS_RING}`}
        >
          Reload app
        </button>
        <p
          className={`mt-2 font-mono text-[11px] break-words ${codeClass}`}
          title={shownRaw === raw ? undefined : raw}
        >
          {shownRaw}
        </p>
      </div>
    );
  }
  const code = (error as { code?: string }).code;
  const details = (error as { details?: string }).details;
  const engineMessage = (error as { engineMessage?: string }).engineMessage;
  const message = error instanceof Error ? error.message : fallback;
  const secondary = [engineMessage, details].filter(
    (part): part is string => typeof part === 'string' && part.length > 0,
  );
  // Avoid repeating the primary message in the secondary line.
  const deduped = secondary.filter((part) => part !== message);
  const shownSecondary = deduped.map(truncateErrorSecondary).join(' — ');
  const fullSecondary = deduped.join(' — ');
  return (
    <div className={`mt-5 rounded-xl border px-4 py-3.5 ${boxClass}`} role="alert">
      <p className={`text-sm font-medium ${primaryErrorClass}`}>{message}</p>
      {deduped.length > 0 && (
        <p
          className={`mt-1 text-xs break-words ${secondaryClass}`}
          title={shownSecondary === fullSecondary ? undefined : fullSecondary}
        >
          {shownSecondary}
        </p>
      )}
      {code !== undefined && code !== 'CANCELLED' && (
        <p className={`mt-1 font-mono text-[11px] ${codeClass}`}>{code}</p>
      )}
    </div>
  );
}

/* Staged indicator for single-step ops (merge/split/rotate) */
export function StageLine({ stage }: { stage: string }) {
  const { theme } = useTheme();
  const dotClass = theme === 'dark-glass' ? 'bg-cyan-300' : 'bg-brass-400';
  const textClass =
    theme === 'og-paper' ? 'text-ink-500' : theme === 'og-ink' ? 'text-ink-300' : 'text-white/60';
  return (
    <div className="mt-4 flex items-center gap-2.5" role="status" aria-live="polite">
      <m.span
        animate={{ opacity: [0.35, 1, 0.35] }}
        transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
        className={`w-2 h-2 rounded-full ${dotClass}`}
      />
      <span className={`text-sm ${textClass}`}>{stage}</span>
    </div>
  );
}

/* Result banner: ALWAYS shows a real tappable "Save to device" anchor (works
   even where programmatic saves are blocked) + an optional Share button. */
export function DoneBanner({
  name,
  blob,
  shareable = false,
  url: externalUrl,
}: {
  name: string;
  blob?: Blob;
  shareable?: boolean;
  /**
   * Caller-owned object URL (e.g. `DownloadCard`'s): when provided the
   * banner reuses it instead of minting a second URL for the same blob —
   * one URL per completion, revoked once by its owner.
   */
  url?: string;
}) {
  const { theme } = useTheme();
  const [internalUrl, setInternalUrl] = useState<string | undefined>(undefined);
  const [shared, setShared] = useState(false);

  // (re)create the object URL per blob; revoke on replace and unmount.
  // Skipped entirely when the caller shares its URL (single-URL path).
  useEffect(() => {
    if (externalUrl !== undefined || !blob) {
      if (!blob) setInternalUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(blob);
    setInternalUrl(next);
    return () => {
      URL.revokeObjectURL(next);
    };
  }, [blob, externalUrl]);
  const url = externalUrl ?? internalUrl;
  // Last-mile filename defense: callers pass display names that may carry
  // illegal characters — the `download` attribute and the share sheet always
  // get the sanitized form (`sanitizeFileName` is idempotent, so already-clean
  // names pass through byte-identical).
  const safeName = sanitizeFileName(name);

  const isPaper = theme === 'og-paper';
  const isInk = theme === 'og-ink';
  const isOg = isPaper || isInk;

  const boxClass = isOg
    ? 'border-forest-500/30 bg-forest-500/[0.08]'
    : 'border-cyan-300/25 bg-cyan-400/[0.08]';
  const iconClass = isPaper
    ? 'bg-forest-500/15 text-forest-600'
    : isInk
      ? 'bg-forest-500/15 text-forest-300'
      : 'bg-cyan-400/15 text-cyan-200';
  const titleClass = isPaper ? 'text-forest-600' : isInk ? 'text-forest-300' : 'text-white';
  const descClass = isPaper ? 'text-forest-600/80' : isInk ? 'text-forest-300/80' : 'text-white/60';
  const saveClass = isOg
    ? 'bg-forest-600 hover:bg-forest-500 text-white'
    : 'bg-cyan-300 text-ink-950 hover:bg-cyan-200';
  const shareClass = isPaper
    ? 'border-forest-500/40 text-forest-600 hover:bg-forest-500/[0.08]'
    : isInk
      ? 'border-forest-500/40 text-forest-300 hover:bg-forest-500/[0.08]'
      : 'border-white/20 text-white/80 hover:bg-white/10';

  return (
    <m.div
      role="status"
      initial={{ opacity: 0, y: 6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      // Quick tween (not a spring): the completion lands crisply right after
      // the click that caused it — the download action itself is never gated
      // on motion, and no verified-save is claimed (see copy below).
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={`mt-5 rounded-xl border px-4 py-3.5 ${boxClass}`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${iconClass}`}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-semibold ${titleClass}`}>{safeName}</p>
          <p className={`text-xs mt-0.5 break-all ${descClass}`}>
            Download started — check your downloads shelf. Tap “Save to device” again if it didn’t
            come through.
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-11">
        {url && (
          <a
            href={url}
            download={safeName}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors min-h-[44px] ${saveClass} ${FOCUS_RING}`}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" x2="12" y1="15" y2="3" />
            </svg>
            Save to device
          </a>
        )}
        {shareable && blob && (
          <button
            type="button"
            onClick={async () => {
              const r = await studioShare(blob, safeName);
              if (r === 'shared') setShared(true);
            }}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors min-h-[44px] ${shareClass} ${FOCUS_RING}`}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" x2="15.42" y1="13.51" y2="17.49" />
              <line x1="15.41" x2="8.59" y1="6.51" y2="10.49" />
            </svg>
            {shared ? 'Shared ✓' : 'Share…'}
          </button>
        )}
      </div>
    </m.div>
  );
}

/* ContinueCard motion tokens (G-UX-RESEARCH, exact — additive only; no
   existing style, token, or component above is touched).
   - Step transitions: keyed motion.div under AnimatePresence mode="wait",
     initial {opacity: 0, x: 16} → animate {1, 0} → exit {0, -16},
     duration 0.26, ease [0.22, 1, 0.36, 1].
   - Picker rows: tweened (duration 0.22, capped stagger 0.16s) — never
     springs. Springs live only on Button hover/tap (see `Button` above).
   - Progress `scaleX` is untouched (stays compositor-only).
   - `useReducedMotion` → duration 0.01 crossfade (opacity only), no
     stagger, static labels (busy/status text is never animated). */
export const CONTINUE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const CONTINUE_STEP_DURATION = 0.26;
export const CONTINUE_STEP_X = 16;
export const CONTINUE_ROW_DURATION = 0.22;
export const CONTINUE_STAGGER_STEP = 0.04;
export const CONTINUE_STAGGER_CAP = 0.16;
export const CONTINUE_REDUCED_DURATION = 0.01;

/** Picker-row stagger delay, capped so long part lists never cascade. */
export function continueStaggerDelay(index: number): number {
  return Math.min(index * CONTINUE_STAGGER_STEP, CONTINUE_STAGGER_CAP);
}
