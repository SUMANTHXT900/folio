/**
 * StudioApp lane tests: theme toggle semantics, MobileNav Compress parity,
 * nav-mask focus handling, ToolFallback stall path, and chunk-regex parity
 * with `studio/components/ui.tsx`.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudioApp, {
  MobileNav,
  ROUTE_CHUNK_RE,
  TOOL_FALLBACK_STALL_MS,
  ToolFallback,
  isRouteChunkError,
} from './StudioApp';
import { isStaleChunkError } from './components/ui';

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

function mockMatchMedia() {
  const impl = () =>
    ({
      matches: false,
      media: '',
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  window.matchMedia = impl as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  localStorage.setItem('folio-theme', 'light');
  window.location.hash = '#/';
  mockMatchMedia();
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
