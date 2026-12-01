/**
 * Home honesty + Compress-card focus tests (owned by the UI-copy lane).
 *
 * - Network copy is docs/PROJECT.md-accurate: documents never leave the
 *   device; the app shell + update check + cookieless visit counting use the
 *   network. No absolute "0 servers / never touches a server" claim may render.
 * - The reserved Compress card is visible but NOT focusable (no keyboard
 *   dead end): no tab stop, still described for AT via the virtual cursor.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Home from './Home';

afterEach(() => {
  cleanup();
});

describe('Home network honesty', () => {
  it('never claims zero servers / nothing uploaded', () => {
    render(<Home />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/servers touched/i);
    expect(text).not.toMatch(/nothing is uploaded/i);
    expect(text).not.toMatch(/never touch(es)? a server/i);
  });

  it('states the docs-accurate guarantee with the network nuance', () => {
    render(<Home />);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/never leave your device/i);
    expect(text).toMatch(/cookieless visit counting use the network/i);
  });
});

describe('Home Compress card', () => {
  it('is visible but out of the tab order (no keyboard dead end)', () => {
    render(<Home />);
    const card = screen.getByTitle('Reserved for a future update');
    expect(card.tagName).toBe('DIV');
    expect(card.getAttribute('tabindex')).toBeNull();
    expect(card.getAttribute('aria-disabled')).toBe('true');
    expect(card.getAttribute('aria-describedby')).toMatch(/tool-desc-compress/);
  });
});

describe('Home usage hero (D23)', () => {
  it('promotes Merge to a 2x2 hero when the device has no usage data', () => {
    localStorage.clear();
    render(<Home />);
    // The badge is a measurement, so it only exists on the hero — and zero
    // data still has a hero (Merge), per D23. Without it the grid loses its
    // 2x2 anchor and the tall slot lands on an accidental card.
    expect(screen.getByText('Most used')).toBeTruthy();
    const hero = screen.getByTitle(/^Merge \(shortcut: 1\)$/);
    expect(hero.closest('li')?.className).toMatch(/col-span-2/);
    // Images keeps the editorial second slot.
    const cards = screen.getAllByRole('link');
    expect(cards[0]?.getAttribute('href')).toBe('#/merge');
    expect(cards[1]?.getAttribute('href')).toBe('#/images');
  });
});
