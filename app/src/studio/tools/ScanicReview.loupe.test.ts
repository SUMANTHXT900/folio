// @vitest-environment node
/**
 * ScanicReview loupe math — pure functions, no DOM.
 *
 * Extracted from ScanicReview.test.tsx (which pays a full jsdom mount per
 * test): these three assert constants and geometry only, so they run in node
 * in ~1s instead of sharing the DOM suite's spin-up and render cost.
 */
import { describe, expect, it } from 'vitest';
import { LOUPE_SIZE, LOUPE_ZOOM, loupePosition, loupeSourceRect } from './ScanicReview';

describe('loupe math (node)', () => {
  it('magnifies the displayed image with a 96px lens', () => {
    expect(LOUPE_ZOOM).toBeGreaterThan(1);
    expect(LOUPE_SIZE).toBe(96);
  });

  it('keeps the sample centered even when most of the patch lies outside the image', () => {
    const r = loupeSourceRect(500, 400);
    expect(r.sw).toBeCloseTo(LOUPE_SIZE / LOUPE_ZOOM, 10);
    expect(r.sh).toBeCloseTo(LOUPE_SIZE / LOUPE_ZOOM, 10);
    expect(r.sx + r.sw / 2).toBeCloseTo(500, 10);
    expect(r.sy + r.sh / 2).toBeCloseTo(400, 10);
    const edge = loupeSourceRect(0, 100);
    expect(edge.sx).toBeLessThan(0);
    expect(edge.sx + edge.sw / 2).toBe(0);
    expect(edge.sy + edge.sh / 2).toBe(100);
  });

  it('loupe parks above-left of the point and stays inside the hero frame', () => {
    const pos = loupePosition(200, 200, 400, 400);
    expect(pos.left).toBe(200 - LOUPE_SIZE - 16);
    expect(pos.top).toBe(200 - LOUPE_SIZE - 16);
    expect(pos.left + LOUPE_SIZE).toBeLessThanOrEqual(400);
    expect(pos.top + LOUPE_SIZE).toBeLessThanOrEqual(400);
    const clamped = loupePosition(10, 10, 400, 400);
    expect(clamped.left).toBe(0);
    expect(clamped.top).toBe(0);
  });
});
