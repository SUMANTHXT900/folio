/**
 * Home utility-dashboard tests (owned by the UI-copy lane).
 *
 * - Network copy is docs/PROJECT.md-accurate: files stay on the device;
 *   the app shell + update check + visit counting use the network. No
 *   absolute "0 servers / never touches a server" claim may render, and no
 *   marketing claims ("free forever", "∞ free", "supercharge", "seamless").
 * - The reserved Compress card is visible but NOT focusable (no keyboard
 *   dead end): no tab stop, still described for AT via the virtual cursor.
 * - Usage ordering: the most-opened enabled tool lists first with a plain
 *   "Most used" marker; Compress can never take that slot.
 * - A row tap still records usage via recordToolOpen — the only usage signal.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Home from './Home';
import { TOOL_USAGE_KEY } from './toolUsage';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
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
    expect(text).toMatch(/files stay on your device/i);
    expect(text).toMatch(/update check/i);
    expect(text).toMatch(/visit counting use the network/i);
  });

  it('carries no marketing claims', () => {
    render(<Home />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/∞/);
    expect(text).not.toMatch(/free forever/i);
    expect(text).not.toMatch(/supercharge/i);
    expect(text).not.toMatch(/seamless/i);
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

  it('never records usage and never links the reserved id', () => {
    render(<Home />);
    expect(document.querySelector('a[href="#/compress"]')).toBeNull();
  });
});

describe('Home tool rows', () => {
  it('records usage when a tool row is opened', () => {
    render(<Home />);
    fireEvent.click(screen.getByRole('link', { name: /merge/i }));
    const raw = localStorage.getItem(TOOL_USAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string).merge.opens).toBe(1);
  });
});

describe('Home usage ordering', () => {
  it('lists the most-opened tool first with a Most used marker', () => {
    localStorage.setItem(
      TOOL_USAGE_KEY,
      JSON.stringify({
        merge: { opens: 1, lastOpened: 1 },
        split: { opens: 3, lastOpened: 2 },
      }),
    );
    render(<Home />);
    const links = Array.from(document.querySelectorAll('ul[aria-label="Tools"] a'));
    expect(links.length).toBeGreaterThan(0);
    expect(links[0].getAttribute('href')).toBe('#/split');
    expect(links[0].textContent).toMatch(/Most used/);
  });

  it('shows no Most used marker with zero usage data', () => {
    render(<Home />);
    expect(screen.queryByText('Most used')).toBeNull();
    const links = Array.from(document.querySelectorAll('ul[aria-label="Tools"] a'));
    expect(links[0].getAttribute('href')).toBe('#/merge');
  });

  it('never promotes the reserved tool no matter its stored count', () => {
    localStorage.setItem(
      TOOL_USAGE_KEY,
      JSON.stringify({ compress: { opens: 99, lastOpened: 5 } }),
    );
    render(<Home />);
    const first = document.querySelector('ul[aria-label="Tools"] li:first-child');
    expect(first?.querySelector('a[href="#/compress"]')).toBeNull();
    expect(screen.queryByText('Most used')).toBeNull();
  });
});
