/**
 * Default thumbnail engine (Lesson 13).
 *
 * Depends on `PdfRenderEngine`, never on PDF.js directly. For each page:
 *
 * ```text
 * renderPage once, fitted to the target box (scale-1 source geometry comes
 *   back in the same result — ONE getPage serves dimensions + render)
 *   → uniform scale = min(targetW/srcW, targetH/srcH), recomputed from the
 *     returned source geometry via calculateThumbnailGeometry
 *   → ThumbnailResult (caller owns the canvas)
 * ```
 *
 * Never renders huge and shrinks. Never reopens the PDF per page.
 * Rotation is respected through the render engine — no second rotation
 * implementation here. Background follows the rendering subsystem's
 * deterministic canvas behavior (no thumbnail-specific background knob).
 *
 * Batch scheduling is a bounded worker pool: at most `concurrency`
 * thumbnail renders are active at once, queued pages never start after
 * cancellation/failure, and `onThumbnail` fires in strict input page
 * order via a next-emit pointer over buffered completions.
 */

import type { PdfRenderEngine } from './PdfRenderEngine';
import type { PdfThumbnailEngine } from './PdfThumbnailEngine';
import { MAX_WINDOW_SIZE, pageWindows } from './pageWindows';
import type { CancellableRender } from './types';
import { calculateThumbnailGeometry } from './thumbnailGeometry';
import {
  normalizeThumbnailConcurrency,
  normalizeThumbnailSize,
  ThumbnailError,
  toThumbnailError,
  validateThumbnailPage,
} from './thumbnailErrors';
import type {
  ThumbnailBatchOptions,
  ThumbnailGenerateOptions,
  ThumbnailResult,
} from './thumbnailTypes';

function createCanvas(): HTMLCanvasElement {
  return document.createElement('canvas');
}

/**
 * Drops a canvas bitmap deterministically. Fail/cancel paths only — success
 * bitmaps stay caller-owned (folio.ts releases after encode). Never throws,
 * so teardown cannot mask the real failure.
 */
function releaseCanvas(canvas: HTMLCanvasElement | undefined): void {
  if (canvas === undefined) {
    return;
  }
  try {
    canvas.width = 0;
  } catch {
    // Canvas teardown never masks the real failure.
  }
  try {
    canvas.height = 0;
  } catch {
    // Canvas teardown never masks the real failure.
  }
}

export class DefaultPdfThumbnailEngine implements PdfThumbnailEngine {
  private readonly renders: PdfRenderEngine;

  constructor(renderEngine: PdfRenderEngine) {
    this.renders = renderEngine;
  }

  generateThumbnail(
    documentId: string,
    pageNumber: number,
    options?: ThumbnailGenerateOptions,
  ): CancellableRender<ThumbnailResult> {
    let cancelled = false;
    let cancelActive: (() => void) | undefined;

    const promise = (async (): Promise<ThumbnailResult> => {
      const startedAt = new Date().toISOString();
      const startMark = performance.now();
      const failIfCancelled = (): void => {
        if (cancelled) {
          throw new ThumbnailError('THUMBNAIL_CANCELLED', 'thumbnail generation was cancelled', {
            documentId,
            pageNumber,
          });
        }
      };
      // Created below; released here on every fail/cancel path. Success
      // transfers ownership to the caller (released downstream after encode).
      let canvas: HTMLCanvasElement | undefined;
      try {
        const size = normalizeThumbnailSize(options?.size);
        const rotation = options?.rotation;
        failIfCancelled();
        const open = this.renders.getDocument(documentId);
        if (open === undefined) {
          throw new ThumbnailError('THUMBNAIL_CLOSED', `document is not open: ${documentId}`, {
            details: `documentId=${documentId}`,
            documentId,
            pageNumber,
          });
        }
        validateThumbnailPage(pageNumber, open.pageCount, documentId);
        failIfCancelled();
        // One render serves both needs: `renderPage` fits the page to the
        // target box from its own single getPage and returns the scale-1
        // source geometry in the same result.
        const ownCanvas = createCanvas();
        canvas = ownCanvas;
        let rendered;
        try {
          const task = this.renders.renderPage(documentId, pageNumber, ownCanvas, {
            targetBox: { width: size.width, height: size.height },
            rotation,
          });
          cancelActive = () => task.cancel();
          rendered = await task.promise;
        } catch (error) {
          throw toThumbnailError(error, { documentId, pageNumber }, cancelled);
        } finally {
          cancelActive = undefined;
        }
        failIfCancelled();
        let geometry;
        try {
          geometry = calculateThumbnailGeometry(
            rendered.page.sourceWidth,
            rendered.page.sourceHeight,
            size.width,
            size.height,
          );
        } catch (error) {
          throw new ThumbnailError('THUMBNAIL_INVALID_INPUT', 'invalid thumbnail geometry', {
            details: error instanceof Error ? error.message : String(error),
            documentId,
            pageNumber,
            cause: error,
          });
        }
        failIfCancelled();
        return {
          documentId,
          pageNumber,
          canvas: ownCanvas,
          width: rendered.page.width,
          height: rendered.page.height,
          sourcePageWidth: rendered.page.sourceWidth,
          sourcePageHeight: rendered.page.sourceHeight,
          scale: geometry.scale,
          rotation: rendered.page.rotation,
          timing: {
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: performance.now() - startMark,
          },
        };
      } catch (error) {
        // Fail/cancel path only: the canvas never reaches the caller, so
        // drop its bitmap before the rejection propagates. Success returns
        // above with the live canvas (caller-owned, released downstream).
        releaseCanvas(canvas);
        if (cancelled) {
          throw toThumbnailError(error, { documentId, pageNumber }, true);
        }
        throw toThumbnailError(error, { documentId, pageNumber });
      }
    })();

    return {
      promise,
      cancel: () => {
        cancelled = true;
        cancelActive?.();
      },
    };
  }

  generateThumbnails(
    documentId: string,
    pages: number[],
    options?: ThumbnailBatchOptions,
  ): CancellableRender<ThumbnailResult[]> {
    // Shared mutable batch state: lives in this closure only (never on
    // `this`), so the engine retains nothing after the promise settles.
    let cancelled = false;
    let settled = false;
    const activeCancellers = new Set<() => void>();
    let rejectInner: ((error: unknown) => void) | undefined;
    // Points at the in-progress batch buffer once created below. Lets every
    // cancel/fail path drop completed bitmaps deterministically; cleared
    // (without touching bitmaps) when ownership transfers on success.
    let buffered: (ThumbnailResult | undefined)[] | undefined;
    const releaseBuffered = (): void => {
      const pending = buffered;
      buffered = undefined;
      if (pending === undefined) {
        return;
      }
      for (const item of pending) {
        if (item !== undefined) {
          releaseCanvas(item.canvas);
        }
      }
    };

    const settleCancel = (reject: (error: unknown) => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      cancelled = true;
      activeCancellers.forEach((fn) => {
        try {
          fn();
        } catch {
          // Cancellation races a finished task; the error below decides.
        }
      });
      // Cancel path: completed thumbnails never reach the caller, so their
      // bitmaps are dropped here. In-flight canvases release in their own
      // renderOne catch as their cancellations land.
      releaseBuffered();
      reject(
        new ThumbnailError('THUMBNAIL_CANCELLED', 'thumbnail generation was cancelled', {
          documentId,
        }),
      );
    };

    const promise = (async (): Promise<ThumbnailResult[]> => {
      // Upfront validation: size + concurrency + non-empty + every page in
      // range. No renders start when validation fails (atomic, deterministic).
      const size = normalizeThumbnailSize(options?.size);
      const concurrency = normalizeThumbnailConcurrency(options?.concurrency);
      const rotation = options?.rotation;
      const onProgress = options?.onProgress;
      const onThumbnail = options?.onThumbnail;
      if (!Array.isArray(pages) || pages.length === 0) {
        throw new ThumbnailError(
          'THUMBNAIL_INVALID_INPUT',
          'thumbnail page list must be a non-empty array',
          { details: `pages=${Array.isArray(pages) ? `length=${pages.length}` : typeof pages}` },
        );
      }
      const open = this.renders.getDocument(documentId);
      if (open === undefined) {
        throw new ThumbnailError('THUMBNAIL_CLOSED', `document is not open: ${documentId}`, {
          details: `documentId=${documentId}`,
          documentId,
        });
      }
      for (const page of pages) {
        validateThumbnailPage(page, open.pageCount, documentId);
      }
      if (cancelled) {
        throw new ThumbnailError('THUMBNAIL_CANCELLED', 'thumbnail generation was cancelled', {
          documentId,
        });
      }

      const total = pages.length;
      const results: (ThumbnailResult | undefined)[] = new Array(total).fill(undefined);
      buffered = results;
      let completed = 0;
      let nextIndex = 0;
      let active = 0;
      let nextEmit = 0;

      return await new Promise<ThumbnailResult[]>((resolve, reject) => {
        rejectInner = reject;

        const emitInOrder = (): void => {
          if (onThumbnail === undefined) {
            return;
          }
          while (nextEmit < total) {
            const ready = results[nextEmit];
            if (ready === undefined) {
              break;
            }
            try {
              onThumbnail(ready);
            } catch {
              // Consumer callback failures never fail the batch; the batch
              // result still resolves. Documented: callbacks are observers.
            }
            nextEmit += 1;
          }
        };

        const maybeDone = (): void => {
          if (settled || cancelled || completed !== total) {
            return;
          }
          settled = true;
          // Ownership transfers to the caller; engine keeps no references
          // (locals drop here; no instance fields hold bitmaps). Bitmaps
          // stay live — the caller releases after encode (folio.ts).
          buffered = undefined;
          resolve(results as ThumbnailResult[]);
        };

        const failAtomic = (error: unknown, pageNumber: number): void => {
          if (settled) {
            return;
          }
          settled = true;
          cancelled = true;
          activeCancellers.forEach((fn) => {
            try {
              fn();
            } catch {
              // Ignored.
            }
          });
          // Atomic-failure path: completed thumbnails never reach the
          // caller, so their bitmaps are dropped here. The failing page's
          // own canvas releases in its renderOne catch below.
          releaseBuffered();
          reject(toThumbnailError(error, { documentId, pageNumber }));
        };

        const cancelBatch = (): void => settleCancel(reject);

        const renderOne = async (slot: number, pageNumber: number): Promise<void> => {
          const slotStartedAt = new Date().toISOString();
          const slotStartMark = performance.now();
          let cancelRender: (() => void) | undefined;
          // Created below; released in the catch when this slot never
          // reaches the caller. Success stores it in `results` (live).
          let canvas: HTMLCanvasElement | undefined;
          try {
            if (cancelled) {
              throw new ThumbnailError(
                'THUMBNAIL_CANCELLED',
                'thumbnail generation was cancelled',
                {
                  documentId,
                  pageNumber,
                },
              );
            }
            const slotCanvas = createCanvas();
            canvas = slotCanvas;
            try {
              // Same single-getPage contract as generateThumbnail.
              const task = this.renders.renderPage(documentId, pageNumber, slotCanvas, {
                targetBox: { width: size.width, height: size.height },
                rotation,
              });
              cancelRender = () => task.cancel();
              activeCancellers.add(cancelRender);
              const rendered = await task.promise;
              if (cancelled || settled) {
                // Superseded: the batch already failed or was cancelled
                // while this render was in flight (single-getPage stays
                // unabortable; we skip at this layer for free). The slot
                // never reaches the caller — drop its bitmap here.
                releaseCanvas(slotCanvas);
                canvas = undefined;
                cancelBatch();
                return;
              }
              let geometry;
              try {
                geometry = calculateThumbnailGeometry(
                  rendered.page.sourceWidth,
                  rendered.page.sourceHeight,
                  size.width,
                  size.height,
                );
              } catch (error) {
                throw new ThumbnailError('THUMBNAIL_INVALID_INPUT', 'invalid thumbnail geometry', {
                  details: error instanceof Error ? error.message : String(error),
                  documentId,
                  pageNumber,
                  cause: error,
                });
              }
              const result: ThumbnailResult = {
                documentId,
                pageNumber,
                canvas: slotCanvas,
                width: rendered.page.width,
                height: rendered.page.height,
                sourcePageWidth: rendered.page.sourceWidth,
                sourcePageHeight: rendered.page.sourceHeight,
                scale: geometry.scale,
                rotation: rendered.page.rotation,
                timing: {
                  startedAt: slotStartedAt,
                  completedAt: new Date().toISOString(),
                  durationMs: performance.now() - slotStartMark,
                },
              };
              results[slot] = result;
              completed += 1;
              onProgress?.({
                completed,
                total,
                percentage: completed / total,
              });
              emitInOrder();
            } finally {
              if (cancelRender !== undefined) {
                activeCancellers.delete(cancelRender);
              }
            }
          } catch (error) {
            // Fail/cancel path: this slot's canvas never reaches the caller
            // (success stores it in `results` above and skips this catch),
            // so drop its bitmap now. Completed siblings release via
            // failAtomic/settleCancel's buffered release.
            releaseCanvas(canvas);
            if (
              cancelled ||
              (error instanceof ThumbnailError && error.code === 'THUMBNAIL_CANCELLED')
            ) {
              cancelBatch();
              return;
            }
            // Atomic failure: first page error aborts everything. Queued
            // pages never start; actives are cancelled; batch rejects with
            // the failing page attributed.
            failAtomic(error, pageNumber);
            return;
          } finally {
            active -= 1;
          }
          if (!cancelled && !settled) {
            schedule();
            maybeDone();
          } else if (cancelled && !settled) {
            cancelBatch();
          }
        };

        const schedule = (): void => {
          if (cancelled || settled) {
            return;
          }
          while (active < concurrency && nextIndex < total && !cancelled && !settled) {
            const slot = nextIndex;
            nextIndex += 1;
            active += 1;
            void renderOne(slot, pages[slot] as number);
          }
          if (cancelled && active === 0 && !settled) {
            cancelBatch();
          }
        };

        schedule();
        maybeDone();
      });
    })();

    // If the async validation above rejects, `rejectInner` may never be set;
    // outer cancel still flips the flag so late scheduling observes it.
    // Attaching a no-op catch here would swallow the real rejection, so the
    // promise is returned untouched.
    return {
      promise,
      cancel: () => {
        if (settled) {
          return;
        }
        cancelled = true;
        activeCancellers.forEach((fn) => {
          try {
            fn();
          } catch {
            // Ignored.
          }
        });
        // When renders are active their rejections settle the batch via
        // renderOne; when nothing is in flight (or validation hasn't
        // created work yet) force-settle here so cancel never hangs.
        if (rejectInner !== undefined) {
          settleCancel(rejectInner);
        } else {
          // Validation phase: the async wrapper will observe `cancelled`
          // and reject with THUMBNAIL_CANCELLED on its own.
        }
      },
    };
  }

  generateDocumentThumbnails(
    documentId: string,
    options?: ThumbnailBatchOptions,
  ): CancellableRender<ThumbnailResult[]> {
    const open = this.renders.getDocument(documentId);
    if (open === undefined) {
      const rejected: Promise<ThumbnailResult[]> = Promise.reject(
        new ThumbnailError('THUMBNAIL_CLOSED', `document is not open: ${documentId}`, {
          details: `documentId=${documentId}`,
          documentId,
        }),
      );
      // Avoid unhandled-rejection noise when callers attach handlers later.
      rejected.catch(() => undefined);
      return { promise: rejected, cancel: () => undefined };
    }
    // Bounded batches through the shared `pageWindows` primitive — never
    // one unbounded batch: each window is one `generateThumbnails` call
    // (concurrency-bounded internally), run strictly sequentially so peak
    // scheduling state stays window-sized. The returned array is
    // caller-owned (same contract as `generateThumbnails`).
    const windows = pageWindows(open.pageCount, options?.windowSize ?? MAX_WINDOW_SIZE);
    const total = open.pageCount;
    let cancelled = false;
    let cancelCurrent: (() => void) | undefined;
    const promise = (async (): Promise<ThumbnailResult[]> => {
      const all: ThumbnailResult[] = [];
      let done = 0;
      const onProgress = options?.onProgress;
      const onThumbnail = options?.onThumbnail;
      for (const window of windows) {
        if (cancelled) {
          throw new ThumbnailError('THUMBNAIL_CANCELLED', 'thumbnail generation was cancelled', {
            documentId,
          });
        }
        const offset = done;
        const job = this.generateThumbnails(documentId, window, {
          ...options,
          onProgress:
            onProgress === undefined
              ? undefined
              : (progress): void => {
                  const completed = offset + progress.completed;
                  onProgress({
                    completed,
                    total,
                    percentage: completed / total,
                  });
                },
          onThumbnail,
        });
        cancelCurrent = (): void => job.cancel();
        try {
          const results = await job.promise;
          // Windows run in ascending page order and each batch preserves
          // input order, so concatenation stays in page order.
          for (const item of results) {
            all.push(item);
          }
          done += results.length;
        } catch (error) {
          // Atomic failure (same contract as `generateThumbnails`): prior
          // windows never reach the caller, so their bitmaps are dropped
          // here. The failing window already released its own bitmaps.
          for (const item of all) {
            releaseCanvas(item.canvas);
          }
          all.length = 0;
          throw error;
        } finally {
          cancelCurrent = undefined;
        }
      }
      return all;
    })();
    return {
      promise,
      cancel: () => {
        cancelled = true;
        cancelCurrent?.();
      },
    };
  }
}
