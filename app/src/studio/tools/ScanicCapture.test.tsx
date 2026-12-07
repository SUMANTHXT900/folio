/**
 * ScanicCapture tests: full-screen takeover contract, ML-default detection,
 * mirror control, finder frame/status, result-FIRST queue flow, commit
 * semantics (warped JPEG q0.9 vs byte-identical original, capture order,
 * `scan-NNN.jpg` naming), main-lens scoring, and the portaled corner editor.
 *
 * `ScanicClient` is doubled (jsdom has no workers, no camera, no canvas 2D,
 * no WASM): every constructed client shares one set of doubles, and a fake
 * 2D context bridges decode/encode. Corner handles are the dependency-free
 * ScanicReview buttons (`data-crop-handle`), so these tests pin the
 * integration contract, not just the component.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanicClientError } from './scan/scanicClient';
import ScanicCapture, {
  AUTO_CAPTURE_COOLDOWN_MS,
  AUTO_CAPTURE_MEAN_THRESHOLD,
  AUTO_CAPTURE_STABLE_TICKS_REQUIRED,
  CAMERA_STORAGE_KEY,
  SCANIC_ML_ASSET_BASE_URL,
  __resetCameraChoiceForTests,
  buildVideoConstraints,
  clampStoredCameraId,
  formatScanName,
  grayscaleSAD,
  hasZoomCapability,
  isLandscapeScreen,
  isStableFrame,
  scaleScanicCorners,
  scoreBackCamera,
  shouldAutoFire,
  type ScanicCommitResult,
} from './ScanicCapture';
import type { ScanicCorners } from './scan/index';

// Detection + warp run through `ScanicClient` (module scan worker); jsdom
// has no workers/WASM, so every constructed client shares one set of
// doubles. `ScanicClientError` stays a real class so the component's
// `instanceof` cancel-swallow checks behave. The retained-client + K-lane
// pool API (`getRetainedDetectClient` / `releaseRetainedDetectClient` /
// `acquireDetectionPool` / `detectionLaneClient`) is doubled on the same
// shared client so drain + Re-detect counts keep flowing through `detect`.
const { __clientMocks, __poolMocks } = vi.hoisted(() => ({
  __clientMocks: { detect: vi.fn(), extract: vi.fn(), terminate: vi.fn() },
  __poolMocks: {
    releaseRetained: vi.fn(),
    releaseOwned: vi.fn(),
    acquire: vi.fn(),
    lane: vi.fn(),
  },
}));

vi.mock('./imageImport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./imageImport')>()),
  validateImageDecodeBudget: vi.fn(async () => undefined),
  prepareImportFile: vi.fn(async (_file: File) => ({
    file: new File(['prepared-original'], 'prepared.jpg', { type: 'image/jpeg' }),
    name: 'prepared.jpg',
    width: 640,
    height: 480,
    retainedOriginal: false,
    thumb: null,
  })),
}));

vi.mock('./scan/scanicClient', () => ({
  ScanicClient: vi.fn(function (this: unknown) {
    return __clientMocks;
  }),
  ScanicClientError: class ScanicClientError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.name = 'ScanicClientError';
      this.code = code;
    }
  },
  getRetainedDetectClient: vi.fn(() => __clientMocks),
  releaseRetainedDetectClient: (...args: unknown[]) => {
    void (__poolMocks.releaseRetained as (...a: unknown[]) => unknown)(...args);
  },
  acquireDetectionPool: (workerCount: unknown) => {
    void (__poolMocks.acquire as (...a: unknown[]) => unknown)(workerCount);
    const count = Math.max(1, Math.floor(typeof workerCount === 'number' ? workerCount : 1));
    return {
      clients: Array.from({ length: count }, () => __clientMocks),
      releaseOwned: (...args: unknown[]) => {
        void (__poolMocks.releaseOwned as (...a: unknown[]) => unknown)(...args);
      },
    };
  },
  detectionLaneClient: (pool: unknown[], workerIndex: number) => {
    void (__poolMocks.lane as (...a: unknown[]) => unknown)(pool, workerIndex);
    return pool[workerIndex];
  },
}));

const mockDetect = __clientMocks.detect;
const mockWarpExtract = __clientMocks.extract;

const W = 640;
const H = 480;
function detectedCorners(): ScanicCorners {
  return {
    topLeft: { x: 64, y: 48 },
    topRight: { x: 576, y: 48 },
    bottomRight: { x: 576, y: 432 },
    bottomLeft: { x: 64, y: 432 },
  };
}
function photo(name: string, bytes: number[]): File {
  return new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });
}

/** E2E-contract attribute lookup (the contract uses data attrs, not test ids). */
function q(sel: string): HTMLElement {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el as HTMLElement;
}

async function findQ(sel: string): Promise<HTMLElement> {
  await waitFor(() => {
    if (!document.querySelector(sel)) throw new Error(`missing element ${sel}`);
  });
  return q(sel);
}

function injectFiles(...files: File[]) {
  const input = screen.getByLabelText('Add image files instead');
  fireEvent.change(input, { target: { files } });
}

/** Camera flow: enqueue via the file fallback, then enter review via the CTA. */
async function injectAndReview(...files: File[]) {
  injectFiles(...files);
  const cta = await findQ('[data-review-cta]');
  fireEvent.click(cta);
  await findQ('[data-scan-queue]');
  // The review drain is deferred ML: wait until every page settles `ready`
  // AND its crop render settles, so Build is enabled before interacting.
  const barReady = () => {
    const bar = document.querySelector('[data-batch-bar]');
    expect(bar?.getAttribute('data-build-state')).toBe('ready');
  };
  await waitFor(barReady);
  // Eager warps start in an effect after the first ready render; flush microtasks
  // and re-check the gate without artificial wall-clock sleep.
  await act(async () => {
    await Promise.resolve();
  });
  await waitFor(barReady);
}

/** Waits until the review preparing banner clears (all pages `ready`). */
async function waitForPrepared(): Promise<void> {
  await waitFor(() => {
    expect(document.querySelector('[data-review-preparing]')).toBeNull();
  });
}

/** Live-camera double: resolves getUserMedia with a stoppable fake stream. */
function mockLiveCamera() {
  const stop = vi.fn();
  const track = {
    stop,
    getCapabilities: () => ({}),
    applyConstraints: vi.fn(async () => undefined),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream) },
    configurable: true,
  });
  return { stop, track };
}

function restoreMediaDevices() {
  try {
    // @ts-expect-error test-only teardown
    delete navigator.mediaDevices;
  } catch {
    // jsdom without mediaDevices — nothing to restore.
  }
}

let urlCounter = 0;

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  urlCounter = 0;
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
    configurable: true,
    get: () => 1280,
  });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
    configurable: true,
    get: () => 720,
  });
  HTMLCanvasElement.prototype.toBlob = function (cb) {
    cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
  };
  __resetCameraChoiceForTests();
  try {
    window.localStorage.clear();
  } catch {
    // jsdom without storage — isolation is best-effort.
  }
  URL.createObjectURL = vi.fn(() => {
    urlCounter += 1;
    return `blob:mock-${urlCounter}`;
  }) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  // Fake image loader: jsdom never fires load on blob URLs.
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = W;
      naturalHeight = H;
      width = W;
      height = H;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  // Fake 2D canvas: jsdom has no canvas 2D. Detection decodes via the
  // stubbed Image (W×H) + getImageData; warp encodes via putImageData +
  // per-test toBlob stubs.
  HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage: () => undefined,
    putImageData: () => undefined,
    fillRect: () => undefined,
    getImageData: () => ({
      width: W,
      height: H,
      data: new Uint8ClampedArray(W * H * 4),
    }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  mockDetect.mockResolvedValue({
    success: true,
    corners: detectedCorners(),
    confidence: 0.9,
    detector: 'ml',
  });
  mockWarpExtract.mockResolvedValue({
    width: W,
    height: H,
    data: new Uint8ClampedArray(W * H * 4),
  });
});

afterEach(() => {
  cleanup();
  restoreMediaDevices();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
  // @ts-expect-error test-only cleanup of the canvas export stub
  if ('toBlob' in HTMLCanvasElement.prototype) delete HTMLCanvasElement.prototype.toBlob;
});

describe('formatScanName', () => {
  it('zero-pads capture-order names', () => {
    expect(formatScanName(0)).toBe('scan-001.jpg');
    expect(formatScanName(11)).toBe('scan-012.jpg');
  });
});

describe('detection coordinate scaling', () => {
  it('maps a capped detection quad back to original pixels', () => {
    const scaled = scaleScanicCorners(detectedCorners(), 2, 2);
    expect(scaled).toEqual({
      topLeft: { x: 128, y: 96 },
      topRight: { x: 1152, y: 96 },
      bottomRight: { x: 1152, y: 864 },
      bottomLeft: { x: 128, y: 864 },
    });
  });

  it('handles non-square scale factors independently', () => {
    const scaled = scaleScanicCorners(detectedCorners(), 1.25, 2);
    expect(scaled.topLeft).toEqual({ x: 80, y: 96 });
    expect(scaled.bottomRight).toEqual({ x: 720, y: 864 });
  });
});

describe('ScanicCapture shell', () => {
  it('portals a full-screen takeover root with ML default and no toggle', () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    const root = q('[data-scanner-root]');
    expect(root.getAttribute('data-detector')).toBe('ml');
    expect(root.className).toMatch('fixed');
    expect(root.className).toMatch('inset-0');
    expect(root.className).toMatch('z-50');
    // Portaled to document.body, not nested inline in the RTL container.
    expect(root.parentElement).toBe(document.body);
    expect(screen.getByText(/No camera is available/)).toBeTruthy();
    // The ML toggle button is dead — ML is the default.
    expect(document.querySelector('[data-ml-detector]')).toBeNull();
    // Session strip is always rendered, even with no pages.
    expect(q('[data-scan-strip]')).toBeTruthy();
    // Honest no-camera copy rides the finder status line.
    expect(q('[data-finder-status]').textContent).toMatch(/No camera is available/);
  });

  it('locks body scroll while mounted and restores on unmount', () => {
    const { unmount } = render(
      <ScanicCapture onCommit={() => undefined} onExit={() => undefined} />,
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('renders the shutter only when the camera is live', async () => {
    // No camera in jsdom by default — no shutter without a live preview.
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    expect(document.querySelector('[data-scan-capture]')).toBeNull();
    cleanup();

    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    expect(await findQ('[data-scan-capture]')).toBeTruthy();
  });
});

describe('viewfinder', () => {
  it('shows the full frame with contain and floating scrims when live', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    expect(q('[data-finder-frame]')).toBeTruthy();
    // Minimal finder: a quiet Manual idle renders NO status pill.
    expect(document.querySelector('[data-finder-status]')).toBeNull();
    const video = document.querySelector(
      'video[aria-label="Camera preview"]',
    ) as HTMLVideoElement | null;
    expect(video).not.toBeNull();
    expect(video?.className).toContain('object-contain');
    expect(video?.className).toContain('inset-0');
    expect(video?.className).toContain('h-full');
    expect(video?.className).toContain('w-full');
    // Full-bleed layer: absolute inset-0 of the fixed surface — no
    // aspect/box classes by construction, so black bars are impossible.
    const layer = q('[data-viewfinder]');
    expect(layer.className).toContain('absolute');
    expect(layer.className).toContain('inset-0');
    expect(layer.className).not.toMatch('aspect-');
    expect(layer.className).not.toMatch('max-w');
    // Floating chrome: the bottom scrim fades from ink-950 and the top bar
    // floats its own pills (no top gradient — Close/title/More carry their
    // own scrim skins). Pointer-events pass through except on controls.
    expect(q('[data-scan-strip]').closest('.bg-black\\/85')).not.toBeNull();
  });

  it('requests high-res constraints with a continuous-focus effort', async () => {
    const { track } = mockLiveCamera();
    track.getCapabilities = () => ({ focusMode: ['continuous'] });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    const getUserMedia = navigator.mediaDevices.getUserMedia as unknown as ReturnType<typeof vi.fn>;
    expect(getUserMedia).toHaveBeenCalled();
    const constraints = getUserMedia.mock.calls[0][0] as {
      video: { width?: { ideal: number }; height?: { ideal: number } };
    };
    // Back camera requests portrait ideals (tall frames; the full-bleed
    // preview cover-crops, capture stores the full frame).
    expect(constraints.video.width).toEqual({ ideal: 1080 });
    expect(constraints.video.height).toEqual({ ideal: 1920 });
    // Continuous focus effort where available (mock accepts anything).
    expect(track.applyConstraints).toHaveBeenCalled();

    fireEvent.click(q('[data-scan-more]'));
    expect(screen.queryByLabelText('Refocus camera')).toBeNull();
    expect(screen.queryByLabelText('Adjust camera brightness')).toBeNull();
  });
});

describe('document preview orientation', () => {
  it('keeps even the front camera unmirrored', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    const video = document.querySelector(
      'video[aria-label="Camera preview"]',
    ) as HTMLVideoElement | null;
    expect(video?.style.transform).toBe('');
    fireEvent.click(q('[data-scan-more]'));
    expect(document.querySelector('[data-mirror-toggle]')).toBeNull();
  });
});

describe('result-FIRST queue', () => {
  it('emits the exact E2E contract after capture', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1, 2]), photo('b.jpg', [3, 4]));
    const cta = await findQ('[data-review-cta]');
    // Implicit accept: no pending, the CTA always offers the full queue.
    expect(cta.textContent).toBe('View 2 pages');
    fireEvent.click(cta);
    expect(await findQ('[data-scan-queue]')).toBeTruthy();
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    // Single-canvas result view: exactly one warped image, no overlay.
    const resultImg = await findQ('[data-crop-result-img]');
    expect(resultImg.tagName.toLowerCase()).toBe('img');
    const result = q('[data-crop-result]');
    expect(result.querySelectorAll('img').length).toBe(1);
    expect(document.querySelector('[data-detect-overlay]')).toBeNull();
    // No accept click exists anywhere.
    expect(screen.queryByText('Looks good', { exact: true })).toBeNull();
    for (const label of ['Use original', 'Adjust corners', 'Discard', 'Re-detect']) {
      expect(screen.getByText(label, { exact: true })).toBeTruthy();
    }
    // Pager beside the hero (prev disabled on the first page).
    expect(q('[data-page-prev]')).toBeTruthy();
    expect(q('[data-page-next]')).toBeTruthy();
    expect((q('[data-page-prev]') as HTMLButtonElement).disabled).toBe(true);
    // Implicit accept: the first show already marks page 1 visited.
    await waitFor(() => {
      expect(q('[data-review-progress]').getAttribute('aria-label')).toBe('1 of 2 viewed');
    });
  });

  it('builds all remaining pages in order with no accept click', async () => {
    const seen: Array<{ type?: string; quality?: number }> = [];
    HTMLCanvasElement.prototype.toBlob = function (
      cb: (b: Blob | null) => void,
      type?: string,
      quality?: number,
    ) {
      seen.push({ type, quality });
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    } as typeof HTMLCanvasElement.prototype.toBlob;
    const onCommit = vi.fn();
    const onExit = vi.fn();
    render(<ScanicCapture onCommit={onCommit} onExit={onExit} />);
    await injectAndReview(photo('a.jpg', [1, 2]), photo('b.jpg', [3, 4]));

    // Every page is cropped without visiting it.
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBeGreaterThanOrEqual(2));
    const build = q('[data-build-pdf]') as HTMLButtonElement;
    // extract() being called only proves the eager warp started. Its async
    // result may still be resolving (especially under suite load), so wait for
    // the rendered build gate to settle before sending the user interaction.
    await waitFor(() => {
      expect(q('[data-batch-bar]').getAttribute('data-build-state')).toBe('ready');
      expect(build.disabled).toBe(false);
      expect(build.textContent).toContain('Build PDF');
    });
    fireEvent.click(build);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    expect(onExit).toHaveBeenCalledTimes(1);
    const pages = onCommit.mock.calls[0][0] as Array<{ file: File; name: string }>;
    expect(pages.map((p) => p.name)).toEqual(['scan-001.jpg', 'scan-002.jpg']);
    expect(pages[0].file.type).toBe('image/jpeg');
    expect(await pages[0].file.text()).toBe('jpeg-bytes');
    expect(pages[1].file.type).toBe('image/jpeg');
    expect(await pages[1].file.text()).toBe('jpeg-bytes');
    // Warped output encodes full-res JPEG q0.97 (never PNG).
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.type).toBe('image/jpeg');
      expect(s.quality).toBe(0.97);
    }
  });

  it('guards document unload while scans are queued and removes the guard on unmount', async () => {
    const { unmount } = render(
      <ScanicCapture onCommit={() => undefined} onExit={() => undefined} />,
    );
    const empty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(empty);
    expect(empty.defaultPrevented).toBe(false);
    injectFiles(photo('a.jpg', [1]));
    await findQ('[data-review-cta]');
    const queued = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(queued);
    expect(queued.defaultPrevented).toBe(true);
    unmount();
    const gone = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(gone);
    expect(gone.defaultPrevented).toBe(false);
  });

  it('redetect miss discards an earlier crop and exports the full frame', async () => {
    const onCommit = vi.fn();
    render(<ScanicCapture onCommit={onCommit} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [7, 7, 7]));
    await waitFor(() => expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false));
    mockDetect.mockResolvedValueOnce({
      success: false,
      corners: null,
      confidence: null,
      detector: 'ml',
    });
    fireEvent.click(screen.getByText('Re-detect', { exact: true }));
    await waitFor(() => expect(screen.getByText(/full frame will be used/i)).toBeTruthy());
    await waitFor(() => expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(q('[data-build-pdf]'));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const pages = onCommit.mock.calls[0][0] as Array<{ file: File }>;
    expect(await pages[0].file.text()).toBe('prepared-original');
  });

  it('Use original commits the prepared full frame shown in the preview', async () => {
    const onCommit = vi.fn();
    render(<ScanicCapture onCommit={onCommit} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [7, 7, 7]));
    fireEvent.click(screen.getByText('Use original', { exact: true }));
    // Toggle verdict: stays on the same page (no auto-advance).
    expect(screen.getByText('Page 1 of 1')).toBeTruthy();
    await waitFor(() => expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(q('[data-build-pdf]'));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const pages = onCommit.mock.calls[0][0] as Array<{ file: File; name: string }>;
    expect(pages).toHaveLength(1);
    expect(pages[0].name).toBe('scan-001.jpg');
    expect(pages[0].file.type).toBe('image/jpeg');
    expect(await pages[0].file.text()).toBe('prepared-original');
  });

  it('Use original toggles back to warped', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    const onCommit = vi.fn();
    render(<ScanicCapture onCommit={onCommit} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [7, 7, 7]));
    await waitFor(() => expect(mockWarpExtract).toHaveBeenCalled());
    // Warped -> original -> warped: two toggles land back on the crop.
    fireEvent.click(screen.getByText('Use original', { exact: true }));
    fireEvent.click(screen.getByText('Use auto-crop', { exact: true }));
    expect(screen.getByText('Page 1 of 1')).toBeTruthy();
    fireEvent.click(q('[data-build-pdf]'));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const pages = onCommit.mock.calls[0][0] as Array<{ file: File; name: string }>;
    expect(pages).toHaveLength(1);
    expect(pages[0].file.type).toBe('image/jpeg');
    expect(await pages[0].file.text()).toBe('jpeg-bytes');
  });

  it('keeps the review queue recoverable when the commit fails', async () => {
    const onCommit = vi
      .fn<() => Promise<ScanicCommitResult>>()
      .mockResolvedValue({ ok: false, message: 'Import failed.' });
    const onExit = vi.fn();
    render(<ScanicCapture onCommit={onCommit} onExit={onExit} />);
    await injectAndReview(photo('a.jpg', [1]));
    await waitFor(() => {
      expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(q('[data-build-pdf]'));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    expect((await findQ('[data-build-error]')).textContent).toContain('Import failed.');
    expect(onExit).not.toHaveBeenCalled();
    expect(q('[data-scan-queue]')).toBeTruthy();
    expect(q('[data-build-pdf]')).toBeTruthy();
  });

  it('accepts only one commit while a build handoff is in flight', async () => {
    let settle!: (result: ScanicCommitResult) => void;
    const onCommit = vi.fn(
      () =>
        new Promise<ScanicCommitResult>((resolve) => {
          settle = resolve;
        }),
    );
    render(<ScanicCapture onCommit={onCommit} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));

    const build = q('[data-build-pdf]') as HTMLButtonElement;
    fireEvent.click(build);
    fireEvent.click(build);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(q('[data-build-overlay]')).toBeTruthy();

    await act(async () => settle({ ok: true }));
  });

  it('discards a page from the queue', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]), photo('b.jpg', [2]));
    fireEvent.click(screen.getByText('Discard', { exact: true }));
    await screen.findByText('Page 1 of 1');
  });

  it('re-runs ML detection via Re-detect', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    await waitFor(() => expect(mockDetect).toHaveBeenCalled());
    const callsBefore = mockDetect.mock.calls.length;
    fireEvent.click(screen.getByText('Re-detect', { exact: true }));
    await waitFor(() => {
      expect(mockDetect.mock.calls.length).toBeGreaterThan(callsBefore);
    });
    const lastDetector = mockDetect.mock.calls[mockDetect.mock.calls.length - 1][1] as string;
    expect(lastDetector).toBe('ml');
  });
});

describe('eager warp', () => {
  it('warps a page with corners immediately, with no accept click', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    // Eager warp fills the single canvas; implicit accept needs no click.
    const img = (await findQ('[data-crop-result-img]')) as HTMLImageElement;
    expect(img.src).toMatch(/^blob:mock-/);
    await waitFor(() => expect(mockWarpExtract).toHaveBeenCalled());
    // Visited on show; Build is gated open (>=1 ready page) without any accept.
    await waitFor(() => {
      expect(q('[data-review-progress]').getAttribute('aria-label')).toBe('1 of 1 viewed');
    });
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('warps once per quad — no re-warp loop for the same corners', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    await findQ('[data-crop-result-img]');
    await waitFor(() => expect(mockWarpExtract).toHaveBeenCalled());
    const calls = mockWarpExtract.mock.calls.length;
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockWarpExtract.mock.calls.length).toBe(calls);
  });
});

describe('eager warp paging (no stranded victim)', () => {
  function fakeWarpImage(): { width: number; height: number; data: Uint8ClampedArray } {
    return { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  }

  /** Faithful terminate-to-cancel double: terminating rejects outstanding warps as cancelled. */
  function stubTerminateToCancel(
    pending: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }>,
  ) {
    __clientMocks.terminate.mockImplementation(() => {
      const outstanding = pending.splice(0);
      for (const p of outstanding) {
        p.reject(
          new ScanicClientError('cancelled', 'scanic request cancelled (worker terminated)'),
        );
      }
    });
  }

  function stubDeferredExtract(
    pending: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }>,
  ) {
    mockWarpExtract.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );
  }

  afterEach(() => {
    mockWarpExtract.mockReset();
    __clientMocks.terminate.mockReset();
  });

  it('gates Build PDF until the current crop render settles', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    const pending: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }> = [];
    stubDeferredExtract(pending);
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1]));
    fireEvent.click(await findQ('[data-review-cta]'));
    await findQ('[data-scan-queue]');
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(1));
    // Ready but mid-warp: Build must not silently commit the original.
    const build = q('[data-build-pdf]') as HTMLButtonElement;
    expect(build.disabled).toBe(true);
    expect(build.textContent).toBe('Finishing crops…');
    await act(async () => {
      for (const p of pending.splice(0)) p.resolve(fakeWarpImage());
    });
    await waitFor(() => {
      expect(q('[data-batch-bar]').getAttribute('data-build-state')).toBe('ready');
    });
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('pages mid-warp without killing the other page warp — both pages commit', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    const pending: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }> = [];
    stubDeferredExtract(pending);
    stubTerminateToCancel(pending);
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1, 2]), photo('b.jpg', [3, 4]));
    fireEvent.click(await findQ('[data-review-cta]'));
    await findQ('[data-scan-queue]');
    // Page 1 eager warp is in flight; both pages settle ready.
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(1));
    await waitFor(() => {
      expect(document.querySelector('[data-review-preparing]')).toBeNull();
    });
    // Page mid-warp: the next crop waits to bound memory.
    fireEvent.click(q('[data-page-next]'));
    await screen.findByText('Page 2 of 2');
    expect(mockWarpExtract.mock.calls.length).toBe(1);
    expect(__clientMocks.terminate).not.toHaveBeenCalled();
    await act(async () => {
      pending.shift()?.resolve(fakeWarpImage());
    });
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(2));
    await act(async () => {
      pending.shift()?.resolve(fakeWarpImage());
    });
    await findQ('[data-crop-result-img]');
    fireEvent.click(q('[data-page-prev]'));
    await screen.findByText('Page 1 of 2');
    expect(await findQ('[data-crop-result-img]')).toBeTruthy();
    expect(screen.queryByText(/Processing auto-crop/)).toBeNull();
  });

  it('retries visibly when a current warp is cancelled — never stuck on Processing auto-crop…', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    const pending: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }> = [];
    stubDeferredExtract(pending);
    stubTerminateToCancel(pending);
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    // Enter review manually: this test intentionally leaves the eager warp
    // pending, so the Build gate cannot settle before the cancel/retry.
    injectFiles(photo('a.jpg', [1]));
    fireEvent.click(await findQ('[data-review-cta]'));
    await findQ('[data-scan-queue]');
    await waitForPrepared();
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(1));
    // Worker loss races the warp: the pending warp rejects as cancelled.
    await act(async () => {
      (__clientMocks.terminate as (...a: unknown[]) => unknown)();
    });
    // The retry refires the warp instead of swallowing the cancel…
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(2));
    // …and the page commits once the retry resolves.
    await act(async () => {
      for (const p of pending.splice(0)) p.resolve(fakeWarpImage());
    });
    const img = (await findQ('[data-crop-result-img]')) as HTMLImageElement;
    expect(img.src).toMatch(/^blob:mock-/);
  });

  it('drops a stale in-flight warp when Re-detect lands fresher corners', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    const pending: Array<{
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
    }> = [];
    stubDeferredExtract(pending);
    const first = detectedCorners();
    const second: ScanicCorners = {
      topLeft: { x: 10, y: 10 },
      topRight: { x: 600, y: 10 },
      bottomRight: { x: 600, y: 440 },
      bottomLeft: { x: 10, y: 440 },
    };
    mockDetect
      .mockResolvedValueOnce({ success: true, corners: first, confidence: 0.9, detector: 'ml' })
      .mockResolvedValueOnce({ success: true, corners: second, confidence: 0.9, detector: 'ml' });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1]));
    fireEvent.click(await findQ('[data-review-cta]'));
    await findQ('[data-scan-queue]');
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(1));
    await waitFor(() => {
      expect(document.querySelector('[data-review-preparing]')).toBeNull();
    });
    // The test double can still resolve a terminated request. Its output
    // must be ignored, and the serial lane only then starts the next job.
    fireEvent.click(screen.getByText('Re-detect', { exact: true }));
    expect(mockWarpExtract.mock.calls.length).toBe(1);
    await act(async () => {
      pending.shift()?.resolve(fakeWarpImage());
    });
    await waitFor(() => expect(mockWarpExtract.mock.calls.length).toBe(2));
    expect(mockWarpExtract.mock.calls[1][1]).toEqual(second);
    const pendingImg = document.querySelector('[data-crop-result-img]') as HTMLImageElement | null;
    expect(pendingImg?.alt).toBe('Photo being processed');
    expect(screen.queryByText(/Processing auto-crop/)).not.toBeNull();
    // The fresh warp commits when it resolves.
    await act(async () => {
      for (const p of pending.splice(0)) p.resolve(fakeWarpImage());
    });
    expect(await findQ('[data-crop-result-img]')).toBeTruthy();
  });

  it('disables Re-detect while the drain owns the page — no duplicate lane-0 detect', async () => {
    let resolveDetect: ((v: unknown) => void) | null = null;
    mockDetect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDetect = resolve;
        }),
    );
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1]));
    fireEvent.click(await findQ('[data-review-cta]'));
    await findQ('[data-scan-queue]');
    // The drain's detect is in flight for this page…
    await waitFor(() => expect(mockDetect.mock.calls.length).toBe(1));
    // The drain owns this page (detecting): the button is disabled, so a tap
    // can never duplicate the drain's lane-0 detect.
    const redetect = (await findQ('[data-redetect]')) as HTMLButtonElement;
    await waitFor(() => expect(redetect.disabled).toBe(true));
    fireEvent.click(redetect);
    await act(async () => {
      resolveDetect?.({
        success: true,
        corners: detectedCorners(),
        confidence: 0.9,
        detector: 'ml',
      });
    });
    await waitFor(() => {
      expect(document.querySelector('[data-review-preparing]')).toBeNull();
    });
    expect(mockDetect.mock.calls.length).toBe(1);
    // Settled: enabled again, and a double-tap still runs exactly one Re-detect.
    await waitFor(() => {
      expect((document.querySelector('[data-redetect]') as HTMLButtonElement).disabled).toBe(false);
    });
    const before = mockDetect.mock.calls.length;
    let resolveSecondDetect: ((v: unknown) => void) | null = null;
    mockDetect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondDetect = resolve;
        }),
    );
    const readyBtn = document.querySelector('[data-redetect]') as HTMLButtonElement;
    fireEvent.click(readyBtn);
    fireEvent.click(readyBtn);
    await waitFor(() => expect(mockDetect.mock.calls.length).toBe(before + 1));
    await act(async () => {
      resolveSecondDetect?.({
        success: true,
        corners: detectedCorners(),
        confidence: 0.9,
        detector: 'ml',
      });
    });
    await waitFor(() =>
      expect((document.querySelector('[data-redetect]') as HTMLButtonElement).disabled).toBe(false),
    );
    expect(mockDetect.mock.calls.length).toBe(before + 1);
  });

  it('stops camera tracks and clears the video binding on unmount', async () => {
    const { stop } = mockLiveCamera();
    const { unmount } = render(
      <ScanicCapture onCommit={() => undefined} onExit={() => undefined} />,
    );
    await findQ('[data-scan-capture]');
    const video = document.querySelector(
      'video[aria-label="Camera preview"]',
    ) as HTMLVideoElement | null;
    if (!video) throw new Error('missing preview video');
    expect(video.srcObject).not.toBeNull();
    unmount();
    expect(stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
  });

  it('releases active camera tracks on iOS pagehide and resumes on pageshow', async () => {
    const { stop } = mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    const video = document.querySelector(
      'video[aria-label="Camera preview"]',
    ) as HTMLVideoElement | null;
    if (!video) throw new Error('missing preview video');
    expect(video.srcObject).not.toBeNull();
    fireEvent(window, new Event('pagehide'));
    expect(stop).toHaveBeenCalled();
    await waitFor(() => expect(video.srcObject).toBeNull());
    fireEvent(window, new Event('pageshow'));
    await waitFor(() => expect(video.srcObject).not.toBeNull());
  });
});

describe('corner editor', () => {
  it('portals 4 slider handles, steps with arrow keys, and applies', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    fireEvent.click(screen.getByText('Adjust corners', { exact: true }));

    // The adjust overlay is gated on the measured rect: measure first.
    const adjustFrame = document.body.querySelector('[data-crop-adjust]') as HTMLElement | null;
    if (!adjustFrame) throw new Error('missing adjust frame');
    adjustFrame.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 100,
        height: 100,
        right: 100,
        bottom: 100,
        x: 0,
        y: 0,
      }) as DOMRect;
    fireEvent(window, new Event('resize'));

    const tl = document.body.querySelector('[data-crop-handle="tl"]') as HTMLButtonElement | null;
    expect(tl).not.toBeNull();
    expect(document.body.querySelectorAll('[data-crop-handle]').length).toBe(4);
    expect(tl?.tagName).toBe('BUTTON');
    const before = tl?.getAttribute('aria-label');
    if (!tl) throw new Error('missing tl handle');
    // Shift+Arrow = coarse step (1px would round to the same percent at 640px wide).
    fireEvent.keyDown(tl, { key: 'ArrowRight', shiftKey: true });
    await waitFor(() => {
      expect(q('[data-crop-handle="tl"]').getAttribute('aria-label')).not.toBe(before);
    });

    fireEvent.click(screen.getByText('Apply', { exact: true }));
    await waitFor(() => {
      expect(document.body.querySelector('[data-crop-handle]')).toBeNull();
    });
    // Queue is back; the editor portal is gone from the scanner root too.
    expect(q('[data-scan-queue]')).toBeTruthy();
  });

  it('renders 8 adjust handles: 4 corners + 4 rigid-edge midpoints', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    fireEvent.click(screen.getByText('Adjust corners', { exact: true }));
    await findQ('[data-crop-adjust]');
    // The adjust overlay is gated on the measured rect: measure first.
    const adjustFrame8 = document.body.querySelector('[data-crop-adjust]') as HTMLElement | null;
    if (!adjustFrame8) throw new Error('missing adjust frame');
    adjustFrame8.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 100,
        height: 100,
        right: 100,
        bottom: 100,
        x: 0,
        y: 0,
      }) as DOMRect;
    fireEvent(window, new Event('resize'));
    expect(document.body.querySelectorAll('[data-crop-handle]').length).toBe(4);
    expect(document.body.querySelectorAll('[data-crop-handle-mid]').length).toBe(4);
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      expect(document.body.querySelector(`[data-crop-handle-mid="${edge}"]`)).not.toBeNull();
    }
  });

  it('disables Reset to auto when there is no detection baseline', async () => {
    // Detection misses entirely (null quad): no baseline to reset to.
    mockDetect.mockResolvedValueOnce({
      success: false,
      corners: null,
      confidence: null,
      detector: 'ml',
    });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    fireEvent.click(screen.getByText('Adjust corners', { exact: true }));
    const reset = await screen.findByRole('button', { name: 'Reset to auto' });
    expect((reset as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('auto capture stability shutter', () => {
  it('grayscaleSAD sums absolute per-pixel differences', () => {
    expect(grayscaleSAD(new Uint8Array([10, 20, 30]), new Uint8Array([10, 20, 30]))).toBe(0);
    expect(grayscaleSAD(new Uint8Array([0, 0, 0]), new Uint8Array([1, 2, 3]))).toBe(6);
    expect(grayscaleSAD(new Uint8Array([255, 0]), new Uint8Array([0, 255]))).toBe(510);
  });

  it('grayscaleSAD treats unreadable/mismatched frames as maximally different', () => {
    expect(grayscaleSAD(new Uint8Array([1, 2]), new Uint8Array([1]))).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(grayscaleSAD(new Uint8Array([]), new Uint8Array([1]))).toBe(Number.POSITIVE_INFINITY);
  });

  it('isStableFrame accepts steady frames up to the mean threshold', () => {
    const pixels = 100;
    // Static frame (SAD 0) counts as stable.
    expect(isStableFrame(0, pixels)).toBe(true);
    expect(isStableFrame(AUTO_CAPTURE_MEAN_THRESHOLD * pixels, pixels)).toBe(true);
    expect(isStableFrame(AUTO_CAPTURE_MEAN_THRESHOLD * pixels + 1, pixels)).toBe(false);
    expect(isStableFrame(Number.POSITIVE_INFINITY, pixels)).toBe(false);
    expect(isStableFrame(0, 0)).toBe(false);
  });

  it('shouldAutoFire needs N consecutive ticks plus cooldown spacing', () => {
    const n = AUTO_CAPTURE_STABLE_TICKS_REQUIRED;
    expect(shouldAutoFire(n - 1, 10_000, null)).toBe(false);
    expect(shouldAutoFire(n, 10_000, null)).toBe(true);
    // Static-frame repeat inside the cooldown stays gated…
    expect(shouldAutoFire(n, 10_000, 10_000 - (AUTO_CAPTURE_COOLDOWN_MS - 1))).toBe(false);
    // …and fires once the cooldown has fully elapsed (boundary inclusive).
    expect(shouldAutoFire(n, 10_000, 10_000 - AUTO_CAPTURE_COOLDOWN_MS)).toBe(true);
    expect(shouldAutoFire(n + 3, 10_000, 10_000 - AUTO_CAPTURE_COOLDOWN_MS - 500)).toBe(true);
  });
});

describe('capture mode + gallery cluster', () => {
  it('defaults to Manual with an Auto capture option that never fires on its own', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    const group = q('[data-scan-mode]');
    expect(group.getAttribute('role')).toBe('group');
    const manual = screen.getByText('Manual', { exact: true });
    const auto = screen.getByText('Auto capture', { exact: true });
    expect(manual.getAttribute('aria-pressed')).toBe('true');
    expect(auto.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(auto);
    expect(auto.getAttribute('aria-pressed')).toBe('true');
    expect(manual.getAttribute('aria-pressed')).toBe('false');
    // jsdom has no readable preview frames — nothing may self-queue.
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.querySelector('[data-review-cta]')).toBeNull();
    fireEvent.click(manual);
    expect(manual.getAttribute('aria-pressed')).toBe('true');
  });

  it('gallery thumb shows the last queued page and jumps to review', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    // Empty queue: gallery exists but stays disabled.
    expect(document.querySelector('[data-scan-gallery]')).toBeNull();
    injectFiles(photo('a.jpg', [1, 2]), photo('b.jpg', [3, 4]));
    const gallery = await findQ('[data-scan-gallery]');
    expect((gallery as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(gallery);
    expect(await findQ('[data-scan-queue]')).toBeTruthy();
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
  });

  it('gallery carries a visible count badge', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    // Empty queue: no badge.
    expect(document.querySelector('[data-gallery-count]')).toBeNull();
    injectFiles(photo('a.jpg', [1, 2]), photo('b.jpg', [3, 4]));
    const badge = await findQ('[data-gallery-count]');
    expect(badge.textContent).toBe('2');
    // The accessible name still carries the count for AT.
    expect(screen.getByRole('button', { name: 'View 2 pages' })).toBe(q('[data-scan-gallery]'));
  });

  it('keeps the shutter instant and queue-only: no worker call, captured flash, back to quiet', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    expect(document.querySelector('[data-finder-status]')).toBeNull();
    injectFiles(photo('a.jpg', [9]));
    await findQ('[data-review-cta]');
    // The entry parks `queued` with its photo thumb: never-resolving ML
    // would hang here under per-capture detection, but the shutter path
    // never calls the worker — the pill flashes once (actionable voice).
    expect(q('[data-finder-status]').textContent).toBe('Captured — keep shooting');
    await waitFor(() => expect(mockDetect).not.toHaveBeenCalled());
    // The slim count bar carries the queue — no per-page thumbs on camera.
    expect(q('[data-review-cta]').textContent).toBe('View 1 page');
    // The flash is brief: back to quiet without any action.
    await waitFor(() => expect(document.querySelector('[data-finder-status]')).toBeNull(), {
      timeout: 2000,
    });
  });
});

describe('deferred review drain', () => {
  // Worker-count + lane-fanout policy lives in scan/ (detectorPolicy.test.ts
  // + reviewDetection.test.ts); the drain integration below pins the UI half.

  it('starts deferred ML on review with preparing progress, then settles ready', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    // Defer the worker resolves via controlled promises so the preparing
    // banner and unlocked review controls are deterministically observable.
    const pendingDetects: Array<(value: unknown) => void> = [];
    mockDetect.mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingDetects.push(resolve);
        }),
    );
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1, 2]), photo('b.jpg', [3, 4]));
    // Shutter-equivalent enqueue: instant, no worker call yet.
    const cta = await findQ('[data-review-cta]');
    expect(cta.textContent).toBe('View 2 pages');
    expect(mockDetect).not.toHaveBeenCalled();
    fireEvent.click(cta);
    await findQ('[data-scan-queue]');
    // Deferred drain: the slim non-blocking banner carries done/of/total progress…
    const preparing = await findQ('[data-review-preparing]');
    expect(preparing.getAttribute('role')).toBe('status');
    expect(preparing.textContent).toMatch(/Preparing pages… \d+ of 2/);
    // …pager, filmstrip, and Add stay enabled while preparing
    // (non-blocking review — viewing-is-verdict), but Build is gated until
    // every crop settles so it cannot silently commit raw originals.
    expect((q('[data-page-next]') as HTMLButtonElement).disabled).toBe(false);
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-scan-add]') as HTMLButtonElement).disabled).toBe(false);
    for (const thumb of Array.from(document.querySelectorAll('[data-film-thumb]'))) {
      expect((thumb as HTMLButtonElement).disabled).toBe(false);
    }
    await waitFor(() => expect(pendingDetects.length).toBeGreaterThanOrEqual(1));
    await act(async () => {
      while (pendingDetects.length > 0) {
        pendingDetects.shift()?.({
          success: true,
          corners: detectedCorners(),
          confidence: 0.9,
          detector: 'ml',
        });
      }
      await Promise.resolve();
    });
    // Resolve any remaining queued lane detections once spawned.
    await waitFor(async () => {
      while (pendingDetects.length > 0) {
        pendingDetects.shift()?.({
          success: true,
          corners: detectedCorners(),
          confidence: 0.9,
          detector: 'ml',
        });
      }
      expect(document.querySelector('[data-review-preparing]')).toBeNull();
    });
    expect(mockDetect).toHaveBeenCalledTimes(2);
    for (const call of mockDetect.mock.calls) {
      expect(call[1]).toBe('ml');
    }
    expect((q('[data-page-next]') as HTMLButtonElement).disabled).toBe(false);
    expect((await findQ('[data-crop-result-img]')).tagName.toLowerCase()).toBe('img');
  });

  it('cancels the drain back to the camera with the queue intact', async () => {
    mockDetect.mockReturnValue(new Promise(() => {}));
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [9]), photo('b.jpg', [8]));
    const cta = await findQ('[data-review-cta]');
    fireEvent.click(cta);
    await findQ('[data-review-preparing]');
    expect(q('[data-review-preparing]').textContent).toMatch(/Preparing pages… \d+ of 2/);
    // The drain yields a paint before decoding, so wait until a detect is
    // actually in flight before cancelling it.
    await waitFor(() => expect(mockDetect).toHaveBeenCalled());
    fireEvent.click(q('[data-review-preparing-cancel]'));
    // Cancel lands back on the camera phase with the queue intact…
    await waitFor(() => {
      expect(document.querySelector('[data-scan-queue]')).toBeNull();
    });
    expect(q('[data-review-cta]').textContent).toBe('View 2 pages');
    expect(q('[data-gallery-count]').textContent).toBe('2');
    // …and re-entering review re-drains the interrupted pages.
    fireEvent.click(q('[data-review-cta]'));
    await findQ('[data-review-preparing]');
    await waitFor(() => expect(mockDetect.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('lets review navigate while preparing (non-blocking: ready pages stay interactive)', async () => {
    mockDetect.mockReturnValue(new Promise(() => {}));
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1]), photo('b.jpg', [2]));
    const cta = await findQ('[data-review-cta]');
    fireEvent.click(cta);
    await findQ('[data-scan-queue]');
    await findQ('[data-review-preparing]');
    // Pending thumbs carry the … overlay…
    const thumbs = Array.from(document.querySelectorAll('[data-film-thumb]'));
    expect(thumbs.length).toBe(2);
    for (const thumb of thumbs) {
      expect((thumb as HTMLButtonElement).disabled).toBe(false);
      expect((thumb as HTMLElement).textContent).toContain('…');
    }
    // …yet navigation is free while the banner still shows.
    expect(document.querySelector('[data-review-preparing]')).not.toBeNull();
    fireEvent.click(q('[data-page-next]'));
    await screen.findByText('Page 2 of 2');
    expect(document.querySelector('[data-review-preparing]')).not.toBeNull();
    // Add-back stays live; Build waits for every crop to settle.
    expect((q('[data-scan-add]') as HTMLButtonElement).disabled).toBe(false);
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(true);
    // Preparing cancel still parks back to the camera with the queue intact.
    fireEvent.click(q('[data-review-preparing-cancel]'));
    await waitFor(() => {
      expect(document.querySelector('[data-scan-queue]')).toBeNull();
    });
    expect(q('[data-review-cta]').textContent).toBe('View 2 pages');
  });

  it('enters review exactly once per entry under a double CTA tap', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1]));
    const cta = await findQ('[data-review-cta]');
    fireEvent.click(cta);
    fireEvent.click(cta);
    await waitForPrepared();
    expect(mockDetect).toHaveBeenCalledTimes(1);
  });
});

describe('review filmstrip + batch bar', () => {
  it('requires Apply or Cancel before leaving an active crop, then restores Build', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]), photo('b.jpg', [2]));
    fireEvent.click(screen.getByRole('button', { name: 'Adjust corners' }));
    expect((q('[data-page-next]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-scan-add]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Apply or cancel the crop/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((q('[data-page-next]') as HTMLButtonElement).disabled).toBe(false);
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false);
  });
  it('renders numbered thumbs, pager, add-back, and an enabled Build PDF', async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void) {
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]), photo('b.jpg', [2]));
    const workspace = q('[data-review-workspace]') as HTMLElement;
    expect(workspace.className).toContain('max-w-4xl');
    expect(workspace.className).toContain('mx-auto');
    expect(workspace.className).toContain('w-full');
    expect(q('[data-scan-filmstrip]')).toBeTruthy();
    expect(document.body.querySelectorAll('[data-film-thumb]').length).toBe(2);
    expect(q('[data-scan-add]').getAttribute('aria-label')).toBe('Back to camera');
    expect(q('[data-batch-bar]')).toBeTruthy();
    // Implicit accept: Build is gated open (>=1 ready page) with zero accept clicks.
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false);
    // Initial show visits page 1.
    await waitFor(() => {
      expect(q('[data-review-progress]').getAttribute('aria-label')).toBe('1 of 2 viewed');
    });

    // Pager next visits page 2; prev is 44px and disabled at the ends.
    const prev = q('[data-page-prev]') as HTMLButtonElement;
    const pagerNext = q('[data-page-next]') as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(pagerNext.disabled).toBe(false);
    for (const btn of [prev, pagerNext]) {
      expect(btn.className).toMatch('min-h-[44px]');
      expect(btn.className).toMatch('min-w-[44px]');
    }
    fireEvent.click(pagerNext);
    await screen.findByText('Page 2 of 2');
    await waitFor(() => {
      expect(q('[data-review-progress]').getAttribute('aria-label')).toBe('2 of 2 viewed');
    });
    expect((q('[data-page-prev]') as HTMLButtonElement).disabled).toBe(false);
    expect((q('[data-page-next]') as HTMLButtonElement).disabled).toBe(true);

    // Filmstrip tap jumps back without any accept click.
    fireEvent.click(document.body.querySelectorAll('[data-film-thumb]')[0] as HTMLElement);
    await screen.findByText('Page 1 of 2');
    // Both visited: progress stays full.
    expect(q('[data-review-progress]').getAttribute('aria-label')).toBe('2 of 2 viewed');

    // Build is the only post-review action; no separate done screen.
    expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText('All pages ready')).toBeNull();
  });

  it('Discard scans asks before dropping the queue', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]), photo('b.jpg', [2]));
    expect(q('[data-batch-bar]')).toBeTruthy();
    fireEvent.click(screen.getByText('Discard scans', { exact: true }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getAllByText('Discard scans', { exact: true })[1]);
    await waitFor(() => {
      expect(document.querySelector('[data-scan-queue]')).toBeNull();
    });
    // Back on the empty reserved slot: no CTA, nothing visible.
    expect(document.querySelector('[data-review-cta]')).toBeNull();
    expect(q('[data-scan-strip]').textContent).toBe('');
  });

  it('[data-scan-add] returns to the camera without losing the queue', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    fireEvent.click(q('[data-scan-add]'));
    await findQ('[data-scan-capture]');
    expect(q('[data-review-cta]').textContent).toBe('View 1 page');
  });
});

describe('implicit accept navigation', () => {
  it('disables both pager buttons on a single page', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    expect((q('[data-page-prev]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-page-next]') as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => {
      expect(q('[data-review-progress]').getAttribute('aria-label')).toBe('1 of 1 viewed');
    });
  });

  it('discarding the last remaining page returns to the camera', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    fireEvent.click(screen.getByText('Discard', { exact: true }));
    // The reserved strip slot lives in the camera overlay: wait for the
    // return to the camera phase, then the empty slot reads back.
    const strip = await findQ('[data-scan-strip]');
    expect(strip.textContent).toBe('');
    expect(document.querySelector('[data-review-cta]')).toBeNull();
  });
});

describe('ML detector default', () => {
  it('detects with the ML detector by default and no toggle', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    expect(document.querySelector('[data-ml-detector]')).toBeNull();
    await injectAndReview(photo('a.jpg', [1]));
    await waitFor(() => expect(mockDetect).toHaveBeenCalled());
    // Worker contract: detect(pixels, detector). Model assets are owned by
    // the worker; the UI only names the detector.
    const detector = mockDetect.mock.calls[0][1] as string;
    expect(detector).toBe('ml');
    expect(SCANIC_ML_ASSET_BASE_URL).toBe('/assets/scanic-ml/');
  });

  it('reports an ML miss as full-frame (no fallback quad)', async () => {
    mockDetect.mockResolvedValueOnce({
      success: false,
      corners: null,
      confidence: null,
      detector: 'ml',
    });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]));
    // Single worker call: an ML miss settles full-frame, never a guess.
    await waitFor(() => expect(mockDetect).toHaveBeenCalledTimes(1));
    expect(
      screen.getByText(
        'Auto-detect found no page — the full frame will be used. Adjust corners to crop manually.',
      ),
    ).toBeTruthy();
    // Adjust is still offered (manual crop), seeded with no baseline.
    fireEvent.click(screen.getByText('Adjust corners', { exact: true }));
    const reset = await screen.findByRole('button', { name: 'Reset to auto' });
    expect((reset as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('original-blob capture (ImageCapture)', () => {
  function stubImageCaptureNative() {
    let seenSettings: { imageWidth?: number; imageHeight?: number } | undefined | null = null;
    let calls = 0;
    vi.stubGlobal(
      'ImageCapture',
      class {
        constructor(_track: unknown) {
          void _track;
        }
        async getPhotoCapabilities() {
          return { imageWidth: { max: 4000 }, imageHeight: { max: 3000 } };
        }
        async takePhoto(settings?: { imageWidth?: number; imageHeight?: number }) {
          calls += 1;
          seenSettings = settings ?? null;
          return new Blob(['sensor-bytes'], { type: 'image/jpeg' });
        }
      },
    );
    return {
      seen: () => seenSettings,
      calls: () => calls,
    };
  }

  function mockCameraForShutter() {
    const stop = vi.fn();
    const track = {
      stop,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn(async () => stream),
        enumerateDevices: vi.fn(async () => []),
      },
      configurable: true,
    });
    return { stop };
  }

  it('captures a video JPEG without requesting a sensor photo', async () => {
    const toBlobTypes: Array<string | undefined> = [];
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void, type?: string) {
      toBlobTypes.push(type);
      cb(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    };
    const probe = stubImageCaptureNative();
    mockCameraForShutter();
    const onCommit = vi.fn();
    render(<ScanicCapture onCommit={onCommit} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');

    fireEvent.click(q('[data-scan-capture]'));
    const cta = await findQ('[data-review-cta]');
    expect(cta.textContent).toBe('View 1 page');
    // Best original: the capabilities max was requested.
    expect(probe.calls()).toBe(0);
    // Capture never re-encoded: no canvas export during the shutter itself
    // (warped JPEG q0.9 runs later, in review, via canvasToJpeg only).
    expect(toBlobTypes.includes('image/jpeg')).toBe(true);

    // Prepared preview bytes flow downstream (review and export share them).
    fireEvent.click(cta);
    await findQ('[data-scan-queue]');
    await waitForPrepared();
    fireEvent.click(screen.getByText('Use original', { exact: true }));
    await waitFor(() => expect((q('[data-build-pdf]') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(q('[data-build-pdf]'));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const pages = onCommit.mock.calls[0][0] as Array<{ file: File; name: string }>;
    expect(pages).toHaveLength(1);
    expect(pages[0].file.type).toBe('image/jpeg');
    expect(await pages[0].file.text()).toBe('prepared-original');
  });

  it('video capture does not require photo capabilities', async () => {
    let seen: unknown = 'unset';
    vi.stubGlobal(
      'ImageCapture',
      class {
        constructor(_track: unknown) {
          void _track;
        }
        async takePhoto(settings?: unknown) {
          seen = settings;
          return new Blob(['native-default'], { type: 'image/jpeg' });
        }
      },
    );
    mockCameraForShutter();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-capture]'));
    await findQ('[data-review-cta]');
    expect(seen).toBe('unset');
  });

  it('canvas-draw fallback runs only when ImageCapture is unavailable', async () => {
    // No ImageCapture on this browser — the legacy video-frame path applies.
    vi.stubGlobal('ImageCapture', undefined);
    const toBlobTypes: Array<string | undefined> = [];
    HTMLCanvasElement.prototype.toBlob = function (cb: (b: Blob | null) => void, type?: string) {
      toBlobTypes.push(type);
      cb(new Blob(['fallback-bytes'], { type: 'image/jpeg' }));
    };
    const drawImage = vi.fn();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error test-only canvas 2D double (drawImage probe)
    HTMLCanvasElement.prototype.getContext = () => ({ drawImage });
    try {
      mockCameraForShutter();
      render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
      await findQ('[data-scan-capture]');
      const video = document.querySelector(
        'video[aria-label="Camera preview"]',
      ) as HTMLVideoElement;
      Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
      Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });
      vi.spyOn(video, 'getBoundingClientRect').mockReturnValue({
        width: 360,
        height: 800,
        left: 0,
        top: 0,
        right: 360,
        bottom: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.click(q('[data-scan-capture]'));
      await findQ('[data-review-cta]');
      // A tall phone viewport must never destroy a landscape sensor's pixels.
      expect(drawImage).toHaveBeenCalledWith(video, 0, 0);
      expect(video.className).toContain('object-contain');
      expect(toBlobTypes.includes('image/jpeg')).toBe(true);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });
});

describe('camera picker', () => {
  it('refreshes the complete camera list without collapsing shared labels or groups', async () => {
    const { track } = mockLiveCamera();
    const enumerateDevices = vi.fn(async () => [
      { kind: 'videoinput', deviceId: 'main', label: 'Back camera', groupId: 'back' },
      { kind: 'videoinput', deviceId: 'wide', label: 'Back camera', groupId: 'back' },
    ]);
    Object.assign(navigator.mediaDevices, { enumerateDevices });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    expect(q('[data-camera-select]').querySelectorAll('option')).toHaveLength(3);
    enumerateDevices.mockResolvedValueOnce([
      { kind: 'videoinput', deviceId: 'main', label: 'Back camera', groupId: 'back' },
      { kind: 'videoinput', deviceId: 'wide', label: 'Back camera', groupId: 'back' },
      { kind: 'videoinput', deviceId: 'tele', label: 'Back camera', groupId: 'back' },
    ]);
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() =>
      expect(q('[data-camera-select]').querySelectorAll('option')).toHaveLength(4),
    );
    expect(track.applyConstraints).not.toHaveBeenCalled();
  });

  function mockTwoCameras() {
    const stop1 = vi.fn();
    const track1 = {
      stop: stop1,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream1 = {
      getTracks: () => [track1],
      getVideoTracks: () => [track1],
    } as unknown as MediaStream;
    const stop2 = vi.fn();
    const track2 = {
      stop: stop2,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream2 = {
      getTracks: () => [track2],
      getVideoTracks: () => [track2],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(async (constraints: unknown) => {
      const video = (constraints as { video?: { deviceId?: { exact?: string } } }).video;
      if (video?.deviceId?.exact === 'cam-2') return stream2;
      return stream1;
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia,
        enumerateDevices: vi.fn(async () => [
          { kind: 'videoinput', deviceId: 'cam-1', label: 'Front Cam', groupId: '' },
          { kind: 'videoinput', deviceId: 'cam-2', label: 'Back Cam', groupId: '' },
        ]),
      },
      configurable: true,
    });
    return { stop1, stop2, getUserMedia };
  }

  it('lists every video input in a 44px labelled select and restarts with deviceId exact', async () => {
    const { stop1, getUserMedia } = mockTwoCameras();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    const select = (await findQ('[data-camera-select]')) as HTMLSelectElement;
    expect(select.getAttribute('aria-label')).toBe('Choose camera');
    expect(select.className).toMatch('min-h-[44px]');
    const options = Array.from(select.querySelectorAll('option'));
    // Default + every enumerated input, ordered indices in the labels.
    expect(options.map((o) => o.value)).toEqual(['', 'cam-1', 'cam-2']);
    expect(options[1].textContent).toMatch(/1:/);
    expect(options[1].textContent).toMatch(/Front Cam/);
    expect(options[2].textContent).toMatch(/2:/);

    fireEvent.change(select, { target: { value: 'cam-2' } });
    await waitFor(() => {
      const last = getUserMedia.mock.calls[getUserMedia.mock.calls.length - 1][0] as {
        video: { deviceId?: { exact?: string } };
      };
      expect(last.video.deviceId).toEqual({ exact: 'cam-2' });
    });
    // Switching stops the old tracks.
    expect(stop1).toHaveBeenCalled();
    // Facing quick-flip stays alongside the picker.
    expect(screen.queryByLabelText('Switch camera')).toBeNull();
  });

  it('falls back to facingMode with an honest note when the exact device fails', async () => {
    const stop = vi.fn();
    const track = {
      stop,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1280, height: 720 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const fallbackStream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(async (constraints: unknown) => {
      const video = (constraints as { video?: { deviceId?: { exact?: string } } }).video;
      if (video?.deviceId?.exact === 'dead-cam') {
        throw new DOMException('not found', 'NotFoundError');
      }
      return fallbackStream;
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia,
        enumerateDevices: vi.fn(async () => [
          { kind: 'videoinput', deviceId: 'dead-cam', label: 'Dead Cam', groupId: '' },
          { kind: 'videoinput', deviceId: 'good-cam', label: 'Good Cam', groupId: '' },
        ]),
      },
      configurable: true,
    });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    const select = (await findQ('[data-camera-select]')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'dead-cam' } });
    // Fallback recovers to live with an honest note (no bare failure).
    await findQ('[data-scan-capture]');
    await waitFor(() => {
      expect(getUserMedia.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    expect((await findQ('[data-camera-fallback-note]')).textContent).toMatch(/could not be opened/);
  });
});

describe('orientation-honest constraints', () => {
  function setOrientation(type: string | null) {
    const screenObj = window.screen as unknown as { orientation?: { type?: string } };
    const prev = screenObj.orientation;
    if (type === null) {
      // @ts-expect-error test-only orientation removal
      delete window.screen.orientation;
    } else {
      Object.defineProperty(window.screen, 'orientation', {
        value: { type },
        configurable: true,
      });
    }
    return () => {
      if (prev === undefined) {
        try {
          // @ts-expect-error test-only orientation restore
          delete window.screen.orientation;
        } catch {
          // Nothing to restore.
        }
      } else {
        Object.defineProperty(window.screen, 'orientation', {
          value: prev,
          configurable: true,
        });
      }
    };
  }

  it('keeps portrait ideals on portrait screens (back 1080x1920, front 720x1280)', () => {
    const restore = setOrientation('portrait-primary');
    try {
      expect(isLandscapeScreen()).toBe(false);
      expect(buildVideoConstraints('environment')).toEqual({
        resizeMode: 'none',
        facingMode: { ideal: 'environment' },
        width: { ideal: 1080 },
        height: { ideal: 1920 },
      });
      expect(buildVideoConstraints('user')).toEqual({
        resizeMode: 'none',
        facingMode: { ideal: 'user' },
        width: { ideal: 720 },
        height: { ideal: 1280 },
      });
    } finally {
      restore();
    }
  });

  it('requests landscape max with a 1280 width floor on landscape screens', () => {
    const restore = setOrientation('landscape-primary');
    try {
      expect(isLandscapeScreen()).toBe(true);
      const back = buildVideoConstraints('environment');
      expect(back.width).toEqual({ ideal: 1920, min: 1280 });
      expect(back.height).toEqual({ ideal: 1080 });
      const front = buildVideoConstraints('user');
      expect(front.width).toEqual({ ideal: 1920, min: 1280 });
      expect(front.height).toEqual({ ideal: 1080 });
      // Explicit device omits facingMode (exact conflicts with it).
      const exact = buildVideoConstraints('environment', 'cam-2');
      expect(exact.deviceId).toEqual({ exact: 'cam-2' });
      expect('facingMode' in exact).toBe(false);
    } finally {
      restore();
    }
  });
});

describe('honest camera errors', () => {
  function mockFailingCamera(name: string) {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn(async () => {
          throw new DOMException('camera failed', name);
        }),
        enumerateDevices: vi.fn(async () => []),
      },
      configurable: true,
    });
  }

  it('shows the permission line when access is denied', async () => {
    mockFailingCamera('NotAllowedError');
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await waitFor(() => {
      expect(q('[data-finder-status]').textContent).toMatch(/denied/);
    });
  });

  it('shows the device-missing line when no device exists', async () => {
    mockFailingCamera('NotFoundError');
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await waitFor(() => {
      expect(q('[data-finder-status]').textContent).toMatch(/No camera was found/);
    });
  });

  it('shows the overconstrained line when the resolution cannot be met', async () => {
    mockFailingCamera('OverconstrainedError');
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await waitFor(() => {
      expect(q('[data-finder-status]').textContent).toMatch(/requested resolution/);
    });
  });

  it('offers retry and import after denial without advertising unavailable cameras', async () => {
    mockFailingCamera('NotAllowedError');
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await waitFor(() => {
      expect(q('[data-finder-status]').textContent).toMatch(/denied/);
    });
    // Real picker (same contract), honest empty state: Default camera only.
    fireEvent.click(q('[data-scan-more]'));
    expect(document.querySelector('[data-camera-select]')).toBeNull();
    // Denied fallback help + Retry stay untouched.
    expect(screen.getByText('Retry camera', { exact: true })).toBeTruthy();
    // Recovery is never a dead end: the Import alternate rides both the
    // fallback card and the bottom overlay.
    expect(screen.getAllByText('Add image files instead')).toHaveLength(2);
  });
});

describe('camera-phase chrome (slim top bar)', () => {
  function mockCameraWithCaps(caps: unknown) {
    const stop = vi.fn();
    const track = {
      stop,
      readyState: 'live',
      getCapabilities: caps === 'missing' ? undefined : () => caps as Record<string, unknown>,
      getSettings: () => ({ width: 1920, height: 1080, torch: false }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn(async () => stream),
        enumerateDevices: vi.fn(async () => [
          { kind: 'videoinput', deviceId: 'cam-1', label: 'Front Cam', groupId: '' },
          { kind: 'videoinput', deviceId: 'cam-2', label: 'Back Cam', groupId: '' },
        ]),
      },
      configurable: true,
    });
  }

  it('shows flash on explicit torch support', async () => {
    mockCameraWithCaps({ torch: true });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    expect(screen.queryByLabelText('Toggle torch')).toBeNull();
    fireEvent.click(q('[data-scan-more]'));
    expect(screen.getByLabelText('Toggle torch')).toBeTruthy();
    expect(screen.getByText('Torch', { exact: true })).toBeTruthy();
  });

  it('hides flash only on hard-unsupported (torch: false)', async () => {
    mockCameraWithCaps({ torch: false });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    expect(screen.queryByLabelText('Toggle torch')).toBeNull();
    expect(screen.queryByText('Flash', { exact: true })).toBeNull();
    // Flip + Mirror rows were retired in Wave 1 and remain absent.
    expect(screen.queryByText('Flip', { exact: true })).toBeNull();
    expect(screen.queryByText('Mirror', { exact: true })).toBeNull();
  });
});

describe('best-camera probe + persisted pick + flash honesty', () => {
  function mockProbeCameras() {
    const makeTrack = (caps: unknown) => ({
      stop: vi.fn(),
      readyState: 'live',
      getCapabilities: () => caps,
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    });
    const lowCaps = { width: { max: 1920 }, height: { max: 1080 } };
    const highCaps = { width: { max: 4000 }, height: { max: 3000 } };
    const lowTrack = makeTrack(lowCaps);
    const lowStream = {
      getTracks: () => [lowTrack],
      getVideoTracks: () => [lowTrack],
    } as unknown as MediaStream;
    const highTrack = makeTrack(highCaps);
    const highStream = {
      getTracks: () => [highTrack],
      getVideoTracks: () => [highTrack],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(async (constraints: unknown) => {
      const video = (constraints as { video?: { deviceId?: { exact?: string } } }).video;
      if (video?.deviceId?.exact === 'cam-2') return highStream;
      return lowStream;
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia,
        enumerateDevices: vi.fn(async () => [
          { kind: 'videoinput', deviceId: 'cam-1', label: 'Back Cam 1', groupId: '' },
          { kind: 'videoinput', deviceId: 'cam-2', label: 'Back Cam 2', groupId: '' },
        ]),
      },
      configurable: true,
    });
    return { getUserMedia };
  }

  it('does not open a second stream for a background probe', async () => {
    const { getUserMedia } = mockProbeCameras();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    vi.useFakeTimers();
    try {
      await act(() => vi.advanceTimersByTimeAsync(800));
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists the user pick to localStorage and restores it on the next mount', async () => {
    const { getUserMedia } = mockProbeCameras();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    const select = (await findQ('[data-camera-select]')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'cam-2' } });
    await waitFor(() => {
      const last = getUserMedia.mock.calls[getUserMedia.mock.calls.length - 1][0] as {
        video: { deviceId?: { exact?: string } };
      };
      expect(last.video.deviceId).toEqual({ exact: 'cam-2' });
    });
    expect(window.localStorage.getItem(CAMERA_STORAGE_KEY)).toBe('cam-2');
    cleanup();
    // New session (module ref cleared, storage kept) — the stored pick wins.
    __resetCameraChoiceForTests();
    window.localStorage.setItem(CAMERA_STORAGE_KEY, 'cam-2');
    const stop = vi.fn();
    const track = {
      stop,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    const secondGUM = vi.fn(async (_constraints?: unknown) => stream);
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: secondGUM,
        enumerateDevices: vi.fn(async () => [
          { kind: 'videoinput', deviceId: 'cam-1', label: 'Back Cam 1', groupId: '' },
          { kind: 'videoinput', deviceId: 'cam-2', label: 'Back Cam 2', groupId: '' },
        ]),
      },
      configurable: true,
    });
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    await waitFor(() => {
      expect(secondGUM).toHaveBeenCalled();
    });
    const first = secondGUM.mock.calls[0]?.[0] as unknown as {
      video: { deviceId?: { exact?: string } };
    };
    expect(first.video.deviceId).toEqual({ exact: 'cam-2' });
  });
});

describe('stored cameraId clamp + persistent-overconstraint clear', () => {
  it('clamps length and control-charsets on read, passes printable ids through', () => {
    expect(clampStoredCameraId('cam-2')).toBe('cam-2');
    expect(clampStoredCameraId('a1b2-c3d4_e5f6/7890+abcd=')).toBe('a1b2-c3d4_e5f6/7890+abcd=');
    expect(clampStoredCameraId('')).toBeNull();
    expect(clampStoredCameraId(null)).toBeNull();
    expect(clampStoredCameraId(undefined)).toBeNull();
    expect(clampStoredCameraId(42)).toBeNull();
    expect(clampStoredCameraId('x'.repeat(257))).toBeNull();
    expect(clampStoredCameraId('x'.repeat(256))).toBe('x'.repeat(256));
    expect(clampStoredCameraId('cam\n2')).toBeNull();
    expect(clampStoredCameraId('cam\t2')).toBeNull();
    expect(clampStoredCameraId('cam\x7F2')).toBeNull();
  });

  it('ignores a hostile stored pick and opens with the default flow', async () => {
    const stop = vi.fn();
    const track = {
      stop,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(async (_constraints: unknown) => stream);
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices: vi.fn(async () => []) },
      configurable: true,
    });
    // Overlong + control-laden stored pick (same-origin writable storage).
    window.localStorage.setItem(CAMERA_STORAGE_KEY, `cam-2\n${'x'.repeat(300)}`);
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalled();
    });
    // The clamped pick never reaches `deviceId: { exact }` — defaults win.
    for (const call of getUserMedia.mock.calls) {
      const video = (call[0] as unknown as { video: Record<string, unknown> }).video;
      expect(video).not.toHaveProperty('deviceId');
    }
  });

  it('clears the stored pick when an exact pick persistently over-constrains', async () => {
    const overconstrained = (): Error => {
      const e = new Error('constraint failed');
      e.name = 'OverconstrainedError';
      return e;
    };
    const getUserMedia = vi.fn(async (_constraints: unknown) => {
      throw overconstrained();
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices: vi.fn(async () => []) },
      configurable: true,
    });
    window.localStorage.setItem(CAMERA_STORAGE_KEY, 'stale-cam-9');
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    // Both the exact-device open and the default fallback fail, then the
    // cleared-pick default retry fails too — the overconstrained help shows.
    await screen.findByText(/could not provide the requested resolution/);
    // The implicated stored pick is gone, so the next open starts clean.
    expect(window.localStorage.getItem(CAMERA_STORAGE_KEY)).toBeNull();
    // At least one retry ran without the exact pick (no failure loop on it).
    const videos = getUserMedia.mock.calls.map(
      (call) => (call[0] as unknown as { video: Record<string, unknown> }).video,
    );
    expect(videos.length).toBeGreaterThan(2);
    expect(videos[videos.length - 1]).not.toHaveProperty('deviceId');
  });
});

describe('main-lens scoring (scoreBackCamera)', () => {
  it('penalizes ultra-wide labels so a plain main lens wins at equal pixels', () => {
    const ultra = scoreBackCamera({
      label: '0.5x Ultra Wide camera',
      maxPixels: 12_000_000,
      hasZoom: false,
    });
    const main = scoreBackCamera({ label: 'Back camera', maxPixels: 12_000_000, hasZoom: false });
    expect(ultra).toBeLessThan(main);
    // Penalty is -100; the megapixel tiebreak alone (+12) can never overcome it.
    expect(main - ultra).toBeGreaterThanOrEqual(100);
  });

  it('prefers a zoom-capable lens over a fixed lens at equal pixels', () => {
    const noZoom = scoreBackCamera({ label: 'Back camera', maxPixels: 8_000_000, hasZoom: false });
    const zoom = scoreBackCamera({ label: 'Back camera', maxPixels: 8_000_000, hasZoom: true });
    expect(zoom).toBeGreaterThan(noZoom);
    expect(zoom - noZoom).toBe(50);
  });

  it('breaks ties with megapixels when labels and zoom match', () => {
    const low = scoreBackCamera({ label: 'Back camera', maxPixels: 8_000_000, hasZoom: false });
    const high = scoreBackCamera({ label: 'Back camera', maxPixels: 12_000_000, hasZoom: false });
    expect(high).toBeGreaterThan(low);
    expect(high - low).toBeCloseTo(4, 6);
  });

  it('matches the label penalty variants and the zoom capability gate', () => {
    for (const label of ['Ultra camera', 'wide-angle', '0.5x', 'fisheye lens', 'Macro cam']) {
      expect(scoreBackCamera({ label, maxPixels: 12_000_000, hasZoom: false })).toBeLessThan(
        scoreBackCamera({ label: 'Back camera', maxPixels: 1_000_000, hasZoom: false }),
      );
    }
    expect(hasZoomCapability({ zoom: { min: 1, max: 8 } })).toBe(true);
    expect(hasZoomCapability({ zoom: { min: 1, max: 1 } })).toBe(false);
    expect(hasZoomCapability({})).toBe(false);
    expect(hasZoomCapability(null)).toBe(false);
  });
});

describe('overflow sheet (More)', () => {
  function openSheet() {
    const more = q('[data-scan-more]');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(q('[data-scan-more]').getAttribute('aria-expanded')).toBe('true');
    expect(q('[data-scan-sheet]').className).not.toMatch('hidden');
  }

  it('toggles closed via More again and via Escape', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(q('[data-scan-more]').getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-scan-sheet]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-scan-more]'));
    openSheet();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(q('[data-scan-more]').getAttribute('aria-expanded')).toBe('false');
  });
});

describe('minimal camera cluster', () => {
  it('Space fires the shutter when live with a closed sheet', async () => {
    // Sensor-native stub: jsdom has no ImageCapture and no video frames,
    // so the shutter resolves through the takePhoto path directly.
    vi.stubGlobal(
      'ImageCapture',
      class {
        constructor(_track: unknown) {
          void _track;
        }
        async takePhoto() {
          return new Blob(['space-bytes'], { type: 'image/jpeg' });
        }
      },
    );
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    // Space on a bare finder: the queue-only shutter parks (the window
    // handler skips focused controls, where native activation covers it).
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    await findQ('[data-review-cta]');
    expect(q('[data-review-cta]').textContent).toBe('View 1 page');
  });
});

describe('scanner chrome motion (shutter/arrival/selection/sheet)', () => {
  it('shutter carries the dedicated press-feedback class', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    const shutter = (await findQ('[data-scan-capture]')) as HTMLButtonElement;
    expect(shutter.className).toMatch('folio-shutter');
    // Real assistive input stays: native button, labelled, 72px target.
    expect(shutter.tagName).toBe('BUTTON');
    expect(shutter.getAttribute('aria-label')).toBe('Capture page');
  });

  it('gallery arrival is keyed by the added capture with no stagger delay', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    injectFiles(photo('a.jpg', [1, 2]));
    const gallery = await findQ('[data-scan-gallery]');
    const img = gallery.querySelector('img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.className).toMatch('folio-thumb-arrive');
    // No stagger: no per-item delay anywhere on the arrival.
    expect(img?.style.animationDelay).toBe('');
  });

  it('arrival is camera-only and never replays across a phase trip inside the window', async () => {
    // Frozen timers: the whole camera→review→camera trip happens inside the
    // 600ms play window, so only deterministic phase consumption (not the
    // timeout backstop) can explain a missing replay.
    vi.useFakeTimers();
    try {
      render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
      injectFiles(photo('a.jpg', [1]), photo('b.jpg', [2]));
      for (let i = 0; i < 10 && !document.querySelector('[data-scan-gallery]'); i += 1) {
        await act(async () => {});
      }
      const gallery = document.querySelector('[data-scan-gallery]');
      expect(gallery?.querySelector('img')?.className).toMatch('folio-thumb-arrive');
      // Enter review inside the frozen window: the filmstrip never carries
      // the arrival (selection feedback owns that chrome).
      fireEvent.click(gallery as HTMLElement);
      for (let i = 0; i < 10 && !document.querySelector('[data-scan-queue]'); i += 1) {
        await act(async () => {});
      }
      const thumbs = () => Array.from(document.querySelectorAll('[data-film-thumb]'));
      expect(thumbs().length).toBe(2);
      for (const thumb of thumbs()) {
        expect((thumb as HTMLElement).className).not.toMatch('folio-thumb-arrive');
        expect((thumb as HTMLElement).style.animationDelay).toBe('');
      }
      // Paging never introduces an arrival (selection rides aria-current).
      fireEvent.click(thumbs()[1] as HTMLElement);
      await act(async () => {});
      for (const thumb of Array.from(document.querySelectorAll('[data-film-thumb]'))) {
        expect((thumb as HTMLElement).className).not.toMatch('folio-thumb-arrive');
      }
      // Back to camera inside the same frozen window: the gallery must not
      // replay the consumed arrival.
      fireEvent.click(document.querySelector('[data-scan-add]') as HTMLElement);
      for (let i = 0; i < 10 && !document.querySelector('[data-scan-gallery]'); i += 1) {
        await act(async () => {});
      }
      const back = document.querySelector('[data-scan-gallery]');
      expect(back?.querySelector('img')?.className).not.toMatch('folio-thumb-arrive');
    } finally {
      vi.useRealTimers();
    }
  });

  it('capture under reduced motion never parks arrival, even on restore', async () => {
    const originalMatchMedia = (window as unknown as { matchMedia?: unknown }).matchMedia;
    const listeners = new Set<(e: { matches: boolean }) => void>();
    let matches = true;
    const query = {
      get matches() {
        return matches;
      },
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn((_type: string, fn: (e: { matches: boolean }) => void) => {
        listeners.add(fn);
      }),
      removeEventListener: vi.fn((_type: string, fn: (e: { matches: boolean }) => void) => {
        listeners.delete(fn);
      }),
      addListener: vi.fn((fn: (e: { matches: boolean }) => void) => {
        listeners.add(fn);
      }),
      removeListener: vi.fn((fn: (e: { matches: boolean }) => void) => {
        listeners.delete(fn);
      }),
    };
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => query),
      configurable: true,
      writable: true,
    });
    try {
      render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
      injectFiles(photo('a.jpg', [1]));
      const gallery = await findQ('[data-scan-gallery]');
      // Under `reduce`: the JS gate keeps the class off (CSS is static too).
      expect(gallery.querySelector('img')?.className).not.toMatch('folio-thumb-arrive');
      // Restoring motion live must not play the stale arrival.
      matches = false;
      await act(async () => {
        for (const fn of Array.from(listeners)) fn({ matches: false });
      });
      expect(
        document.querySelector('[data-scan-gallery]')?.querySelector('img')?.className ?? '',
      ).not.toMatch('folio-thumb-arrive');
    } finally {
      if (originalMatchMedia !== undefined) {
        Object.defineProperty(window, 'matchMedia', {
          value: originalMatchMedia,
          configurable: true,
          writable: true,
        });
      } else {
        try {
          delete (window as unknown as { matchMedia?: unknown }).matchMedia;
        } catch {
          // jsdom without matchMedia — nothing to restore.
        }
      }
    }
  });

  it('arrival consumes after its play window so later remounts stay static', async () => {
    vi.useFakeTimers();
    try {
      render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
      injectFiles(photo('a.jpg', [1]));
      // Flush the async import park (microtasks only — macrotimers stay fake).
      for (let i = 0; i < 10 && !document.querySelector('[data-scan-gallery]'); i += 1) {
        await act(async () => {});
      }
      const gallery = document.querySelector('[data-scan-gallery]');
      expect(gallery?.querySelector('img')?.className).toMatch('folio-thumb-arrive');
      // Past the 600ms play window: the one-shot is consumed.
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(gallery?.querySelector('img')?.className).not.toMatch('folio-thumb-arrive');
    } finally {
      vi.useRealTimers();
    }
  });

  it('filmstrip selection rides aria-current with a dedicated feedback class', async () => {
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await injectAndReview(photo('a.jpg', [1]), photo('b.jpg', [2]));
    const thumbs = () => Array.from(document.querySelectorAll('[data-film-thumb]'));
    for (const thumb of thumbs()) {
      expect(thumb.className).toMatch('folio-film-thumb');
    }
    expect(thumbs()[0].getAttribute('aria-current')).toBe('true');
    fireEvent.click(thumbs()[1] as HTMLElement);
    await screen.findByText('Page 2 of 2');
    expect(thumbs()[1].getAttribute('aria-current')).toBe('true');
    expect(thumbs()[0].getAttribute('aria-current')).toBe('false');
  });

  it('overflow sheet enters with dedicated panel/backdrop motion classes', async () => {
    mockLiveCamera();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    await findQ('[data-scan-capture]');
    fireEvent.click(q('[data-scan-more]'));
    const sheet = await findQ('[data-scan-sheet]');
    expect(sheet.className).toMatch('folio-sheet-panel');
    const backdrop = sheet.parentElement?.querySelector('.folio-sheet-backdrop');
    expect(backdrop).not.toBeNull();
    // Documented state stays visual: focus moves into the sheet, trigger
    // restores on close, sheet keeps its dialog semantics.
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
  });

  it('scanner motion CSS stays compositor-honest with static reduced motion', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(
      join(process.cwd(), 'src/studio/tools/scan/scannerMotion.css'),
      'utf8',
    );
    // Keyed arrival + sheet enter keyframes exist.
    expect(css).toMatch('@keyframes folio-thumb-in');
    expect(css).toMatch('@keyframes folio-sheet-up');
    expect(css).toMatch('@keyframes folio-sheet-fade');
    // Motion is opt-in (static by default), static under reduce.
    expect(css).toMatch('@media (prefers-reduced-motion: no-preference)');
    expect(css).toMatch('@media (prefers-reduced-motion: reduce)');
    // Shutter press animates the transitioned `transform` property (the old
    // standalone `scale:` property would snap past the `transform` transition).
    expect(css).toMatch('transform: scale(0.9)');
    expect(css).not.toMatch(/^\s*scale:\s*0\.9/m);
    // Honest compositing: arrival/press/sheet are transform/opacity; the
    // filmstrip selection intentionally transitions border-color too (paint),
    // so the file must not claim transform/opacity-only. No blur/filter costs.
    expect(css).toMatch('border-color');
    expect(css).not.toMatch('Transform + opacity only');
    expect(css).not.toMatch('backdrop-filter');
    expect(css).not.toMatch('filter:');
    // Stale `animationend` consumption is gone (timeout + phase/reduced-motion).
    expect(css).not.toMatch('cleared on `animationend`');
  });
});

describe('shutter inflight guard (D53)', () => {
  function mockCameraForGuard() {
    const stop = vi.fn();
    const track = {
      stop,
      readyState: 'live',
      getCapabilities: () => ({}),
      getSettings: () => ({ width: 1920, height: 1080 }),
      applyConstraints: vi.fn(async () => undefined),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn(async () => stream),
        enumerateDevices: vi.fn(async () => []),
      },
      configurable: true,
    });
  }

  it('overlapping taps encode one video frame, then release the shutter guard', async () => {
    let takeCalls = 0;
    let resolveTake: ((blob: Blob) => void) | null = null;
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      takeCalls += 1;
      resolveTake = callback;
    };
    mockCameraForGuard();
    render(<ScanicCapture onCommit={() => undefined} onExit={() => undefined} />);
    const shutter = (await findQ('[data-scan-capture]')) as HTMLButtonElement;
    expect(shutter.disabled).toBe(false);

    // Two overlapping taps in the same tick: the sync capturingRef guard
    // must drop the second before the first await yields.
    fireEvent.click(shutter);
    fireEvent.click(q('[data-scan-capture]'));
    // The guard flips synchronously: pill + disabled shutter paint before
    // the deferred takePhoto resolves.
    await waitFor(() => {
      expect(q('[data-finder-status]').textContent).toBe('Capturing…');
    });
    expect((q('[data-scan-capture]') as HTMLButtonElement).disabled).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(takeCalls).toBe(1);

    // Release the sensor: exactly one page parks, the guard drops in
    // `finally`, and the shutter re-enables.
    await act(async () => {
      resolveTake?.(new Blob(['sensor-bytes'], { type: 'image/jpeg' }));
    });
    const cta = await findQ('[data-review-cta]');
    expect(cta.textContent).toBe('View 1 page');
    expect(takeCalls).toBe(1);
    await waitFor(() => {
      expect((q('[data-scan-capture]') as HTMLButtonElement).disabled).toBe(false);
    });
    // Capturing… is gone (Captured flash or quiet — never stuck on Capturing).
    expect(q('[data-finder-status]')?.textContent ?? '').not.toBe('Capturing…');
  });
});
