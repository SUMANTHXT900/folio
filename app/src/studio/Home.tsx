import { useState } from 'react';
import InstallBanner from './InstallBanner';
import { TOOL_LIST } from './StudioApp';
import { getMostUsedId, recordToolOpen } from './toolUsage';

const ICONS: Record<string, React.ReactNode> = {
  merge: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 6h18M3 12h12M3 18h6" />
    </svg>
  ),
  split: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3v18" />
      <circle cx="6" cy="6" r="3" />
      <circle cx="18" cy="6" r="3" />
    </svg>
  ),
  rearrange: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 8l6-5-6 5zm0 0 6 5M21 16l-6 5 6-5zm0 0-6-5" />
    </svg>
  ),
  rotate: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.75 1 6.4 2.6L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  ),
  compress: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M8 3l6 6m0 0V3H8m0 0v6h6" />
    </svg>
  ),
  metadata: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="13" y2="17" />
    </svg>
  ),
  images: (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.5-3.5a2 2 0 0 0-3 0L6 20" />
    </svg>
  ),
};

/* Compress is an engine Phase-2 placeholder (see CompressTool): its list
   entry stays visible but disabled — it never records usage and can never
   move to the top of the usage ordering, which is picked from enabled
   tools only. */
const DISABLED_IDS: ReadonlySet<string> = new Set(['compress']);

export default function Home() {
  // Usage-based ordering: the most-opened enabled tool first, the rest in
  // TOOL_LIST order, so the dashboard reflects how this device is used.
  // An empty fallback means "no data" — then the list keeps TOOL_LIST order
  // and no "Most used" marker renders, because nothing was actually used.
  // Read once per mount — navigating home remounts, so the order is fresh.
  const [ordered] = useState(() => {
    const enabledIds = TOOL_LIST.map((t) => t.id).filter((id) => !DISABLED_IDS.has(id));
    const topId = getMostUsedId(enabledIds, '');
    const top = TOOL_LIST.find((t) => t.id === topId) ?? null;
    const rest = TOOL_LIST.filter((t) => t.id !== top?.id);
    return {
      tools: top ? [top, ...rest] : [...TOOL_LIST],
      topId: top?.id ?? null,
    };
  });

  return (
    <div className="py-6 sm:py-8">
      {/* command header — one title, one functional line */}
      <section className="mb-5 sm:mb-6">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink-900 dark:text-paper-100">
          PDF tools
        </h1>
        <p className="mt-1.5 text-sm text-ink-500 dark:text-ink-300 leading-relaxed max-w-2xl">
          Files stay on your device. Only the app shell, update check, and visit counting use the
          network.
        </p>
      </section>

      {/* install banner — renders only when installable, undismissed, not installed */}
      <InstallBanner />

      {/* tool list — dense rows, most-used first */}
      <ul aria-label="Tools" className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {ordered.tools.map((tool) => {
          const disabled = DISABLED_IDS.has(tool.id);
          const isTop = ordered.topId !== null && tool.id === ordered.topId;
          const rowClass =
            'flex items-center gap-3 rounded-xl border border-paper-300/70 dark:border-ink-700/90 bg-paper-50/95 dark:bg-ink-800/70 px-3.5 py-2 min-h-[52px] transition-colors ';
          if (disabled) {
            // Reserved tool: deliberately NOT focusable (no tab stop to a
            // dead end). AT users still hear the name + "not available yet"
            // description via the virtual cursor; Tab skips straight past.
            return (
              <li key={tool.id}>
                <div
                  aria-disabled="true"
                  aria-describedby={`tool-desc-${tool.id}`}
                  title="Reserved for a future update"
                  className={rowClass + 'opacity-60 saturate-50 cursor-not-allowed'}
                >
                  <span
                    aria-hidden
                    className="flex w-9 h-9 shrink-0 items-center justify-center rounded-xl bg-paper-200 dark:bg-ink-700 text-ink-700 dark:text-paper-100"
                  >
                    {ICONS[tool.id]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[15px] font-medium text-ink-900 dark:text-paper-100">
                      {tool.name}
                      <span className="rounded-full border border-paper-300 dark:border-ink-600 bg-paper-200/80 dark:bg-ink-700/80 px-2 py-0.5 text-[11px] font-medium text-ink-400 dark:text-ink-300">
                        Soon
                      </span>
                    </span>
                    <span
                      id={`tool-desc-${tool.id}`}
                      className="block truncate text-[13px] text-ink-500 dark:text-ink-300"
                    >
                      {tool.tagline}
                    </span>
                  </span>
                </div>
              </li>
            );
          }
          return (
            <li key={tool.id}>
              <a
                href={`#/${tool.id}`}
                // v1 limitation: only taps on these rows record usage —
                // direct-URL and bookmark visits to a tool never count.
                onClick={() => recordToolOpen(tool.id)}
                aria-describedby={`tool-desc-${tool.id}`}
                className={
                  rowClass + 'hover:border-brass-400/50 hover:bg-paper-50 dark:hover:bg-ink-800'
                }
              >
                <span
                  aria-hidden
                  className="flex w-9 h-9 shrink-0 items-center justify-center rounded-xl bg-paper-200 dark:bg-ink-700 text-ink-700 dark:text-paper-100"
                >
                  {ICONS[tool.id]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[15px] font-medium text-ink-900 dark:text-paper-100">
                    {tool.name}
                    {isTop ? (
                      <span className="rounded-full border border-brass-400/30 bg-brass-400/[0.14] px-2 py-0.5 text-[11px] font-medium text-brass-600 dark:text-brass-200">
                        Most used
                      </span>
                    ) : null}
                  </span>
                  <span
                    id={`tool-desc-${tool.id}`}
                    className="block truncate text-[13px] text-ink-500 dark:text-ink-300"
                  >
                    {tool.tagline}
                  </span>
                </span>
                <svg
                  aria-hidden
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-ink-400 dark:text-ink-300"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
