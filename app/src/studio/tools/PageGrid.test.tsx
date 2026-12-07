/**
 * Healed-row resync tests (`usePreviewSrc` in `PageGrid.tsx`).
 *
 * Rows heal a dead blob URL by re-materializing it from the retained File
 * handle; when the canonical URL later changes (rotation re-import, thumb
 * arrival) the row must adopt the new URL and revoke the healed one —
 * never stick on a stale heal.
 */
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const reorderCapture = vi.hoisted(() => ({
  onReorder: null as null | ((values: string[]) => void),
  items: new Map<
    string,
    {
      onDragStart?: () => void;
      onDragEnd?: () => void;
      opacity?: number;
    }
  >(),
}));

vi.mock('framer-motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('framer-motion')>();
  const Group = ({ onReorder, ...rest }: React.ComponentProps<typeof actual.Reorder.Group>) => {
    reorderCapture.onReorder = onReorder as (values: string[]) => void;
    return <actual.Reorder.Group onReorder={onReorder} {...rest} />;
  };
  const Item = (props: React.ComponentProps<typeof actual.Reorder.Item>) => {
    const animate = props.animate as { opacity?: number } | undefined;
    reorderCapture.items.set(String(props.value), {
      onDragStart: props.onDragStart as (() => void) | undefined,
      onDragEnd: props.onDragEnd as (() => void) | undefined,
      opacity: animate?.opacity,
    });
    return <actual.Reorder.Item {...props} />;
  };
  return {
    ...actual,
    Reorder: {
      ...actual.Reorder,
      Group,
      Item,
    },
  };
});

import { PageGrid, nextClockwiseAngle } from './PageGrid';
import { createPage } from './imagePages';

let counter = 0;
const created: string[] = [];
const revoked: string[] = [];

beforeEach(() => {
  counter = 100;
  created.length = 0;
  revoked.length = 0;
  reorderCapture.onReorder = null;
  reorderCapture.items.clear();
  URL.createObjectURL = vi.fn(() => {
    counter += 1;
    const url = `blob:mock-${counter}`;
    created.push(url);
    return url;
  }) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn((url: string) => {
    revoked.push(url);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function pageWith(previewUrl: string, name = 'a.jpg') {
  return {
    ...createPage({
      id: 'p1',
      source: 'upload' as const,
      file: new File(['img'], name, { type: 'image/jpeg' }),
      name,
    }),
    previewUrl,
    thumbUrl: '',
  };
}

describe('PageGrid healed-row resync', () => {
  it('adopts the new canonical URL post-heal and revokes the healed URL', () => {
    const noop = () => undefined;
    const { rerender } = render(
      <PageGrid
        pages={[pageWith('blob:old')]}
        onMove={noop}
        onReorder={noop}
        onRemove={noop}
        onRotate={noop}
      />,
    );
    const img = screen.getByAltText(/Page 1 preview/) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:old');
    // Kill the preview: the row heals from the File handle.
    act(() => {
      fireEvent.error(img);
    });
    const healedSrc = (screen.getByAltText(/Page 1 preview/) as HTMLImageElement).getAttribute(
      'src',
    );
    expect(healedSrc).toMatch(/^blob:mock-/);
    expect(healedSrc).not.toBe('blob:old');
    // Canonical changes (rotation re-import mints a fresh URL): the row
    // must adopt it and revoke the heal.
    rerender(
      <PageGrid
        pages={[pageWith('blob:new')]}
        onMove={noop}
        onReorder={noop}
        onRemove={noop}
        onRotate={noop}
      />,
    );
    expect((screen.getByAltText(/Page 1 preview/) as HTMLImageElement).getAttribute('src')).toBe(
      'blob:new',
    );
    expect(revoked).toContain(healedSrc);
  });

  it('keeps the heal when the canonical URL has not changed', () => {
    const noop = () => undefined;
    const { rerender } = render(
      <PageGrid
        pages={[pageWith('blob:old')]}
        onMove={noop}
        onReorder={noop}
        onRemove={noop}
        onRotate={noop}
      />,
    );
    const img = screen.getByAltText(/Page 1 preview/) as HTMLImageElement;
    act(() => {
      fireEvent.error(img);
    });
    const healedSrc = (screen.getByAltText(/Page 1 preview/) as HTMLImageElement).getAttribute(
      'src',
    );
    rerender(
      <PageGrid
        pages={[pageWith('blob:old')]}
        onMove={noop}
        onReorder={noop}
        onRemove={noop}
        onRotate={noop}
      />,
    );
    // No canonical change → the heal sticks, nothing revoked.
    expect((screen.getByAltText(/Page 1 preview/) as HTMLImageElement).getAttribute('src')).toBe(
      healedSrc,
    );
    expect(revoked).not.toContain(healedSrc);
  });
});

describe('PageGrid direct-action motion & large-batch caps', () => {
  it('advances clockwise visual angle monotonically through 270° → 0° (no 270° rewind)', () => {
    let visual = 0;
    visual = nextClockwiseAngle(visual, 90);
    expect(visual).toBe(90);
    visual = nextClockwiseAngle(visual, 180);
    expect(visual).toBe(180);
    visual = nextClockwiseAngle(visual, 270);
    expect(visual).toBe(270);
    visual = nextClockwiseAngle(visual, 0);
    expect(visual).toBe(360);
    visual = nextClockwiseAngle(visual, 90);
    expect(visual).toBe(450);
  });

  it('applies content-visibility cap on >30-page batches and renders under reduced motion', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const pages = Array.from({ length: 32 }, (_, i) => ({
        ...createPage({
          id: `p-${i}`,
          source: 'upload' as const,
          file: new File(['img'], `p-${i}.jpg`, { type: 'image/jpeg' }),
          name: `p-${i}.jpg`,
        }),
        previewUrl: `blob:p-${i}`,
        thumbUrl: `blob:t-${i}`,
      }));
      const noop = () => undefined;
      const { container } = render(
        <PageGrid pages={pages} onMove={noop} onReorder={noop} onRemove={noop} onRotate={noop} />,
      );
      const items = container.querySelectorAll('ul[aria-label="Pages in PDF order"] > li');
      expect(items).toHaveLength(32);
      expect(items[0]?.className).toContain('[content-visibility:auto]');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});

describe('PageGrid drag state across reorder and cancel/removal', () => {
  it('keeps sibling dim state active through Reorder.Group onReorder until onDragEnd', () => {
    const initial = [pageWith('blob:1', 'a.jpg'), { ...pageWith('blob:2', 'b.jpg'), id: 'p2' }];
    const onReorder = vi.fn();
    const noop = () => undefined;
    const { rerender } = render(
      <PageGrid
        pages={initial}
        onMove={noop}
        onReorder={onReorder}
        onRemove={noop}
        onRotate={noop}
      />,
    );

    expect(reorderCapture.items.get('p1')?.opacity).toBe(1);
    expect(reorderCapture.items.get('p2')?.opacity).toBe(1);

    // Drag starts on p1: p2 dims immediately.
    act(() => {
      reorderCapture.items.get('p1')?.onDragStart?.();
    });
    expect(reorderCapture.items.get('p1')?.opacity).toBe(1);
    expect(reorderCapture.items.get('p2')?.opacity).toBe(0.55);

    // Crossing a sibling fires onReorder mid-drag: order updates, p2 must remain dimmed.
    act(() => {
      reorderCapture.onReorder?.(['p2', 'p1']);
    });
    expect(onReorder).toHaveBeenCalledWith(['p2', 'p1']);
    rerender(
      <PageGrid
        pages={[initial[1]!, initial[0]!]}
        onMove={noop}
        onReorder={onReorder}
        onRemove={noop}
        onRotate={noop}
      />,
    );
    expect(reorderCapture.items.get('p1')?.opacity).toBe(1);
    expect(reorderCapture.items.get('p2')?.opacity).toBe(0.55);

    // Only onDragEnd clears the lift/dim state.
    act(() => {
      reorderCapture.items.get('p1')?.onDragEnd?.();
    });
    expect(reorderCapture.items.get('p1')?.opacity).toBe(1);
    expect(reorderCapture.items.get('p2')?.opacity).toBe(1);
  });

  it('clears sibling dim state when dragged page is removed or window blurs without onDragEnd', () => {
    const p1 = pageWith('blob:1', 'a.jpg');
    const p2 = { ...pageWith('blob:2', 'b.jpg'), id: 'p2' };
    const noop = () => undefined;
    const { rerender } = render(
      <PageGrid pages={[p1, p2]} onMove={noop} onReorder={noop} onRemove={noop} onRotate={noop} />,
    );

    act(() => {
      reorderCapture.items.get('p1')?.onDragStart?.();
    });
    expect(reorderCapture.items.get('p2')?.opacity).toBe(0.55);

    // Removing the dragged page mid-gesture clears dim state on remaining rows.
    rerender(
      <PageGrid pages={[p2]} onMove={noop} onReorder={noop} onRemove={noop} onRotate={noop} />,
    );
    expect(reorderCapture.items.get('p2')?.opacity).toBe(1);

    // Re-add p1, start drag on p2, then blur window without onDragEnd.
    rerender(
      <PageGrid pages={[p1, p2]} onMove={noop} onReorder={noop} onRemove={noop} onRotate={noop} />,
    );
    act(() => {
      reorderCapture.items.get('p2')?.onDragStart?.();
    });
    expect(reorderCapture.items.get('p1')?.opacity).toBe(0.55);

    act(() => {
      fireEvent.blur(window);
    });
    expect(reorderCapture.items.get('p1')?.opacity).toBe(1);
    expect(reorderCapture.items.get('p2')?.opacity).toBe(1);
  });
});
