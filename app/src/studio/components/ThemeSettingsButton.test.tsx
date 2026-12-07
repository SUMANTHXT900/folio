/**
 * ThemeSettingsButton lane: the header appearance popover contract.
 *
 * - The gear toggles the dialog with `aria-expanded` / `aria-controls` wired.
 * - Escape and outside pointerdown dismiss it and return focus to the gear;
 *   an outside pointerdown on an interactive element keeps its own focus.
 * - Opening moves focus to the active theme card (focus-managed popover).
 * - Each of the three cards applies its theme instantly (`data-theme`,
 *   `.dark`, `meta[name="theme-color"]`, `localStorage`) and exposes
 *   `aria-pressed` on the active card only.
 *
 * `MotionGlobalConfig.skipAnimations` keeps the `AnimatePresence` exit
 * deterministic in jsdom: the popover must unmount without waiting on the
 * 160ms transition, and tests must not depend on wall-clock animation time.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ThemeSettingsButton from './ThemeSettingsButton';
import { DEFAULT_THEME, THEMES, THEME_META, THEME_STORAGE_KEY, applyTheme } from '../theme';
import type { ThemeId } from '../theme';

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

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  themeColorMeta().setAttribute('content', '#000000');
  applyTheme(DEFAULT_THEME);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.classList.remove('dark');
  document.querySelector('meta[name="theme-color"]')?.remove();
});

function renderGear(): HTMLElement {
  render(<ThemeSettingsButton />);
  return screen.getByRole('button', { name: 'Appearance settings' });
}

function themeOption(id: ThemeId): HTMLElement {
  // Testing Library joins the card's nested spans without separators
  // ("Dark GlassDefaultObsidian & cyan"), so prefix-match the label only.
  return screen.getByRole('button', { name: new RegExp(`^${THEME_META[id].label}`, 'i') });
}

async function openFrom(gear: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(gear);
  const dialog = await screen.findByRole('dialog');
  expect(gear.getAttribute('aria-expanded')).toBe('true');
  return dialog;
}

describe('open and close', () => {
  it('starts closed with no dialog relationship', () => {
    const gear = renderGear();
    expect(gear.getAttribute('aria-haspopup')).toBe('dialog');
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    expect(gear.getAttribute('aria-controls')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens and closes from the gear button', async () => {
    const gear = renderGear();
    const dialog = await openFrom(gear);
    expect(dialog.getAttribute('aria-label')).toBe('Appearance');
    expect(gear.getAttribute('aria-controls')).toBe(dialog.id);

    fireEvent.click(gear);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    expect(gear.getAttribute('aria-controls')).toBeNull();
  });

  it('closes on Escape and restores focus to the gear', async () => {
    const gear = renderGear();
    await openFrom(gear);
    await waitFor(() => expect(document.activeElement).toBe(themeOption(DEFAULT_THEME)));

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(gear);
  });

  it('closes on an outside pointerdown and restores focus to the gear', async () => {
    const gear = renderGear();
    await openFrom(gear);

    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(gear);
  });

  it('ignores pointerdowns inside the popover', async () => {
    const gear = renderGear();
    const dialog = await openFrom(gear);

    fireEvent.pointerDown(dialog);
    expect(screen.queryByRole('dialog')).not.toBeNull();

    // The listener is still live after the inside click.
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('leaves focus on an outside interactive target', async () => {
    const outside = document.createElement('button');
    outside.textContent = 'Outside';
    document.body.append(outside);
    try {
      const gear = renderGear();
      await openFrom(gear);
      outside.focus();

      fireEvent.pointerDown(outside);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it('closes from the × button and restores focus to the gear', async () => {
    const gear = renderGear();
    await openFrom(gear);

    fireEvent.click(screen.getByRole('button', { name: 'Close appearance settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(gear);
  });
});

describe('theme selection', () => {
  it('marks the active theme pressed and focuses its card on open', async () => {
    applyTheme('og-ink');
    const gear = renderGear();
    await openFrom(gear);

    expect(themeOption('og-ink').getAttribute('aria-pressed')).toBe('true');
    expect(themeOption('og-paper').getAttribute('aria-pressed')).toBe('false');
    expect(themeOption('dark-glass').getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(themeOption('og-ink')));
  });

  it('shows the Default badge only on dark-glass', async () => {
    const gear = renderGear();
    await openFrom(gear);

    expect(screen.getByText('Default').closest('button')).toBe(themeOption('dark-glass'));
    expect(screen.getAllByText('Default')).toHaveLength(1);
  });

  it.each([...THEMES])('applies and persists %s from its card', async (id) => {
    const gear = renderGear();
    await openFrom(gear);

    const option = themeOption(id);
    fireEvent.click(option);

    expect(option.getAttribute('aria-pressed')).toBe('true');
    for (const other of THEMES.filter((theme) => theme !== id)) {
      expect(themeOption(other).getAttribute('aria-pressed')).toBe('false');
    }
    expect(document.documentElement.dataset.theme).toBe(id);
    expect(document.documentElement.classList.contains('dark')).toBe(THEME_META[id].isDark);
    expect(themeColorMeta().getAttribute('content')).toBe(THEME_META[id].themeColor);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(id);
    // Picking a theme is compare-and-pick: the popover stays open.
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });
});

describe('selection highlight', () => {
  it('anchors the active card with a constrained edge accent on tool routes', async () => {
    const gear = renderGear();
    await openFrom(gear);

    const active = themeOption(DEFAULT_THEME);
    const highlight = active.querySelector('[data-pick-highlight="header"]');
    expect(highlight?.getAttribute('data-pick-variant')).toBe('edge');
    expect(highlight?.getAttribute('aria-hidden')).toBe('true');
  });

  it('uses the full traveling glow on Home/About routes', async () => {
    render(<ThemeSettingsButton allowMotion />);
    const gear = screen.getByRole('button', { name: 'Appearance settings' });
    fireEvent.click(gear);
    await screen.findByRole('dialog');

    const active = themeOption(DEFAULT_THEME);
    const highlight = active.querySelector('[data-pick-highlight="header"]');
    expect(highlight?.getAttribute('data-pick-variant')).toBe('full');
  });
});
