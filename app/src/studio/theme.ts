import { useSyncExternalStore } from 'react';

/**
 * Folio theme contract (Wave 0 freeze — D66).
 *
 * Three themes, one codebase, zero duplicated tool trees:
 * - `dark-glass` — current v1.12.14 obsidian + cyan (default).
 * - `og-paper` — exact `729994b` warm paper / ink / brass / forest light theme.
 * - `og-ink` — exact `729994b` dark editorial ink / brass / forest theme.
 *
 * OG hex values below are verbatim from `729994b:app/src/studio/studio-theme.css`.
 * Dark-glass values are the current v1.12.14 identity (`#000000` chrome,
 * cyan `#22d3ee` / `#67e8f9` accents).
 */

export type ThemeId = 'dark-glass' | 'og-paper' | 'og-ink';

export const THEME_STORAGE_KEY = 'folio.theme';

export const DEFAULT_THEME: ThemeId = 'dark-glass';

/**
 * Signature motion duration (ms): one traveling accent + coordinated pick
 * highlight settle in ~300ms (within the 280–320ms material-reveal band).
 * Kept as a constant so the CSS contract test and both pickers stay in sync.
 */
export const THEME_MOTION_DURATION_MS = 300;

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  description: string;
  isDark: boolean;
  themeColor: string;
  /** Three live preview swatches: [surface, ink/text, accent]. */
  swatches: [string, string, string];
}

export const THEMES: readonly ThemeId[] = ['dark-glass', 'og-paper', 'og-ink'] as const;

export const THEME_META: Record<ThemeId, ThemeMeta> = {
  'dark-glass': {
    id: 'dark-glass',
    label: 'Dark Glass',
    description: 'Obsidian & cyan',
    isDark: true,
    themeColor: '#000000',
    swatches: ['#000000', '#ffffff', '#22d3ee'],
  },
  'og-paper': {
    id: 'og-paper',
    label: 'OG Paper',
    description: 'Classic warm paper & brass',
    isDark: false,
    // OG light mobile-chrome color from 729994b StudioApp (dark ? '#17130e' : '#faf7f2').
    themeColor: '#faf7f2',
    // Verbatim 729994b tokens: paper-100 body, ink-900 text, brass-400 accent.
    swatches: ['#f7f3eb', '#1e1913', '#d9902d'],
  },
  'og-ink': {
    id: 'og-ink',
    label: 'OG Ink',
    description: 'Classic editorial dark ink & brass',
    isDark: true,
    // Verbatim 729994b ink-950.
    themeColor: '#17130e',
    // Verbatim 729994b tokens: ink-950 body, paper-50 text, brass-300 accent.
    swatches: ['#17130e', '#fdfbf7', '#eec176'],
  },
};

/** Pure: coerce unknown storage/DOM input into a valid ThemeId. */
export function parseThemeId(raw: unknown): ThemeId {
  if (raw === 'dark-glass' || raw === 'og-paper' || raw === 'og-ink') return raw;
  return DEFAULT_THEME;
}

/** Read the persisted theme; safe on server / private-mode (never throws). */
export function readStoredTheme(): ThemeId {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_THEME;
    return parseThemeId(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

function currentDocumentTheme(): ThemeId | null {
  try {
    if (typeof document === 'undefined') return null;
    const raw = document.documentElement.dataset.theme;
    // No boot-painted value (e.g. theme-init.js absent) falls through to storage.
    if (raw !== 'dark-glass' && raw !== 'og-paper' && raw !== 'og-ink') return null;
    return raw;
  } catch {
    return null;
  }
}

// Module-level current value so every hook subscriber shares one truth.
// Initialized from the live DOM (painted by theme-init.js pre-paint) first,
// then storage, then the default — never blank.
let current: ThemeId = currentDocumentTheme() ?? readStoredTheme() ?? DEFAULT_THEME;

// Backdrop motion arming: set only by an explicit in-scope local pick that
// changes the theme; cleared by every static theme-changing path (direct
// apply, tool-route pick, cross-tab) so a completed fade never replays.
let backdropMotionSeq = 0;
let pendingBackdropMotion: { theme: ThemeId; seq: number; inScopeAtPick: boolean } | null = null;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // One broken subscriber must never break the theme store.
    }
  }
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    // Staleness guard: a queued event may carry an older write that a newer
    // tab has already superseded — trust live storage, not the event payload.
    let latest: string | null = null;
    try {
      latest = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      latest = null;
    }
    if (latest !== null && event.newValue !== latest) return;
    const next = parseThemeId(event.newValue ?? latest);
    if (next !== current) {
      // DOM-only, zero localStorage writes (staleness guard above stays).
      // Cross-tab changes are always static: disarm any pending local motion.
      pendingBackdropMotion = null;
      current = next;
      applyThemeToDom(next);
      emit();
    }
  };
  const onCustom = (event: Event) => {
    const next = parseThemeId((event as CustomEvent<unknown>).detail);
    if (next !== current) {
      current = next;
      emit();
    }
  };
  try {
    window.addEventListener('storage', onStorage);
    window.addEventListener('folio-theme-change', onCustom as EventListener);
  } catch {
    // Non-browser test env — subscription is a no-op.
  }
  return () => {
    listeners.delete(callback);
    try {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('folio-theme-change', onCustom as EventListener);
    } catch {
      // Ignore teardown failures.
    }
  };
}

function getSnapshot(): ThemeId {
  return current;
}

/**
 * Pure DOM synchronization: `data-theme` + `.dark` class + theme-color meta.
 * ZERO `localStorage` writes — safe for reactive render effects and cross-tab
 * application paths that must never persist (persistence is `setTheme`'s job).
 */
export function applyThemeToDom(theme: ThemeId): void {
  const next = parseThemeId(theme);
  try {
    const root = document.documentElement;
    root.dataset.theme = next;
    const meta = THEME_META[next];
    if (meta.isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', meta.themeColor);
  } catch {
    // Document unavailable (tests) — store state still updates via the caller.
  }
}

/**
 * Apply a theme: DOM sync + persistence + subscriber notification.
 * Instant by design — the base color, text/chrome, and persistence commit
 * synchronously so readable contrast is never caught mid-fade (no old opaque
 * background under new text). The only motion is decorative: one traveling
 * `data-theme-sweep` accent beneath live UI plus the coordinated pick
 * highlight in the header/About pickers (transform/opacity only, ~300ms).
 * Never throws.
 */
export function applyTheme(theme: ThemeId): void {
  // Direct/programmatic path is always static: disarm any pending motion so a
  // completed fade (or an earlier test's arming) can never replay.
  pendingBackdropMotion = null;
  commitTheme(parseThemeId(theme));
}

/** Shared commit: DOM sync + persistence + subscriber notification. */
function commitTheme(next: ThemeId): void {
  current = next;
  applyThemeToDom(next);
  try {
    // Write-back guard: a cross-tab storage update already persisted this value,
    // so re-writing it would ping every other tab with a redundant storage event.
    if (localStorage.getItem(THEME_STORAGE_KEY) !== next) {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    }
  } catch {
    // Private mode may block storage — the DOM above is what matters.
  }
  try {
    window.dispatchEvent(new CustomEvent('folio-theme-change', { detail: next }));
  } catch {
    // Event dispatch is best-effort; subscribers already updated via emit.
  }
  emit();
}

export function setTheme(theme: ThemeId): void {
  applyTheme(theme);
}

export function getTheme(): ThemeId {
  return getSnapshot();
}

/**
 * Explicit local theme pick (header gear + About Appearance).
 *
 * Instant store commit on every route — no `document.startViewTransition`
 * root capture. The root snapshot API was dropped after headless-Chromium
 * evidence showed the document-scoped `::view-transition` overlay intercepting
 * real pointer input (elementFromPoint returned `HTML`, zero clicks reached
 * the picked button, and the outside-pointerdown handler closed Settings and
 * dropped the pick) even with `pointer-events: none` on all five overlay
 * pseudos. Input responsiveness wins over a full-document fade.
 *
 * Motion lives in two decorative layers only: the `HomeBackdrop` traveling
 * sweep (one accent, transform/opacity, ~300ms, beneath live UI) and the
 * coordinated pick highlight shared by the header popover and the About
 * Appearance card (same 300ms ease; full-card glow on Home/About, light
 * constrained edge bar on tool routes — never a large wash over PDFs). The
 * new theme's base/text/chrome apply immediately for contrast, and the sweep
 * may travel when the pick happened on an in-scope route (Home/About),
 * reduced motion is not active, and the backdrop is currently in scope. Boot,
 * cross-tab, direct/programmatic
 * `applyTheme`/`setTheme`, same-as-current, reduced-motion picks, and
 * route-only changes never arm motion. Same-as-current clicks write
 * nothing when storage already agrees.
 */
export interface RequestThemeChangeOptions {
  /** True when the pick happened on an in-scope route (Home/About). */
  allowMotion?: boolean;
}

/** True when `prefers-reduced-motion: reduce` is currently active. */
export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

/** Last explicit in-scope pick arming backdrop motion (null when never armed). */
export function getPendingBackdropMotion(): {
  theme: ThemeId;
  seq: number;
  inScopeAtPick: boolean;
} | null {
  return pendingBackdropMotion;
}

export function requestThemeChange(next: ThemeId, opts?: RequestThemeChangeOptions): void {
  const target = parseThemeId(next);
  if (target === current) {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      stored = null;
    }
    if (stored === target) return;
    commitTheme(target);
    return;
  }
  if (opts?.allowMotion && !prefersReducedMotion()) {
    // Arm before commitTheme emits so subscribers see the pending motion
    // synchronously on the re-render caused by this pick.
    pendingBackdropMotion = { theme: target, seq: ++backdropMotionSeq, inScopeAtPick: true };
    commitTheme(target);
    return;
  }
  pendingBackdropMotion = null;
  commitTheme(target);
}

/** Cross-component / cross-tab synced theme hook. */
export function useTheme(): { theme: ThemeId; setTheme: (theme: ThemeId) => void } {
  const theme = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_THEME);
  // Static by default (no motion): animated entry points call
  // `requestThemeChange(id, { allowMotion })` directly with StudioApp's route.
  return { theme, setTheme: (id: ThemeId) => requestThemeChange(id) };
}
