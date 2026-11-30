import { useEffect, useRef, useState } from 'react';
import {
  closeStudioDoc,
  consumePendingTransfer,
  getStudioBytes,
  type StudioDoc,
} from '../services/folio';

/**
 * Which pending-transfer shape a tool consumes. `'multi'` (Merge) prepends
 * every live handed-off doc ahead of the existing inputs; `'single'` (all
 * other PDF tools) adopts only the first live doc, and only when the tool
 * has no input yet — extras are ignored, never uploaded, never in state.
 */
export type PendingTransferMode = 'multi' | 'single';

export interface ContinuedFrom {
  producedBy: string;
  sourceName: string;
}

/**
 * Shared pending-transfer intake (mount once) for the PDF tools.
 *
 * A handed-off doc lands as an input by reference — no re-upload, no bytes
 * in state, only the handle is verified live (`getStudioBytes` existence
 * check, result discarded).
 *
 * The usePdfFiles hook owns and releases adopted inputs on removal or
 * unmount. A single-input tool releases extra transferred documents.
 * `claimedRef` lets callers track which handles came from the transfer.
 */
export function usePendingTransfer(
  setFiles: (update: StudioDoc[] | ((prev: StudioDoc[]) => StudioDoc[])) => void,
  mode: PendingTransferMode,
) {
  const [continuedFrom, setContinuedFrom] = useState<ContinuedFrom | null>(null);
  // Pending-transfer claim: docs handed off by another tool, referenced
  // (never copied) into this mount's inputs.
  const claimedRef = useRef<StudioDoc[]>([]);
  const ranRef = useRef(false);

  useEffect(() => {
    const pending = consumePendingTransfer();
    if (pending !== null) {
      const live = pending.docs.filter((d) => getStudioBytes(d.id) !== undefined);
      if (mode === 'multi') {
        if (live.length > 0) {
          claimedRef.current = live;
          setFiles((prev) => {
            const seen = new Set(prev.map((f) => f.id));
            return [...live.filter((d) => !seen.has(d.id)), ...prev];
          });
          setContinuedFrom({ producedBy: pending.producedBy, sourceName: pending.sourceName });
        }
      } else {
        for (const extra of live.slice(1)) void closeStudioDoc(extra.id);
        const firstDoc: StudioDoc | undefined = live.length > 0 ? live[0] : undefined;
        if (firstDoc !== undefined) {
          claimedRef.current = [firstDoc];
          setFiles((prev) => {
            if (prev.length > 0) {
              claimedRef.current = [];
              void closeStudioDoc(firstDoc.id);
              return prev;
            }
            return [firstDoc];
          });
          setContinuedFrom({ producedBy: pending.producedBy, sourceName: pending.sourceName });
        }
      }
    }
  }, [setFiles, mode]);

  return { claimedRef, ranRef, continuedFrom, setContinuedFrom };
}
