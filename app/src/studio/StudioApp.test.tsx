/**
 * StudioApp lane tests: theme toggle semantics, MobileNav Compress parity,
 * nav-mask focus handling, ToolFallback stall path, and chunk-regex parity
 * with `studio/components/ui.tsx`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudioApp, {
  MobileNav,
  ROUTE_CHUNK_RE,
  ROUTE_ENTER_DURATION,
  ROUTE_ENTER_Y,
  TOOL_FALLBACK_STALL_MS,
  ToolFallback,
  isRouteChunkError,
  routeEntranceTransition,
} from './StudioApp';
import { isStaleChunkError } from './components/ui';

const toolLifecycle = vi.hoisted(() => ({
  mounted: new Set<string>(),
  events: [] as string[],
}));

vi.mock('./tools/MergeTool', () => ({
  default: function MockMergeTool() {
    useEffect(() => {
      toolLifecycle.mounted.add('merge');
      toolLifecycle.events.push(`mount:merge:${toolLifecycle.mounted.size}`);
      return () => {
        toolLifecycle.mounted.delete('merge');
        toolLifecycle.events.push(`unmount:merge:${toolLifecycle.mounted.size}`);
      };
    }, []);
    return (
      <div>
        <h1>Merge workspace</h1>
      </div>
    );
  },
}));

vi.mock('./tools/SplitTool', () => ({
  default: function MockSplitTool() {
    useEffect(() => {
      toolLifecycle.mounted.add('split');
      toolLifecycle.events.push(`mount:split:${toolLifecycle.mounted.size}`);
      return () => {
        toolLifecycle.mounted.delete('split');
        toolLifecycle.events.push(`unmount:split:${toolLifecycle.mounted.size}`);
      };
    }, []);
    return (
      <div>
        <h1>Split workspace</h1>
      </div>
    );
  },
}));

vi.mock('./About', () => ({
  default: function MockAbout() {
    return (
      <div>
        <h1>About Folio</h1>
      </div>
    );
  },
}));

const toastMocks = vi.hoisted(() => ({
  snapshot: {
    phase: 'local',
    checking: false,
    statusText: 'Preview build — update checks run on the deployed site.',
    canCheck: false,
    offlineReady: false,
    updatedFrom: null,
  } as Record<string, unknown>,
  init: vi.fn(),
  checkForUpdates: vi.fn(),
  applyUpdate: vi.fn(),
}));

vi.mock('../pwa/usePwaUpdate', () => ({
  usePwaUpdate: () => toastMocks.snapshot,
  updateManager: {
    init: toastMocks.init,
    checkForUpdates: toastMocks.checkForUpdates,
    applyUpdate: toastMocks.applyUpdate,
  },
}));

const hadMatchMedia = typeof window.matchMedia === 'function';
const realMatchMedia = (window as unknown as Record<string, unknown>).matchMedia;

function mockMatchMedia(reduced = false) {
  let current = reduced;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const impl = (query = '') =>
    ({
      get matches() {
        return current && query === '(prefers-reduced-motion: reduce)';
      },
      media: query,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        if (query === '(prefers-reduced-motion: reduce)') listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        if (query === '(prefers-reduced-motion: reduce)') listeners.delete(listener);
      },
    }) as unknown as MediaQueryList;
  window.matchMedia = impl as unknown as typeof window.matchMedia;
  return {
    setReduced(next: boolean) {
      current = next;
      const event = {
        matches: next,
        media: '(prefers-reduced-motion: reduce)',
      } as MediaQueryListEvent;
      act(() => {
        for (const listener of listeners) listener(event);
      });
    },
  };
}

beforeEach(() => {
  localStorage.setItem('folio-theme', 'light');
  window.location.hash = '#/';
  mockMatchMedia();
  toolLifecycle.mounted.clear();
  toolLifecycle.events.length = 0;
  toastMocks.snapshot.phase = 'local';
  toastMocks.init.mockClear();
  toastMocks.checkForUpdates.mockClear();
  toastMocks.applyUpdate.mockClear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.location.hash = '#/';
  if (hadMatchMedia) window.matchMedia = realMatchMedia as typeof window.matchMedia;
  else delete (window as unknown as Record<string, unknown>).matchMedia;
  vi.useRealTimers();
});

describe('theme identity (3-theme switcher)', () => {
  it('defaults to dark-glass with the dark class on and offers Appearance settings', () => {
    render(<StudioApp />);
    expect(document.documentElement.dataset.theme).toBe('dark-glass');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(screen.getByRole('button', { name: /appearance settings/i })).not.toBeNull();
    expect(screen.queryByRole('button', { name: /switch to .* theme/i })).toBeNull();
  });

  it('applies the persisted folio.theme instead of dropping it', () => {
    localStorage.setItem('folio.theme', 'og-paper');
    render(<StudioApp />);
    expect(document.documentElement.dataset.theme).toBe('og-paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('folio.theme')).toBe('og-paper');
  });

  it('ignores the legacy hyphenated folio-theme key', () => {
    localStorage.setItem('folio-theme', 'light');
    render(<StudioApp />);
    expect(document.documentElement.dataset.theme).toBe('dark-glass');
  });
});

describe('MobileNav Compress parity', () => {
  it('never links the reserved compress id (disabled span like Home)', () => {
    render(<MobileNav route="merge" />);
    expect(document.querySelector('a[href="#/compress"]')).toBeNull();
    const item = screen.getByTitle('Reserved for a future update');
    expect(item.tagName).toBe('SPAN');
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.querySelector('a')).toBeNull();
  });

  it('scrolls a focused link into view so the edge fade never clips it', () => {
    const spy = vi.fn();
    window.HTMLElement.prototype.scrollIntoView =
      spy as unknown as typeof window.HTMLElement.prototype.scrollIntoView;
    render(<MobileNav route="merge" />);
    const link = document.querySelector('a[href="#/split"]') as HTMLElement;
    fireEvent.focus(link);
    expect(spy).toHaveBeenCalledWith({ inline: 'nearest', block: 'nearest' });
    delete (window.HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView;
  });
});

describe('ToolFallback stall path', () => {
  it('stays a plain spinner first, then offers an honest retry', async () => {
    vi.useFakeTimers();
    render(<ToolFallback />);
    expect(screen.getByText('Loading tool…')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOOL_FALLBACK_STALL_MS + 500);
    });
    expect(screen.getByRole('alert')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Reload app' })).not.toBeNull();
  });
});

describe('global update toast', () => {
  function setWaiting() {
    toastMocks.snapshot.phase = 'waiting';
    toastMocks.snapshot.statusText = 'Update ready.';
    toastMocks.snapshot.canCheck = true;
  }

  it('checks for updates on mount (launch check)', () => {
    render(<StudioApp />);
    expect(toastMocks.init).toHaveBeenCalledTimes(1);
    expect(toastMocks.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('stays hidden without a waiting worker', () => {
    render(<StudioApp />);
    expect(screen.queryByRole('status', { name: 'App update ready' })).toBeNull();
  });

  it('shows Update now and dismiss only while an update waits', () => {
    setWaiting();
    render(<StudioApp />);
    expect(screen.getByRole('status', { name: 'App update ready' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Update now' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Dismiss update notification' })).not.toBeNull();
  });

  it('dismiss hides the toast for the session', () => {
    setWaiting();
    render(<StudioApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notification' }));
    expect(screen.queryByRole('status', { name: 'App update ready' })).toBeNull();
  });

  it('Update now applies the waiting worker', () => {
    setWaiting();
    render(<StudioApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(toastMocks.applyUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('route chunk-error parity', () => {
  const chunkShapes = [
    'Failed to fetch dynamically imported module: https://x/assets/Merge-abc.js',
    'Loading chunk 12 failed',
    'ChunkLoadError: Loading chunk vendors failed',
    'Importing a module script failed.',
    'error loading dynamically imported module',
  ];
  it.each(chunkShapes)('catches %s like ui.tsx', (message) => {
    expect(isRouteChunkError(new Error(message))).toBe(true);
    expect(ROUTE_CHUNK_RE.test(message)).toBe(true);
    expect(isStaleChunkError(new Error(message))).toBe(true);
  });

  it('does not mistake ordinary errors for stale chunks', () => {
    expect(isRouteChunkError(new Error('TypeError: x is undefined'))).toBe(false);
    expect(isStaleChunkError(new Error('TypeError: x is undefined'))).toBe(false);
  });
});

describe('navigation motion and route lifecycle', () => {
  function navigateHash(hash: string) {
    window.location.hash = hash;
    fireEvent(window, new HashChangeEvent('hashchange'));
  }

  it('uses a short 160–220ms route entrance with subtle offset and zero-duration reduced fallback', () => {
    expect(ROUTE_ENTER_DURATION).toBeGreaterThanOrEqual(0.16);
    expect(ROUTE_ENTER_DURATION).toBeLessThanOrEqual(0.22);
    expect(ROUTE_ENTER_Y).toBeGreaterThan(0);
    expect(ROUTE_ENTER_Y).toBeLessThanOrEqual(8);
    expect(routeEntranceTransition(false)).toEqual({
      duration: ROUTE_ENTER_DURATION,
      ease: [0.22, 1, 0.36, 1],
    });
    expect(routeEntranceTransition(true).duration).toBe(0);
  });

  it('mounts destination immediately while keeping at most one tool workspace and running unmount cleanup', async () => {
    render(<StudioApp />);
    expect(document.querySelectorAll('main')).toHaveLength(1);
    expect(
      screen.getByRole('heading', { name: /PDF tools that stay on your device/i }),
    ).not.toBeNull();

    navigateHash('#/merge');
    // Lazy route DOM commits before React flushes passive useEffect cleanups/mounts;
    // wait for both the heading and the effect lifecycle set.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Merge workspace' })).not.toBeNull();
      expect([...toolLifecycle.mounted]).toEqual(['merge']);
    });
    expect(document.querySelectorAll('main')).toHaveLength(1);

    // Switch directly to Split: Merge unmounts immediately before Split mounts (never 2 workspaces).
    navigateHash('#/split');
    expect(toolLifecycle.events).toContain('unmount:merge:0');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Split workspace' })).not.toBeNull();
      expect([...toolLifecycle.mounted]).toEqual(['split']);
    });
    expect(screen.queryByRole('heading', { name: 'Merge workspace' })).toBeNull();
    expect(document.querySelectorAll('main')).toHaveLength(1);
    expect(toolLifecycle.events).toContain('mount:split:1');
    expect(toolLifecycle.events.some((event) => event.endsWith(':2'))).toBe(false);

    // Browser Back to Home unmounts Split synchronously.
    navigateHash('#/');
    expect(
      screen.getByRole('heading', { name: /PDF tools that stay on your device/i }),
    ).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'Split workspace' })).toBeNull();
    expect([...toolLifecycle.mounted]).toEqual([]);
    expect(toolLifecycle.events).toContain('unmount:split:0');
  });

  it('supports deep-link routes, active nav state, and overlay placement', async () => {
    window.location.hash = '#/split';
    render(<StudioApp />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Split workspace' })).not.toBeNull(),
    );

    const activeMobileLink = document.querySelector('nav[aria-label="Tools"] a[href="#/split"]');
    expect(activeMobileLink?.getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('[data-theme-backdrop]')).not.toBeNull();

    navigateHash('#/about');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'About Folio' })).not.toBeNull(),
    );
    const aboutLink = document.querySelector('header nav a[href="#/about"]');
    expect(aboutLink?.getAttribute('aria-current')).toBe('page');
    expect(aboutLink?.className).toMatch(/bg-white\/10/);
  });

  it('keeps content visible, disables entrance transform, and preserves Back nav under prefers-reduced-motion', async () => {
    const controller = mockMatchMedia(true);
    window.location.hash = '#/merge';
    render(<StudioApp />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Merge workspace' })).not.toBeNull();
      expect([...toolLifecycle.mounted]).toEqual(['merge']);
    });

    const main = document.querySelector('main') as HTMLElement;
    expect(getComputedStyle(main).opacity).not.toBe('0');
    expect(main.style.transform).toMatch(/^(|none)$/);
    const activeLink = document.querySelector('nav[aria-label="Tools"] a[href="#/merge"]');
    expect(activeLink?.getAttribute('aria-current')).toBe('page');

    // MobileNav Home link preserves Back-to-Home navigation even after live motion changes.
    controller.setReduced(false);
    controller.setReduced(true);
    const homeBackLink = document.querySelector(
      'nav[aria-label="Tools"] a[href="#/"]',
    ) as HTMLAnchorElement;
    expect(homeBackLink.getAttribute('aria-label')).toBe('All tools');
    navigateHash('#/');
    expect(
      screen.getByRole('heading', { name: /PDF tools that stay on your device/i }),
    ).not.toBeNull();
    expect([...toolLifecycle.mounted]).toEqual([]);
    expect(toolLifecycle.events).toContain('unmount:merge:0');
  });
});
