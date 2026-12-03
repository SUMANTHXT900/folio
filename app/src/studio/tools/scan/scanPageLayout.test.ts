import { describe, expect, it } from 'vitest';
import { scanPageLayout } from './scanPageLayout';

describe('scanner output page placement', () => {
  it('fills a Fit page with the prepared pixels', () => {
    expect(scanPageLayout(2500, 1875, 'fit')).toEqual({
      width: 1875,
      height: 1406.25,
      imageWidth: 1875,
      imageHeight: 1406.25,
      x: 0,
      y: 0,
    });
  });

  it('centers a landscape image on portrait A4 with no added margins', () => {
    const page = scanPageLayout(2500, 1875, 'standard');
    expect(page).toMatchObject({
      width: 595.28,
      height: 841.89,
      imageWidth: 595.28,
      imageHeight: 446.46,
      x: 0,
    });
    expect(page.y).toBeCloseTo(197.72, 2);
  });
});
