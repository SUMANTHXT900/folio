// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatIso } from './format';

const BUILD_ISO = '2026-06-15T12:00:00.000Z';

describe('formatIso', () => {
  it('renders a valid ISO stamp with month name, year, and time', () => {
    const rendered = formatIso(BUILD_ISO);
    expect(rendered).toMatch(/[A-Za-z]{3,}/);
    expect(rendered).toContain('2026');
    expect(rendered).toMatch(/\d{1,2}:\d{2}/);
  });

  it('joins the locale date and locale time of that instant with a middot', () => {
    const local = new Date(BUILD_ISO);
    const dateText = local.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timeText = local.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    expect(formatIso(BUILD_ISO)).toBe(`${dateText} · ${timeText}`);
  });

  it('keeps both halves distinguishable (a date-only or time-only stamp regresses)', () => {
    // Same clock time, next day: only the date half can tell these apart.
    expect(formatIso(BUILD_ISO)).not.toBe(formatIso('2026-06-16T12:00:00.000Z'));
    // Same day, later clock time: only the time half can tell these apart.
    expect(formatIso(BUILD_ISO)).not.toBe(formatIso('2026-06-15T15:00:00.000Z'));
  });

  it('passes invalid input through unchanged', () => {
    expect(formatIso('not-a-date')).toBe('not-a-date');
    expect(formatIso('')).toBe('');
  });
});
