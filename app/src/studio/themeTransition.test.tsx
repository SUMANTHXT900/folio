/**
 * Theme motion lane: instant store + signature material reveal.
 *
 * Architecture (signature revision): no root View Transition. The store
 * commits instantly on every route; motion is decorative only — one
 * traveling `data-theme-sweep` accent beneath live UI (~300ms
 * transform/opacity) plus a coordinated pick highlight shared by the header
 * popover and the About Appearance card (same 300ms ease; full-card glow on
 * Home/About, light constrained edge bar on tool routes). Armed solely by an
 * explicit local pick on an in-scope route
 * (`requestThemeChange(id, { allowMotion: true })` from the header gear on
 * Home/About or the About Appearance picker). Boot/pre-paint mounts,
 * cross-tab and programmatic applies, same-as-current picks, and route-only
 * navigation take the static path — the settled wash itself never animates.
 *
 * Focus models the user: real browsers focus on mousedown, jsdom
 * `fireEvent.click` does not — so these tests explicitly `focus()` the
 * target before clicking and `waitFor` the popover's rAF open-focus, instead
 * of asking production to focus on their behalf.
 */
import fs from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeBackdrop from './HomeBackdrop';
import ThemeSettingsButton from './components/ThemeSettingsButton';
import {
  THEMES,
  THEME_META,
  THEME_STORAGE_KEY,
  applyTheme,
  getPendingBackdropMotion,
  getTheme,
  requestThemeChange,
  setTheme,
} from './theme';

const originalSkipAnimations = MotionGlobalConfig.skipAnimations;

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});

afterAll(() => {
  MotionGlobalConfig.skipAnimations = originalSkipAnimations;
});

function themeColorMeta(): HTMLMetaElement {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  return meta;
}

function backdropEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-theme-backdrop]');
}

function sweepEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-theme-sweep]');
}

function headerHighlight(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-pick-highlight="header"]');
}

function aboutHighlight(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-pick-highlight="about"]');
}

function readCss(): string {
  return fs.readFileSync(path.join(process.cwd(), 'src/studio/studio-theme.css'), 'utf8');
}

function mockReducedMotion(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const descriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  const mql = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) =>
      query === '(prefers-reduced-motion: reduce)'
        ? mql
        : ({
            matches: false,
            media: query,
            onchange: null,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            dispatchEvent: () => true,
          } as unknown as MediaQueryList),
  });
  return {
    setReduced(next: boolean) {
      matches = next;
      const event = { matches: next, media: mql.media } as MediaQueryListEvent;
      for (const cb of listeners) cb(event);
    },
    restore() {
      if (descriptor) Object.defineProperty(window, 'matchMedia', descriptor);
      else delete (window as { matchMedia?: unknown }).matchMedia;
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '#/';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  themeColorMeta().setAttribute('content', '#000000');
  applyTheme('dark-glass');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.location.hash = '#/';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  document.querySelector('meta[name="theme-color"]')?.remove();
  vi.restoreAllMocks();
});

describe('instant store contract', () => {
  it('commits DOM + storage synchronously on an in-scope pick', () => {
    requestThemeChange('og-paper', { allowMotion: true });
    expect(getTheme()).toBe('og-paper');
    expect(document.documentElement.dataset.theme).toBe('og-paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(themeColorMeta().getAttribute('content')).toBe(THEME_META['og-paper'].themeColor);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-paper');
    // The pick armed motion for the sweep to consume.
    expect(getPendingBackdropMotion()?.theme).toBe('og-paper');
  });

  it('commits instantly on tool routes with no motion armed', () => {
    requestThemeChange('og-paper');
    expect(getTheme()).toBe('og-paper');
    expect(document.documentElement.dataset.theme).toBe('og-paper');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-paper');
    expect(getPendingBackdropMotion()).toBeNull();
  });

  it('never captures a document snapshot (outcome: no View Transition API, instant commit)', () => {
    expect(
      (document as unknown as { startViewTransition?: unknown }).startViewTransition,
    ).toBeUndefined();
    requestThemeChange('og-ink', { allowMotion: true });
    // Synchronous commit — no transition object to await, no staging class.
    expect(getTheme()).toBe('og-ink');
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(document.documentElement.classList.contains('view-transition')).toBe(false);
  });

  it('same-as-current clicks write nothing when storage already agrees', () => {
    applyTheme('og-paper');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    requestThemeChange('og-paper', { allowMotion: true });
    expect(getTheme()).toBe('og-paper');
    expect(setItem).not.toHaveBeenCalled();
    // No redundant notification either — subscribers already carry this theme.
    expect(dispatch).not.toHaveBeenCalled();
    setItem.mockRestore();
    dispatch.mockRestore();
  });

  it('same-as-current persists when storage disagrees', () => {
    applyTheme('og-paper');
    // Simulate an out-of-sync store (e.g. storage cleared behind our back):
    // in-memory truth is Paper, persisted truth is stale.
    localStorage.setItem(THEME_STORAGE_KEY, 'dark-glass');
    requestThemeChange('og-paper', { allowMotion: true });
    expect(getTheme()).toBe('og-paper');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-paper');
  });

  it('direct setters stay instant with no motion armed', () => {
    setTheme('og-ink');
    expect(getTheme()).toBe('og-ink');
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(getPendingBackdropMotion()).toBeNull();
    applyTheme('og-paper');
    expect(getTheme()).toBe('og-paper');
    expect(document.documentElement.dataset.theme).toBe('og-paper');
    expect(getPendingBackdropMotion()).toBeNull();
  });

  it('rapid picks keep the latest theme (synchronous last-write-wins)', () => {
    requestThemeChange('og-paper', { allowMotion: true });
    requestThemeChange('og-ink', { allowMotion: true });
    requestThemeChange('dark-glass', { allowMotion: true });
    expect(getTheme()).toBe('dark-glass');
    expect(document.documentElement.dataset.theme).toBe('dark-glass');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark-glass');
  });
});

describe('boot is always static', () => {
  it('does not animate the initial Home mount', () => {
    render(<HomeBackdrop fixed allowMotion />);
    const first = backdropEl();
    expect(first?.dataset.themeBackdrop).toBe('dark-glass');
    // The settled wash never carries motion; the sweep is absent on boot.
    expect(first?.className).not.toContain('folio-theme-sweep-enter');
    expect(sweepEl()).toBeNull();
  });

  it('does not animate a reload already painted with the stored theme', () => {
    // Pre-paint boot (theme-init.js) lands Paper before React mounts.
    applyTheme('og-paper');
    render(<HomeBackdrop fixed allowMotion />);
    const first = backdropEl();
    expect(first?.dataset.themeBackdrop).toBe('og-paper');
    expect(first?.className).not.toContain('folio-theme-sweep-enter');
    expect(sweepEl()).toBeNull();
  });
});

describe('explicit local picks (outcome: shared traveling accent + pick highlight)', () => {
  it('travels one accent on the Home header pick with content live', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <ThemeSettingsButton allowMotion />
      </>,
    );
    expect(sweepEl()).toBeNull();

    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toBeNull();
    // Popover open-focus lands via rAF in production — await it like a user would.
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true'));

    const option = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
    });
    // Real browsers focus on mousedown; jsdom does not — model the user.
    option.focus();
    fireEvent.click(option);

    // Picker stays open (compare-and-pick); the new card is pressed and focused.
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(option.getAttribute('aria-pressed')).toBe('true');
    for (const other of THEMES.filter((id) => id !== 'og-paper')) {
      const otherOption = screen.getByRole('button', {
        name: new RegExp(`^${THEME_META[other].label}`, 'i'),
      });
      expect(otherOption.getAttribute('aria-pressed')).toBe('false');
    }
    expect(document.activeElement).toBe(option);
    expect(getTheme()).toBe('og-paper');

    // Settled wash switches instantly beneath live UI (no wash animation).
    const next = backdropEl();
    expect(next?.dataset.themeBackdrop).toBe('og-paper');
    expect(next?.getAttribute('aria-hidden')).toBe('true');
    expect(next?.className).toContain('pointer-events-none');
    expect(next?.className).toContain('z-0');
    expect(next?.className).not.toContain('folio-theme-sweep-enter');
    // Exactly one wash + one traveling accent — no snapshot overlay.
    expect(document.querySelectorAll('[data-theme-backdrop]')).toHaveLength(1);
    const sweep = sweepEl();
    expect(sweep?.dataset.themeSweep).toBe('og-paper');
    expect(sweep?.getAttribute('aria-hidden')).toBe('true');
    expect(sweep?.className).toContain('folio-theme-sweep');
    expect(sweep?.className).toContain('folio-theme-sweep-enter');
    expect(document.querySelectorAll('[data-theme-sweep]')).toHaveLength(1);
    // Coordinated full-card highlight anchors the header picker.
    const highlight = headerHighlight();
    expect(highlight?.getAttribute('data-pick-variant')).toBe('full');
    expect(option.contains(highlight)).toBe(true);
  });

  it('travels the accent for the About picker on the shared layer with content live', async () => {
    const { default: About } = await import('./About');
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <About />
      </>,
    );
    const group = screen.getByRole('group', { name: 'Theme' });
    expect(group).not.toBeNull();
    const target = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    target.focus();
    fireEvent.click(target);

    expect(getTheme()).toBe('og-ink');
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(target.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(target);

    const next = backdropEl();
    expect(next?.dataset.themeBackdrop).toBe('og-ink');
    expect(next?.className).not.toContain('folio-theme-sweep-enter');
    const sweep = sweepEl();
    expect(sweep?.dataset.themeSweep).toBe('og-ink');
    expect(sweep?.className).toContain('folio-theme-sweep-enter');
    // About content stays live above the decorative layer.
    expect(screen.getByRole('group', { name: 'Theme' })).not.toBeNull();
    expect(document.querySelectorAll('[data-theme-backdrop]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-theme-sweep]')).toHaveLength(1);
    // Coordinated highlight anchors the About picker with the same cue.
    const highlight = aboutHighlight();
    expect(highlight?.getAttribute('data-pick-variant')).toBe('full');
    expect(target.contains(highlight)).toBe(true);
  });

  it('renders the new wash instantly for tool-route picks with only an edge accent (no large wash motion)', () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion={false} />
        <ThemeSettingsButton allowMotion={false} />
      </>,
    );
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    const option = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
    });
    option.focus();
    fireEvent.click(option);

    expect(getTheme()).toBe('og-paper');
    const next = backdropEl();
    expect(next?.dataset.themeBackdrop).toBe('og-paper');
    expect(next?.className).not.toContain('folio-theme-sweep-enter');
    expect(next?.className).toContain('pointer-events-none');
    // No traveling wash over PDFs — only the constrained edge accent moves.
    expect(sweepEl()).toBeNull();
    const highlight = headerHighlight();
    expect(highlight?.getAttribute('data-pick-variant')).toBe('edge');
    expect(option.contains(highlight)).toBe(true);
  });

  it('keeps direct programmatic applies static even in scope', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      applyTheme('og-paper');
    });
    const next = backdropEl();
    expect(next?.dataset.themeBackdrop).toBe('og-paper');
    expect(next?.className).not.toContain('folio-theme-sweep-enter');
    expect(sweepEl()).toBeNull();
  });

  it('keeps same-as-current picks static', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('dark-glass', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('dark-glass');
    expect(sweepEl()).toBeNull();
  });

  it('stays responsive across repeats and quick reversals', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <ThemeSettingsButton allowMotion />
      </>,
    );
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    await screen.findByRole('dialog');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true'));

    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-paper');
    expect(sweepEl()?.className).toContain('folio-theme-sweep-enter');

    act(() => {
      requestThemeChange('og-ink', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-ink');
    expect(sweepEl()?.className).toContain('folio-theme-sweep-enter');

    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-paper');
    // Latest pick owns the highlight too.
    const option = screen.queryByRole('button', {
      name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
    });
    expect(option?.getAttribute('aria-pressed')).toBe('true');
    expect(option?.contains(headerHighlight())).toBe(true);
  });
});

describe('route-only navigation never replays', () => {
  it('does not travel when returning Home with the same theme', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(sweepEl()?.dataset.themeSweep).toBe('og-paper');

    // Leave to a tool route with the same theme: instant.
    rerender(<HomeBackdrop fixed allowMotion={false} />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()).toBeNull();

    // Return Home without a new pick: still instant, no replay.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()).toBeNull();
  });

  it('does not travel when a tool pick lands and Home is revisited', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion={false} />);
    act(() => {
      requestThemeChange('og-paper');
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()).toBeNull();

    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()).toBeNull();
  });
});

describe('active sweep lifetime (mid-flight survival, no replay)', () => {
  it('survives incidental same-theme in-scope rerenders mid-flight', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-paper');

    // Incidental parent rerender: same theme, same allowMotion, no new pick.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-paper');

    // In-scope route change (Home <-> About) keeps allowMotion true: still live.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(sweepEl()?.className).toContain('folio-theme-sweep-enter');
  });

  it('cancels on leaving scope and stays static on return; finished sweep never replays', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(sweepEl()?.className).toContain('folio-theme-sweep-enter');

    // Leave Home/About mid-flight (tool route): cancel.
    rerender(<HomeBackdrop fixed allowMotion={false} />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()).toBeNull();

    // Return with no new pick: static, no replay.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(sweepEl()).toBeNull();

    // New local choice supersedes the cancelled one on the live theme.
    act(() => {
      requestThemeChange('og-ink', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-ink');

    // Finished sweep never replays on later rerenders.
    const sweep = sweepEl();
    expect(sweep).not.toBeNull();
    if (sweep) {
      act(() => {
        sweep.dispatchEvent(new Event('animationend', { bubbles: true }));
      });
    }
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(sweepEl()).toBeNull();
  });

  it('captures sequence per element so an outgoing sweep cancel cannot consume a newer pick', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    const firstSweep = sweepEl();
    expect(firstSweep?.dataset.themeSweep).toBe('og-paper');
    expect(firstSweep?.className).toContain('folio-theme-sweep-enter');

    // Newer pick lands while outgoing element still holds its own effect listener
    // (before React commits the new sweep); outgoing cancel must only consume seq 1.
    act(() => {
      requestThemeChange('og-ink', { allowMotion: true });
      firstSweep?.dispatchEvent(new Event('animationcancel', { bubbles: true }));
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(sweepEl()?.dataset.themeSweep).toBe('og-ink');
  });
});

describe('reduced motion state edges', () => {
  it('never arms motion on reduced-motion picks and does not replay when motion enables later', () => {
    const media = mockReducedMotion(true);
    try {
      const { rerender } = render(<HomeBackdrop fixed allowMotion />);
      act(() => {
        requestThemeChange('og-paper', { allowMotion: true });
      });
      expect(getTheme()).toBe('og-paper');
      expect(document.documentElement.dataset.theme).toBe('og-paper');
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-paper');
      expect(getPendingBackdropMotion()).toBeNull();
      expect(sweepEl()).toBeNull();

      // Enabling motion later with no new action must stay static.
      act(() => {
        media.setReduced(false);
      });
      rerender(<HomeBackdrop fixed allowMotion />);
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
      expect(sweepEl()).toBeNull();

      // A fresh pick while motion is enabled travels normally.
      act(() => {
        requestThemeChange('og-ink', { allowMotion: true });
      });
      expect(getPendingBackdropMotion()?.theme).toBe('og-ink');
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
      expect(sweepEl()?.dataset.themeSweep).toBe('og-ink');
    } finally {
      media.restore();
    }
  });

  it('consumes a mid-flight sweep canceled by reduced motion so restoring motion cannot replay it', () => {
    const media = mockReducedMotion(false);
    try {
      const { rerender } = render(<HomeBackdrop fixed allowMotion />);
      act(() => {
        requestThemeChange('og-paper', { allowMotion: true });
      });
      const sweep = sweepEl();
      expect(sweep?.dataset.themeSweep).toBe('og-paper');
      expect(sweep?.className).toContain('folio-theme-sweep-enter');

      // Preference flips to reduced mid-flight + browser cancels the animation.
      act(() => {
        media.setReduced(true);
        sweep?.dispatchEvent(new Event('animationcancel', { bubbles: true }));
      });
      expect(sweepEl()).toBeNull();

      // Restoring normal motion later must not replay the canceled pick.
      act(() => {
        media.setReduced(false);
      });
      rerender(<HomeBackdrop fixed allowMotion />);
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
      expect(sweepEl()).toBeNull();

      // Subsequent pick while normal motion is active travels normally.
      act(() => {
        requestThemeChange('og-ink', { allowMotion: true });
      });
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
      expect(sweepEl()?.dataset.themeSweep).toBe('og-ink');
    } finally {
      media.restore();
    }
  });
});

describe('storage sync stays intact and static', () => {
  it('applies a valid cross-tab event with strict zero localStorage writes and no sweep', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useTheme } = await import('./theme');
    const otherTabSetItem = Storage.prototype.setItem;
    render(
      <>
        <HomeBackdrop fixed allowMotion />
      </>,
    );
    applyTheme('dark-glass');
    const hook = renderHook(() => useTheme());
    try {
      expect(document.documentElement.dataset.theme).toBe('dark-glass');
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      await act(async () => {
        // The other tab's write is already in shared same-origin storage when
        // its event arrives here — this tab only has to present it.
        otherTabSetItem.call(localStorage, THEME_STORAGE_KEY, 'og-ink');
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: THEME_STORAGE_KEY,
            newValue: 'og-ink',
            oldValue: 'dark-glass',
          }),
        );
      });
      expect(getTheme()).toBe('og-ink');
      expect(document.documentElement.dataset.theme).toBe('og-ink');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(themeColorMeta().getAttribute('content')).toBe('#17130e');
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-ink');
      expect(setItem).not.toHaveBeenCalled();
      const next = backdropEl();
      expect(next?.dataset.themeBackdrop).toBe('og-ink');
      expect(sweepEl()).toBeNull();
      setItem.mockRestore();
    } finally {
      hook.unmount();
    }
  });

  it('ignores a stale queued event after a newer theme already landed', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useTheme } = await import('./theme');
    applyTheme('og-ink');
    const hook = renderHook(() => useTheme());
    try {
      await act(async () => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: THEME_STORAGE_KEY,
            newValue: 'og-paper',
            oldValue: 'dark-glass',
          }),
        );
      });
      expect(getTheme()).toBe('og-ink');
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-ink');
      expect(document.documentElement.dataset.theme).toBe('og-ink');
    } finally {
      hook.unmount();
    }
  });
});

describe('pick highlight coordination', () => {
  it('moves the header highlight to the latest pick and keeps focus + open picker', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <ThemeSettingsButton allowMotion />
      </>,
    );
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    await screen.findByRole('dialog');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true'));

    const paper = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
    });
    paper.focus();
    fireEvent.click(paper);
    expect(paper.getAttribute('aria-pressed')).toBe('true');
    expect(paper.contains(headerHighlight())).toBe(true);
    expect(document.activeElement).toBe(paper);

    const ink = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    ink.focus();
    fireEvent.click(ink);
    // Rapid latest pick wins for the highlight too — no duplicate markers.
    expect(ink.getAttribute('aria-pressed')).toBe('true');
    expect(paper.getAttribute('aria-pressed')).toBe('false');
    expect(ink.contains(headerHighlight())).toBe(true);
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(document.activeElement).toBe(ink);
  });

  it('keeps the tool-route highlight constrained to the edge with no sweep', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion={false} />
        <ThemeSettingsButton allowMotion={false} />
      </>,
    );
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    await screen.findByRole('dialog');

    for (const id of THEMES) {
      const option = screen.getByRole('button', {
        name: new RegExp(`^${THEME_META[id].label}`, 'i'),
      });
      option.focus();
      fireEvent.click(option);
      expect(option.getAttribute('aria-pressed')).toBe('true');
      const highlight = headerHighlight();
      expect(highlight?.getAttribute('data-pick-variant')).toBe('edge');
      expect(option.contains(highlight)).toBe(true);
      expect(sweepEl()).toBeNull();
    }
    expect(document.querySelectorAll('[data-theme-sweep]')).toHaveLength(0);
  });
});

describe('sweep CSS contract', () => {
  it('travels the accent ~300ms transform/opacity-only', () => {
    const css = readCss();
    expect(css).toContain('.folio-theme-sweep-enter');
    expect(css).toContain('folio-theme-sweep-in');
    expect(css).toContain('300ms');
    const block = css.slice(
      css.indexOf('.folio-theme-sweep-enter'),
      css.indexOf('@media (prefers-reduced-motion: reduce)'),
    );
    expect(block).toContain('opacity');
    expect(block).toContain('translate3d');
    expect(block).toContain('cubic-bezier');
    expect(block).not.toContain('blur');
    expect(block).not.toContain('clip-path');
    expect(block).not.toContain('backdrop-filter');
    expect(block).not.toContain('position: fixed');
  });

  it('animates the sweep with a traveling transform', () => {
    const css = readCss();
    const keyframes = css.slice(css.indexOf('@keyframes folio-theme-sweep-in'));
    expect(keyframes).toContain('opacity: 0');
    expect(keyframes).toContain('opacity: 1');
    expect(keyframes).toContain('translate3d');
    expect(keyframes).not.toContain('blur(');
    expect(keyframes).not.toContain('filter:');
  });

  it('disables the sweep under reduced motion', () => {
    const css = readCss();
    const reducedIndex = css.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(reducedIndex).toBeGreaterThan(-1);
    const tail = css.slice(reducedIndex);
    expect(tail).toContain('.folio-theme-sweep-enter');
    expect(tail).toContain('animation: none');
  });

  it('scopes pick highlights without global transitions', () => {
    const css = readCss();
    expect(css).toContain('.folio-pick-highlight');
    expect(css).toContain('.folio-pick-highlight-edge');
    expect(css).not.toContain('* {');
  });
});
