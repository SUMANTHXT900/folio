/**
 * Image import normalization (M3.x): bounded, pixel-budget based.
 *
 * The file-import path must never materialize many full-resolution
 * decodes at once: a ~2 MB phone JPEG can decode to ~36 MB of raw
 * pixels, so 32 selected photos are >1 GB before any PDF work starts.
 * This layer normalizes ONE image at a time (long edge ≤
 * [`MAX_IMPORT_LONG_EDGE`], pixels not file size), releasing every
 * temporary decode/canvas before the next file, and yields to the event
 * loop between files so the UI can paint progress.
 *
 * JPEGs already inside the pixel budget keep their ORIGINAL bytes —
 * no unnecessary recompression, no quality loss. Oversized images are
 * re-encoded once at [`IMPORT_JPEG_QUALITY`] (q0.95). The scan chain's
 * second-generation re-encode policy (`scan/src/warp.rs`
 * `SCAN_JPEG_QUALITY`) was removed with the D33 scanner strip. PNGs are
 * ALWAYS converted to JPEG (white-filled, budget-clamped): the engine
 * embeds PNGs as uncompressed raw RGB, so a retained 2 MB screenshot
 * would become ~15 MB in the PDF (real-phone report: 100 MB+ outputs
 * from gallery imports while JPEG camera captures stayed small).
 * Aspect ratio is always preserved; small images are never upscaled.
 *
 * Encode offload (PERFORMANCE.md P2 item 11): `resizeToJpeg` encodes
 * through `imageEncode.worker.ts` (`OffscreenCanvas` + `convertToBlob`
 * off the main thread, bitmap transferred) and falls back to the
 * original main-thread canvas path when workers are unavailable — same
 * white-fill, same dimensions, same quality either way.
 */

/** Limits applied before browser decode; JPEG metadata is searched within 1 MiB.
 * JPEG and PNG are the supported gallery formats. These ceilings cannot
 * guarantee that every device has enough memory for an admitted image. */
export const MAX_IMAGE_INPUT_BYTES = 100 * 1024 * 1024;
/** Cap retained compressed bytes across one scan queue or PDF build. */
export const MAX_IMAGE_BATCH_BYTES = 200 * 1024 * 1024;
export const MAX_IMAGE_DECODE_PIXELS = 100_000_000;
export const MAX_IMAGE_DECODE_DIMENSION = 30_000;
const IMAGE_HEADER_BYTES = 1024 * 1024;
const validatedImages = new WeakSet<Blob>();

export async function validateImageDecodeBudget(file: Blob): Promise<void> {
  if (validatedImages.has(file)) return;
  if (file.size === 0 || file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error('Image is empty or exceeds the 100 MiB input limit.');
  }
  const bytes = new Uint8Array(await file.slice(0, IMAGE_HEADER_BYTES).arrayBuffer());
  let width = 0;
  let height = 0;
  if (
    isPngMagicBytes(bytes) &&
    bytes.length >= 24 &&
    bytes[8] === 0 &&
    bytes[9] === 0 &&
    bytes[10] === 0 &&
    bytes[11] === 13 &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) break;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0 || marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const length = bytes[offset] * 256 + bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (length < 8) break;
        height = bytes[offset + 3] * 256 + bytes[offset + 4];
        width = bytes[offset + 5] * 256 + bytes[offset + 6];
        break;
      }
      offset += length;
    }
  }
  if (!width || !height) {
    throw new Error('Could not read JPEG or PNG dimensions before decoding.');
  }
  if (
    width > MAX_IMAGE_DECODE_DIMENSION ||
    height > MAX_IMAGE_DECODE_DIMENSION ||
    width * height > MAX_IMAGE_DECODE_PIXELS
  ) {
    throw new Error('Image dimensions exceed the supported decode limit.');
  }
  validatedImages.add(file);
}

/** Working long edge for imported images (engineering constant). */
export const MAX_IMPORT_LONG_EDGE = 2500;

/** JPEG quality for import normalization (generation 1). The scan
 *  chain's q95 second generation was removed with the D33 scanner strip;
 *  0.95 remains the re-encode quality for oversized images. +~16% bytes
 *  on re-encoded files only, which D17 DCT-passthrough turns into
 *  PDF size ≈ JPEG size. */
export const IMPORT_JPEG_QUALITY = 0.95;

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface PrepareImportResult {
  /** File retained for the page: original bytes or normalized re-encode. */
  file: File | Blob;
  name: string;
  /** True when the file is within budget and bytes are untouched. */
  retainedOriginal: boolean;
  width: number;
  height: number;
  /**
   * Downscaled (~256px JPEG) thumb bytes for the row list, minted from
   * the same single decode. Null when the source is already at/below
   * thumb scale (rows fall back to the full preview) or the thumb
   * encode fails (best-effort: never fails the import). The hook wraps
   * this in a Blob + object URL — bytes never enter React state.
   */
  thumb: Blob | null;
}

export interface PrepareImportOptions {
  maxLongEdge?: number;
  quality?: number;
  /** Bake browser-oriented pixels into the scanner's export artifact. */
  forceJpeg?: boolean;
}

/**
 * Pure decision: target dimensions for a source size, aspect preserved,
 * never upscaled. Returns null when normalization is unnecessary.
 */
export function planNormalization(
  source: ImageDimensions,
  maxLongEdge: number = MAX_IMPORT_LONG_EDGE,
): ImageDimensions | null {
  const longest = Math.max(source.width, source.height);
  if (!Number.isFinite(longest) || longest <= 0) return null;
  if (longest <= maxLongEdge) return null;
  const scale = maxLongEdge / longest;
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

/** PNG inputs (MIME or extension): the engine has no DCT path for PNG,
 * so retained PNG bytes would embed as raw RGB — always convert. */
export function isPngFile(file: File): boolean {
  if (file.type === 'image/png') return true;
  if (file.type === 'image/jpeg') return false;
  return /\.png$/i.test(file.name);
}

/**
 * PNG 8-byte signature (`89 50 4E 47 0D 0A 1A 0A`): sniffed from file
 * content so a PNG renamed to `.jpg` (wrong MIME/extension) still
 * converts instead of embedding as raw RGB downstream.
 */
export const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** True when the leading bytes match the PNG signature. */
export function isPngMagicBytes(bytes: Uint8Array | ArrayBuffer): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.length < PNG_MAGIC_BYTES.length) return false;
  for (let i = 0; i < PNG_MAGIC_BYTES.length; i += 1) {
    if (view[i] !== PNG_MAGIC_BYTES[i]) return false;
  }
  return true;
}

/**
 * Content sniff for renamed PNGs: reads the first 8 bytes and checks the
 * PNG signature. Never throws — unreadable files report non-PNG and let
 * the decode path fail honestly with the file name.
 */
export async function sniffPngMagic(file: File | Blob): Promise<boolean> {
  try {
    const head = await file.slice(0, PNG_MAGIC_BYTES.length).arrayBuffer();
    return isPngMagicBytes(head);
  } catch {
    return false;
  }
}

/**
 * PNG check with content-magic fallback: MIME/extension first (no I/O),
 * then an 8-byte content sniff so renamed fixtures (`screenshot.png`
 * saved as `photo.jpg`) still convert. Async only on the fallback path.
 */
export async function isPngFileWithMagic(file: File): Promise<boolean> {
  if (isPngFile(file)) return true;
  return sniffPngMagic(file);
}
/**
 * One decode's result: pixel dimensions plus the live decoder handle.
 * `resizeToJpeg` reads pixels from `bitmap`; the caller releases it via
 * `ImportRenderer.close` in a `finally`.
 */
export interface DecodedImage extends ImageDimensions {
  /** Renderer-private handle (`ImageBitmap` in the browser). */
  bitmap: unknown;
}

/** Minimal renderer seam so planning logic is testable without a DOM. */
export interface ImportRenderer {
  /** Decodes ONCE; the caller must release the handle via `close`. */
  decode(file: File | Blob): Promise<DecodedImage>;
  /** Re-encodes the decoded pixels; never re-reads the source file. */
  resizeToJpeg(
    decoded: DecodedImage,
    target: ImageDimensions,
    quality: number,
  ): Promise<Uint8Array>;
  /** Releases a decode's backing memory (browser: `ImageBitmap.close`). */
  close(decoded: DecodedImage): void;
}

/* ---------- JPEG encode offload (P2 item 11) ---------- */

/**
 * Encode protocol version (v1: initial versioned framing). Mirrors
 * `ENCODE_PROTOCOL_VERSION` in `imageEncode.worker.ts` — kept as a
 * local constant (never a runtime import: importing the worker module
 * would execute its boot `postMessage` on the main thread). A test
 * below pins both to 1; bump both together if the framing ever changes.
 */
export const ENCODE_PROTOCOL_VERSION = 1;

/**
 * Thrown when the encode worker cannot be used WITHOUT consuming the
 * caller's bitmap (no `Worker`, construction failed, no worker-side
 * `OffscreenCanvas`, or the post itself was rejected): the caller must
 * fall back to its main-thread path. Any other error means the bitmap
 * was already transferred — fallback is impossible, propagate it.
 */
export class EncodeWorkerUnavailableError extends Error {
  constructor(message = 'Encode worker unavailable.') {
    super(message);
    this.name = 'EncodeWorkerUnavailableError';
  }
}

interface PendingEncode {
  resolve: (bytes: Uint8Array) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface EncodeWorkerFactory {
  (): Worker;
}

function defaultEncodeWorkerFactory(): Worker {
  return new Worker(new URL('./imageEncode.worker.ts', import.meta.url), { type: 'module' });
}

let encodeWorkerFactory: EncodeWorkerFactory = defaultEncodeWorkerFactory;
/** True while a test factory is installed: bypasses the `Worker` gate. */
let encodeWorkerFactoryOverride = false;
let encodeWorker: Worker | null = null;
let encodeWorkerReady: Promise<boolean> | null = null;
/** Latched once the worker proves broken: later calls skip it outright. */
let encodeWorkerDead = false;
/**
 * Bounded boot retry: the first boot-handshake failure clears the cached
 * `false` once after a short delay so the next encode re-probes (transient
 * worker-start races recover); a second failure keeps the cached `false`
 * permanently (deterministic incapability pays at most two probes, never a
 * per-encode retry loop).
 */
let encodeBootFailures = 0;
/** Delay before the single boot re-probe is allowed. */
export const ENCODE_WORKER_BOOT_RETRY_MS = 1000;
let encodeWorkerSeq = 0;
const pendingEncodes = new Map<number, PendingEncode>();
/**
 * Silently-dropped worker messages (malformed framing, unroutable jobs,
 * version mismatches without a job to fail). Diagnostic only — no UI
 * reads this; unit tests assert it so nothing vanishes uncounted.
 */
let encodeDroppedMessages = 0;

/** Diagnostic count of silently-dropped encode-worker messages. */
export function getEncodeDroppedMessages(): number {
  return encodeDroppedMessages;
}

/** Maximum time one encode may occupy the worker before it is failed. */
const ENCODE_WORKER_TIMEOUT_MS = 30_000;
/** Maximum time to wait for the worker's boot handshake. */
const ENCODE_WORKER_READY_TIMEOUT_MS = 3000;

/** Test-only factory override (FakeWorker pattern). */
export function __setEncodeWorkerFactoryForTests(factory: EncodeWorkerFactory | null): void {
  encodeWorkerFactory = factory ?? defaultEncodeWorkerFactory;
  encodeWorkerFactoryOverride = factory !== null;
  __resetEncodeWorkerForTests();
}

/** Test-only reset: drops the singleton, pending jobs, and latches. */
export function __resetEncodeWorkerForTests(): void {
  try {
    encodeWorker?.terminate();
  } catch {
    // Best effort.
  }
  encodeWorker = null;
  encodeWorkerReady = null;
  encodeWorkerDead = false;
  encodeBootFailures = 0;
  encodeDroppedMessages = 0;
  for (const [, job] of pendingEncodes) {
    clearTimeout(job.timer);
  }
  pendingEncodes.clear();
}

/**
 * Explicit disposal: terminates the worker and fails in-flight jobs
 * loudly (the bitmap was already transferred, so main-thread fallback
 * is impossible — callers must propagate as per-file errors, never
 * retry with the neutered handle). Unlike the broken-worker latch,
 * disposal is owner-initiated teardown: the dead latch is cleared and
 * the next encode transparently recreates the worker. Call when the
 * owning surface unmounts; the import queue's sequential discipline
 * means at most one job is ever in flight.
 */
export function disposeEncodeWorker(): void {
  try {
    encodeWorker?.terminate();
  } catch {
    // Best effort.
  }
  encodeWorker = null;
  encodeWorkerReady = null;
  encodeWorkerDead = false;
  encodeBootFailures = 0;
  for (const [id, job] of pendingEncodes) {
    pendingEncodes.delete(id);
    clearTimeout(job.timer);
    job.reject(new Error('Encode worker disposed.'));
  }
}

function poisonEncodeWorker(): void {
  encodeWorkerDead = true;
  try {
    encodeWorker?.terminate();
  } catch {
    // Best effort.
  }
  encodeWorker = null;
  encodeWorkerReady = null;
  for (const [id, job] of pendingEncodes) {
    pendingEncodes.delete(id);
    clearTimeout(job.timer);
    job.reject(new Error('Encode worker failed.'));
  }
}

function routeEncodeResult(data: unknown): void {
  if (data === null || typeof data !== 'object') {
    encodeDroppedMessages += 1; // Unroutable framing: ignore, never throw.
    return;
  }
  const msg = data as {
    protocol?: unknown;
    kind?: unknown;
    id?: unknown;
    ok?: unknown;
    buffer?: unknown;
    message?: unknown;
  };
  if (msg.kind !== 'result' || typeof msg.id !== 'number') {
    encodeDroppedMessages += 1; // Status spam / uncorrelatable: counted.
    return;
  }
  // Version gate: absent `protocol` is the pre-v1 worker (accepted —
  // the worker and client ship together, and every test double predates
  // versioning); a present-but-wrong version fails the job loudly
  // instead of hanging it until the 30 s timeout.
  if (msg.protocol !== undefined && msg.protocol !== ENCODE_PROTOCOL_VERSION) {
    const job = pendingEncodes.get(msg.id);
    if (job === undefined) {
      encodeDroppedMessages += 1;
      return;
    }
    pendingEncodes.delete(msg.id);
    clearTimeout(job.timer);
    job.reject(
      new Error(
        `Unsupported encode protocol ${String(msg.protocol)} (client speaks ${ENCODE_PROTOCOL_VERSION}).`,
      ),
    );
    return;
  }
  const job = pendingEncodes.get(msg.id);
  if (job === undefined) {
    encodeDroppedMessages += 1; // Unknown or already-settled job: discard.
    return;
  }
  pendingEncodes.delete(msg.id);
  clearTimeout(job.timer);
  if (msg.ok === true && msg.buffer instanceof ArrayBuffer) {
    job.resolve(new Uint8Array(msg.buffer));
  } else {
    job.reject(new Error(typeof msg.message === 'string' ? msg.message : 'Encode worker failed.'));
  }
}

/**
 * Resolves true once a usable encode worker exists. False is latched after
 * a bounded retry: the first boot-handshake failure clears the cached
 * `false` once after `ENCODE_WORKER_BOOT_RETRY_MS` so the next encode
 * re-probes (transient worker-start races recover); a second failure keeps
 * the cached `false` permanently (deterministic incapability pays at most
 * two probes, never a per-encode retry loop).
 */
function ensureEncodeWorker(): Promise<boolean> {
  if (encodeWorkerDead) return Promise.resolve(false);
  if (encodeWorkerReady !== null) return encodeWorkerReady;
  encodeWorkerReady = new Promise<boolean>((resolve) => {
    const failOnce = (value: false): void => {
      const failures = encodeBootFailures;
      encodeBootFailures += 1;
      if (failures === 0) {
        // Bounded: one re-probe after a delay, then latch. The cached
        // `false` still serves immediate callers; the timer re-arms the
        // probe for the NEXT encode past the delay.
        setTimeout(() => {
          if (encodeBootFailures === 1 && !encodeWorkerDead) encodeWorkerReady = null;
        }, ENCODE_WORKER_BOOT_RETRY_MS);
      }
      resolve(value);
    };
    // A test-installed factory bypasses the ambient `Worker` gate so
    // FakeWorker doubles run under jsdom (which has no `Worker`).
    if (typeof Worker === 'undefined' && !encodeWorkerFactoryOverride) {
      failOnce(false);
      return;
    }
    let worker: Worker;
    try {
      worker = encodeWorkerFactory();
    } catch {
      failOnce(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        worker.terminate();
      } catch {
        // Best effort.
      }
      failOnce(false);
    }, ENCODE_WORKER_READY_TIMEOUT_MS);
    worker.onmessage = (ev: MessageEvent) => {
      const data = ev.data as { kind?: unknown; offscreen?: unknown } | null;
      if (data !== null && typeof data === 'object' && data.kind === 'ready') {
        clearTimeout(timer);
        if (data.offscreen === true) {
          encodeWorker = worker;
          worker.onerror = () => poisonEncodeWorker();
          resolve(true);
        } else {
          try {
            worker.terminate();
          } catch {
            // Best effort.
          }
          failOnce(false);
        }
        return;
      }
      routeEncodeResult(ev.data);
    };
    worker.onerror = () => {
      clearTimeout(timer);
      failOnce(false);
    };
  });
  return encodeWorkerReady;
}

/**
 * Encodes `bitmap` to JPEG in the encode worker, TRANSFERRING the
 * bitmap. The request carries `protocol: 1` (the worker accepts
 * unversioned requests but requires equality when present, so this
 * stays backward-compatible). On success the worker owns closing; the
 * sender's copy is neutered (its `close()` is a harmless no-op the
 * caller still runs).
 *
 * Throws `EncodeWorkerUnavailableError` when the bitmap was NOT
 * consumed (safe to fall back); any other throw means the transfer
 * happened and the caller must propagate (per-file error isolation).
 */
export async function encodeBitmapToJpeg(
  bitmap: ImageBitmap,
  target: ImageDimensions,
  quality: number,
  flipHorizontal = false,
): Promise<Uint8Array> {
  const usable = await ensureEncodeWorker();
  const worker = encodeWorker;
  if (!usable || worker === null) {
    throw new EncodeWorkerUnavailableError();
  }
  const id = (encodeWorkerSeq += 1);
  return new Promise<Uint8Array>((resolve, reject) => {
    const timer = setTimeout(() => {
      // Hung worker: fail this job and stop trusting the worker —
      // later encodes go straight to the main-thread path.
      pendingEncodes.delete(id);
      poisonEncodeWorker();
      reject(new Error('Encode worker timed out.'));
    }, ENCODE_WORKER_TIMEOUT_MS);
    pendingEncodes.set(id, { resolve, reject, timer });
    try {
      worker.postMessage(
        {
          protocol: ENCODE_PROTOCOL_VERSION,
          kind: 'encode',
          id,
          bitmap,
          width: target.width,
          height: target.height,
          quality,
          flipHorizontal,
        },
        [bitmap],
      );
    } catch (error) {
      // Post rejected before the transfer: the bitmap is still usable.
      pendingEncodes.delete(id);
      clearTimeout(timer);
      reject(
        new EncodeWorkerUnavailableError(
          error instanceof Error ? error.message : 'Encode worker post failed.',
        ),
      );
    }
  });
}

/**
 * The pre-P2 main-thread encode: white-fill + draw + `toBlob` /
 * `convertToBlob` on the calling thread. Unchanged behavior — this is
 * the synchronous fallback whenever the worker is unavailable.
 * `flipHorizontal` mirrors the worker's front-camera un-mirror so the
 * fallback produces identical pixels.
 */
async function mainThreadResizeToJpeg(
  bitmap: ImageBitmap,
  target: ImageDimensions,
  quality: number,
  flipHorizontal = false,
): Promise<Uint8Array> {
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(target.width, target.height)
      : document.createElement('canvas');
  if (canvas instanceof HTMLCanvasElement) {
    canvas.width = target.width;
    canvas.height = target.height;
  }
  const ctx = (canvas as HTMLCanvasElement | OffscreenCanvas).getContext('2d') as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (ctx === null) throw new Error('2D canvas unavailable for import normalization.');
  // White-fill first: transparent PNG pixels must composite to white
  // (JPEG has no alpha; an unfilled canvas bakes them to black).
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, target.width, target.height);
  if (flipHorizontal) {
    ctx.translate(target.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(bitmap, 0, 0, target.width, target.height);
  if (canvas instanceof HTMLCanvasElement) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    );
    canvas.width = 0;
    canvas.height = 0;
    if (blob === null) throw new Error('Import re-encode failed.');
    return new Uint8Array(await blob.arrayBuffer());
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Uint8Array(await blob.arrayBuffer());
}

/** Browser renderer: one decode serves dimensions + resize. */
export const browserImportRenderer: ImportRenderer = {
  async decode(file) {
    const bitmap = await createImageBitmap(file);
    return { width: bitmap.width, height: bitmap.height, bitmap };
  },

  async resizeToJpeg(decoded, target, quality) {
    const bitmap = decoded.bitmap as ImageBitmap;
    try {
      return await encodeBitmapToJpeg(bitmap, target, quality);
    } catch (error) {
      if (!(error instanceof EncodeWorkerUnavailableError)) throw error;
      return mainThreadResizeToJpeg(bitmap, target, quality);
    }
  },

  close(decoded) {
    (decoded.bitmap as ImageBitmap).close();
  },
};

/** Row-list thumb long edge (engineering constant — small enough that a
 * 100-row list stays cheap to decode, large enough for a 48px render). */
export const THUMB_LONG_EDGE = 256;

/** Thumb JPEG quality: previews only, kept small. */
export const THUMB_JPEG_QUALITY = 0.8;

/**
 * Pure decision: thumb target for source dims — longest edge clamped to
 * [`THUMB_LONG_EDGE`], aspect preserved, never upscaled. Returns null
 * when the source is already at/below thumb scale (callers fall back to
 * the full preview; no second encode spent on an already-tiny image).
 */
export function thumbTargetFor(
  source: ImageDimensions,
  maxLongEdge: number = THUMB_LONG_EDGE,
): ImageDimensions | null {
  const longest = Math.max(source.width, source.height);
  if (
    !Number.isFinite(source.width) ||
    !Number.isFinite(source.height) ||
    source.width <= 0 ||
    source.height <= 0
  )
    return null;
  if (longest <= maxLongEdge) return null;
  const scale = maxLongEdge / longest;
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

/**
 * Best-effort thumb encode from an already-decoded bitmap (same single
 * decode as normalization — no second `createImageBitmap`). Always runs
 * on the calling thread: at ~256px the encode is trivial work, and the
 * worker path would TRANSFER the bitmap the main resize still needs.
 * Never throws: null means "fall back to the full preview" (already
 * tiny source, or no 2D canvas in this runtime).
 */
async function tryEncodeThumb(decoded: DecodedImage, dims: ImageDimensions): Promise<Blob | null> {
  try {
    const target = thumbTargetFor(dims);
    if (target === null) return null;
    const bytes = await mainThreadResizeToJpeg(
      decoded.bitmap as ImageBitmap,
      target,
      THUMB_JPEG_QUALITY,
    );
    return new Blob([bytes as unknown as BlobPart], { type: 'image/jpeg' });
  } catch {
    return null;
  }
}

/**
 * Prepares ONE selected file for import. Decodes a single bitmap ONCE
 * (dimension check + re-encode share it), decides by pixel dimensions,
 * and either retains the original bytes or re-encodes once — no
 * temporary object URLs, no retained canvas. The decode handle is
 * released exactly once, in this function's `finally`.
 * PNGs always re-encode (white-filled JPEG): retained PNG bytes would
 * embed as uncompressed raw RGB downstream.
 */
export async function prepareImportFile(
  file: File,
  renderer: ImportRenderer = browserImportRenderer,
  options: PrepareImportOptions = {},
): Promise<PrepareImportResult> {
  const maxLongEdge = options.maxLongEdge ?? MAX_IMPORT_LONG_EDGE;
  const quality = options.quality ?? IMPORT_JPEG_QUALITY;
  await validateImageDecodeBudget(file);
  const decoded = await renderer.decode(file);
  try {
    const dims: ImageDimensions = { width: decoded.width, height: decoded.height };
    if (!(dims.width > 0 && dims.height > 0)) {
      throw new Error(`could not read image dimensions for ${file.name}`);
    }
    // Thumb first, from the same single decode: best-effort, never fails
    // the import (the main resize below is the fallible path that matters).
    const thumb = await tryEncodeThumb(decoded, dims);
    const target = planNormalization(dims, maxLongEdge);
    // PNG gate: MIME/extension fast path, plus an 8-byte content-magic
    // sniff so a PNG renamed to `.jpg` still converts (engine has no DCT
    // path for PNG — retained PNG bytes embed as raw RGB).
    const pngByMeta = isPngFile(file);
    const pngByMagic = pngByMeta ? false : await sniffPngMagic(file);
    if (target === null && !options.forceJpeg && !pngByMeta && !pngByMagic) {
      return {
        file,
        name: file.name,
        retainedOriginal: true,
        width: dims.width,
        height: dims.height,
        thumb,
      };
    }
    const size = target ?? dims;
    const bytes = await renderer.resizeToJpeg(decoded, size, quality);
    const name = file.name.replace(/\.(jpe?g|png)$/i, '') + '.jpg';
    return {
      file: new File([bytes as unknown as BlobPart], name, { type: 'image/jpeg' }),
      name,
      retainedOriginal: false,
      width: size.width,
      height: size.height,
      thumb,
    };
  } finally {
    renderer.close(decoded);
  }
}

/** One queued file's outcome. */
export interface ImportOutcome {
  file: File;
  result: PrepareImportResult | null;
  error: string | null;
}

/**
 * Runs `prepare` over `files` SEQUENTIALLY (concurrency 1: the memory
 * bound is one decoded bitmap), yielding to the event loop between
 * items so progress can paint. `shouldCancel` is polled before each
 * file; a cancelled run leaves prepared results untouched (callers keep
 * what already committed).
 */
export async function runImportQueue(
  files: File[],
  prepare: (file: File) => Promise<PrepareImportResult>,
  onProgress: (completed: number, total: number, result: PrepareImportResult) => void,
  shouldCancel: () => boolean,
): Promise<{ outcomes: ImportOutcome[]; cancelled: boolean }> {
  const outcomes: ImportOutcome[] = [];
  for (let i = 0; i < files.length; i += 1) {
    if (shouldCancel()) {
      return { outcomes, cancelled: true };
    }
    const file = files[i];
    try {
      const result = await prepare(file);
      outcomes.push({ file, result, error: null });
      onProgress(i + 1, files.length, result);
    } catch (error) {
      outcomes.push({
        file,
        result: null,
        error: error instanceof Error ? error.message : 'image could not be read',
      });
    }
    // Yield: keeps React paint + input responsive between decodes.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { outcomes, cancelled: false };
}
