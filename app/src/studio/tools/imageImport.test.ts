/**
 * Import normalization tests: pixel-budget planning, sequential
 * processing, cancellation, error isolation, and original retention.
 * The renderer is injected — no DOM/canvas/WASM needed here.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  __resetEncodeWorkerForTests,
  __setEncodeWorkerFactoryForTests,
  browserImportRenderer,
  disposeEncodeWorker,
  ENCODE_PROTOCOL_VERSION,
  ENCODE_WORKER_BOOT_RETRY_MS,
  EncodeWorkerUnavailableError,
  encodeBitmapToJpeg,
  getEncodeDroppedMessages,
  isPngFile,
  isPngFileWithMagic,
  isPngMagicBytes,
  MAX_IMPORT_LONG_EDGE,
  prepareImportFile,
  planNormalization,
  runImportQueue,
  sniffPngMagic,
  THUMB_LONG_EDGE,
  thumbTargetFor,
  validateImageDecodeBudget,
  type ImportRenderer,
} from './imageImport';

const JPEG_HEAD = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 3, 0xc0, 5, 0, 1, 1, 0x11, 0]);
const PNG_VALID_HEAD = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 5, 0, 0, 0, 3,
  0xc0,
]);
function file(name = 'photo.jpg', bytes = 1024): File {
  return new File([JPEG_HEAD, new ArrayBuffer(Math.max(0, bytes - JPEG_HEAD.length))], name, {
    type: 'image/jpeg',
  });
}

describe('planNormalization', () => {
  it('keeps small images untouched (no upscale)', () => {
    expect(planNormalization({ width: 1920, height: 1080 })).toBeNull();
    expect(planNormalization({ width: 1280, height: 960 })).toBeNull();
    expect(planNormalization({ width: 2500, height: 1406 })).toBeNull();
  });

  it('downscales oversized images preserving aspect ratio', () => {
    expect(planNormalization({ width: 4000, height: 3000 })).toEqual({
      width: 2500,
      height: 1875,
    });
    const target = planNormalization({ width: 4032, height: 3024 });
    expect(target).toEqual({ width: 2500, height: 1875 });
    const tall = planNormalization({ width: 3000, height: 6000 });
    expect(tall).toEqual({ width: 1250, height: 2500 });
  });

  it('rejects degenerate dimensions', () => {
    expect(planNormalization({ width: 0, height: 10 })).toBeNull();
    expect(planNormalization({ width: Number.NaN, height: 10 })).toBeNull();
  });

  it('respects a custom budget', () => {
    expect(planNormalization({ width: 3000, height: 1500 }, 1000)).toEqual({
      width: 1000,
      height: 500,
    });
  });
});

describe('thumbTargetFor', () => {
  it('clamps the long edge to 256px preserving aspect, never upscales', () => {
    expect(thumbTargetFor({ width: 4000, height: 3000 })).toEqual({ width: 256, height: 192 });
    expect(thumbTargetFor({ width: 1080, height: 1920 })).toEqual({ width: 144, height: 256 });
    expect(THUMB_LONG_EDGE).toBe(256);
  });

  it('returns null for already-tiny sources (rows fall back to the full preview)', () => {
    expect(thumbTargetFor({ width: 256, height: 100 })).toBeNull();
    expect(thumbTargetFor({ width: 100, height: 100 })).toBeNull();
    expect(thumbTargetFor({ width: 0, height: 960 })).toBeNull();
  });
});

describe('prepareImportFile', () => {
  /** Renderer double that records decode/resize/close call ordering. */
  function rendererWith(dims = { width: 1280, height: 960 }, bytes = [9, 9, 9]) {
    const decoded = { width: dims.width, height: dims.height, bitmap: { tag: 'bitmap' } };
    const decode = vi.fn(async () => decoded);
    const resizeToJpeg = vi.fn(async () => new Uint8Array(bytes));
    const close = vi.fn();
    const renderer: ImportRenderer = { decode, resizeToJpeg, close };
    return { renderer, decoded, decode, resizeToJpeg, close };
  }

  it('converts within-budget PNGs to JPEG (engine has no DCT path for PNG)', async () => {
    const { renderer, decoded, decode, resizeToJpeg, close } = rendererWith();
    const png = new File([PNG_VALID_HEAD], 'screenshot.PNG', { type: 'image/png' });
    const out = await prepareImportFile(png, renderer);
    expect(out.retainedOriginal).toBe(false);
    expect(out.name).toBe('screenshot.jpg');
    expect(out.file.type).toBe('image/jpeg');
    expect(out.width).toBe(1280);
    expect(out.height).toBe(960);
    // ONE decode serves both the dimension check and the resize.
    expect(decode).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledWith(png);
    expect(resizeToJpeg).toHaveBeenCalledTimes(1);
    expect(resizeToJpeg).toHaveBeenCalledWith(decoded, { width: 1280, height: 960 }, 0.95);
    // The decoded bitmap is released exactly once, by the caller.
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(decoded);
  });

  it('still retains within-budget JPEGs untouched', async () => {
    const { renderer, decoded, decode, resizeToJpeg, close } = rendererWith();
    const original = file();
    const out = await prepareImportFile(original, renderer);
    expect(out.retainedOriginal).toBe(true);
    expect(out.file).toBe(original);
    expect(out.name).toBe('photo.jpg');
    expect(decode).toHaveBeenCalledTimes(1);
    expect(resizeToJpeg).not.toHaveBeenCalled();
    // Retained originals still release the decode.
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(decoded);
  });

  it('normalizes oversized images to one JPEG re-encode from one decode', async () => {
    const { renderer, decoded, decode, resizeToJpeg, close } = rendererWith(
      { width: 4000, height: 3000 },
      [1, 2, 3],
    );
    const out = await prepareImportFile(file('big.JPG'), renderer);
    expect(out.retainedOriginal).toBe(false);
    expect(out.width).toBe(MAX_IMPORT_LONG_EDGE);
    expect(out.height).toBe(1875);
    expect(out.name).toBe('big.jpg');
    expect(out.file.type).toBe('image/jpeg');
    expect(decode).toHaveBeenCalledTimes(1);
    expect(resizeToJpeg).toHaveBeenCalledTimes(1);
    expect(resizeToJpeg).toHaveBeenCalledWith(decoded, { width: 2500, height: 1875 }, 0.95);
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(decoded);
  });

  it('propagates decode failure with the file name and never resizes', async () => {
    const resizeToJpeg = vi.fn(async () => new Uint8Array());
    const close = vi.fn();
    await expect(
      prepareImportFile(file('broken.jpg'), {
        decode: async () => {
          throw new Error('unsupported format');
        },
        resizeToJpeg,
        close,
      }),
    ).rejects.toThrow(/unsupported format/);
    expect(resizeToJpeg).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('rejects degenerate dimensions with the documented message and closes the decode', async () => {
    const { renderer, decoded, resizeToJpeg, close } = rendererWith({ width: 0, height: 960 });
    await expect(prepareImportFile(file('empty.jpg'), renderer)).rejects.toThrow(
      'could not read image dimensions for empty.jpg',
    );
    expect(resizeToJpeg).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(decoded);
  });

  it('closes the decode exactly once when re-encoding fails', async () => {
    const { renderer, decoded, resizeToJpeg, close } = rendererWith({ width: 4000, height: 3000 });
    resizeToJpeg.mockRejectedValueOnce(new Error('2D canvas unavailable'));
    await expect(prepareImportFile(file('big.jpg'), renderer)).rejects.toThrow(
      /2D canvas unavailable/,
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(decoded);
  });
});

describe('PNG content-magic sniff (renamed fixtures)', () => {
  const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

  it('matches the 8-byte PNG signature and rejects JPEG bytes', () => {
    expect(isPngMagicBytes(PNG_HEAD)).toBe(true);
    expect(isPngMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBe(false);
    expect(isPngMagicBytes(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('keeps the MIME/extension fast path (no I/O)', () => {
    expect(isPngFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBe(true);
    expect(isPngFile(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBe(false);
    expect(isPngFile(new File(['x'], 'a.PNG', { type: '' }))).toBe(true);
  });

  it('sniffs renamed PNG content (wrong .jpg name + jpeg MIME)', async () => {
    const renamed = new File([PNG_HEAD], 'photo.jpg', { type: 'image/jpeg' });
    expect(isPngFile(renamed)).toBe(false);
    expect(await sniffPngMagic(renamed)).toBe(true);
    expect(await isPngFileWithMagic(renamed)).toBe(true);
  });

  it('converts renamed PNGs to JPEG instead of retaining them', async () => {
    const decoded = { width: 1280, height: 960, bitmap: { tag: 'bitmap' } };
    const resizeToJpeg = vi.fn(async () => new Uint8Array([7, 7]));
    const close = vi.fn();
    const renderer: ImportRenderer = {
      decode: vi.fn(async () => decoded),
      resizeToJpeg,
      close,
    };
    const renamed = new File([PNG_VALID_HEAD], 'screenshot.jpg', { type: 'image/jpeg' });
    const out = await prepareImportFile(renamed, renderer);
    expect(out.retainedOriginal).toBe(false);
    expect(out.file.type).toBe('image/jpeg');
    expect(out.name).toBe('screenshot.jpg');
    expect(resizeToJpeg).toHaveBeenCalledTimes(1);
  });
});

describe('runImportQueue', () => {
  const prepare = (dims: { width: number; height: number }) => async (f: File) => ({
    file: f,
    name: f.name,
    retainedOriginal: true,
    width: dims.width,
    height: dims.height,
    thumb: null,
  });

  it('processes strictly sequentially with progress in order', async () => {
    const files = [file('a.jpg'), file('b.jpg'), file('c.jpg')];
    const active: number[] = [];
    let inFlight = 0;
    const progress: Array<[number, number, string]> = [];
    const { outcomes, cancelled } = await runImportQueue(
      files,
      async (f) => {
        inFlight += 1;
        active.push(inFlight);
        await new Promise((r) => setTimeout(r, 0));
        inFlight -= 1;
        return (await prepare({ width: 1, height: 1 })(f)) as never;
      },
      (completed, total, result) => progress.push([completed, total, result.name]),
      () => false,
    );
    expect(cancelled).toBe(false);
    expect(outcomes).toHaveLength(3);
    // Concurrency never exceeded 1.
    expect(Math.max(...active)).toBe(1);
    expect(progress).toEqual([
      [1, 3, 'a.jpg'],
      [2, 3, 'b.jpg'],
      [3, 3, 'c.jpg'],
    ]);
  });

  it('isolates per-file errors and keeps going', async () => {
    const files = [file('a.jpg'), file('bad.jpg'), file('c.jpg')];
    const { outcomes } = await runImportQueue(
      files,
      async (f) => {
        if (f.name === 'bad.jpg') throw new Error('decode failed');
        return prepare({ width: 1, height: 1 })(f);
      },
      () => undefined,
      () => false,
    );
    expect(outcomes.map((o) => o.error)).toEqual([null, 'decode failed', null]);
    expect(outcomes.filter((o) => o.result !== null)).toHaveLength(2);
  });

  it('stops promptly on cancellation without touching prepared results', async () => {
    const files = [file('a.jpg'), file('b.jpg'), file('c.jpg'), file('d.jpg')];
    let cancel = false;
    const started: string[] = [];
    const { outcomes, cancelled } = await runImportQueue(
      files,
      async (f) => {
        started.push(f.name);
        if (f.name === 'b.jpg') cancel = true;
        return prepare({ width: 1, height: 1 })(f);
      },
      () => undefined,
      () => cancel,
    );
    expect(cancelled).toBe(true);
    // a and b prepared; c never started.
    expect(started).toEqual(['a.jpg', 'b.jpg']);
    expect(outcomes).toHaveLength(2);
  });
});

describe('encode worker offload (P2 item 11)', () => {
  function fakeBitmap() {
    return {
      width: 40,
      height: 30,
      close: vi.fn(),
    } as unknown as ImageBitmap;
  }

  /** Main-thread canvas stand-in (jsdom has no 2D context). */
  function stubMainThreadCanvas(returnBytes: number[]) {
    const ctx = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return ctx;
      }
      async convertToBlob() {
        return new Blob([new Uint8Array(returnBytes)], { type: 'image/jpeg' });
      }
    }
    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      value: FakeOffscreenCanvas,
      configurable: true,
      writable: true,
    });
    return ctx;
  }

  /** FakeWorker-pattern double speaking the encode protocol. */
  function fakeEncodeWorker(offscreen: boolean, replyBytes: number[], replyProtocol?: number) {
    return class {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      posted: unknown[] = [];
      transfers: Transferable[][] = [];
      terminated = false;
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { kind: 'ready', offscreen } } as unknown as MessageEvent);
        });
      }
      postMessage(message: unknown, transfer?: Transferable[]) {
        this.posted.push(message);
        this.transfers.push(transfer ?? []);
        const msg = message as { kind?: string; id?: number };
        if (msg.kind === 'encode' && typeof msg.id === 'number') {
          const id = msg.id;
          const buffer = new Uint8Array(replyBytes).buffer;
          queueMicrotask(() => {
            this.onmessage?.({
              data:
                replyProtocol === undefined
                  ? { kind: 'result', id, ok: true, buffer }
                  : { protocol: replyProtocol, kind: 'result', id, ok: true, buffer },
            } as unknown as MessageEvent);
          });
        }
      }
      terminate() {
        this.terminated = true;
      }
    };
  }

  afterEach(() => {
    __setEncodeWorkerFactoryForTests(null);
    // @ts-expect-error test-only cleanup of stubbed globals
    delete globalThis.Worker;
    // @ts-expect-error test-only cleanup of stubbed globals
    delete globalThis.OffscreenCanvas;
  });

  it('signals unavailable (not failure) when there is no Worker', async () => {
    // jsdom default: Worker undefined — the bitmap is NOT consumed.
    await expect(
      encodeBitmapToJpeg(fakeBitmap(), { width: 40, height: 30 }, 0.92),
    ).rejects.toBeInstanceOf(EncodeWorkerUnavailableError);
  });

  it('encodes through the worker with the bitmap transferred', async () => {
    const FakeWorker = fakeEncodeWorker(true, [7, 7, 7]);
    const instances: Array<InstanceType<typeof FakeWorker>> = [];
    __setEncodeWorkerFactoryForTests(() => {
      const worker = new FakeWorker();
      instances.push(worker);
      return worker as unknown as Worker;
    });
    const bitmap = fakeBitmap();
    const bytes = await encodeBitmapToJpeg(bitmap, { width: 40, height: 30 }, 0.92);
    expect(bytes).toEqual(new Uint8Array([7, 7, 7]));
    expect(instances).toHaveLength(1);
    const posted = instances[0]?.posted[0] as {
      kind: string;
      width: number;
      height: number;
      quality: number;
      flipHorizontal: boolean;
    };
    expect(posted.kind).toBe('encode');
    expect(posted.width).toBe(40);
    expect(posted.height).toBe(30);
    expect(posted.quality).toBe(0.92);
    expect(posted.flipHorizontal).toBe(false);
    // Transferable bitmap: zero-copy handoff where possible.
    expect(instances[0]?.transfers[0]).toContain(bitmap);
  });

  it('falls back to the main-thread path when construction throws', async () => {
    const workerCtor = vi.fn(() => {
      throw new Error('workers blocked');
    });
    Object.defineProperty(globalThis, 'Worker', {
      value: workerCtor,
      configurable: true,
      writable: true,
    });
    const ctx = stubMainThreadCanvas([9, 9]);
    const bitmap = fakeBitmap();
    // The worker path is attempted exactly once, then the CURRENT
    // main-thread path runs: same white-fill, same draw, same bytes.
    const bytes = await browserImportRenderer.resizeToJpeg(
      { width: 40, height: 30, bitmap },
      { width: 40, height: 30 },
      0.92,
    );
    expect(workerCtor).toHaveBeenCalledTimes(1);
    expect(bytes).toEqual(new Uint8Array([9, 9]));
    expect(ctx.fillStyle).toBe('#ffffff');
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 40, 30);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    // resizeToJpeg never closes: the prepareImportFile `finally` owns it.
    expect(bitmap.close).not.toHaveBeenCalled();
  });

  it('falls back when the worker reports no OffscreenCanvas support', async () => {
    const FakeWorker = fakeEncodeWorker(false, [7, 7, 7]);
    const instances: Array<InstanceType<typeof FakeWorker>> = [];
    __setEncodeWorkerFactoryForTests(() => {
      const worker = new FakeWorker();
      instances.push(worker);
      return worker as unknown as Worker;
    });
    const ctx = stubMainThreadCanvas([5, 6, 7]);
    const bitmap = fakeBitmap();
    const bytes = await browserImportRenderer.resizeToJpeg(
      { width: 40, height: 30, bitmap },
      { width: 20, height: 15 },
      0.92,
    );
    // Probed, found incapable, never sent work — main thread encoded.
    expect(instances).toHaveLength(1);
    expect(instances[0]?.posted).toHaveLength(0);
    expect(bytes).toEqual(new Uint8Array([5, 6, 7]));
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 20, 15);
  });

  it('pins the client protocol version and emits it on every encode', async () => {
    expect(ENCODE_PROTOCOL_VERSION).toBe(1);
    const FakeWorker = fakeEncodeWorker(true, [7, 7, 7]);
    const instances: Array<InstanceType<typeof FakeWorker>> = [];
    __setEncodeWorkerFactoryForTests(() => {
      const worker = new FakeWorker();
      instances.push(worker);
      return worker as unknown as Worker;
    });
    const bytes = await encodeBitmapToJpeg(fakeBitmap(), { width: 40, height: 30 }, 0.92);
    expect(bytes).toEqual(new Uint8Array([7, 7, 7]));
    // The worker accepts unversioned requests but requires equality when
    // present: the client always versions (backward-compatible).
    expect(instances[0]?.posted[0]).toMatchObject({ protocol: 1, kind: 'encode' });
  });

  it('still accepts unversioned results (pre-v1 worker doubles)', async () => {
    // The default fake replies with NO protocol: the client must resolve,
    // not hang until its 30 s timeout.
    const FakeWorker = fakeEncodeWorker(true, [1, 2]);
    __setEncodeWorkerFactoryForTests(() => new FakeWorker() as unknown as Worker);
    await expect(encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92)).resolves.toEqual(
      new Uint8Array([1, 2]),
    );
    expect(getEncodeDroppedMessages()).toBe(0);
  });

  it('fails version-mismatched jobs loudly instead of timing out', async () => {
    const FakeWorker = fakeEncodeWorker(true, [1, 2], 999);
    __setEncodeWorkerFactoryForTests(() => new FakeWorker() as unknown as Worker);
    await expect(encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92)).rejects.toThrow(
      /Unsupported encode protocol 999/,
    );
  });

  it('counts unroutable worker messages as dropped (never throws)', async () => {
    const FakeWorker = fakeEncodeWorker(true, [7]);
    const instances: Array<InstanceType<typeof FakeWorker>> = [];
    __setEncodeWorkerFactoryForTests(() => {
      const worker = new FakeWorker();
      instances.push(worker);
      return worker as unknown as Worker;
    });
    await encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92);
    const deliver = (data: unknown) =>
      instances[0]?.onmessage?.({ data } as unknown as MessageEvent);
    deliver(null);
    deliver({ kind: 'bogus' });
    deliver({ kind: 'result' }); // No numeric id: uncorrelatable.
    deliver({ kind: 'result', id: 424242, ok: true }); // Unknown job.
    expect(getEncodeDroppedMessages()).toBe(4);
  });

  it('retries boot once after a delay, then latches (bounded)', async () => {
    vi.useFakeTimers();
    try {
      expect(ENCODE_WORKER_BOOT_RETRY_MS).toBe(1000);
      __resetEncodeWorkerForTests();
      let constructions = 0;
      const FailingWorker = class {
        onmessage: ((ev: MessageEvent) => void) | null = null;
        onerror: ((ev: Event) => void) | null = null;
        constructor() {
          constructions += 1;
          throw new Error('workers blocked');
        }
        postMessage(): void {
          // Never reached — construction throws first.
        }
        terminate(): void {
          // Never reached — construction throws first.
        }
      };
      __setEncodeWorkerFactoryForTests(() => new FailingWorker() as unknown as Worker);
      // First boot fails → unavailable (bitmap not consumed).
      await expect(
        encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92),
      ).rejects.toBeInstanceOf(EncodeWorkerUnavailableError);
      expect(constructions).toBe(1);
      // Immediate second call reuses the cached false (no re-probe yet).
      await expect(
        encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92),
      ).rejects.toBeInstanceOf(EncodeWorkerUnavailableError);
      expect(constructions).toBe(1);
      // Past the retry delay the single re-probe runs.
      await vi.advanceTimersByTimeAsync(ENCODE_WORKER_BOOT_RETRY_MS + 100);
      await expect(
        encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92),
      ).rejects.toBeInstanceOf(EncodeWorkerUnavailableError);
      expect(constructions).toBe(2);
      // Bounded: a second failure latches permanently (no third construction).
      await vi.advanceTimersByTimeAsync(ENCODE_WORKER_BOOT_RETRY_MS + 100);
      await expect(
        encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92),
      ).rejects.toBeInstanceOf(EncodeWorkerUnavailableError);
      expect(constructions).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers on the single retry when the worker starts working', async () => {
    vi.useFakeTimers();
    try {
      __resetEncodeWorkerForTests();
      let calls = 0;
      const ReplyingWorker = fakeEncodeWorker(true, [9, 9]);
      __setEncodeWorkerFactoryForTests(() => {
        calls += 1;
        if (calls === 1) throw new Error('transient boot race');
        return new ReplyingWorker() as unknown as Worker;
      });
      await expect(
        encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92),
      ).rejects.toBeInstanceOf(EncodeWorkerUnavailableError);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(ENCODE_WORKER_BOOT_RETRY_MS + 100);
      // The single re-probe constructs again and succeeds.
      await expect(encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92)).resolves.toEqual(
        new Uint8Array([9, 9]),
      );
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispose terminates the worker, fails in-flight jobs, and recreates on next use', async () => {
    // Hanging double: accepts work, never answers.
    class HangingWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      terminated = false;
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { kind: 'ready', offscreen: true } } as MessageEvent);
        });
      }
      postMessage(): void {
        // Silence: the job stays pending until disposed.
      }
      terminate(): void {
        this.terminated = true;
      }
    }
    const instances: HangingWorker[] = [];
    // A replying double for the post-dispose recreation check.
    const ReplyingWorker = fakeEncodeWorker(true, [9, 9]);
    let replying: InstanceType<typeof ReplyingWorker> | null = null;
    let useReplying = false;
    __setEncodeWorkerFactoryForTests(() => {
      if (useReplying) {
        replying = new ReplyingWorker();
        return replying as unknown as Worker;
      }
      const worker = new HangingWorker();
      instances.push(worker);
      return worker as unknown as Worker;
    });
    const pending = encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92);
    pending.catch(() => undefined); // Settle path asserted below.
    await new Promise((resolve) => setTimeout(resolve, 0));
    disposeEncodeWorker();
    await expect(pending).rejects.toThrow('Encode worker disposed.');
    expect(instances[0]?.terminated).toBe(true);
    // Disposal clears the latch: the next encode recreates and succeeds.
    useReplying = true;
    await expect(encodeBitmapToJpeg(fakeBitmap(), { width: 8, height: 8 }, 0.92)).resolves.toEqual(
      new Uint8Array([9, 9]),
    );
    expect(replying).not.toBeNull();
  });
});

describe('pre-decode budget', () => {
  it('accepts JPEG and PNG dimensions based on bytes', async () => {
    await expect(validateImageDecodeBudget(file())).resolves.toBeUndefined();
    await expect(validateImageDecodeBudget(new Blob([PNG_VALID_HEAD]))).resolves.toBeUndefined();
  });
  it('rejects oversized compressed input without reading it', async () => {
    const slice = vi.fn();
    await expect(
      validateImageDecodeBudget({ size: 100 * 1024 * 1024 + 1, slice } as unknown as Blob),
    ).rejects.toThrow(/100 MiB/);
    expect(slice).not.toHaveBeenCalled();
  });
  it('rejects truncated JPEG headers', async () => {
    await expect(validateImageDecodeBudget(new Blob([JPEG_HEAD.slice(0, 8)]))).rejects.toThrow(
      /dimensions/,
    );
  });
  it('rejects unsupported and excessive dimensions before decode', async () => {
    await expect(validateImageDecodeBudget(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow(
      /dimensions/,
    );
    const huge = PNG_VALID_HEAD.slice();
    huge.set([0, 1, 0, 0], 16);
    const decode = vi.fn();
    const renderer = { decode, resizeToJpeg: vi.fn(), close: vi.fn() } as unknown as ImportRenderer;
    await expect(prepareImportFile(new File([huge], 'huge.png'), renderer)).rejects.toThrow(
      /decode limit/,
    );
    expect(decode).not.toHaveBeenCalled();
  });
});
