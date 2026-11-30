import { useEffect, useRef } from 'react';

/** Request missing thumbnails only when their [data-thumb-page] tile is visible. */
export function useVisibleThumbs(
  thumbs: string[],
  loading: boolean,
  requestPages: (pages: number[]) => void,
  layoutKey: unknown,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(new Set<number>());
  const thumbsRef = useRef(thumbs);
  const requestRef = useRef(requestPages);
  thumbsRef.current = thumbs;
  requestRef.current = requestPages;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || loading || typeof IntersectionObserver === 'undefined') return;
    const visible = visibleRef.current;
    visible.clear();
    const observer = new IntersectionObserver(
      (entries) => {
        const missing: number[] = [];
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.thumbPage);
          if (!Number.isInteger(page) || page < 1) continue;
          if (entry.isIntersecting) {
            visible.add(page);
            if (!thumbsRef.current[page - 1]) missing.push(page);
          } else {
            visible.delete(page);
          }
        }
        if (missing.length) requestRef.current(missing);
      },
      { rootMargin: '200px' },
    );
    container.querySelectorAll('[data-thumb-page]').forEach((tile) => observer.observe(tile));
    return () => {
      observer.disconnect();
      visible.clear();
    };
  }, [layoutKey, loading, thumbs.length]);

  // Recheck only the visible set after an eviction or a completed wave;
  // the observer and its potentially thousands of targets stay in place.
  useEffect(() => {
    if (loading) return;
    const missing = [...visibleRef.current].filter((page) => !thumbs[page - 1]);
    if (missing.length) requestRef.current(missing);
  }, [thumbs, loading]);

  return containerRef;
}
