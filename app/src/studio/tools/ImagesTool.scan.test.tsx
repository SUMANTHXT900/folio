/**
 * Camera → Images handoff regression tests.
 *
 * The scanner used to prepare every page, then ImagesTool prepared the same
 * pages again, then the user had to press Build PDF a second time. This suite
 * pins the contract: append the reviewed bytes directly and start one build.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ImagesTool from './ImagesTool';
import type { ScanicCommittedPage } from './ScanicCapture';
import { createPage, type ImagePage } from './imagePages';
import { buildImagesPdf } from './imageSharding';
import { useImagePages } from './useImagePages';

vi.mock('../components/ContinueCard', () => ({
  ContinueCard: () => <div data-testid="continue-card" />,
}));

vi.mock('./ScanicCapture', () => ({
  default: ({
    onCommit,
    onPageSizeChange,
  }: {
    onCommit: (
      pages: ScanicCommittedPage[],
    ) => Promise<{ ok: true } | { ok: false; message: string } | void>;
    onPageSizeChange: (size: 'standard') => void;
  }) => (
    <>
      <button type="button" onClick={() => onPageSizeChange('standard')}>
        Preview A4
      </button>
      <button
        type="button"
        onClick={() =>
          void onCommit([
            {
              file: new File(['scan-bytes'], 'scan-001.jpg', { type: 'image/jpeg' }),
              name: 'scan-001.jpg',
              width: 640,
              height: 480,
            },
          ])
        }
      >
        Commit scan
      </button>
    </>
  ),
}));

vi.mock('./imageSharding', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./imageSharding')>();
  return { ...actual, buildImagesPdf: vi.fn() as typeof actual.buildImagesPdf };
});

vi.mock('./useImagePages', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useImagePages')>();
  return { ...actual, useImagePages: vi.fn() as typeof actual.useImagePages };
});

vi.mock('./PageGrid', () => ({
  PageGrid: ({ pages }: { pages: ImagePage[] }) => (
    <div data-testid="page-grid">{pages.length}</div>
  ),
}));

const buildImagesPdfMock = vi.mocked(buildImagesPdf);
const useImagePagesMock = vi.mocked(useImagePages);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('camera commit to build', () => {
  it('keeps review available if appending the prepared batch fails', async () => {
    const append = vi.fn(() => {
      throw new Error('Unable to open preview');
    });
    useImagePagesMock.mockReturnValue({
      pages: [],
      addFiles: vi.fn(),
      addEntries: vi.fn(),
      addEntriesWithPages: append,
      importFiles: vi.fn(),
      move: vi.fn(),
      remove: vi.fn(),
      removeMany: vi.fn(),
      rotate: vi.fn(),
      clear: vi.fn(),
      reorder: vi.fn(),
    });

    render(<ImagesTool />);
    fireEvent.click(screen.getByRole('button', { name: /Scan/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Commit scan' }));

    await screen.findByText('Unable to open preview');
    expect(screen.getByRole('button', { name: 'Commit scan' })).toBeTruthy();
    expect(buildImagesPdfMock).not.toHaveBeenCalled();
  });

  it('exports the prepared pages directly with the selected A4 policy', async () => {
    const added = createPage({
      id: 'scan-1',
      source: 'camera',
      file: new File(['scan-bytes'], 'scan-001.jpg', { type: 'image/jpeg' }),
      name: 'scan-001.jpg',
      width: 640,
      height: 480,
    });
    const importFiles = vi.fn();
    const addEntriesWithPages = vi.fn(() => [added]);
    useImagePagesMock.mockReturnValue({
      pages: [],
      addFiles: vi.fn(),
      addEntries: vi.fn(),
      addEntriesWithPages,
      importFiles,
      move: vi.fn(),
      remove: vi.fn(),
      removeMany: vi.fn(),
      rotate: vi.fn(),
      clear: vi.fn(),
      reorder: vi.fn(),
    });
    buildImagesPdfMock.mockReturnValue({
      done: Promise.resolve({
        summary: { pageCount: 1, imageCount: 1 },
        outputs: [
          {
            name: 'scan-001.pdf',
            bytes: new Uint8Array([37, 80, 68, 70]),
            byteLength: 4,
            pageCount: 1,
          },
        ],
        durationMs: 8,
      }),
      cancel: vi.fn(),
    });

    render(<ImagesTool />);
    // No camera needed: the scanner is stubbed to one explicit commit.
    fireEvent.click(screen.getByRole('button', { name: /Scan/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Preview A4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Commit scan' }));

    expect(importFiles).not.toHaveBeenCalled();
    expect(addEntriesWithPages).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(buildImagesPdfMock).toHaveBeenCalledTimes(1));
    // The auto-build received the page that the import just committed —
    // no second manual Build PDF press.
    const buildInput = buildImagesPdfMock.mock.calls[0][0];
    expect(buildInput.pageSize).toBe('standard');
    expect(buildInput.stagedIds).toHaveLength(1);
    expect(buildInput.stagedPixels).toEqual([640 * 480]);
  });
});
