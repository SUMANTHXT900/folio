import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, type Plugin } from 'vite';
import { version } from './package.json';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * Dev-only: serve scanic's vendored ORT loader as a plain static file.
 * The ML runtime loads `ort-wasm-simd-threaded.mjs` through a runtime
 * dynamic `import()` built from `wasmPaths` — Vite's dev middleware refuses
 * to transform-import anything under `public/` (500 + fullscreen error
 * overlay, which also eats trusted-mouse hit-testing for E2E drags), while
 * production serves the same file statically with no issue. This middleware
 * runs before the transform stack (`serve` only — never in `build`) and
 * answers that one URL with the file bytes + JS MIME, so dev exercises the
 * real ML path exactly like production. The `.ort`/`.wasm` siblings are
 * plain runtime `fetch()`es and already serve fine from `public/`.
 */
function scanicMlDevLoader(): Plugin {
  return {
    name: 'folio-scanic-ml-dev-loader',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        try {
          const path = (req.url ?? '').split('?')[0];
          if (path !== '/assets/scanic-ml/ort-wasm-simd-threaded.mjs') {
            next();
            return;
          }
          const { readFile } = await import('node:fs/promises');
          const { join } = await import('node:path');
          const bytes = await readFile(
            join(server.config.publicDir, 'assets', 'scanic-ml', 'ort-wasm-simd-threaded.mjs'),
          );
          res.setHeader('Content-Type', 'text/javascript');
          res.setHeader('Cache-Control', 'no-store');
          res.end(bytes);
        } catch {
          next();
        }
      });
    },
  };
}

/** Check total offline asset bytes, in addition to Workbox's per-file limit. */
function precacheBudget(): Plugin {
  let outputDir = '';
  return {
    name: 'folio-precache-budget',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outputDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      async function bytes(dir: string): Promise<number> {
        const entries = await readdir(dir, { withFileTypes: true });
        const sizes = await Promise.all(
          entries.map(async (entry) => {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) return bytes(path);
            if (!/\.(js|mjs|css|html|svg|png|wasm|ort|woff2)$/.test(entry.name)) return 0;
            return (await stat(path)).size;
          }),
        );
        return sizes.reduce((a, b) => a + b, 0);
      }
      const total = await bytes(outputDir);
      if (total > 9 * 1024 * 1024)
        throw new Error(`Offline asset budget exceeded: ${total} bytes (9 MiB alarm)`);
      console.log(`Offline asset budget: ${total} bytes / ${9 * 1024 * 1024}`);
    },
  };
}

// Studio dev server. No backend, no proxy: the engine boundary is a
// Web-Worker adapter (see src/engine/EngineAdapter.ts) with a mock for
// unit tests. `server.fs.allow` below exists so the worker can load the
// wasm-pack output (`../wasm/pkg`, built by `npm run build:wasm`) during
// development; production builds inline the asset into `dist/` instead.
const isCI = process.env.CI === 'true';

/**
 * Test files that need a real DOM (jsdom). Everything else runs in node.
 * All `.test.tsx` files, the two pwa harness tests, renderHook /
 * testing-library / canvas suites, and three suites with bare-DOM globals
 * (`window.devicePixelRatio`, bare `HTMLCanvasElement`, `spyOn(document, …)` —
 * no dot, so dotted greps miss them; that exact miss broke CI once).
 */
const jsdomFiles = [
  // All component/hook tests; every entry must be a TEST file — a bare
  // `src/**/*.tsx` once matched 20 source files (main.tsx blew up with
  // "missing #root element" and file count inflated 59 → 79 on CI).
  'src/**/*.test.tsx',
  'src/pwa/updateManager.test.ts',
  'src/pwa/installPrompt.test.ts',
  'src/studio/tools/useImagePages.test.ts',
  'src/studio/hooks/usePageThumbs.test.ts',
  'src/studio/hooks/usePdfFiles.test.ts',
  'src/studio/services/folio.handoff.test.ts',
  'src/studio/tools/ImagesTool.test.ts',
  'src/rendering/PdfJsRenderEngine.test.ts',
  'src/rendering/thumbnailEngine.test.ts',
  'src/studio/services/folio.test.ts',
  'src/studio/tools/imageImport.test.ts',
  'src/studio/tools/imagePrepare.test.ts',
  // Theme contract lane mounts StudioApp + useTheme (renderHook/cleanup).
  'src/studio/theme.test.ts',
];

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    scanicMlDevLoader(),
    VitePWA({
      // Native waiting protects open documents in every tab. Registration
      // is managed without an automatic controlling-event reload.
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.js',
      registerType: 'prompt',
      injectRegister: null,
      includeManifestIcons: false,
      manifest: {
        // PWA installability: Chromium requires raster 192 + 512 icons,
        // a standalone display, and a fetching service worker before it
        // fires `beforeinstallprompt` (the SVG alone never qualifies).
        // Screenshots power the richer install UI (narrow = phones,
        // wide = desktop). All four icons + three screenshots ship from
        // `public/` (icons precached via the png glob; screenshots stay
        // network-served to protect the 9MB alarm budget).
        id: '/',
        name: 'Folio - PDF tools that stay on your device',
        short_name: 'Folio',
        description:
          'Merge, split, rearrange, rotate PDFs and edit metadata - 100% in your browser, fully offline. Your files never leave your device.',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        categories: ['productivity', 'utilities'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
        screenshots: [
          {
            src: '/screenshots/home-mobile.jpeg',
            sizes: '752x1266',
            type: 'image/jpeg',
            form_factor: 'narrow',
          },
          {
            src: '/screenshots/merge-mobile.jpeg',
            sizes: '752x1266',
            type: 'image/jpeg',
            form_factor: 'narrow',
          },
          {
            src: '/screenshots/home-desktop.jpeg',
            sizes: '1922x1200',
            type: 'image/jpeg',
            form_factor: 'wide',
          },
        ],
      },
      injectManifest: {
        // The Folio WASM engine (~1.6 MB) and the vendored scanic-ml assets
        // (doccornernet_lean.ort ~1.9 MB, custom ORT wasm ~1.5 MB + loader)
        // must be precached for offline use, so `ort` joins `wasm` alongside
        // the default asset types. Offline-first is the product rule: after
        // first open, EVERY feature works with zero network.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,wasm,ort,woff2}'],
        // Raised 8MB -> 10MB for the self-hosted ML detector (D33 vendor plan;
        // D34 integration): measured worst-case dist/ ~8.4-8.5 MB. Alarm rule:
        // if measured dist/ crosses 9MB during integration, revisit instead of
        // bumping blindly.
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
      },
    }),
    precacheBudget(),
  ],
  define: {
    __FOLIO_VERSION__: JSON.stringify(version),
    // Stamped when the dev server / build config loads (D36 dev-channel card).
    __FOLIO_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  worker: {
    // The scan client (`scan/scanicClient.ts`) is imported by app code AND
    // spawns `scanic.worker.ts`, so worker and main bundles share modules
    // (protocol/policy). Shared chunks require ES worker output — the
    // default iife build fails with "not supported for code-splitting".
    format: 'es',
  },
  build: {
    rollupOptions: {
      output: {
        // Merge tiny interop stubs (< 2 KB) instead of emitting standalone precache entries.
        experimentalMinChunkSize: 2048,
      },
    },
  },
  server: {
    port: 5173,
    fs: {
      // Explicit allow list overrides Vite's default app-root allowance,
      // so `.` (the app root) must stay listed alongside the engine bridge
      // output. Narrowed from the repo root at the D33 scanner strip
      // (the old list implicitly allowed the deleted `scan/pkg`).
      allow: ['.', '../wasm'],
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Split environments via test.projects (environmentMatchGlobs is removed —
    // it logs a deprecation warning on vitest 3.x). Each project is
    // self-contained: the node project excludes every jsdom file, so a file
    // can never run twice or in the wrong environment. NOTE: `define` is
    // repeated literally in each project AND at root — vitest 3.2.7 silently
    // drops a shared const reference here (StudioApp Footer went
    // ReferenceError: __FOLIO_VERSION__ is not defined on CI), and root
    // `define` alone is not inherited by inline projects. Do not DRY this
    // into one object without re-running StudioApp.test.tsx unfiltered.
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
          exclude: jsdomFiles,
        },
        define: {
          __FOLIO_VERSION__: JSON.stringify(version),
          __FOLIO_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
        },
      },
      {
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: jsdomFiles,
        },
        define: {
          __FOLIO_VERSION__: JSON.stringify(version),
          __FOLIO_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
        },
      },
    ],
    // 1GB box: single fork worker avoids OOM (threads + parallel files blew swap).
    // GitHub Actions runs parallel across all cores; the VPS stays OOM-safe.
    pool: 'forks',
    ...(isCI ? {} : { poolOptions: { forks: { minForks: 1, maxForks: 1 } } }),
    isolate: true,
    fileParallelism: isCI,
    css: false,
    testTimeout: 10000,
  },
});
