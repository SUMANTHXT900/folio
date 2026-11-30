/**
 * Studio service pure unit tests — default node env, zero DOM.
 *
 * Non-DOM logic moved out of folio.test.ts (jsdom): error mapping,
 * formatting, stripping, PDF magic, bounded pools, MIME chain, fake-canvas
 * encode. DOM-gated download/share/cache/preflight stay in folio.test.ts.
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeThumbCanvases,
  formatDurationMs,
  isPdfBytes,
  runBoundedPool,
  selectThumbMimeChain,
  studioStripExt,
  toStudioError,
} from './folio';

describe('toStudioError', () => {
  it('maps known codes to human messages and preserves the code', () => {
    const error = toStudioError(
      { code: 'PAGE_OUT_OF_RANGE', message: 'raw', details: 'page=99' },
      'pdf.extract_pages',
    );
    expect(error.code).toBe('PAGE_OUT_OF_RANGE');
    expect(error.message).toContain('outside the document');
    expect(error.message).not.toContain('raw');
    expect(error.details).toBe('page=99');
    expect(error.operation).toBe('pdf.extract_pages');
    expect(error).toBeInstanceOf(Error);
  });

  it('preserves the raw engine message and details for secondary display', () => {
    const error = toStudioError(
      { code: 'PAGE_OUT_OF_RANGE', message: 'entry 1 references page 999', details: 'page=999' },
      'pdf.extract_pages',
    );
    expect(error.engineMessage).toBe('entry 1 references page 999');
    expect(error.details).toBe('page=999');
  });

  it('passes cancellation through recognizably', () => {
    const error = toStudioError({ code: 'CANCELLED' }, 'pdf.merge');
    expect(error.code).toBe('CANCELLED');
    expect(error.message).toMatch(/cancel/i);
  });

  it('maps rendering and thumbnail codes to friendly text with codes preserved', () => {
    const codes = [
      'RENDER_INVALID_INPUT',
      'RENDER_DOCUMENT_FAILED',
      'RENDER_INVALID_PAGE',
      'RENDER_PAGE_FAILED',
      'RENDER_INTERNAL',
      'RENDER_CLOSED',
      'THUMBNAIL_INVALID_INPUT',
      'THUMBNAIL_INVALID_PAGE',
      'THUMBNAIL_CLOSED',
      'THUMBNAIL_RENDER_FAILED',
      'THUMBNAIL_INTERNAL',
    ];
    for (const code of codes) {
      const error = toStudioError({ code, message: 'raw engine text' }, 'pdf.inspect');
      expect(error.code).toBe(code);
      expect(error.message.length).toBeGreaterThan(0);
      // Friendly primary line, never the raw render message…
      expect(error.message).not.toContain('raw engine text');
      // …with the raw text retained as secondary detail.
      expect(error.engineMessage).toBe('raw engine text');
      expect(error.operation).toBe('pdf.inspect');
    }
  });

  it('maps render/thumbnail cancellations like CANCELLED', () => {
    for (const code of ['RENDER_CANCELLED', 'THUMBNAIL_CANCELLED']) {
      const error = toStudioError({ code, message: 'interrupted' }, 'pdf.merge');
      expect(error.code).toBe(code);
      expect(error.message).toMatch(/cancel/i);
    }
  });

  it('falls back safely for unknown shapes', () => {
    const error = toStudioError({}, 'pdf.rotate');
    expect(error.code).toBe('INTERNAL');
    expect(error.message.length).toBeGreaterThan(0);
  });
});

describe('formatDurationMs', () => {
  it('formats sub-second durations as ms', () => {
    expect(formatDurationMs(0)).toBe('0ms');
    expect(formatDurationMs(380)).toBe('380ms');
  });

  it('formats second-scale durations with two decimals', () => {
    expect(formatDurationMs(1240)).toBe('1.24s');
    expect(formatDurationMs(18400)).toBe('18.40s');
  });
});

describe('studioStripExt', () => {
  it('strips common extensions', () => {
    expect(studioStripExt('report.pdf')).toBe('report');
    expect(studioStripExt('UPPER.PDF')).toBe('UPPER');
    expect(studioStripExt('no-ext')).toBe('no-ext');
  });
});

describe('isPdfBytes', () => {
  const header = (extra: number[] = []): Uint8Array =>
    new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, ...extra]);

  it('accepts a plain header', () => {
    expect(isPdfBytes(header([0x31, 0x2e, 0x34]))).toBe(true);
  });

  it('accepts a BOM-prefixed header', () => {
    expect(isPdfBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...header()]))).toBe(true);
  });

  it('accepts whitespace/newline-prefixed headers', () => {
    expect(isPdfBytes(new Uint8Array([0x20, 0x0a, ...header()]))).toBe(true);
  });

  it('accepts tiny-but-well-formed headers (only >=5 bytes required)', () => {
    expect(isPdfBytes(header())).toBe(true);
    expect(header().length).toBe(5);
  });

  it('rejects empty, truncated, and non-PDF input', () => {
    expect(isPdfBytes(new Uint8Array([]))).toBe(false);
    expect(isPdfBytes(new Uint8Array([0x25, 0x50, 0x44]))).toBe(false);
    expect(isPdfBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe(false);
    expect(isPdfBytes(new Uint8Array([0x20, 0x20, 0x20, 0x20, 0x20, 0x20]))).toBe(false);
  });
});

describe('encodeThumbCanvases', () => {
  interface FakeCanvas {
    width: number;
    height: number;
    tag: number;
  }

  interface FakeItem {
    canvas: FakeCanvas;
    pageNumber: number;
  }

  type ServiceItem = { canvas: HTMLCanvasElement; pageNumber: number };

  const toItems = (tags: number[]): FakeItem[] =>
    tags.map((tag) => ({ canvas: { width: 40, height: 40, tag }, pageNumber: tag + 1 }));

  const asServiceItems = (items: FakeItem[]): ServiceItem[] => items as unknown as ServiceItem[];

  const readTag = (canvas: HTMLCanvasElement): number => (canvas as unknown as FakeCanvas).tag;

  const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  it('encodes with bounded concurrency while preserving input order', async () => {
    const items = toItems([0, 1, 2, 3, 4]);
    let inFlight = 0;
    let maxInFlight = 0;
    const urls = await encodeThumbCanvases(asServiceItems(items), 2, async (canvas) => {
      const tag = readTag(canvas);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        // Reverse delays: later inputs finish first, so input order in the
        // output proves order restoration rather than completion order.
        await delay((4 - tag) * 5);
        return `blob:${tag}`;
      } finally {
        inFlight -= 1;
      }
    });
    expect(urls).toEqual(['blob:0', 'blob:1', 'blob:2', 'blob:3', 'blob:4']);
    expect(maxInFlight).toBe(2);
    for (const item of items) {
      expect(item.canvas.width).toBe(0);
      expect(item.canvas.height).toBe(0);
    }
  });

  it('rethrows the first encode error after releasing every canvas', async () => {
    const items = toItems([0, 1, 2]);
    const failure = new Error('encode blew up');
    await expect(
      encodeThumbCanvases(asServiceItems(items), 2, async (canvas) => {
        const tag = readTag(canvas);
        await delay(tag * 5);
        if (tag === 0) {
          throw failure;
        }
        return `blob:${tag}`;
      }),
    ).rejects.toBe(failure);
    for (const item of items) {
      expect(item.canvas.width).toBe(0);
      expect(item.canvas.height).toBe(0);
    }
  });

  it('handles empty input and oversized concurrency', async () => {
    await expect(encodeThumbCanvases([], 2, async () => 'x')).resolves.toEqual([]);
    const items = toItems([0]);
    await expect(
      encodeThumbCanvases(asServiceItems(items), 99, async () => 'blob:only'),
    ).resolves.toEqual(['blob:only']);
    expect(items[0].canvas.width).toBe(0);
  });
});

describe('encodeThumbCanvases cancellation', () => {
  interface FakeCanvas {
    width: number;
    height: number;
  }

  const toItems = (count: number): Array<{ canvas: FakeCanvas; pageNumber: number }> =>
    Array.from({ length: count }, (_, i) => ({
      canvas: { width: 40, height: 40 },
      pageNumber: i + 1,
    }));

  const asServiceItems = (
    items: Array<{ canvas: FakeCanvas; pageNumber: number }>,
  ): Array<{ canvas: HTMLCanvasElement; pageNumber: number }> =>
    items as unknown as Array<{ canvas: HTMLCanvasElement; pageNumber: number }>;

  const revoked: string[] = [];

  beforeEach(() => {
    revoked.length = 0;
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('aborts before any encode when already cancelled, releasing canvases', async () => {
    const items = toItems(3);
    const encodeOne = vi.fn(async () => 'blob:x');
    await expect(
      encodeThumbCanvases(asServiceItems(items), 2, encodeOne, () => true),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(encodeOne).not.toHaveBeenCalled();
    for (const item of items) {
      expect(item.canvas.width).toBe(0);
      expect(item.canvas.height).toBe(0);
    }
    expect(revoked).toEqual([]);
  });

  it('revokes minted URLs and releases unclaimed canvases on a mid-run abort', async () => {
    const items = toItems(5);
    let calls = 0;
    const encodeOne = async (): Promise<string> => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return `blob:${calls}`;
    };
    await expect(
      encodeThumbCanvases(asServiceItems(items), 1, encodeOne, () => calls >= 2),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    // Exactly the two minted URLs are revoked — nothing orphaned, and no
    // cache write could have happened (the throw precedes it).
    expect(revoked).toEqual(['blob:1', 'blob:2']);
    for (const item of items) {
      expect(item.canvas.width).toBe(0);
      expect(item.canvas.height).toBe(0);
    }
  });
});

describe('studioThumb dead path', () => {
  it('has no single-thumb helper — windows use bounded encodeThumbCanvases', async () => {
    const mod = (await import('./folio')) as Record<string, unknown>;
    expect(mod['studioThumb']).toBeUndefined();
    expect(typeof mod['studioThumbWindow']).toBe('function');
    expect(typeof mod['encodeThumbCanvases']).toBe('function');
  });
});

describe('runBoundedPool (P3 item 6 intake fan-out)', () => {
  const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  it('preserves input order under out-of-order completion', async () => {
    const out = await runBoundedPool(
      [0, 1, 2, 3],
      async (item) => {
        await delay((3 - item) * 5);
        return `doc-${item}`;
      },
      4,
    );
    expect(out).toEqual(['doc-0', 'doc-1', 'doc-2', 'doc-3']);
  });

  it('bounds concurrency without serializing', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await runBoundedPool(
      [0, 1, 2, 3, 4, 5],
      async (item) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          await delay(5);
          return item;
        } finally {
          inFlight -= 1;
        }
      },
      3,
    );
    expect(out).toEqual([0, 1, 2, 3, 4, 5]);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it('throws the first error and never starts queued items afterwards', async () => {
    const started: number[] = [];
    const failure = new Error('intake file 1 unreadable');
    await expect(
      runBoundedPool(
        [0, 1, 2, 3, 4],
        async (item) => {
          started.push(item);
          await delay(item === 0 ? 20 : 1);
          if (item === 0) {
            throw failure;
          }
          return item;
        },
        1,
      ),
    ).rejects.toBe(failure);
    // Serial lane: the failure settled before any later item was claimed.
    expect(started).toEqual([0]);
  });

  it('handles empty input and degenerate concurrency as serial', async () => {
    await expect(runBoundedPool([], async (x: number) => x, 3)).resolves.toEqual([]);
    const seen: number[] = [];
    await expect(
      runBoundedPool(
        [0, 1],
        async (item) => {
          seen.push(item);
          return item;
        },
        0,
      ),
    ).resolves.toEqual([0, 1]);
    expect(seen).toEqual([0, 1]);
  });
});

describe('selectThumbMimeChain (P3 item 3 encoder detect)', () => {
  it('keeps the historical webp→jpeg→png chain when nothing is missing', () => {
    expect(selectThumbMimeChain(new Set())).toEqual([
      { mime: 'image/webp', quality: 0.85 },
      { mime: 'image/jpeg', quality: 0.85 },
      { mime: 'image/png' },
    ]);
  });

  it('skips session-known-missing encoders in order', () => {
    expect(selectThumbMimeChain(new Set(['image/webp']))).toEqual([
      { mime: 'image/jpeg', quality: 0.85 },
      { mime: 'image/png' },
    ]);
    expect(selectThumbMimeChain(new Set(['image/webp', 'image/jpeg']))).toEqual([
      { mime: 'image/png' },
    ]);
  });

  it('never returns an empty chain — PNG is the last resort', () => {
    expect(selectThumbMimeChain(new Set(['image/webp', 'image/jpeg', 'image/png']))).toEqual([
      { mime: 'image/png' },
    ]);
  });
});
