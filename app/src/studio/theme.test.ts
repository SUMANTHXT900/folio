/**
 * Theme contract lane (Wave 3): the 3-theme switcher's single source of truth.
 *
 * Covers coercion/defaults (`parseThemeId`, `readStoredTheme`), persistence
 * under `folio.theme`, DOM application (`data-theme`, `.dark`,
 * `meta[name="theme-color"]`), storage-blocked resilience (private mode), and
 * cross-tab `storage` events.
 *
 * The cross-tab DOM case mounts `StudioApp` on purpose: `theme.ts` only owns
 * the external store, while `StudioApp.tsx`'s seed-once-then-sync effect is
 * the production DOM presenter. Asserting the store alone would prove the
 * value changed but not that another tab's choice reaches this tab's chrome.
 */
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudioApp from './StudioApp';
import {
  DEFAULT_THEME,
  THEMES,
  THEME_META,
  THEME_STORAGE_KEY,
  applyTheme,
  getTheme,
  parseThemeId,
  readStoredTheme,
  setTheme,
  useTheme,
  type ThemeId,
} from './theme';

const pwaMocks = vi.hoisted(() => ({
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

vi.mock('./pwa/usePwaUpdate', () => ({
  usePwaUpdate: () => pwaMocks.snapshot,
  updateManager: {
    init: pwaMocks.init,
    checkForUpdates: pwaMocks.checkForUpdates,
    applyUpdate: pwaMocks.applyUpdate,
  },
}));

function themeColorMeta(): HTMLMetaElement {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  return meta;
}

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '#/';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  themeColorMeta().setAttribute('content', '#000000');
  applyTheme(DEFAULT_THEME);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  window.location.hash = '#/';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  document.querySelector('meta[name="theme-color"]')?.remove();
});

describe('parseThemeId coercion', () => {
  it('accepts exactly the three frozen ids', () => {
    expect(THEMES).toEqual(['dark-glass', 'og-paper', 'og-ink']);
    for (const id of THEMES) {
      expect(parseThemeId(id)).toBe(id);
    }
  });

  it('coerces unknown storage/DOM input to the dark-glass default', () => {
    const unknowns: unknown[] = [
      null,
      undefined,
      '',
      'light',
      'DARK-GLASS',
      ' og-paper ',
      'folio-theme',
      'neon',
      0,
      1,
      {},
      ['og-ink'],
    ];
    for (const raw of unknowns) {
      expect(parseThemeId(raw)).toBe(DEFAULT_THEME);
    }
  });
});

describe('default fallback (dark-glass)', () => {
  it('is the frozen default and a dark theme', () => {
    expect(DEFAULT_THEME).toBe('dark-glass');
    expect(THEME_META[DEFAULT_THEME].isDark).toBe(true);
  });

  it('falls back to dark-glass when storage is empty or unknown', () => {
    expect(readStoredTheme()).toBe(DEFAULT_THEME);

    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(readStoredTheme()).toBe(DEFAULT_THEME);

    localStorage.setItem(THEME_STORAGE_KEY, 'og-paper');
    expect(readStoredTheme()).toBe('og-paper');
  });

  it('falls back to dark-glass when storage access throws (private mode)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError: storage is blocked');
    });
    expect(readStoredTheme()).toBe(DEFAULT_THEME);
  });

  it('coerces an invalid applyTheme input back to the default', () => {
    applyTheme('neon' as ThemeId);
    expect(getTheme()).toBe(DEFAULT_THEME);
    expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(DEFAULT_THEME);
  });
});

describe('persistence', () => {
  it('writes every theme under folio.theme and reads it back', () => {
    for (const id of THEMES) {
      setTheme(id);
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(id);
      expect(readStoredTheme()).toBe(id);
    }
  });

  it('overwrites the previous choice instead of accumulating keys', () => {
    setTheme('og-paper');
    setTheme('og-ink');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-ink');
    expect(readStoredTheme()).toBe('og-ink');
    expect(Object.keys(localStorage)).toEqual([THEME_STORAGE_KEY]);
  });

  it('still applies the DOM when persistence throws (private mode)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError: storage is blocked');
    });
    expect(() => applyTheme('og-paper')).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('og-paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(themeColorMeta().getAttribute('content')).toBe('#faf7f2');
  });
});

describe('DOM application', () => {
  it.each([...THEMES])('writes data-theme and the .dark class for %s', (id) => {
    applyTheme(id);
    const root = document.documentElement;
    expect(root.dataset.theme).toBe(id);
    expect(root.classList.contains('dark')).toBe(THEME_META[id].isDark);
  });

  it('keeps .dark in sync when switching across the light/dark boundary', () => {
    applyTheme('og-paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    applyTheme('og-ink');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    applyTheme('og-paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    applyTheme('dark-glass');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it.each([...THEMES])('syncs meta[name="theme-color"] for %s', (id) => {
    applyTheme(id);
    expect(themeColorMeta().getAttribute('content')).toBe(THEME_META[id].themeColor);
  });

  it('publishes the three frozen theme-color values (mobile chrome parity)', () => {
    const colors = THEMES.map((id) => THEME_META[id].themeColor);
    expect(colors).toEqual(['#000000', '#faf7f2', '#17130e']);
  });

  it('applies the theme even when no theme-color meta exists', () => {
    document.querySelector('meta[name="theme-color"]')?.remove();
    expect(() => applyTheme('og-ink')).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(document.querySelector('meta[name="theme-color"]')).toBeNull();
  });
});

describe('cross-tab storage sync', () => {
  // The store attaches its `storage` listener while at least one hook is
  // subscribed (the real app always has StudioApp mounted), so these
  // store-level cases mount `useTheme` instead of dispatching into the void.
  it('follows a storage event for folio.theme and ignores unrelated keys', () => {
    applyTheme('og-paper');
    renderHook(() => useTheme());

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'folio-theme', newValue: 'og-ink' }));
    });
    expect(getTheme()).toBe('og-paper');

    act(() => {
      // The other tab's write lands in shared storage before the event fires.
      localStorage.setItem(THEME_STORAGE_KEY, 'og-ink');
      window.dispatchEvent(
        new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'og-ink' }),
      );
    });
    expect(getTheme()).toBe('og-ink');
  });

  it('coerces an invalid cross-tab value to the default', () => {
    applyTheme('og-ink');
    renderHook(() => useTheme());

    act(() => {
      // Even a garbage write lands in shared storage first (devtools, older client).
      localStorage.setItem(THEME_STORAGE_KEY, 'neon');
      window.dispatchEvent(
        new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'neon' }),
      );
    });
    expect(getTheme()).toBe(DEFAULT_THEME);
  });

  it('syncs the DOM from a storage event without replaying its own state', async () => {
    applyTheme(DEFAULT_THEME);
    render(createElement(StudioApp));
    expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);

    // A second tab already wrote og-ink: same-origin storage reflects the new
    // value before the event arrives, exactly like a real storage event.
    localStorage.setItem(THEME_STORAGE_KEY, 'og-ink');
    const writes: string[] = [];
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation((key: string, value: string) => {
        writes.push(`${key}=${value}`);
      });

    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'og-ink',
          oldValue: DEFAULT_THEME,
        }),
      );
    });

    expect(getTheme()).toBe('og-ink');
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(themeColorMeta().getAttribute('content')).toBe('#17130e');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-ink');
    // The first tab may re-persist the incoming theme, but it must never write
    // its stale local theme back over the other tab's choice.
    expect(writes).not.toContain(`${THEME_STORAGE_KEY}=${DEFAULT_THEME}`);
    expect(writes.every((entry) => entry === `${THEME_STORAGE_KEY}=og-ink`)).toBe(true);
    setItem.mockRestore();
  });

  it('ignores a stale queued event after a newer theme already landed', () => {
    applyTheme('og-ink');
    renderHook(() => useTheme());

    act(() => {
      // Live storage holds the newer og-ink; a delayed event still carrying
      // an older og-paper payload must not replay over it.
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'og-paper',
          oldValue: DEFAULT_THEME,
        }),
      );
    });

    expect(getTheme()).toBe('og-ink');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-ink');
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(themeColorMeta().getAttribute('content')).toBe('#17130e');
  });

  it('applies a valid cross-tab event with strict zero localStorage writes', async () => {
    // Capture the real writer so the simulated other-tab write below is not
    // counted as a write from this tab.
    const otherTabSetItem = Storage.prototype.setItem;
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    render(createElement(StudioApp));
    expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);

    await act(async () => {
      // The other tab's write is already in shared same-origin storage when
      // its event arrives here — this tab only has to present it.
      otherTabSetItem.call(localStorage, THEME_STORAGE_KEY, 'og-ink');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'og-ink',
          oldValue: DEFAULT_THEME,
        }),
      );
    });

    expect(getTheme()).toBe('og-ink');
    expect(document.documentElement.dataset.theme).toBe('og-ink');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(themeColorMeta().getAttribute('content')).toBe('#17130e');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('og-ink');
    // The mount seed and the cross-tab apply path are DOM-only: never persist.
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});
