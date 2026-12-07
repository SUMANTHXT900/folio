/**
 * Pick-highlight gating: explicit-only travel, statically synced otherwise.
 *
 * Behavioral (rendered DOM, no source-text matching):
 * - Local pointer picks in a picker animate that picker's cue (including the
 *   tool edge variant) with visible travel enabled by unclipped wrappers.
 * - Cross-tab / programmatic / boot / same-as-current / reduced-motion paths
 *   keep the settled highlight statically (no travel intent).
 * - Rapid picks: latest wins, single marker, focus + open picker preserved.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeBackdrop from './HomeBackdrop';
import ThemeSettingsButton from './components/ThemeSettingsButton';
import { THEME_META, THEME_STORAGE_KEY, applyTheme, getTheme } from './theme';

const originalSkip = MotionGlobalConfig.skipAnimations;

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});

afterAll(() => {
  MotionGlobalConfig.skipAnimations = originalSkip;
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

function headerHighlight(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-pick-highlight="header"]');
}

function aboutHighlight(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-pick-highlight="about"]');
}

function sweepEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-theme-sweep]');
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

describe('header pick gating (full)', () => {
  it('animates a trusted pointer pick across nonadjacent options with unclipped wrappers', async () => {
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

    // Nonadjacent: dark-glass (0) -> og-ink (2), skipping og-paper (1).
    const target = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    target.focus();
    fireEvent.click(target);

    expect(getTheme()).toBe('og-ink');
    expect(target.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(target);

    const highlight = headerHighlight();
    expect(highlight).not.toBeNull();
    expect(highlight?.getAttribute('data-pick-variant')).toBe('full');
    // Explicit local pick: travel intent on.
    expect(highlight?.getAttribute('data-pick-animated')).toBe('true');
    expect(target.contains(highlight)).toBe(true);
    expect(highlight?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);

    // Wrappers unclipped so the cue stays visible while outside destination.
    const option = target.closest('button');
    expect(option?.className).not.toContain('overflow-hidden');
    // Picker stays open, focus never moves to the cue.
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('keeps cross-tab sync statically synced with no travel intent', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useTheme } = await import('./theme');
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

    const hook = renderHook(() => useTheme());
    try {
      const otherTabSetItem = Storage.prototype.setItem;
      await act(async () => {
        otherTabSetItem.call(localStorage, THEME_STORAGE_KEY, 'og-ink');
        window.dispatchEvent(
          new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'og-ink' }),
        );
      });
      expect(getTheme()).toBe('og-ink');
      const target = screen.getByRole('button', {
        name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
      });
      expect(target.getAttribute('aria-pressed')).toBe('true');
      const highlight = headerHighlight();
      expect(highlight).not.toBeNull();
      expect(target.contains(highlight)).toBe(true);
      // Genuine cross-tab: settled statically, no travel.
      expect(highlight?.getAttribute('data-pick-animated')).toBe('false');
      expect(sweepEl()).toBeNull();
      expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
    } finally {
      hook.unmount();
    }
  });

  it('keeps programmatic applies static', () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <ThemeSettingsButton allowMotion />
      </>,
    );
    act(() => {
      applyTheme('og-paper');
    });
    expect(getTheme()).toBe('og-paper');
    // Closed popover renders no options/highlight — assert static via no sweep + store.
    expect(sweepEl()).toBeNull();
    // Open to verify static sync.
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    return screen.findByRole('dialog').then(() => {
      const option = screen.getByRole('button', {
        name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
      });
      expect(option.getAttribute('aria-pressed')).toBe('true');
      const staticHighlight = headerHighlight();
      expect(staticHighlight?.getAttribute('data-pick-animated')).toBe('false');
      expect(option.contains(staticHighlight)).toBe(true);
    });
  });

  it('rapid latest wins with a single marker', async () => {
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
    const ink = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    ink.focus();
    fireEvent.click(ink);

    expect(getTheme()).toBe('og-ink');
    expect(ink.getAttribute('aria-pressed')).toBe('true');
    expect(paper.getAttribute('aria-pressed')).toBe('false');
    expect(ink.contains(headerHighlight())).toBe(true);
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('true');
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
    expect(document.activeElement).toBe(ink);
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('stays static under live reduced motion even for local picks', async () => {
    const media = mockReducedMotion(true);
    try {
      render(
        <>
          <HomeBackdrop fixed allowMotion />
          <ThemeSettingsButton allowMotion />
        </>,
      );
      const gear = screen.getByRole('button', { name: 'Appearance settings' });
      fireEvent.click(gear);
      await screen.findByRole('dialog');
      // Focus may land via rAF; explicitly model user focus for determinism.
      const target = screen.getByRole('button', {
        name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
      });
      target.focus();
      fireEvent.click(target);
      expect(getTheme()).toBe('og-paper');
      expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('false');
      expect(sweepEl()).toBeNull();
    } finally {
      media.restore();
    }
  });

  it('does not replay travel when external away and back returns to the previous local pick', async () => {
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

    const ink = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    ink.focus();
    fireEvent.click(ink);
    expect(getTheme()).toBe('og-ink');
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('true');
    expect(document.activeElement).toBe(ink);

    await act(async () => {
      applyTheme('og-paper');
    });
    await waitFor(() => expect(getTheme()).toBe('og-paper'));
    const paper = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
    });
    expect(paper.getAttribute('aria-pressed')).toBe('true');
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('false');
    expect(paper.contains(headerHighlight())).toBe(true);

    await act(async () => {
      applyTheme('og-ink');
    });
    await waitFor(() => expect(getTheme()).toBe('og-ink'));
    const inkAgain = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    expect(inkAgain.getAttribute('aria-pressed')).toBe('true');
    expect(inkAgain.contains(headerHighlight())).toBe(true);
    // Stale local Ink intent was invalidated by the Paper divergence: no replay.
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('false');
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
    expect(sweepEl()).toBeNull();
    // Scope focus: picker stays open and focus never leaves the picked card.
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(document.activeElement).toBe(inkAgain);
  });

  it('stays static after close and reopen following a local pick', async () => {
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

    const ink = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    ink.focus();
    fireEvent.click(ink);
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('true');

    fireEvent.click(gear);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(gear);
    await screen.findByRole('dialog');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true'));
    const inkAgain = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    expect(inkAgain.getAttribute('aria-pressed')).toBe('true');
    expect(inkAgain.contains(headerHighlight())).toBe(true);
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('false');
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
  });
});

describe('header pick gating (tool edge variant)', () => {
  it('animates the edge cue for picks initiated in the picker with no sweep', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion={false} />
        <ThemeSettingsButton allowMotion={false} />
      </>,
    );
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    await screen.findByRole('dialog');
    const target = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    target.focus();
    fireEvent.click(target);
    expect(getTheme()).toBe('og-ink');
    const highlight = headerHighlight();
    expect(highlight?.getAttribute('data-pick-variant')).toBe('edge');
    expect(highlight?.getAttribute('data-pick-animated')).toBe('true');
    expect(target.contains(highlight)).toBe(true);
    expect(target.closest('button')?.className).not.toContain('overflow-hidden');
    expect(sweepEl()).toBeNull();
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
  });

  it('does not replay edge travel when external away and back returns to the previous local pick', async () => {
    render(
      <>
        <HomeBackdrop fixed allowMotion={false} />
        <ThemeSettingsButton allowMotion={false} />
      </>,
    );
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    await screen.findByRole('dialog');
    const ink = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    ink.focus();
    fireEvent.click(ink);
    expect(getTheme()).toBe('og-ink');
    expect(headerHighlight()?.getAttribute('data-pick-variant')).toBe('edge');
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('true');
    expect(document.activeElement).toBe(ink);

    await act(async () => {
      applyTheme('og-paper');
    });
    await waitFor(() => expect(getTheme()).toBe('og-paper'));
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('false');

    await act(async () => {
      applyTheme('og-ink');
    });
    await waitFor(() => expect(getTheme()).toBe('og-ink'));
    const inkAgain = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    expect(inkAgain.getAttribute('aria-pressed')).toBe('true');
    expect(inkAgain.contains(headerHighlight())).toBe(true);
    expect(headerHighlight()?.getAttribute('data-pick-animated')).toBe('false');
    expect(document.querySelectorAll('[data-pick-highlight="header"]')).toHaveLength(1);
    expect(sweepEl()).toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeNull();
    // Scope focus: focus never leaves the open picker after external sync.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });
});

describe('about pick gating', () => {
  it('animates a local nonadjacent pick with unclipped wrappers', async () => {
    const { default: About } = await import('./About');
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <About />
      </>,
    );
    const target = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    target.focus();
    fireEvent.click(target);
    expect(getTheme()).toBe('og-ink');
    expect(target.getAttribute('aria-pressed')).toBe('true');
    const highlight = aboutHighlight();
    expect(highlight?.getAttribute('data-pick-variant')).toBe('full');
    expect(highlight?.getAttribute('data-pick-animated')).toBe('true');
    expect(target.contains(highlight)).toBe(true);
    expect(highlight?.getAttribute('aria-hidden')).toBe('true');
    expect(target.closest('button')?.className).not.toContain('overflow-hidden');
    expect(document.querySelectorAll('[data-pick-highlight="about"]')).toHaveLength(1);
  });

  it('keeps genuine cross-tab sync static', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useTheme } = await import('./theme');
    const { default: About } = await import('./About');
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <About />
      </>,
    );
    const hook = renderHook(() => useTheme());
    try {
      const otherTabSetItem = Storage.prototype.setItem;
      await act(async () => {
        otherTabSetItem.call(localStorage, THEME_STORAGE_KEY, 'og-paper');
        window.dispatchEvent(
          new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'og-paper' }),
        );
      });
      expect(getTheme()).toBe('og-paper');
      const target = screen.getByRole('button', {
        name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
      });
      expect(target.getAttribute('aria-pressed')).toBe('true');
      expect(aboutHighlight()?.getAttribute('data-pick-animated')).toBe('false');
      expect(target.contains(aboutHighlight())).toBe(true);
      expect(sweepEl()).toBeNull();
    } finally {
      hook.unmount();
    }
  });

  it('does not replay travel when external away and back returns to the previous local pick', async () => {
    const { default: About } = await import('./About');
    render(
      <>
        <HomeBackdrop fixed allowMotion />
        <About />
      </>,
    );
    const ink = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    ink.focus();
    fireEvent.click(ink);
    expect(getTheme()).toBe('og-ink');
    expect(aboutHighlight()?.getAttribute('data-pick-animated')).toBe('true');
    expect(document.activeElement).toBe(ink);

    await act(async () => {
      applyTheme('og-paper');
    });
    await waitFor(() => expect(getTheme()).toBe('og-paper'));
    const paper = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-paper'].label}`, 'i'),
    });
    expect(paper.getAttribute('aria-pressed')).toBe('true');
    expect(aboutHighlight()?.getAttribute('data-pick-animated')).toBe('false');
    expect(paper.contains(aboutHighlight())).toBe(true);

    await act(async () => {
      applyTheme('og-ink');
    });
    await waitFor(() => expect(getTheme()).toBe('og-ink'));
    const inkAgain = screen.getByRole('button', {
      name: new RegExp(`^${THEME_META['og-ink'].label}`, 'i'),
    });
    expect(inkAgain.getAttribute('aria-pressed')).toBe('true');
    expect(inkAgain.contains(aboutHighlight())).toBe(true);
    // Stale local Ink intent was invalidated by the Paper divergence: no replay.
    expect(aboutHighlight()?.getAttribute('data-pick-animated')).toBe('false');
    expect(document.querySelectorAll('[data-pick-highlight="about"]')).toHaveLength(1);
    expect(sweepEl()).toBeNull();
    expect(document.activeElement).toBe(inkAgain);
  });
});
