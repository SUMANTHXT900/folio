/**
 * Home honesty + Compress-card focus tests (owned by the UI-copy lane).
 *
 * - Network copy is docs/PROJECT.md-accurate: documents never leave the
 *   device; the app shell + update check + cookieless visit counting use the
 *   network. No absolute "0 servers / never touches a server" claim may render.
 * - The reserved Compress card is visible but NOT focusable (no keyboard
 *   dead end): no tab stop, still described for AT via the virtual cursor.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LazyMotion, domMax } from 'framer-motion';
import { afterEach, describe, expect, it } from 'vitest';
import Home, { HOME_CARD_DURATION, HOME_PRESS_DURATION } from './Home';

const hadMatchMedia = typeof window.matchMedia === 'function';
const realMatchMedia = (window as unknown as Record<string, unknown>).matchMedia;

function mockReducedMotion(reduced: boolean) {
  let current = reduced;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  window.matchMedia = ((query = '') =>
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
    }) as unknown as MediaQueryList) as unknown as typeof window.matchMedia;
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

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.location.hash = '#/';
  if (hadMatchMedia) window.matchMedia = realMatchMedia as typeof window.matchMedia;
  else delete (window as unknown as Record<string, unknown>).matchMedia;
});

describe('Home network honesty', () => {
  it('states the docs-accurate guarantee without claiming zero servers', () => {
    render(<Home />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/servers touched/i);
    expect(text).not.toMatch(/nothing is uploaded/i);
    expect(text).not.toMatch(/never touch(es)? a server/i);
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

describe('Home tool motion and interaction', () => {
  it('uses short entrance and press timings without a long hover sheen', () => {
    expect(HOME_CARD_DURATION).toBeGreaterThanOrEqual(0.16);
    expect(HOME_CARD_DURATION).toBeLessThanOrEqual(0.22);
    expect(HOME_PRESS_DURATION).toBeGreaterThanOrEqual(0.08);
    expect(HOME_PRESS_DURATION).toBeLessThanOrEqual(0.12);

    render(<Home />);
    expect(document.querySelector('[class*="duration-700"]')).toBeNull();
  });

  it('navigates immediately on keyboard shortcut without an input gate', () => {
    window.location.hash = '#/';
    render(<Home />);
    fireEvent.keyDown(window, { key: '1' });
    expect(window.location.hash).toBe('#/merge');
  });

  it('keeps tool cards visible and disables transforms under prefers-reduced-motion', () => {
    mockReducedMotion(true);
    render(<Home />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(6);
    for (const link of links) {
      expect(getComputedStyle(link).opacity).not.toBe('0');
      expect(link.style.transform).toMatch(/^(|none)$/);
      const iconBox = link.firstElementChild?.firstElementChild as HTMLElement | null;
      expect(iconBox?.className).not.toMatch(/group-hover:scale-105|group-hover:-rotate-3/);
      expect(iconBox?.className).toMatch(/motion-reduce:group-hover:scale-100/);
      expect(iconBox?.className).toMatch(/motion-reduce:group-hover:rotate-0/);
    }
    const disabledCard = screen.getByTitle('Reserved for a future update');
    expect(getComputedStyle(disabledCard).opacity).not.toBe('0');
    expect(disabledCard.style.transform).toMatch(/^(|none)$/);
  });

  it('clears pointer-tilt transform when prefers-reduced-motion turns on live', async () => {
    const controller = mockReducedMotion(false);
    render(
      <LazyMotion features={domMax}>
        <Home />
      </LazyMotion>,
    );
    const firstLink = screen.getAllByRole('link')[0]!;
    fireEvent.mouseMove(firstLink, { clientX: 80, clientY: 80 });
    expect(firstLink.style.transform).toContain('perspective');

    controller.setReduced(true);
    await waitFor(() => {
      for (const link of screen.getAllByRole('link')) {
        expect(getComputedStyle(link).opacity).not.toBe('0');
        expect(link.style.transform).toMatch(/^(|none)$/);
      }
      const disabledCard = screen.getByTitle('Reserved for a future update');
      expect(getComputedStyle(disabledCard).opacity).not.toBe('0');
      expect(disabledCard.style.transform).toMatch(/^(|none)$/);
    });
  });
});
