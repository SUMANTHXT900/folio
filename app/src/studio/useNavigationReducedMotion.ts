import { useEffect, useState } from 'react';

function readNavigationReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
}

/**
 * Live `prefers-reduced-motion: reduce` subscription for navigation lane
 * surfaces (`StudioApp`, `Home`, `ContinueCard`). Kept standalone so
 * `ContinueCard` never imports `StudioApp` (which would drag `Home`/`About`
 * into every tool chunk).
 */
export function useNavigationReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readNavigationReducedMotion);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!mql) return;
    setReduced(Boolean(mql.matches));
    const onChange = (event: MediaQueryListEvent) => setReduced(Boolean(event.matches));
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}
