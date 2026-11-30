/**
 * Shared scan test fixtures — one quad builder, one FakeWorker, one image.
 *
 * Five scan test files each rebuilt the same `CORNERS` quad, the same
 * `FakeWorker` post/transfer double, and the same 2x2 `ImageData`.
 * Centralizing them removes ~150 lines of drift without touching assertions:
 * the validator/client/detection owners keep their behavioral tests, they
 * just import the quad instead of redeclaring it.
 *
 * TEST-ONLY: imported exclusively by `*.test.ts` files.
 */
import type { ScanicCorners } from './scanicProtocol';

export const UNIT_QUAD: ScanicCorners = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 100, y: 0 },
  bottomRight: { x: 100, y: 80 },
  bottomLeft: { x: 0, y: 80 },
};

export function unitQuad(overrides: Partial<ScanicCorners> = {}): ScanicCorners {
  return {
    topLeft: { ...UNIT_QUAD.topLeft },
    topRight: { ...UNIT_QUAD.topRight },
    bottomRight: { ...UNIT_QUAD.bottomRight },
    bottomLeft: { ...UNIT_QUAD.bottomLeft },
    ...overrides,
  };
}

/** 10x10 full-square quad used by warp-size tests. */
export const FULL_SQUARE: ScanicCorners = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 10, y: 0 },
  bottomRight: { x: 10, y: 10 },
  bottomLeft: { x: 0, y: 10 },
};

/** Minimal posted-message FakeWorker double (posts + transfer lists). */
export function makeFakeWorker() {
  const posts: Array<{ message: unknown; transfer: unknown[] }> = [];
  return {
    posts,
    worker: {
      postMessage: (message: unknown, options?: { transfer?: unknown[] }) => {
        posts.push({ message, transfer: options?.transfer ?? [] });
      },
    } as unknown as Worker,
  };
}

/** 2x2 test image — replaces `new ImageData(2, 2)` x~30. */
export function makeImageData(w = 2, h = 2): ImageData {
  return new ImageData(w, h);
}
