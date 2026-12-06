/**
 * Theme motion lane: instant store + decorative backdrop dissolve.
 *
 * Architecture (D67 revision): no root View Transition. The store commits
 * instantly on every route; motion is the decorative `HomeBackdrop`
 * destination wash only, armed solely by an explicit local pick on an
 * in-scope route (`requestThemeChange(id, { allowMotion: true })` from the
 * header gear on Home/About or the About Appearance picker). Boot/pre-paint
 * mounts, cross-tab and programmatic applies, same-as-current picks, and
 * route-only navigation take the static path.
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
    // The pick armed motion for the backdrop to consume.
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
    expect(first?.className).not.toContain('folio-backdrop-enter');
  });

  it('does not animate a reload already painted with the stored theme', () => {
    // Pre-paint boot (theme-init.js) lands Paper before React mounts.
    applyTheme('og-paper');
    render(<HomeBackdrop fixed allowMotion />);
    const first = backdropEl();
    expect(first?.dataset.themeBackdrop).toBe('og-paper');
    expect(first?.className).not.toContain('folio-backdrop-enter');
  });
});

describe('explicit local picks (outcome: shared decorative layer)', () => {
  it('animates the Home header pick beneath live UI', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <ThemeSettingsButton allowMotion />
      </>,
    );
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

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

    // Shared decorative layer: destination wash dissolves beneath live UI.
    const next = backdropEl();
    expect(next?.dataset.themeBackdrop).toBe('og-paper');
    expect(next?.getAttribute('aria-hidden')).toBe('true');
    expect(next?.className).toContain('pointer-events-none');
    expect(next?.className).toContain('z-0');
    expect(next?.className).toContain('folio-backdrop-enter');
    // Exactly one wash — no snapshot overlay, no duplicate layer.
    expect(document.querySelectorAll('[data-theme-backdrop]')).toHaveLength(1);
  });

  it('animates the About picker on the shared layer with content live', async () => {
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
    expect(next?.className).toContain('folio-backdrop-enter');
    expect(next?.className).toContain('pointer-events-none');
    // About content stays live above the decorative layer.
    expect(screen.getByRole('group', { name: 'Theme' })).not.toBeNull();
    expect(document.querySelectorAll('[data-theme-backdrop]')).toHaveLength(1);
  });

  it('renders the new wash instantly for tool-route picks (no mid-task motion)', () => {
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
    expect(next?.className).not.toContain('folio-backdrop-enter');
    expect(next?.className).toContain('pointer-events-none');
  });

  it('keeps direct programmatic applies static even in scope', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      applyTheme('og-paper');
    });
    const next = backdropEl();
    expect(next?.dataset.themeBackdrop).toBe('og-paper');
    expect(next?.className).not.toContain('folio-backdrop-enter');
  });

  it('keeps same-as-current picks static', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('dark-glass', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('dark-glass');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');
  });

  it('stays responsive across repeats and quick reversals', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    act(() => {
      requestThemeChange('og-ink', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');
  });
});

describe('route-only navigation never replays', () => {
  it('does not fade when returning Home with the same theme', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    // Leave to a tool route with the same theme: instant.
    rerender(<HomeBackdrop fixed allowMotion={false} />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

    // Return Home without a new pick: still instant, no replay.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');
  });

  it('does not fade when a tool pick lands and Home is revisited', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion={false} />);
    act(() => {
      requestThemeChange('og-paper');
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');
  });
});

describe('active fade lifetime (mid-flight survival, no replay)', () => {
  it('survives incidental same-theme in-scope rerenders mid-flight', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    // Incidental parent rerender: same theme, same allowMotion, no new pick.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    // In-scope route change (Home <-> About) keeps allowMotion true: still live.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');
  });

  it('cancels on leaving scope and stays static on return; finished fade never replays', () => {
    const { rerender } = render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    // Leave Home/About mid-flight (tool route): cancel.
    rerender(<HomeBackdrop fixed allowMotion={false} />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

    // Return with no new pick: static, no replay.
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

    // New local choice supersedes the cancelled one on the live theme.
    act(() => {
      requestThemeChange('og-ink', { allowMotion: true });
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');

    // Finished fade never replays on later rerenders.
    const wash = backdropEl();
    expect(wash).not.toBeNull();
    if (wash) {
      act(() => {
        wash.dispatchEvent(new Event('animationend', { bubbles: true }));
      });
    }
    rerender(<HomeBackdrop fixed allowMotion />);
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');
  });

  it('captures sequence per element so an outgoing wash cancel cannot consume a newer pick', () => {
    render(<HomeBackdrop fixed allowMotion />);
    act(() => {
      requestThemeChange('og-paper', { allowMotion: true });
    });
    const firstWash = backdropEl();
    expect(firstWash?.dataset.themeBackdrop).toBe('og-paper');
    expect(firstWash?.className).toContain('folio-backdrop-enter');

    // Newer pick lands while outgoing element still holds its own effect listener
    // (before React commits the new wash); outgoing cancel must only consume seq 1.
    act(() => {
      requestThemeChange('og-ink', { allowMotion: true });
      firstWash?.dispatchEvent(new Event('animationcancel', { bubbles: true }));
    });
    expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
    expect(backdropEl()?.className).toContain('folio-backdrop-enter');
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
      expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

      // Enabling motion later with no new action must stay static.
      act(() => {
        media.setReduced(false);
      });
      rerender(<HomeBackdrop fixed allowMotion />);
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
      expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

      // A fresh pick while motion is enabled fades normally.
      act(() => {
        requestThemeChange('og-ink', { allowMotion: true });
      });
      expect(getPendingBackdropMotion()?.theme).toBe('og-ink');
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
      expect(backdropEl()?.className).toContain('folio-backdrop-enter');
    } finally {
      media.restore();
    }
  });

  it('consumes a mid-flight fade canceled by reduced motion so restoring motion cannot replay it', () => {
    const media = mockReducedMotion(false);
    try {
      const { rerender } = render(<HomeBackdrop fixed allowMotion />);
      act(() => {
        requestThemeChange('og-paper', { allowMotion: true });
      });
      const wash = backdropEl();
      expect(wash?.dataset.themeBackdrop).toBe('og-paper');
      expect(wash?.className).toContain('folio-backdrop-enter');

      // Preference flips to reduced mid-flight + browser cancels the animation.
      act(() => {
        media.setReduced(true);
        wash?.dispatchEvent(new Event('animationcancel', { bubbles: true }));
      });
      expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

      // Restoring normal motion later must not replay the canceled pick.
      act(() => {
        media.setReduced(false);
      });
      rerender(<HomeBackdrop fixed allowMotion />);
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-paper');
      expect(backdropEl()?.className).not.toContain('folio-backdrop-enter');

      // Subsequent pick while normal motion is active fades normally.
      act(() => {
        requestThemeChange('og-ink', { allowMotion: true });
      });
      expect(backdropEl()?.dataset.themeBackdrop).toBe('og-ink');
      expect(backdropEl()?.className).toContain('folio-backdrop-enter');
    } finally {
      media.restore();
    }
  });
});

describe('storage sync stays intact and static', () => {
  it('applies a valid cross-tab event with strict zero localStorage writes and no fade', async () => {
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
      expect(next?.className).not.toContain('folio-backdrop-enter');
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

describe('backdrop CSS contract', () => {
  it('dissolves the destination wash ~180ms opacity-only', () => {
    const css = readCss();
    expect(css).toContain('.folio-backdrop-enter');
    expect(css).toContain('folio-backdrop-fade-in');
    expect(css).toContain('180ms');
    const block = css.slice(css.indexOf('.folio-backdrop-enter'), css.indexOf('/* Reduced motion'));
    expect(block).toContain('opacity');
    expect(block).not.toContain('transform');
    expect(block).not.toContain('translate');
    expect(block).not.toContain('clip-path');
    expect(block).not.toContain('blur');
    expect(block).not.toContain('position: fixed');
  });

  it('disables the dissolve under reduced motion', () => {
    const css = readCss();
    const reducedIndex = css.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(reducedIndex).toBeGreaterThan(-1);
    const tail = css.slice(reducedIndex);
    expect(tail).toContain('.folio-backdrop-enter');
    expect(tail).toContain('animation: none');
  });

  it('fades the destination wash in (never an opaque old wash over new text)', () => {
    const css = readCss();
    const keyframes = css.slice(css.indexOf('@keyframes folio-backdrop-fade-in'));
    expect(keyframes).toContain('opacity: 0');
    expect(keyframes).toContain('opacity: 1');
  });
});
