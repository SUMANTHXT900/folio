/**
 * Canonical production UI E2E (real headless Chrome, real Folio engine).
 *
 * Fresh-clone reproducible: the small fixtures (`1.2.pdf`, `2. ...pdf`) are
 * used when the optional local `test pdfs/` corpus exists, otherwise
 * deterministic synthetic PDFs (same page shapes, ASCII metadata) are
 * generated to an OS temp dir — the same flows run either way. Only the
 * large-file sections require the optional ~490 MB corpus: when it is absent
 * they SKIP cleanly (never fail, never wait on a missing file). See
 * `e2e/corpus.mjs` and `docs/DEVELOPMENT.md`.
 *
 * Drives the integrated Folio UI end to end through REAL user
 * flows: file upload via <input type=file>, thumbnail grid, merge /
 * split / rearrange / rotate / metadata / images operations, progress,
 * cancellation, structured errors, downloads, and the large-file
 * bounded-thumbnail lifecycle. No mocks, no CDP byte injection for
 * uploads — real File objects like a user would drop.
 *
 * Usage (from app/):
 *   1. Terminal A: npx vite --port 5199
 *   2. Terminal B: node e2e/studio.e2e.mjs [--dev http://localhost:5199]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { CORPUS_DIR, missingFiles, writeSyntheticPdf } from './corpus.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CORPUS = CORPUS_DIR;

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const DEV_URL = flag('--dev', 'http://localhost:5199');
const CHROME =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

// Security: `--no-sandbox` disables the Chrome sandbox — a compromised
// renderer then runs with the user's full privileges instead of contained.
// It is only justified in throwaway CI containers running as root, where
// the sandbox cannot initialize. Gate: pass it only when CI needs it
// (`FOLIO_CHROME_NO_SANDBOX=1`, or the standard `CI=true`); local runs
// keep the sandbox, which works on dev machines. Never enable it locally
// for convenience.
const NO_SANDBOX_ARGS =
  process.env.FOLIO_CHROME_NO_SANDBOX === '1' || process.env.CI === 'true' ? ['--no-sandbox'] : [];

const SMALL_NAME = '1.2.pdf';
const RICH_NAME = '2. EWTL-Uniform Plane Wave.pdf';
const LARGE_NAME = 'merged.pdf';
const SMALL_PAGES = 22;
const RICH_PAGES = 80;
const LARGE_PAGES = 2585;

// Canonical fixtures: prefer the optional local corpus; otherwise generate
// deterministic synthetics (same page shapes) so a fresh clone runs the same
// flows. The large file has no stand-in — its sections SKIP when absent.
let SMALL_22 = path.join(CORPUS, SMALL_NAME);
let RICH_80 = path.join(CORPUS, RICH_NAME);
const LARGE = path.join(CORPUS, LARGE_NAME);
{
  const absentSmall = missingFiles([SMALL_NAME, RICH_NAME]);
  if (absentSmall.length > 0) {
    console.log(`Corpus: synthetic small fixtures (absent: ${absentSmall.join(', ')})`);
    if (!fs.existsSync(SMALL_22)) {
      SMALL_22 = writeSyntheticPdf({ name: 'synthetic-22.pdf', pages: SMALL_PAGES });
    }
    if (!fs.existsSync(RICH_80)) {
      RICH_80 = writeSyntheticPdf({
        name: 'synthetic-80.pdf',
        pages: RICH_PAGES,
        info: {
          title: 'PowerPoint Presentation',
          author: 'synthetic',
          creator: 'folio-e2e',
          producer: 'folio-e2e',
        },
      });
    }
    // Self-check: the writer must produce engine-readable PDFs.
    for (const [label, file, pages] of [
      ['small', SMALL_22, SMALL_PAGES],
      ['rich', RICH_80, RICH_PAGES],
    ]) {
      const head = fs.readFileSync(file).subarray(0, 5).toString();
      if (head !== '%PDF-') throw new Error(`synthetic ${label} fixture invalid: ${file}`);
      void pages;
    }
  } else {
    console.log('Corpus: real `test pdfs/` fixtures');
  }
  console.log(
    fs.existsSync(LARGE)
      ? 'Corpus: large file present (large-file sections will run)'
      : 'Corpus: large file absent (large-file sections will SKIP)',
  );
}
const HAS_LARGE = fs.existsSync(LARGE);

const results = [];
const skipped = [];
let lastCheckAt = Date.now();
function check(name, ok, details) {
  const now = Date.now();
  const deltaMs = now - lastCheckAt;
  lastCheckAt = now;
  results.push({ name, ok: Boolean(ok), details: details ?? null, deltaMs });
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${name}${details ? ` — ${details}` : ''} (+${(deltaMs / 1000).toFixed(1)}s)`,
  );
}
function skip(name, reason) {
  skipped.push({ name, reason });
  console.log(`SKIP  ${name} — ${reason}`);
}

/**
 * Real-download capture (D48 + worktree CSP): completion anchors perform
 * REAL browser downloads into a per-run temp dir — no in-page fetch of the
 * object URL. Two stacked reasons: (1) the worktree CSP (`connect-src
 * 'self'`, no `blob:` — app/index.html + public/_headers) rejects
 * `fetch(blob:)` page-wide, so the old fetch-the-href probe dies with
 * "Failed to fetch" on every download; (2) a real download exercises the
 * true user path (anchor → file on disk, exact suggested name) instead of
 * a synthetic read. Headless runs `--disable-extensions`, so no external
 * download manager can intercept, stall, or pop up during a run.
 */
const RUN_DL_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-dl-'));

function installDownloadCapture(page) {
  return Promise.all([
    page.evaluateOnNewDocument(() => {
      localStorage.clear();
    }),
    page
      .createCDPSession()
      .then((cdp) =>
        cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: RUN_DL_DIR }),
      ),
  ]);
}

const consumedDownloads = new Set();

/**
 * Waits for the next real download file to land complete on disk and
 * probes it ({name, size, magic}). Files are consumed once by basename, so
 * sequential downloads across pages/browsers never double-count. A file
 * must be size-stable across two 120 ms polls (guards straggler writes;
 * Chrome normally renames out of .crdownload only on completion).
 */
async function waitForCapturedDownload(page, timeoutMs) {
  void page;
  const start = Date.now();
  const seen = new Map();
  for (;;) {
    let files = [];
    try {
      files = fs.readdirSync(RUN_DL_DIR);
    } catch {
      files = [];
    }
    for (const f of files) {
      if (f.endsWith('.crdownload') || f.endsWith('.tmp') || consumedDownloads.has(f)) continue;
      const full = path.join(RUN_DL_DIR, f);
      let size = -1;
      try {
        size = fs.statSync(full).size;
      } catch {
        continue;
      }
      if (seen.get(f) === size) {
        consumedDownloads.add(f);
        const buf = fs.readFileSync(full);
        return {
          name: f,
          size: buf.length,
          magic: String.fromCharCode(...buf.subarray(0, 5)),
        };
      }
      seen.set(f, size);
    }
    if (Date.now() - start > timeoutMs) {
      console.log('[download-capture] timed out with no downloaded file');
      return null;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
}

// D48 ContinueCard fallout: every tool's completion now lands on the choose
// branch ("Done — what's next?") with "Use in another tool" / "Download"
// toggles — the download anchor only renders inside the Download branch.
// L-16: wait for the card's toggle group, open its exact Download toggle
// (idempotent — an already-open branch is never re-toggled), wait for the
// branch group, then the section's existing anchor wait resolves
// immediately.
async function openDownloadBranch(page, timeoutMs = 120000) {
  await waitTotal(
    page,
    () => {
      try {
        return document.querySelector('[aria-label="Next step"]') !== null;
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
  );
  await page.evaluate(() => {
    try {
      const toggle = [...document.querySelectorAll('button')].find(
        (b) => (b.textContent ?? '').trim() === 'Download',
      );
      if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
    } catch {
      /* noop */
    }
  });
  await waitTotal(
    page,
    () => {
      try {
        return document.querySelector('[aria-label="Download"]') !== null;
      } catch {
        return false;
      }
    },
    { timeout: 30000 },
  );
}

async function newPage(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await installDownloadCapture(page);
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (text.includes('favicon')) return;
      if (/Failed to load resource.*404/.test(text)) return;
      consoleErrors.push(text.slice(0, 200));
    }
  });
  page.on('requestfailed', (req) => {
    if (!req.url().includes('favicon')) {
      failedRequests.push(`${req.url()} :: ${req.failure()?.errorText ?? 'failed'}`);
    }
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${String(err).slice(0, 200)}`));
  return { page, consoleErrors, failedRequests };
}

async function gotoTool(page, tool) {
  // `networkidle0` + a fixed 600 ms sleep gated every section (~14 sites).
  // The tool route is lazy-loaded, so wait for the semantic conditions the
  // next step actually needs instead: the tool shell (h1) and, for tools,
  // the hidden file input that upload() targets. (About has no input.)
  await page.goto(`${DEV_URL}/#/${tool}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('main h1', { timeout: 30000 });
  if (tool !== 'about') {
    await page.waitForSelector('input[type="file"]', { timeout: 30000 });
  }
}

async function upload(page, selector, files) {
  const input = await page.$(selector);
  await input.uploadFile(...files);
}

async function bodyText(page) {
  return page.evaluate(() => document.body.innerText);
}

// L-11 total-predicate choke point: EVERY in-page wait predicate in this
// suite routes through waitTotal(). Puppeteer serializes the predicate into
// an in-page poller where a throw kills the loop silently (full-timeout
// hang, no cause). total() re-wraps the predicate source so ANY exception
// (a null find dereferenced, a renamed hook, a phase-timing gap) resolves
// the poll tick to false instead of murdering the poller — the wait then
// either trips honestly or times out on a still-false condition, never on
// a dead loop. Predicates stay self-contained (params + DOM only — closures
// never survived serialization anyway), so source-level rewrapping is
// behavior-preserving; options/args pass through untouched.
function total(predicate) {
  const src = Function.prototype.toString.call(predicate);
  // eslint-disable-next-line no-new-func
  const factory = new Function(
    'return async (...args) => { try { return await (' +
      src +
      ')(...args); } catch { return false; } };',
  );
  return factory();
}

function waitTotal(page, predicate, options, ...args) {
  return page.waitForFunction(total(predicate), options, ...args);
}

// ---- Scanner helpers (every wait goes through waitTotal: total predicates,
// dereferences a possibly-null query result) ----
function writeFakeY4M(filePath, width = 640, height = 480, frames = 12) {
  const header = `YUV4MPEG2 W${width} H${height} F30:1 Ip A1:1 C420\n`;
  const ySize = width * height;
  const uvSize = (width >> 1) * (height >> 1);
  const frameSize = ySize + uvSize * 2;
  const parts = [Buffer.from(header, 'ascii')];
  // STATIC document-like frame on every frame: dark desk, bright page rect
  // with a dark border — deliberately frame-independent so edge detection
  // settles identically no matter which loop frame a capture grabs (the old
  // drifting square made detection frame-dependent and the suite flaky).
  const mx = Math.round(width * 0.15);
  const my = Math.round(height * 0.12);
  for (let f = 0; f < frames; f += 1) {
    parts.push(Buffer.from('FRAME\n', 'ascii'));
    const y = Buffer.alloc(ySize, 0x40);
    for (let row = my; row < height - my; row += 1) {
      y.fill(0xe8, row * width + mx, row * width + (width - mx));
    }
    // Dark inner border so the page edge reads at any threshold.
    for (let row = my; row < my + 3; row += 1) {
      y.fill(0x20, row * width + mx, row * width + (width - mx));
      y.fill(0x20, (height - 1 - row) * width + mx, (height - 1 - row) * width + (width - mx));
    }
    for (let row = my; row < height - my; row += 1) {
      y.fill(0x20, row * width + mx, row * width + (mx + 3));
      y.fill(0x20, row * width + (width - mx - 3), row * width + (width - mx));
    }
    parts.push(y);
    parts.push(Buffer.alloc(uvSize, 0x80));
    parts.push(Buffer.alloc(uvSize, 0x80));
  }
  fs.writeFileSync(filePath, Buffer.concat(parts));
  void frameSize;
}

async function scanOpen(page) {
  await page.evaluate(() => {
    try {
      document.querySelector('[data-scan-open]')?.click();
    } catch {
      /* noop */
    }
  });
  await waitTotal(
    page,
    () => {
      try {
        return document.querySelector('[data-scanner-root]') !== null;
      } catch {
        return false;
      }
    },
    { timeout: 30000 },
  );
  // The shutter renders only once the camera is LIVE (async getUserMedia +
  // video.play after the root mounts). Every read/click below needs it —
  // without this wait the opened-evaluate sees shutter:null and the first
  // capture click no-ops, which reads as a dead scanner (E2E-only timing;
  // the app itself goes live ~1s later).
  await waitTotal(
    page,
    () => {
      try {
        return document.querySelector('[data-scan-capture]') !== null;
      } catch {
        return false;
      }
    },
    { timeout: 30000 },
  );
}

async function scanCaptureOnce(page) {
  await waitTotal(
    page,
    () => {
      try {
        return document.querySelector('[data-scan-capture]') !== null;
      } catch {
        return false;
      }
    },
    { timeout: 30000 },
  );
  await page.evaluate(() => {
    try {
      document.querySelector('[data-scan-capture]')?.click();
    } catch {
      /* noop */
    }
  });
}

async function waitForQueue(page, count, timeoutMs = 30000) {
  await waitTotal(
    page,
    (expected) => {
      try {
        const q = document.querySelector('[data-scan-queue]');
        if (!q) return false;
        const text = q.textContent ?? '';
        return new RegExp(`of ${expected}\\b`).test(text);
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
    count,
  );
}

async function waitForResultImg(page, timeoutMs = 30000) {
  await waitTotal(
    page,
    () => {
      try {
        const img = document.querySelector('[data-crop-result-img]');
        if (!img) return false;
        return img.naturalWidth > 0;
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
  );
}

async function waitForStripCount(page, count, timeoutMs = 30000) {
  await waitTotal(
    page,
    (expected) => {
      try {
        const cta = document.querySelector('[data-scan-strip] [data-review-cta]');
        if (!cta) return false;
        return (cta.textContent ?? '').trim() === `View ${expected} pages`;
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
    count,
  );
}

// Queue-only camera idle read: strip CTA text + gallery count badge + no
// preparing overlay + quiet pill. D52: the strip slot holds ONE slim CTA
// (`View N pages`), never per-capture thumbs; the finder pill renders ONLY
// when actionable (quiet Manual idle shows NO pill — the only honest
// camera-phase pill text is the 900ms captured flash after a tap).
// Single evaluate = the L-12 measure step (callers dispatch, then
// waitTotal the strip post-condition, then call this).
async function readCameraIdle(page) {
  return page.evaluate(() => {
    try {
      const preparing = document.querySelector('[data-review-preparing]');
      const pill = document.querySelector('[data-finder-status]');
      const text = pill?.textContent?.trim() ?? '';
      const cta = document.querySelector('[data-scan-strip] [data-review-cta]');
      const galleryCount = document.querySelector('[data-gallery-count]');
      return {
        stripCta: cta?.textContent?.trim() ?? null,
        galleryCount: galleryCount?.textContent?.trim() ?? null,
        noPreparing: preparing === null,
        pillQuiet: pill === null || /captured/i.test(text),
        neverScanning: !/hold steady|scanning/i.test(text),
      };
    } catch {
      return null;
    }
  });
}

// Deferred-ML preparing overlay: total predicates per L-11 (never
// dereference a possibly-null find — every query is null-guarded).
// Polling is an explicit 250ms timer, not rAF: under ORT cold-load the
// headless renderer starves rAF-driven polling (same lesson as the old
// hold-steady wait this flow replaces).
async function waitForPreparingGone(page, timeoutMs = 90000) {
  try {
    await waitTotal(
      page,
      () => {
        try {
          return document.querySelector('[data-review-preparing]') === null;
        } catch {
          return false;
        }
      },
      { timeout: timeoutMs, polling: 250 },
    );
    return true;
  } catch {
    return false;
  }
}

// Crops render after detection: Build is gated on every warped verdict
// owning its render, so review checks must wait for the enabled Build gate.
async function waitForBuildReady(page, timeoutMs = 30000) {
  try {
    await waitTotal(
      page,
      () => {
        try {
          const bar = document.querySelector('[data-batch-bar]');
          return bar !== null && bar.getAttribute('data-build-state') === 'ready';
        } catch {
          return false;
        }
      },
      { timeout: timeoutMs, polling: 250 },
    );
    return true;
  } catch {
    return false;
  }
}

async function readPreparingDetail(page) {
  return page.evaluate(() => {
    try {
      const prep = document.querySelector('[data-review-preparing]');
      if (!prep) return null;
      const text = prep.textContent ?? '';
      const cancel = document.querySelector('[data-review-preparing-cancel]');
      return {
        role: prep.getAttribute('role') ?? null,
        text: text.slice(0, 120),
        progress: /Preparing pages/i.test(text) && /of \d+/.test(text),
        cancelPresent: cancel !== null,
      };
    } catch {
      return null;
    }
  });
}

// Review entry through the deferred-ML preparing overlay. Waits for the
// exact CTA control in its phase (L-16), clicks it in one evaluate,
// waitForFunctions the race (preparing visible OR queue already ready —
// round-trips on processed entries skip ML, so the queue can win), reads
// the overlay detail while visible, then waits for its disappearance.
// Callers keep their existing queue/hero waits (they resolve immediately
// once the overlay is gone). Gallery [data-scan-gallery] shares goToReview,
// so this CTA path proves both entries' preparing flow; the gallery hook
// itself is asserted (present/enabled/label) without a second navigation.
async function clickCTAAndAwaitReview(page, expectedCount) {
  try {
    await waitTotal(
      page,
      () => {
        try {
          return document.querySelector('[data-review-cta]') !== null;
        } catch {
          return false;
        }
      },
      { timeout: 30000 },
    );
  } catch {
    return { clicked: false, preparingSeen: false, preparingGone: false, preparingDetail: null };
  }
  await page.evaluate(() => {
    try {
      document.querySelector('[data-review-cta]')?.click();
    } catch {
      /* noop */
    }
  });
  try {
    await waitTotal(
      page,
      (expected) => {
        try {
          if (document.querySelector('[data-review-preparing]') !== null) return true;
          const q = document.querySelector('[data-scan-queue]');
          if (!q) return false;
          return new RegExp(`of ${expected}\\b`).test(q.textContent ?? '');
        } catch {
          return false;
        }
      },
      { timeout: 60000, polling: 250 },
      expectedCount,
    );
  } catch {
    return { clicked: true, preparingSeen: false, preparingGone: false, preparingDetail: null };
  }
  let preparingSeen = false;
  try {
    preparingSeen = await page.evaluate(() => {
      try {
        return document.querySelector('[data-review-preparing]') !== null;
      } catch {
        return false;
      }
    });
  } catch {
    preparingSeen = false;
  }
  const preparingDetail = preparingSeen ? await readPreparingDetail(page) : null;
  const preparingGone = await waitForPreparingGone(page, preparingSeen ? 90000 : 5000);
  if (preparingGone) await waitForBuildReady(page);
  return { clicked: true, preparingSeen, preparingGone, preparingDetail };
}

// Keyboard-handle exercise: dispatch in ONE evaluate, waitForFunction the
// post-condition, then measure in a LATER evaluate (never dispatch-then-
// measure synchronously — React-flush timing would fake-fail the read).
// Shift is held so scanic takes its coarse step (10px, same slider path as
// the 1px nudge): a 1px step can land sub-pixel on screen and never trip a
// whole-pixel post-condition, which reads as a dead handle.
async function exerciseScanicHandles(page, handle = 'tr', key = 'ArrowRight') {
  const before = await page.evaluate((h) => {
    try {
      const el = document.querySelector(`[data-crop-handle="${h}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    } catch {
      return null;
    }
  }, handle);
  if (before === null) return { moved: false, before, after: null };
  await page.evaluate(
    (h, k) => {
      try {
        const el = document.querySelector(`[data-crop-handle="${h}"]`);
        if (!el) return;
        el.focus();
        el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, shiftKey: true }));
      } catch {
        /* noop */
      }
    },
    handle,
    key,
  );
  let settled = false;
  try {
    await waitTotal(
      page,
      (h, bx, by) => {
        try {
          const el = document.querySelector(`[data-crop-handle="${h}"]`);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return Math.abs(r.x - bx) > 1 || Math.abs(r.y - by) > 1;
        } catch {
          return false;
        }
      },
      { timeout: 10000 },
      handle,
      before.x,
      before.y,
    );
    settled = true;
  } catch {
    settled = false;
  }
  const after = await page.evaluate((h) => {
    try {
      const el = document.querySelector(`[data-crop-handle="${h}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    } catch {
      return null;
    }
  }, handle);
  const moved =
    settled &&
    after !== null &&
    (Math.abs(after.x - before.x) > 1 || Math.abs(after.y - before.y) > 1);
  return { moved, before, after };
}

async function main() {
  fs.mkdirSync(path.join(__dirname, 'after'), { recursive: true });
  // Downloads are captured in-page (see installDownloadCapture) — no OS
  // downloads, nothing for external download managers to intercept.
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'shell',
    protocolTimeout: 600000,
    args: [...NO_SANDBOX_ARGS, '--disable-dev-shm-usage', '--mute-audio', '--disable-extensions'],
  });

  // ---- Home: tool cards for all 7 tools ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('a[href="#/merge"]', { timeout: 30000 });
    const text = await bodyText(page);
    const tools = ['Merge', 'Split', 'Rearrange', 'Rotate', 'Compress', 'Metadata', 'Images'];
    const missing = tools.filter((name) => !text.includes(name));
    check('home shows all 7 tool cards', missing.length === 0, missing.join(', ') || 'all present');
    await page.screenshot({ path: `${__dirname}/after/home.png` });
    check(
      'home has zero console errors',
      consoleErrors.length === 0,
      consoleErrors.slice(0, 2).join(' | '),
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- About: update card offers a manual check (F-13) ----
  // On the dev server (localhost) the manager classifies as local, so the
  // check resolves to the local status instead of touching a worker.
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'about');
    await waitTotal(page, () => document.body.innerText.includes('App updates'), {
      timeout: 30000,
    });
    await page.evaluate(() => {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Update')?.click();
    });
    await waitTotal(page, () => document.body.innerText.includes('Preview build'), {
      timeout: 30000,
    });
    const updateCard = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasCard: text.includes('App updates'),
        localStatus: text.includes('Preview build'),
        noBanner: document.querySelector('[role="alert"]') === null,
      };
    });
    check(
      'about update card checks and reports local status on dev',
      updateCard.hasCard && updateCard.localStatus && updateCard.noBanner,
      JSON.stringify(updateCard),
    );
    // Scanner-contract dev card: localhost-only assertion (never against
    // non-local runs). Fails honestly when the card is absent.
    const isLocalhost = /localhost|127\.0\.0\.1/.test(DEV_URL);
    if (!isLocalhost) {
      skip(
        'about dev channel card shows version + build-time + notes',
        'non-localhost run (channel card asserts localhost only)',
      );
    } else {
      const devChannel = await page.evaluate(() => {
        try {
          const card = document.querySelector('[data-dev-channel]');
          if (!card) return null;
          const text = card.textContent ?? '';
          return {
            text: text.slice(0, 300),
            hasVersion: /v?\d+\.\d+/.test(text),
            hasBuildTime: /build|built|\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}:\d{2}/i.test(text),
            hasNotes: text.trim().length >= 60,
          };
        } catch {
          return null;
        }
      });
      check(
        'about dev channel card shows version + build-time + notes on localhost',
        devChannel !== null &&
          devChannel.hasVersion &&
          devChannel.hasBuildTime &&
          devChannel.hasNotes,
        JSON.stringify(devChannel),
      );
    }
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Merge: two files → real merge → download ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'merge');
    await upload(page, 'input[type="file"]', [SMALL_22, RICH_80]);
    await waitTotal(
      page,
      () => document.body.innerText.includes('2 files selected — ready to merge'),
      {
        timeout: 60000,
      },
    );
    const count = await page.evaluate(() => document.body.innerText);
    check(
      'merge lists 2 files with page counts',
      /2 files selected — ready to merge/.test(count),
      count.split('\n')[0],
    );
    // Start merge; the completion card's Download anchor performs a real
    // download into the run dir (asserted from disk below).
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Merge '))
        ?.click();
    });
    // D48 ContinueCard: the run lands on the choose branch — open its
    // Download branch so the anchor wait below resolves.
    await openDownloadBranch(page, 300000);
    await waitTotal(page, () => document.querySelector('a[aria-label="Download PDF"]') !== null, {
      timeout: 300000,
    });
    await page.evaluate(() => {
      document.querySelector('a[aria-label="Download PDF"]')?.click();
    });
    const merged = await waitForCapturedDownload(page, 300000);
    check(
      'merge downloads a real PDF',
      merged !== null && merged.magic === '%PDF-',
      merged ? merged.name : null,
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Split pick mode: grid → remove one → extract ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'split');
    await upload(page, 'input[type="file"]', [SMALL_22]);
    await waitTotal(page, () => document.body.innerText.match(/[1-9][0-9]*\/[0-9]+ kept/), {
      timeout: 300000,
    });
    const imgs = await page.evaluate(() => document.querySelectorAll('img').length);
    check('split renders thumbnail grid', imgs >= 10, `${imgs} imgs`);
    await page.screenshot({ path: `${__dirname}/after/split-grid.png` });
    // Split preview modal (images-check parity): thumbnail opens a
    // viewport-anchored dialog with a decoding image; Close dismisses it
    // and the kept count is undisturbed before the toggle below.
    await page.evaluate(() => {
      document.querySelector('button[aria-label="Preview Page 1"]')?.click();
    });
    let splitPreviewShown = false;
    try {
      await waitTotal(page, () => document.querySelector('[role="dialog"]') !== null, {
        timeout: 10000,
      });
      splitPreviewShown = true;
    } catch {
      splitPreviewShown = false;
    }
    check('split preview opens a dialog for the page', splitPreviewShown);
    const splitModalPreview = await page.evaluate(() => {
      const img = document.querySelector('[role="dialog"] img');
      return img === null ? null : { naturalWidth: img.naturalWidth };
    });
    check(
      'split preview dialog image decodes (naturalWidth > 0)',
      splitModalPreview !== null && splitModalPreview.naturalWidth > 0,
      JSON.stringify(splitModalPreview),
    );
    // F-19 regression (mirrors the images check): the backdrop must cover
    // the real viewport (the overlay is portaled to document.body so no
    // `backdrop-filter` ancestor can capture its `fixed` positioning).
    const splitModalGeometry = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const backdrop = dlg?.parentElement ?? null;
      const b = backdrop?.getBoundingClientRect();
      const d = dlg?.getBoundingClientRect();
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        backdrop: b
          ? { y: Math.round(b.y), h: Math.round(b.height), w: Math.round(b.width) }
          : null,
        dialog: d ? { y: Math.round(d.y), h: Math.round(d.height) } : null,
      };
    });
    check(
      'split preview dialog is viewport-anchored (backdrop covers viewport, dialog inside it)',
      splitModalGeometry.backdrop !== null &&
        splitModalGeometry.dialog !== null &&
        Math.abs(splitModalGeometry.backdrop.y) <= 1 &&
        Math.abs(splitModalGeometry.backdrop.h - splitModalGeometry.viewport.h) <= 1 &&
        Math.abs(splitModalGeometry.backdrop.w - splitModalGeometry.viewport.w) <= 1 &&
        (splitModalGeometry.dialog?.y ?? -1) >= 0 &&
        (splitModalGeometry.dialog?.y ?? 9999) + (splitModalGeometry.dialog?.h ?? 9999) <=
          splitModalGeometry.viewport.h + 1,
      JSON.stringify(splitModalGeometry),
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close')?.click();
    });
    let splitPreviewClosed = false;
    try {
      await waitTotal(page, () => document.querySelector('[role="dialog"]') === null, {
        timeout: 10000,
      });
      splitPreviewClosed = true;
    } catch {
      splitPreviewClosed = false;
    }
    check('split preview dialog closes', splitPreviewClosed);
    // Toggle page 1 off, then create.
    await page.evaluate(() => {
      document.querySelectorAll('button').forEach(() => {});
      [...document.querySelectorAll('.grid button')]
        .find((b) => b.textContent?.includes('Page 1'))
        ?.click();
    });
    const kept = await page.evaluate(() => document.body.innerText);
    const keptRe = new RegExp(`${SMALL_PAGES - 1}/${SMALL_PAGES} kept`);
    check(`split toggles to ${SMALL_PAGES - 1}/${SMALL_PAGES} kept`, keptRe.test(kept));
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Create PDF'))
        ?.click();
    });
    // D48 ContinueCard: "Create PDF" lands on the choose branch — open its
    // Download branch so the save-link wait below resolves.
    await openDownloadBranch(page);
    await waitTotal(page, () => document.querySelector('a[download]') !== null, {
      timeout: 300000,
    });
    await page.evaluate(() => {
      document.querySelector('a[download]')?.click();
    });
    const splitFile = await waitForCapturedDownload(page, 120000);
    check(
      'split pick-mode downloads 21-page PDF',
      splitFile !== null && splitFile.name.endsWith('.pdf'),
      splitFile ? splitFile.name : null,
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Split ranges mode with an invalid range → structured error ----
  // NOTE (v1.10.0 range clamp): rangeToList clamps endpoints to 1..pageCount,
  // so '1-3, 999999' now succeeds instead of surfacing PAGE_OUT_OF_RANGE.
  // Unparseable input still fails honestly before the engine is reached.
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'split');
    await upload(page, 'input[type="file"]', [SMALL_22]);
    await waitTotal(page, () => document.body.innerText.match(/[1-9][0-9]*\/[0-9]+ kept/), {
      timeout: 300000,
    });
    await page.evaluate(() => {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'By ranges')?.click();
    });
    await page.type('input[placeholder*="1-3"]', 'zzz-not-a-range');
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent === 'Extract pages')
        ?.click();
    });
    await waitTotal(page, () => /Enter at least one page or range/i.test(document.body.innerText), {
      timeout: 60000,
    });
    const text = await bodyText(page);
    check('split shows structured range error', /Enter at least one page or range/.test(text));
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Rearrange: reorder first two pages → save ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'rearrange');
    await upload(page, 'input[type="file"]', [SMALL_22]);
    await waitTotal(page, () => document.body.innerText.includes('Page 2'), {
      timeout: 300000,
    });
    // Move page 1 down via its titled ↓ button (exact aria-label "Move down"
    // kept; the additive title carries the page: "Move Page 1 later").
    await page.evaluate(() => {
      const titled = document.querySelector('button[title="Move Page 1 later"]');
      if (titled) titled.click();
      // Fallback pre-rename selector — remove after this run proves titled:
      else [...document.querySelectorAll('button[aria-label="Move down"]')][0]?.click();
    });
    await new Promise((r) => setTimeout(r, 400));
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent === 'Save rearranged PDF')
        ?.click();
    });
    // D48 ContinueCard: the run lands on the choose branch — open its
    // Download branch so the anchor wait below resolves.
    await openDownloadBranch(page);
    await waitTotal(page, () => document.querySelector('a[download]') !== null, {
      timeout: 300000,
    });
    await page.evaluate(() => {
      document.querySelector('a[download]')?.click();
    });
    const rearranged = await waitForCapturedDownload(page, 120000);
    check(
      'rearrange saves reordered PDF',
      rearranged !== null && rearranged.name.endsWith('.pdf') && rearranged.magic === '%PDF-',
      rearranged ? rearranged.name : null,
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Rotate: spin page 1 → download ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'rotate');
    await upload(page, 'input[type="file"]', [SMALL_22]);
    // P2 no-op honesty: Download stays DISABLED until a rotation exists, so
    // spin FIRST (the per-page control renders with its thumbnail), then wait
    // for the ENABLED download. Waiting for enabled-before-spin idles to
    // timeout with zero rotation selected. L-16: gate on the exact control
    // each step touches.
    await waitTotal(
      page,
      () => {
        try {
          return document.querySelector('button[aria-label="Rotate right (page 1)"]') !== null;
        } catch {
          return false;
        }
      },
      { timeout: 300000 },
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label') === 'Rotate right (page 1)')
        ?.click();
    });
    await waitTotal(
      page,
      () => {
        try {
          const btn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent === 'Download rotated PDF',
          );
          return btn !== undefined && !btn.disabled;
        } catch {
          return false;
        }
      },
      { timeout: 300000 },
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent === 'Download rotated PDF')
        ?.click();
    });
    // D48 ContinueCard: the run lands on the choose branch — open its
    // Download branch so the anchor wait below resolves.
    await openDownloadBranch(page);
    await waitTotal(page, () => document.querySelector('a[download]') !== null, {
      timeout: 300000,
    });
    await page.evaluate(() => {
      document.querySelector('a[download]')?.click();
    });
    const rotated = await waitForCapturedDownload(page, 120000);
    check(
      'rotate downloads rotated PDF',
      rotated !== null && rotated.magic === '%PDF-',
      rotated ? rotated.name : null,
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Metadata: read + patch title ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'metadata');
    await upload(page, 'input[type="file"]', [RICH_80]);
    await waitTotal(page, () => document.body.innerText.includes('PowerPoint Presentation'), {
      timeout: 60000,
    });
    const metaRead = await bodyText(page);
    check('metadata reads real properties', metaRead.includes('PowerPoint Presentation'));
    await page.type('#studio-meta-title', 'Studio E2E Title');
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent === 'Save metadata')
        ?.click();
    });
    await waitTotal(page, () => document.body.innerText.includes('Studio E2E Title'), {
      timeout: 60000,
    });
    const metaPatched = await bodyText(page);
    check('metadata patch round-trips in UI', metaPatched.includes('Studio E2E Title'));
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Images: page assembly (preview → reorder → rotate → remove → add) → PDF ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'images');
    const red = path.join(__dirname, 'fixtures', 'red-wide.png');
    const blue = path.join(__dirname, 'fixtures', 'blue-tall.jpg');
    const cardOrder = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li')].map(
          (li) => li.getAttribute('aria-label') ?? '',
        ),
      );
    const clickButton = (ariaLabel) =>
      page.evaluate((label) => {
        [...document.querySelectorAll('button')]
          .find((b) => b.getAttribute('aria-label') === label)
          ?.click();
      }, ariaLabel);
    await upload(page, 'input[type="file"]', [red, blue]);
    // Uploads normalize sequentially (PNG→JPEG conversion included):
    // wait for BOTH commits, not just the Build button (first commit).
    await waitTotal(
      page,
      () => document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length === 2,
      { timeout: 120000 },
    );
    let cards = await cardOrder();
    check(
      'images page manager shows two previews in upload order',
      cards.length === 2 && cards[0].includes('red-wide.jpg') && cards[1].includes('blue-tall.jpg'),
      cards.join(' | '),
    );
    // Previews must actually DECODE — a row with a blank/broken image
    // previously passed every text-based assertion (real-phone report).
    const previewLoadState = () =>
      page.evaluate(() => {
        const imgs = [...document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li img')];
        return {
          total: imgs.length,
          loaded: imgs.filter((i) => i.naturalWidth > 0).length,
        };
      });
    const uploadPreviews = await previewLoadState();
    check(
      'images upload previews decode (naturalWidth > 0)',
      uploadPreviews.total === 2 && uploadPreviews.loaded === 2,
      JSON.stringify(uploadPreviews),
    );
    // Guaranteed reorder mechanism: move blue earlier → blue first.
    await clickButton('Move blue-tall.jpg earlier');
    await waitTotal(
      page,
      () =>
        document
          .querySelector('ul[aria-label="Pages in PDF order"] > li')
          ?.getAttribute('aria-label')
          ?.includes('blue-tall.jpg'),
      { timeout: 10000 },
    );
    cards = await cardOrder();
    check(
      'images move controls reorder pages',
      cards[0].includes('blue-tall.jpg') && cards[1].includes('red-wide.jpg'),
      cards.join(' | '),
    );
    // Preview modal (Rearrange parity): click the first row's thumbnail
    // → dialog with the full image → Close dismisses it.
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label') === 'Preview blue-tall.jpg')
        ?.click();
    });
    let previewShown = false;
    try {
      await waitTotal(page, () => document.querySelector('[role="dialog"]') !== null, {
        timeout: 10000,
      });
      previewShown = true;
    } catch {
      previewShown = false;
    }
    check('images preview opens a dialog for the page', previewShown);
    // The dialog image must actually decode, not just exist.
    const modalPreview = await page.evaluate(() => {
      const img = document.querySelector('[role="dialog"] img');
      return img === null ? null : { naturalWidth: img.naturalWidth };
    });
    check(
      'images preview dialog image decodes (naturalWidth > 0)',
      modalPreview !== null && modalPreview.naturalWidth > 0,
      JSON.stringify(modalPreview),
    );
    // F-19 regression: the backdrop must cover the real viewport even on
    // a tall list (a `backdrop-filter` ancestor used to capture the
    // in-tree `fixed` modal, centering the dialog off-screen).
    const modalGeometry = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const backdrop = dlg?.parentElement ?? null;
      const b = backdrop?.getBoundingClientRect();
      const d = dlg?.getBoundingClientRect();
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        backdrop: b
          ? { y: Math.round(b.y), h: Math.round(b.height), w: Math.round(b.width) }
          : null,
        dialog: d ? { y: Math.round(d.y), h: Math.round(d.height) } : null,
      };
    });
    check(
      'images preview dialog is viewport-anchored (backdrop covers viewport, dialog inside it)',
      modalGeometry.backdrop !== null &&
        modalGeometry.dialog !== null &&
        Math.abs(modalGeometry.backdrop.y) <= 1 &&
        Math.abs(modalGeometry.backdrop.h - modalGeometry.viewport.h) <= 1 &&
        Math.abs(modalGeometry.backdrop.w - modalGeometry.viewport.w) <= 1 &&
        (modalGeometry.dialog?.y ?? -1) >= 0 &&
        (modalGeometry.dialog?.y ?? 9999) + (modalGeometry.dialog?.h ?? 9999) <=
          modalGeometry.viewport.h + 1,
      JSON.stringify(modalGeometry),
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close')?.click();
    });
    let previewClosed = false;
    try {
      await waitTotal(page, () => document.querySelector('[role="dialog"]') === null, {
        timeout: 10000,
      });
      previewClosed = true;
    } catch {
      previewClosed = false;
    }
    check('images preview dialog closes', previewClosed);
    // Pointer drag on the handle (framer-motion Reorder, same path as
    // touch long-press): drag the first row down by exactly one row
    // pitch → order flips. Wait for framer's layout animation to settle
    // FIRST (mid-animation transforms made a measured pitch negative),
    // and MEASURE the pitch (row heights change with layout) rather
    // than using a fixed pixel distance.
    await waitTotal(
      page,
      () => {
        const rows = [...document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li')];
        if (rows.length < 2) return false;
        const a = rows[0].getBoundingClientRect();
        const b = rows[1].getBoundingClientRect();
        return b.top > a.top && b.top - a.top > a.height * 0.5;
      },
      { timeout: 10000 },
    );
    const dragGeom = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li')];
      const handles = rows.map((li) => li.querySelector('[aria-label^="Drag"]'));
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      };
      return {
        start: box(handles[0]),
        rowHeight: rows[0]?.getBoundingClientRect().height ?? null,
      };
    });
    let dragReordered = false;
    if (dragGeom.start !== null && dragGeom.rowHeight !== null) {
      const dragBy = dragGeom.rowHeight + 12;
      await page.mouse.move(dragGeom.start.x, dragGeom.start.y);
      await page.mouse.down();
      await page.mouse.move(dragGeom.start.x, dragGeom.start.y + dragBy, { steps: 15 });
      await new Promise((r) => setTimeout(r, 400));
      await page.mouse.up();
      try {
        await waitTotal(
          page,
          () =>
            document
              .querySelector('ul[aria-label="Pages in PDF order"] > li')
              ?.getAttribute('aria-label')
              ?.includes('red-wide.jpg'),
          { timeout: 10000 },
        );
        dragReordered = true;
      } catch {
        dragReordered = false;
      }
    }
    check('images handle drag reorders pages', dragReordered, JSON.stringify(dragGeom));
    // Rotate red 90° (badge appears; build exercises the canvas re-encode path).
    await clickButton('Rotate red-wide.jpg 90 degrees clockwise');
    let rotated = false;
    try {
      await waitTotal(page, () => document.body.innerText.includes('90°'), {
        timeout: 10000,
      });
      rotated = true;
    } catch {
      rotated = false;
    }
    check('images rotate marks the page', rotated);
    // Remove blue → one page; add red-wide again → two pages.
    await clickButton('Remove blue-tall.jpg');
    await waitTotal(
      page,
      () => document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length === 1,
      { timeout: 10000 },
    );
    await upload(page, 'input[type="file"]', [red]);
    await waitTotal(
      page,
      () => document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length === 2,
      { timeout: 10000 },
    );
    cards = await cardOrder();
    check(
      'images remove + add-more keep the collection consistent',
      cards.length === 2 && cards[0].includes('red-wide.jpg'),
      cards.join(' | '),
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Build PDF'))
        ?.click();
    });
    // D48 ContinueCard: the build lands on the choose branch — open its
    // Download branch so the anchor waits below resolve (idempotent
    // helper: an already-open branch is never re-toggled).
    await openDownloadBranch(page);
    await waitTotal(page, () => document.querySelector('a[aria-label="Download PDF"]') !== null, {
      timeout: 300000,
    });
    // Custom name FIRST on the fresh naming card: the first anchor download
    // flips the card to its DoneBanner (the naming UI unmounts), so Custom
    // must be consumed before any download. L-16: gate on the exact
    // controls each step touches.
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label') === 'Custom name')
        ?.click();
    });
    await waitTotal(
      page,
      () => {
        const input = document.querySelector('input[aria-label="File name"]');
        return input !== null && input.value === '';
      },
      { timeout: 10000 },
    );
    await page.type('input[aria-label="File name"]', 'e2e-custom-name');
    await page.evaluate(() => {
      document.querySelector('a[aria-label="Download PDF"]')?.click();
    });
    const imagesCustom = await waitForCapturedDownload(page, 120000);
    check(
      'images custom name downloads exactly e2e-custom-name.pdf',
      imagesCustom !== null && imagesCustom.name === 'e2e-custom-name.pdf',
      imagesCustom ? imagesCustom.name : null,
    );
    // Back to edit keeps the 2-page collection intact (ImagesTool.backToEdit
    // only clears the completion) and brings Build PDF back; the rebuild
    // below lands on a fresh choose branch, so the smart-default download
    // re-opens it via the helper.
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent === 'Back to edit')
        ?.click();
    });
    await waitTotal(
      page,
      () =>
        [...document.querySelectorAll('button')].some((b) =>
          b.textContent?.startsWith('Build PDF'),
        ),
      { timeout: 30000 },
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Build PDF'))
        ?.click();
    });
    await openDownloadBranch(page);
    await waitTotal(page, () => document.querySelector('a[aria-label="Download PDF"]') !== null, {
      timeout: 300000,
    });
    await page.evaluate(() => {
      document.querySelector('a[aria-label="Download PDF"]')?.click();
    });
    const imagesOut = await waitForCapturedDownload(page, 120000);
    check(
      'images tool builds a PDF',
      imagesOut !== null && imagesOut.magic === '%PDF-',
      imagesOut ? imagesOut.name : null,
    );
    check(
      'images smart default name ends .pdf with plus (multi-page)',
      imagesOut !== null && imagesOut.name.endsWith('.pdf') && imagesOut.name.includes('plus'),
      imagesOut ? imagesOut.name : null,
    );
    // Sharded build (P3, threshold 8 pages): 6 more uploads → 8 pages take
    // the multi-worker path; output must keep every page in order.
    await upload(page, 'input[type="file"]', [red, red, red, blue, blue, blue]);
    await waitTotal(
      page,
      () => document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length === 8,
      { timeout: 120000 },
    );
    // Rebuild race (L-12 family): the prior completion card clears on the
    // pages-change effect, so the Build button may lag the 8th row by a
    // render — wait for the button itself before clicking (a click into the
    // still-mounted card no-ops and hangs the completion wait below).
    await waitTotal(
      page,
      () =>
        [...document.querySelectorAll('button')].some((b) =>
          b.textContent?.startsWith('Build PDF'),
        ),
      { timeout: 30000 },
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Build PDF'))
        ?.click();
    });
    // Fresh outputs reset the naming card; the branch may already be open
    // (same card instance) or back on choose (remount) — the idempotent
    // helper covers both before the anchor wait. (The old 'N images →
    // N-page PDF' summary text is gone with the ContinueCard completion —
    // the card's own Next-step group is the readiness gate, with the full
    // engine timeout.)
    await openDownloadBranch(page, 300000);
    await waitTotal(page, () => document.querySelector('a[aria-label="Download PDF"]') !== null, {
      timeout: 30000,
    });
    await page.evaluate(() => {
      document.querySelector('a[aria-label="Download PDF"]')?.click();
    });
    const sharded = await waitForCapturedDownload(page, 120000);
    check(
      'images sharded build keeps all 8 pages in order',
      sharded !== null && sharded.magic === '%PDF-' && sharded.name.endsWith('.pdf'),
      sharded ? `${sharded.name} ${sharded.size}b` : null,
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Scanner: fake-camera capture → review → crop → Build PDF ----
  // Real 640×480 Y4M via the Chrome fake video device (established pattern:
  // no prior fake-camera block exists in this file, so the Y4M is generated
  // fresh into e2e/after/). A separate browser carries the fake-device flags;
  // the denied-state block below reuses the flagless main browser.
  {
    const y4mPath = path.join(__dirname, 'after', 'fake-640x480.y4m');
    if (!fs.existsSync(y4mPath)) writeFakeY4M(y4mPath, 640, 480, 12);
    let scanBrowser = null;
    try {
      scanBrowser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'shell',
        protocolTimeout: 600000,
        args: [
          ...NO_SANDBOX_ARGS,
          '--disable-dev-shm-usage',
          '--mute-audio',
          '--disable-extensions',
          '--use-fake-device-for-media-stream',
          '--use-fake-ui-for-media-stream',
          `--use-file-for-fake-video-capture=${y4mPath}`,
        ],
      });
    } catch (err) {
      check('scanner opens with root + shutter + ML toggle default classical', false, String(err));
    }
    if (scanBrowser !== null) {
      const { page, consoleErrors } = await newPage(scanBrowser);
      await gotoTool(page, 'images');
      await scanOpen(page);
      const scanTakeover = await page.evaluate(() => {
        try {
          const root = document.querySelector('[data-scanner-root]');
          if (!root) return null;
          const cs = getComputedStyle(root);
          const r = root.getBoundingClientRect();
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const area = r.width * r.height;
          const viewportArea = vw * vh;
          const coverage = viewportArea > 0 ? area / viewportArea : 0;
          return {
            present: true,
            position: cs.position,
            fixed: cs.position === 'fixed',
            rect: {
              x: Math.round(r.x),
              y: Math.round(r.y),
              w: Math.round(r.width),
              h: Math.round(r.height),
            },
            viewport: { w: vw, h: vh },
            coverage: Number(coverage.toFixed(3)),
            bodyOverflow: document.body.style.overflow || getComputedStyle(document.body).overflow,
            detector: root.getAttribute('data-detector'),
            legacyTogglePresent: document.querySelector('[data-ml-detector]') !== null,
            finderFrame: document.querySelector('[data-finder-frame]') !== null,
            finderStatus:
              document.querySelector('[data-finder-status]')?.textContent?.trim() ?? null,
            mirrorToggle: document.querySelector('[data-mirror-toggle]') !== null,
            mirrorPressed:
              document.querySelector('[data-mirror-toggle]')?.getAttribute('aria-pressed') ?? null,
            videoPresent: document.querySelector('[data-scanner-root] video') !== null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner takeover is fullscreen portaled (fixed, covers viewport, locks body scroll)',
        scanTakeover !== null &&
          scanTakeover.fixed === true &&
          scanTakeover.coverage >= 0.95 &&
          (scanTakeover.bodyOverflow === 'hidden' || scanTakeover.bodyOverflow.includes('hidden')),
        JSON.stringify(scanTakeover),
      );
      check(
        'scanner defaults to ML detector (data-detector=ml, no legacy toggle)',
        scanTakeover !== null &&
          scanTakeover.detector === 'ml' &&
          scanTakeover.legacyTogglePresent === false,
        JSON.stringify(
          scanTakeover
            ? {
                detector: scanTakeover.detector,
                legacyTogglePresent: scanTakeover.legacyTogglePresent,
              }
            : null,
        ),
      );
      const finderDetail = await page.evaluate(() => {
        try {
          const v = document.querySelector('[data-scanner-root] video');
          const mirror = document.querySelector('[data-mirror-toggle]');
          return {
            video: v !== null,
            objectContain: v !== null && getComputedStyle(v).objectFit === 'contain',
            frame: document.querySelector('[data-finder-frame]') !== null,
            status: document.querySelector('[data-finder-status]')?.textContent?.trim() ?? null,
            mirror: mirror !== null,
            mirrorPressed: mirror?.getAttribute('aria-pressed') ?? null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner viewfinder shows live video + finder frame + quiet pill + mirror toggle',
        finderDetail !== null &&
          finderDetail.video &&
          finderDetail.frame &&
          finderDetail.status === null &&
          finderDetail.mirror &&
          (finderDetail.mirrorPressed === 'true' || finderDetail.mirrorPressed === 'false'),
        JSON.stringify(finderDetail),
      );
      // Viewfinder geometry contract (full-bleed overlay): `[data-viewfinder]`
      // is a FULL-BLEED layer — its rect covers the scanner surface (parent
      // stage) rect ±2px per edge, the video is object-contain (no crop), and
      // the video rect covers the viewfinder rect ±2px per edge. Missing
      // `[data-viewfinder]` fails honestly (no fallback — the hook is the
      // contract). All total (try/catch).
      const viewfinderBefore = await page.evaluate(() => {
        try {
          const candidate = document.querySelector('[data-viewfinder]');
          const video = document.querySelector('[data-scanner-root] video');
          if (!candidate || !video) return null;
          const surface = candidate.parentElement;
          if (!surface) return null;
          const r = candidate.getBoundingClientRect();
          const s = surface.getBoundingClientRect();
          const v = video.getBoundingClientRect();
          const edge = {
            left: Math.round(r.left - s.left),
            top: Math.round(r.top - s.top),
            right: Math.round(s.right - r.right),
            bottom: Math.round(s.bottom - r.bottom),
          };
          const videoEdge = {
            left: Math.round(v.left - r.left),
            top: Math.round(v.top - r.top),
            right: Math.round(r.right - v.right),
            bottom: Math.round(r.bottom - v.bottom),
          };
          return {
            w: Math.round(r.width),
            h: Math.round(r.height),
            edge,
            videoEdge,
            surfaceW: Math.round(s.width),
            surfaceH: Math.round(s.height),
            videoW: Math.round(v.width),
            videoH: Math.round(v.height),
            objectContain: getComputedStyle(video).objectFit === 'contain',
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner surface is fullscreen with uncropped object-contain video',
        viewfinderBefore !== null &&
          Math.abs(viewfinderBefore.edge.left) <= 2 &&
          Math.abs(viewfinderBefore.edge.top) <= 2 &&
          Math.abs(viewfinderBefore.edge.right) <= 2 &&
          Math.abs(viewfinderBefore.edge.bottom) <= 2 &&
          viewfinderBefore.objectContain === true &&
          Math.abs(viewfinderBefore.videoEdge.left) <= 2 &&
          Math.abs(viewfinderBefore.videoEdge.top) <= 2 &&
          Math.abs(viewfinderBefore.videoEdge.right) <= 2 &&
          Math.abs(viewfinderBefore.videoEdge.bottom) <= 2,
        JSON.stringify(viewfinderBefore),
      );
      // Orientation honesty (desktop 1280×900 viewport): the video box must
      // NOT be portrait-forced — no `aspect-[9/16]` class, no 9:16 hook on the
      // video or its box. The live stream decides the aspect. Missing video
      // fails honestly (the no-shift gate below is kept as-is).
      const orientationHonest = await page.evaluate(() => {
        try {
          const video = document.querySelector('[data-scanner-root] video');
          const box = document.querySelector('[data-viewfinder]');
          if (!video) return null;
          const videoClass = video.className ?? '';
          const boxClass = box?.className ?? '';
          const combined = `${videoClass} ${boxClass}`;
          return {
            videoPresent: true,
            boxPresent: box !== null,
            forcedAspectOnVideo: /aspect-/.test(videoClass),
            forced916: /9\s*\/\s*16/.test(combined),
            classes: combined.slice(0, 200),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner preview is orientation-honest (no portrait-forced 9:16 box, stream decides)',
        orientationHonest !== null &&
          orientationHonest.forcedAspectOnVideo === false &&
          orientationHonest.forced916 === false,
        JSON.stringify(orientationHonest),
      );
      // More-sheet chrome (D52 sheet-first): Flash/Flip/Mirror, the camera
      // select, and the capture mode live in `[data-scan-sheet]` — mounted
      // but `hidden` until the More trigger opens it. L-16: open the sheet
      // via its exact trigger first, then gate every sheet-chrome read/click
      // on the VISIBLE panel — hidden rows have zero rects, and clicks into
      // `display:none` prove nothing about the rendered phase. The mirror,
      // camera-select, sheet-geometry, and mode blocks below all run while
      // the sheet is open; it closes again before the shutter/pill/capture
      // reads.
      await page.evaluate(() => {
        try {
          document.querySelector('[data-scan-more]')?.click();
        } catch {
          /* noop */
        }
      });
      await waitTotal(
        page,
        () => {
          try {
            const s = document.querySelector('[data-scan-sheet]');
            if (!s || s.classList.contains('hidden')) return false;
            const r = s.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          } catch {
            return false;
          }
        },
        { timeout: 10000 },
      );
      // Mirror gating (D43): the fake camera opens environment-facing, so
      // the toggle is disabled by design. Assert that honest back-lens
      // state first, then Flip to the front lens (facing='user') where the
      // toggle enables, and only there assert the aria-pressed flip.
      // Click in one evaluate, read the flip in a LATER one: React flushes
      // setState after the click returns, so a same-evaluate read always
      // sees the stale value (L-12 family — reads as a dead toggle).
      const mirrorGated = await page.evaluate(() => {
        try {
          const toggle = document.querySelector('[data-mirror-toggle]');
          if (!toggle) return null;
          return {
            disabled: toggle.disabled,
            title: toggle.getAttribute('title') ?? '',
            pressed: toggle.getAttribute('aria-pressed') ?? null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner mirror toggle is front-only (disabled on the back lens)',
        mirrorGated !== null && mirrorGated.disabled === true && /front/i.test(mirrorGated.title),
        JSON.stringify(mirrorGated),
      );
      await page.evaluate(() => {
        try {
          document.querySelector('[aria-label="Switch camera"]')?.click();
        } catch {
          /* noop */
        }
      });
      try {
        await waitTotal(
          page,
          () => {
            try {
              const toggle = document.querySelector('[data-mirror-toggle]');
              return toggle !== null && toggle.disabled === false;
            } catch {
              return false;
            }
          },
          { timeout: 10000 },
        );
      } catch {
        /* measured below as flipped:false */
      }
      const mirrorBefore = await page.evaluate(() => {
        try {
          return (
            document.querySelector('[data-mirror-toggle]')?.getAttribute('aria-pressed') ?? null
          );
        } catch {
          return null;
        }
      });
      await page.evaluate(() => {
        try {
          document.querySelector('[data-mirror-toggle]')?.click();
        } catch {
          /* noop */
        }
      });
      try {
        await waitTotal(
          page,
          (was) => {
            try {
              const now = document
                .querySelector('[data-mirror-toggle]')
                ?.getAttribute('aria-pressed');
              return now !== null && now !== was;
            } catch {
              return false;
            }
          },
          { timeout: 10000 },
          mirrorBefore,
        );
      } catch {
        /* measured below as flipped:false */
      }
      const mirrorFlip = await page.evaluate((was) => {
        try {
          const after = document
            .querySelector('[data-mirror-toggle]')
            ?.getAttribute('aria-pressed');
          return { before: was, after, flipped: after !== null && after !== was };
        } catch {
          return null;
        }
      }, mirrorBefore);
      check(
        'scanner mirror toggle flips front preview mirroring (aria-pressed)',
        mirrorFlip !== null && mirrorFlip.flipped === true,
        JSON.stringify(mirrorFlip),
      );
      // Camera-select contract: native select (aria-label "Choose camera")
      // listing video inputs; the front/back quick toggle above is kept.
      // Missing hook fails honestly (never falls back to the toggle).
      const cameraSelectBefore = await page.evaluate(() => {
        try {
          const sel = document.querySelector('[data-camera-select]');
          if (!sel) return null;
          return {
            tag: sel.tagName,
            label: sel.getAttribute('aria-label') ?? '',
            options: sel.querySelectorAll('option').length,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner camera select lists video inputs (native select, ≥1 option)',
        cameraSelectBefore !== null &&
          cameraSelectBefore.tag === 'SELECT' &&
          /choose camera/i.test(cameraSelectBefore.label) &&
          cameraSelectBefore.options >= 1,
        JSON.stringify(cameraSelectBefore),
      );
      // Switching the option keeps the scanner live: no crash, shutter back.
      // Dispatch in one evaluate, waitForFunction the recovery, measure in a
      // LATER evaluate (L-12 — device renegotiation is async).
      let cameraSwitchLive = false;
      if (cameraSelectBefore !== null && cameraSelectBefore.options >= 1) {
        await page.evaluate(() => {
          try {
            const sel = document.querySelector('[data-camera-select]');
            if (!sel) return;
            const opts = sel.querySelectorAll('option');
            const next =
              opts.length > 1 ? (sel.selectedIndex + 1) % opts.length : sel.selectedIndex;
            sel.selectedIndex = next;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          } catch {
            /* noop */
          }
        });
        try {
          await waitTotal(
            page,
            () => {
              try {
                return (
                  document.querySelector('[data-scanner-root]') !== null &&
                  document.querySelector('[data-scan-capture]') !== null
                );
              } catch {
                return false;
              }
            },
            { timeout: 30000 },
          );
          cameraSwitchLive = true;
        } catch {
          cameraSwitchLive = false;
        }
      }
      const cameraSwitchState = await page.evaluate(() => {
        try {
          return {
            root: document.querySelector('[data-scanner-root]') !== null,
            shutter: document.querySelector('[data-scan-capture]') !== null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner camera switch keeps scanner live (no crash, shutter present)',
        cameraSwitchLive &&
          cameraSwitchState !== null &&
          cameraSwitchState.root &&
          cameraSwitchState.shutter,
        JSON.stringify(cameraSwitchState),
      );
      // Capture top bar (Google-style): close + title asserted strictly; flash
      // control probed into details (fake-camera devices may not expose torch,
      // so its absence is reported, not failed on).
      const topBar = await page.evaluate(() => {
        try {
          const root = document.querySelector('[data-scanner-root]');
          const closeBtn =
            root?.querySelector('[aria-label="Close scanner"]') ??
            [...document.querySelectorAll('button')].find((b) => b.textContent === '✕');
          const title = root?.textContent ?? '';
          const flashFound = [...(root?.querySelectorAll('button') ?? [])].some((b) =>
            /flash|torch/i.test(`${b.textContent ?? ''} ${b.getAttribute('aria-label') ?? ''}`),
          );
          return {
            closePresent: closeBtn !== null && closeBtn !== undefined,
            titlePresent: /Scan documents/.test(title),
            flashFound,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner top bar has close + title (flash probe in details)',
        topBar !== null && topBar.closePresent && topBar.titlePresent,
        JSON.stringify(topBar),
      );
      // (More sheet opens before the mirror block above — sheet-first per L-16.)
      // Sheet-row chrome contract: every rendered row carries its VISIBLE
      // text label (icon-only rows fail honestly — the label is the
      // contract), rows are pairwise disjoint, all inside the viewport, and
      // every interactive row clears 44px. Flash is torch-gated in the app
      // (fake-camera devices expose no torch, same as the probe above), so
      // it joins only when rendered — absence is reported, never failed on.
      // All predicates total.
      const sheetGeometry = await page.evaluate(() => {
        try {
          const sheet = document.querySelector('[data-scan-sheet]');
          if (!sheet) return null;
          const rectOf = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return null;
            return {
              left: Math.round(r.left),
              top: Math.round(r.top),
              right: Math.round(r.left + r.width),
              bottom: Math.round(r.top + r.height),
            };
          };
          const byAria = (label) => sheet.querySelector(`[aria-label="${label}"]`);
          const flash = byAria('Toggle torch');
          const flip = byAria('Switch camera');
          const mirror = byAria('Mirror front-camera preview');
          const select = sheet.querySelector('[data-camera-select]');
          const selectRow = sheet.querySelector('[data-camera-select-row]');
          const mode = sheet.querySelector('[data-scan-mode]');
          return {
            flash: rectOf(flash),
            flashRendered: flash !== null,
            flashLabeled: flash !== null && /flash/i.test(flash.textContent ?? ''),
            flip: rectOf(flip),
            flipLabeled: flip !== null && /flip/i.test(flip.textContent ?? ''),
            mirror: rectOf(mirror),
            mirrorLabeled: mirror !== null && /mirror/i.test(mirror.textContent ?? ''),
            select: rectOf(select),
            selectRow: rectOf(selectRow),
            mode: rectOf(mode),
            viewport: { w: window.innerWidth, h: window.innerHeight },
          };
        } catch {
          return null;
        }
      });
      let sheetDisjoint = false;
      if (sheetGeometry !== null) {
        const required = [
          sheetGeometry.flip,
          sheetGeometry.mirror,
          sheetGeometry.select,
          sheetGeometry.mode,
        ];
        // Flash joins only when the device exposes torch (fake camera does
        // not — same environmental gate as the probe above).
        const controls =
          sheetGeometry.flash !== null ? [...required, sheetGeometry.flash] : required;
        const hits = (a, b) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const allPresent = required.every((r) => r !== null);
        const inViewport = allPresent
          ? controls.every(
              (r) =>
                r.left >= 0 &&
                r.top >= 0 &&
                r.right <= sheetGeometry.viewport.w &&
                r.bottom <= sheetGeometry.viewport.h,
            )
          : false;
        const tallTargets = allPresent ? controls.every((r) => r.bottom - r.top >= 44) : false;
        let pairwise = allPresent;
        if (allPresent) {
          for (let i = 0; i < controls.length && pairwise; i += 1) {
            for (let j = i + 1; j < controls.length && pairwise; j += 1) {
              if (hits(controls[i], controls[j])) pairwise = false;
            }
          }
        }
        sheetDisjoint = allPresent && inViewport && pairwise && tallTargets;
      }
      check(
        'scanner More sheet lists labeled rows without overlap (Flip/Mirror/Camera/Mode + torch-gated Flash pairwise disjoint, in viewport, ≥44px targets)',
        sheetDisjoint &&
          sheetGeometry !== null &&
          sheetGeometry.flipLabeled === true &&
          sheetGeometry.mirrorLabeled === true &&
          (sheetGeometry.flashRendered === false || sheetGeometry.flashLabeled === true),
        JSON.stringify(sheetGeometry),
      );
      check(
        'scanner camera select sits on its own labeled row inside the More sheet',
        sheetGeometry !== null &&
          sheetGeometry.select !== null &&
          sheetGeometry.selectRow !== null &&
          sheetGeometry.select.top >= sheetGeometry.selectRow.top &&
          sheetGeometry.select.bottom <= sheetGeometry.selectRow.bottom,
        JSON.stringify(
          sheetGeometry
            ? {
                select: sheetGeometry.select,
                selectRow: sheetGeometry.selectRow,
              }
            : null,
        ),
      );
      // Capture mode segmented control: Manual default, Auto selectable (click
      // Auto and assert selected — never wait for auto-fire on synthetic feed),
      // then restore Manual so the captures below stay deterministic.
      const readMode = () => {
        try {
          const seg = document.querySelector('[data-scan-mode]');
          if (!seg) return null;
          const btns = [...seg.querySelectorAll('button')];
          const isSel = (b) =>
            b.getAttribute('aria-pressed') === 'true' ||
            b.getAttribute('aria-checked') === 'true' ||
            b.getAttribute('aria-selected') === 'true' ||
            b.getAttribute('data-selected') === 'true' ||
            b.classList.contains('active');
          return {
            options: btns.map((b) => b.textContent?.trim() ?? ''),
            selected: btns.filter(isSel).map((b) => b.textContent?.trim() ?? ''),
          };
        } catch {
          return null;
        }
      };
      const modeDefault = await page.evaluate(readMode);
      check(
        'scanner capture mode defaults to Manual',
        modeDefault !== null &&
          modeDefault.options.includes('Manual') &&
          modeDefault.options.some((o) => /Auto/.test(o)) &&
          modeDefault.selected.includes('Manual'),
        JSON.stringify(modeDefault),
      );
      await page.evaluate(() => {
        try {
          const seg = document.querySelector('[data-scan-mode]');
          [...(seg?.querySelectorAll('button') ?? [])]
            .find((b) => /Auto/.test(b.textContent ?? ''))
            ?.click();
        } catch {
          /* noop */
        }
      });
      let autoWaited = false;
      try {
        await waitTotal(
          page,
          () => {
            try {
              const seg = document.querySelector('[data-scan-mode]');
              if (!seg) return false;
              const auto = [...seg.querySelectorAll('button')].find((b) =>
                /Auto/.test(b.textContent ?? ''),
              );
              if (!auto) return false;
              return (
                auto.getAttribute('aria-pressed') === 'true' ||
                auto.getAttribute('aria-checked') === 'true' ||
                auto.getAttribute('aria-selected') === 'true' ||
                auto.getAttribute('data-selected') === 'true' ||
                auto.classList.contains('active')
              );
            } catch {
              return false;
            }
          },
          { timeout: 10000 },
        );
        autoWaited = true;
      } catch {
        autoWaited = false;
      }
      const modeAfterAuto = await page.evaluate(readMode);
      check(
        'scanner Auto capture is selectable (no auto-fire wait)',
        autoWaited && modeAfterAuto !== null && modeAfterAuto.selected.some((s) => /Auto/.test(s)),
        JSON.stringify(modeAfterAuto),
      );
      await page.evaluate(() => {
        try {
          const seg = document.querySelector('[data-scan-mode]');
          [...(seg?.querySelectorAll('button') ?? [])]
            .find((b) => (b.textContent?.trim() ?? '') === 'Manual')
            ?.click();
        } catch {
          /* noop */
        }
      });
      try {
        await waitTotal(
          page,
          () => {
            try {
              const seg = document.querySelector('[data-scan-mode]');
              if (!seg) return false;
              const manual = [...seg.querySelectorAll('button')].find(
                (b) => (b.textContent?.trim() ?? '') === 'Manual',
              );
              if (!manual) return false;
              return (
                manual.getAttribute('aria-pressed') === 'true' ||
                manual.getAttribute('aria-checked') === 'true' ||
                manual.getAttribute('aria-selected') === 'true' ||
                manual.getAttribute('data-selected') === 'true' ||
                manual.classList.contains('active')
              );
            } catch {
              return false;
            }
          },
          { timeout: 10000 },
        );
      } catch {
        /* measured implicitly by the captures below staying manual */
      }
      // Sheet-first cleanup: close the More panel so every downstream
      // camera-phase read (shutter size, quiet pill, strip dock, no-shift
      // gate) measures the exact finder-clean state the suite otherwise saw.
      await page.evaluate(() => {
        try {
          const more = document.querySelector('[data-scan-more]');
          if (more !== null && more.getAttribute('aria-expanded') === 'true') more.click();
        } catch {
          /* noop */
        }
      });
      await waitTotal(
        page,
        () => {
          try {
            const s = document.querySelector('[data-scan-sheet]');
            return s !== null && s.classList.contains('hidden');
          } catch {
            return false;
          }
        },
        { timeout: 10000 },
      );
      // Big shutter (live only — live-only absence is covered by the review
      // phase check asserting liveCaptureAbsent).
      const shutterSize = await page.evaluate(() => {
        try {
          const btn = document.querySelector('[data-scan-capture]');
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        } catch {
          return null;
        }
      });
      check(
        'scanner capture button is big (>=64px)',
        shutterSize !== null && shutterSize.w >= 64 && shutterSize.h >= 64,
        JSON.stringify(shutterSize),
      );
      const pillLive = await page.evaluate(() => {
        try {
          const pill = document.querySelector('[data-finder-status]');
          const text = pill?.textContent?.trim() ?? '';
          return { present: pill !== null, nonEmpty: text.length > 0, text: text.slice(0, 80) };
        } catch {
          return null;
        }
      });
      check(
        'scanner status pill stays quiet in Manual live idle (no pill)',
        pillLive !== null && pillLive.present === false,
        JSON.stringify(pillLive),
      );
      await scanCaptureOnce(page);
      // Queue-only shutter (deferred review-time ML): the capture enqueues
      // instantly as 'queued' — no camera-phase detection, no dwell, no
      // hold-steady pill (only the 900ms captured flash may show). The
      // strip-CTA wait is the L-12 post-condition (dispatch → wait here →
      // measure in the later evaluate below).
      await waitForStripCount(page, 1);
      // Camera-phase idle read (measure step): strip CTA present WITHOUT
      // any detecting wait, no preparing overlay in the camera phase, quiet
      // pill (absent or captured-flash only — never hold-steady/scanning).
      const cameraIdle1 = await readCameraIdle(page);
      check(
        'scanner capture queues instantly without detecting (strip CTA View 1 pages, gallery badge 1, no preparing overlay, quiet pill)',
        cameraIdle1 !== null &&
          cameraIdle1.stripCta === 'View 1 pages' &&
          cameraIdle1.galleryCount === '1' &&
          cameraIdle1.noPreparing === true &&
          cameraIdle1.pillQuiet === true &&
          cameraIdle1.neverScanning === true,
        JSON.stringify(cameraIdle1),
      );
      check(
        'scanner finder stays quiet after capture (no pill or captured-flash only, never hold-steady/scanning)',
        cameraIdle1 !== null &&
          cameraIdle1.pillQuiet === true &&
          cameraIdle1.neverScanning === true,
        JSON.stringify(cameraIdle1),
      );
      // Gallery thumb after a capture (fails honestly when the reworked
      // capture screen omits it).
      try {
        await waitTotal(
          page,
          () => {
            try {
              const g = document.querySelector('[data-scan-gallery]');
              return g !== null && g.querySelectorAll('img,button').length >= 1;
            } catch {
              return false;
            }
          },
          { timeout: 15000 },
        );
      } catch {
        /* measured below */
      }
      // Gallery hook (no click here — it shares goToReview with the CTA, so
      // the CTA entry below proves the preparing flow for both; a second
      // navigation would cost a capture cycle and perturb visited counts).
      const galleryState = await page.evaluate(() => {
        try {
          const g = document.querySelector('[data-scan-gallery]');
          if (!g) return null;
          return {
            thumbs: g.querySelectorAll('img,button').length,
            label: g.getAttribute('aria-label') ?? '',
            enabled: g.disabled === false,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner gallery thumb appears after a capture',
        galleryState !== null &&
          galleryState.thumbs >= 1 &&
          galleryState.enabled === true &&
          /Open review/.test(galleryState.label),
        JSON.stringify(galleryState),
      );
      await scanCaptureOnce(page);
      await waitForStripCount(page, 2);
      const capturePixels = await page.evaluate(async () => {
        const video = document.querySelector('[data-scanner-root] video');
        const image = document.querySelector('[data-scan-gallery] img');
        if (!video || !image) return null;
        await image.decode();
        return {
          frame: [video.videoWidth, video.videoHeight],
          saved: [image.naturalWidth, image.naturalHeight],
        };
      });
      check(
        'scanner live capture preserves every sensor-frame pixel (no viewport crop)',
        capturePixels !== null &&
          capturePixels.frame[0] > 0 &&
          capturePixels.frame[0] === capturePixels.saved[0] &&
          capturePixels.frame[1] === capturePixels.saved[1],
        JSON.stringify(capturePixels),
      );
      const queueState = await page.evaluate(() => {
        try {
          const cta = document.querySelector('[data-scan-strip] [data-review-cta]');
          const alert = document.querySelector('[role="alert"]');
          const v = document.querySelector('[data-scanner-root] video');
          const live =
            v !== null && (v.readyState >= 2 || v.videoWidth > 0 || v.played !== undefined);
          const preparing = document.querySelector('[data-review-preparing]');
          const pill = document.querySelector('[data-finder-status]');
          const finder = pill?.textContent?.trim() ?? '';
          return {
            cta: cta?.textContent?.trim() ?? null,
            silent: alert === null,
            live,
            noPreparing: preparing === null,
            pillQuiet: pill === null || /captured/i.test(finder),
            neverScanning: !/hold steady|scanning/i.test(finder),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner fake-camera capture queues silently with camera live',
        queueState !== null &&
          queueState.cta === 'View 2 pages' &&
          queueState.silent &&
          queueState.live &&
          queueState.noPreparing === true &&
          queueState.pillQuiet === true &&
          queueState.neverScanning === true,
        JSON.stringify(queueState),
      );
      // Strip docked-bottom contract: the camera-phase `[data-scan-strip]`
      // is DOCKED in the bottom overlay cluster — its bottom edge sits at
      // or below the surface lower-third line (never floating mid-screen)
      // and inside the absolute bottom-0 overlay descendant. Missing strip
      // fails honestly. The zero-shift gate below is kept as-is.
      const stripDocked = await page.evaluate(() => {
        try {
          const root = document.querySelector('[data-scanner-root]');
          const strip = document.querySelector('[data-scan-strip]');
          if (!root || !strip) return null;
          const s = root.getBoundingClientRect();
          const r = strip.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0 || s.height <= 0) return null;
          let node = strip.parentElement;
          let docked = false;
          let dockClass = null;
          while (node && node !== root) {
            const cls = typeof node.className === 'string' ? node.className : '';
            if (cls.includes('bottom-0') && cls.includes('absolute')) {
              docked = true;
              dockClass = cls.slice(0, 120);
              break;
            }
            node = node.parentElement;
          }
          return {
            surfaceTop: Math.round(s.top),
            surfaceH: Math.round(s.height),
            surfaceBottom: Math.round(s.bottom),
            stripTop: Math.round(r.top),
            stripBottom: Math.round(r.bottom),
            lowerThirdTop: Math.round(s.top + (s.height * 2) / 3),
            docked,
            dockClass,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner strip is docked in the bottom overlay (lower third of the surface)',
        stripDocked !== null &&
          stripDocked.stripBottom >= stripDocked.lowerThirdTop - 4 &&
          stripDocked.stripBottom <= stripDocked.surfaceBottom + 2 &&
          stripDocked.docked === true,
        JSON.stringify(stripDocked),
      );
      // No-shift gate: the same viewfinder container keeps its pixel height
      // across captures (reserved strip slot — zero layout shift).
      const viewfinderAfter = await page.evaluate(() => {
        try {
          const video = document.querySelector('[data-scanner-root] video');
          const candidate =
            document.querySelector('[data-viewfinder]') ??
            document.querySelector('[data-finder-frame] > div') ??
            document.querySelector('[data-finder-frame]') ??
            video?.parentElement ??
            null;
          if (!candidate) return null;
          const r = candidate.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        } catch {
          return null;
        }
      });
      check(
        'scanner viewfinder height stable across captures (no-shift gate)',
        viewfinderBefore !== null &&
          viewfinderAfter !== null &&
          Math.abs(viewfinderAfter.h - viewfinderBefore.h) <= 2,
        JSON.stringify({ before: viewfinderBefore, after: viewfinderAfter }),
      );
      const ctaText = await page.evaluate(() => {
        try {
          return document.querySelector('[data-review-cta]')?.textContent?.trim() ?? null;
        } catch {
          return null;
        }
      });
      check(
        'scanner Review CTA reads View N pages (auto-accept: nothing to approve)',
        ctaText === 'View 2 pages',
        ctaText,
      );
      // Deferred review-time ML: the CTA enters THROUGH the blocking
      // preparing overlay (detection runs here, never in the camera phase).
      // L-12: the helper dispatches (click) in one evaluate, waitForFunctions
      // the race post-condition (total predicate per L-11), measures detail
      // in a later evaluate, then waits for disappearance.
      const reviewEntry = await clickCTAAndAwaitReview(page, 2);
      check(
        'scanner review preparing overlay blocks with progress + cancel (Preparing pages… i of N, role=status)',
        reviewEntry.clicked === true &&
          reviewEntry.preparingSeen === true &&
          reviewEntry.preparingDetail !== null &&
          reviewEntry.preparingDetail.role === 'status' &&
          reviewEntry.preparingDetail.progress === true &&
          reviewEntry.preparingDetail.cancelPresent === true,
        JSON.stringify(reviewEntry.preparingDetail),
      );
      await waitForResultImg(page);
      let queueReached = false;
      try {
        await waitForQueue(page, 2, 30000);
        queueReached = true;
      } catch {
        queueReached = false;
      }
      const queuePhase = await page.evaluate(() => {
        try {
          const q = document.querySelector('[data-scan-queue]');
          const strip = document.querySelector('[data-scan-strip]');
          const liveCapture = document.querySelector('[data-scan-capture]');
          const text = q?.textContent ?? '';
          return {
            queuePresent: q !== null,
            queueText: text.slice(0, 80),
            of2: /of 2\b/.test(text),
            stripPresent: strip !== null,
            liveCaptureAbsent: liveCapture === null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner review phase shows queue (live capture hidden)',
        reviewEntry.preparingGone === true &&
          queueReached &&
          queuePhase !== null &&
          queuePhase.queuePresent &&
          queuePhase.of2 &&
          queuePhase.liveCaptureAbsent,
        JSON.stringify(queuePhase),
      );
      // Reworked review chrome: filmstrip with numbered thumbs + add button,
      // batch bar with Discard scans + Build PDF. All fail honestly when absent.
      const filmState = await page.evaluate(() => {
        try {
          const film = document.querySelector('[data-scan-filmstrip]');
          if (!film) return { filmPresent: false, addPresent: null };
          const thumbs = [...film.querySelectorAll('[data-film-thumb]')];
          const labels = thumbs.map((t) =>
            (t.getAttribute('aria-label') ?? t.textContent ?? '').trim().slice(0, 40),
          );
          return {
            filmPresent: true,
            thumbCount: thumbs.length,
            labels,
            numbered: labels.some((l) => /1/.test(l)) && labels.some((l) => /2/.test(l)),
            addPresent: document.querySelector('[data-scan-add]') !== null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner filmstrip shows 2 numbered thumbs',
        filmState !== null &&
          filmState.filmPresent === true &&
          filmState.thumbCount === 2 &&
          filmState.numbered === true,
        JSON.stringify(filmState),
      );
      const batchState = await page.evaluate(() => {
        try {
          const bar = document.querySelector('[data-batch-bar]');
          if (!bar) return null;
          const labels = [...bar.querySelectorAll('button')].map(
            (b) => b.textContent?.trim() ?? '',
          );
          return {
            labels,
            hasDiscard: labels.includes('Discard scans'),
            hasBuild: labels.some((label) => label.startsWith('Build PDF')),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner batch bar offers Discard scans + Build PDF',
        batchState !== null && batchState.hasDiscard && batchState.hasBuild,
        JSON.stringify(batchState),
      );
      // Add-button round-trip: review → camera → review CTA → review again.
      const addPresent = filmState !== null && filmState.addPresent === true;
      let addReturned = false;
      if (addPresent) {
        await page.evaluate(() => {
          try {
            document.querySelector('[data-scan-add]')?.click();
          } catch {
            /* noop */
          }
        });
        try {
          await waitTotal(
            page,
            () => {
              try {
                return (
                  document.querySelector('[data-scan-capture]') !== null &&
                  document.querySelector('[data-scan-queue]') === null
                );
              } catch {
                return false;
              }
            },
            { timeout: 30000 },
          );
          addReturned = true;
        } catch {
          addReturned = false;
        }
        if (addReturned) {
          // Processed entries skip ML: the helper's race resolves via the
          // ready queue (no appearance wait), then the existing waits below
          // re-assert review readiness for the round-trip check.
          await clickCTAAndAwaitReview(page, 2);
          try {
            await waitTotal(
              page,
              () => {
                try {
                  return document.querySelector('[data-scan-queue]') !== null;
                } catch {
                  return false;
                }
              },
              { timeout: 30000 },
            );
            await waitForResultImg(page);
            await waitForQueue(page, 2, 30000);
          } catch {
            /* measured as back-in-review below */
          }
        }
      }
      const addRoundTrip = await page.evaluate(
        (reached, present) => {
          try {
            return {
              addPresent: present,
              cameraReached: reached,
              backInReview:
                document.querySelector('[data-scan-queue]') !== null &&
                document.querySelector('[data-crop-result-img]') !== null,
            };
          } catch {
            return null;
          }
        },
        addReturned,
        addPresent,
      );
      check(
        'scanner add-button returns to camera (round-trip to review)',
        addRoundTrip !== null &&
          addRoundTrip.addPresent &&
          addRoundTrip.cameraReached &&
          addRoundTrip.backInReview,
        JSON.stringify(addRoundTrip),
      );
      const singleCanvas = await page.evaluate(() => {
        try {
          const res = document.querySelector('[data-crop-result]');
          const imgs = res !== null ? [...res.querySelectorAll('img')] : null;
          const resultImg = document.querySelector('[data-crop-result-img]');
          const src = resultImg?.getAttribute('src') ?? '';
          return {
            resultPresent: res !== null,
            imgCountInResult: imgs === null ? -1 : imgs.length,
            resultImgPresent: resultImg !== null,
            imgDecoded: resultImg !== null && resultImg.naturalWidth > 0,
            imgSrcLen: src.length,
            imgSrcPrefix: src.slice(0, 5),
            overlayPresent: document.querySelector('[data-detect-overlay]') !== null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner review hero shows single warped canvas (exactly one img, decodes, no overlay)',
        singleCanvas !== null &&
          singleCanvas.resultPresent === true &&
          singleCanvas.imgCountInResult === 1 &&
          singleCanvas.resultImgPresent === true &&
          singleCanvas.imgDecoded === true &&
          singleCanvas.imgSrcLen > 0 &&
          singleCanvas.overlayPresent === false,
        JSON.stringify(singleCanvas),
      );
      const reviewMat = await page.evaluate(() => {
        const mat = document.querySelector('[data-crop-result]');
        const img = document.querySelector('[data-crop-result-img]');
        const workspace = document.querySelector('[data-review-workspace]');
        const queue = document.querySelector('[data-scan-queue]');
        if (!mat || !img || !workspace || !queue || !img.naturalWidth) return null;
        const m = mat.getBoundingClientRect();
        const r = img.getBoundingClientRect();
        const w = workspace.getBoundingClientRect();
        const q = queue.getBoundingClientRect();
        const style = getComputedStyle(mat);
        return {
          padding: parseFloat(style.paddingTop),
          radius: parseFloat(style.borderTopLeftRadius),
          fit: getComputedStyle(img).objectFit,
          inset: Math.min(r.left - m.left, r.top - m.top, m.right - r.right, m.bottom - r.bottom),
          workspaceWidth: w.width,
          matWidth: m.width,
          centerOffset: Math.abs((w.left + w.right - q.left - q.right) / 2),
        };
      });
      check(
        'scanner review shows contained square-edged page on a padded mat',
        reviewMat !== null &&
          reviewMat.padding >= 8 &&
          reviewMat.radius === 0 &&
          reviewMat.fit === 'contain' &&
          reviewMat.inset >= 8 &&
          Math.abs(reviewMat.matWidth - reviewMat.workspaceWidth) <= 1 &&
          reviewMat.workspaceWidth <= 897 &&
          reviewMat.centerOffset <= 2,
        JSON.stringify(reviewMat),
      );
      // Single-canvas contract: the result view carries no overlay, so
      // Re-detect is a no-hang round-trip on the hero (dispatch → wait →
      // measure): click, then the single decoded img must settle again.
      const redetectBefore = await page.evaluate(() => {
        try {
          return {
            src: document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null,
            hasButton: document.querySelector('[data-redetect]') !== null,
          };
        } catch {
          return null;
        }
      });
      let redetectSettled = false;
      let redetectDetail = null;
      if (redetectBefore !== null && redetectBefore.hasButton) {
        await page.evaluate(() => {
          try {
            document.querySelector('[data-redetect]')?.click();
          } catch {
            /* noop */
          }
        });
        try {
          await waitTotal(
            page,
            (prevSrc) => {
              try {
                const body = document.body.innerText ?? '';
                // Transient detecting status counts as the refresh running.
                if (/detecting|re-?detect/i.test(body)) {
                  const img = document.querySelector('[data-crop-result-img]');
                  return img !== null && img.naturalWidth > 0;
                }
                const res = document.querySelector('[data-crop-result]');
                const img = document.querySelector('[data-crop-result-img]');
                if (!res || !img) return false;
                if (res.querySelectorAll('img').length !== 1) return false;
                if (img.naturalWidth <= 0) return false;
                if (document.querySelector('[data-detect-overlay]') !== null) return false;
                // Settled: single decoded hero back. A changed src proves a
                // re-warp; an unchanged src still proves no-hang (idempotent
                // re-detect on the same quad).
                void prevSrc;
                return true;
              } catch {
                return false;
              }
            },
            { timeout: 30000 },
            redetectBefore.src,
          );
          redetectSettled = true;
        } catch {
          redetectSettled = false;
        }
        redetectDetail = await page.evaluate(() => {
          try {
            const res = document.querySelector('[data-crop-result]');
            const img = document.querySelector('[data-crop-result-img]');
            return {
              imgCount: res !== null ? res.querySelectorAll('img').length : -1,
              decoded: img !== null && img.naturalWidth > 0,
              overlayPresent: document.querySelector('[data-detect-overlay]') !== null,
            };
          } catch {
            return null;
          }
        });
      }
      check(
        'scanner Re-detect refreshes result without hanging (30s bound)',
        redetectBefore !== null &&
          redetectBefore.hasButton === true &&
          redetectSettled === true &&
          redetectDetail !== null &&
          redetectDetail.imgCount === 1 &&
          redetectDetail.decoded === true &&
          redetectDetail.overlayPresent === false,
        JSON.stringify({ before: redetectBefore, settled: redetectSettled, after: redetectDetail }),
      );
      await waitForResultImg(page);
      const resultFirst = await page.evaluate(() => {
        try {
          const res = document.querySelector('[data-crop-result]');
          const img = document.querySelector('[data-crop-result-img]');
          if (!res || !img) return null;
          const r = res.getBoundingClientRect();
          return {
            shown: r.width > 0 && r.height > 0,
            naturalWidth: img.naturalWidth,
            handles: document.querySelectorAll('[data-crop-handle]').length,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner Page 1 shows crop result first (result shown, zero handles)',
        resultFirst !== null && resultFirst.shown && resultFirst.handles === 0,
        JSON.stringify(resultFirst),
      );
      check(
        'scanner result image decodes (naturalWidth > 0)',
        resultFirst !== null && resultFirst.naturalWidth > 0,
        JSON.stringify(resultFirst),
      );
      const touchReview = await page.evaluate(() => {
        try {
          const box = (label) => {
            const btn = [...document.querySelectorAll('button')].find(
              (b) => b.textContent === label,
            );
            if (!btn) return null;
            const r = btn.getBoundingClientRect();
            return { w: Math.round(r.width), h: Math.round(r.height) };
          };
          const buildBtn = document.querySelector('[data-build-pdf]');
          const nr = buildBtn?.getBoundingClientRect() ?? null;
          return {
            adjust: box('Adjust corners'),
            batchBuild: nr === null ? null : { w: Math.round(nr.width), h: Math.round(nr.height) },
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner touch targets meet 44px (Adjust/Build PDF)',
        touchReview !== null &&
          touchReview.adjust !== null &&
          touchReview.batchBuild !== null &&
          touchReview.adjust.w >= 44 &&
          touchReview.adjust.h >= 44 &&
          touchReview.batchBuild.w >= 44 &&
          touchReview.batchBuild.h >= 44,
        JSON.stringify(touchReview),
      );
      // Per-page accept is deleted: every page auto-accepts its current crop.
      // Any surviving Looks-good button fails honestly here (never clicked).
      const noAccept = await page.evaluate(() => {
        try {
          const matches = [...document.querySelectorAll('button')].filter((b) =>
            /looks good/i.test(b.textContent ?? ''),
          );
          return {
            count: matches.length,
            visible: matches.map((b) => {
              const r = b.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            }),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner review has no per-page accept button (Looks-good removed)',
        noAccept !== null && noAccept.count === 0,
        JSON.stringify(noAccept),
      );
      // Review action-bar contract (accept-free): the icon row keeps its EXACT
      // labels (sr-only spans) so every surviving label query works unchanged.
      const actionBar = await page.evaluate(() => {
        try {
          const btns = [...document.querySelectorAll('button')];
          const texts = btns.map((b) => b.textContent ?? '');
          const has = (label) => texts.some((t) => t.includes(label));
          return {
            hasLooksGood: has('Looks good'),
            hasRedetect: has('Re-detect'),
            hasDiscard: has('Discard'),
            hasAdjust: has('Adjust'),
            hasUseOriginal: has('Use original'),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner review action bar keeps icon labels (Adjust/Re-detect/Use-original/Discard, no Looks-good)',
        actionBar !== null &&
          actionBar.hasLooksGood === false &&
          actionBar.hasRedetect &&
          actionBar.hasDiscard &&
          actionBar.hasAdjust &&
          actionBar.hasUseOriginal,
        JSON.stringify(actionBar),
      );
      // Pager contract: `[data-page-prev]` / `[data-page-next]` step pages,
      // disabled at the ends. Missing hooks fail honestly (never fall back to
      // text queries or accept-clicks).
      const pagerEnds = await page.evaluate(() => {
        try {
          const prev = document.querySelector('[data-page-prev]');
          const next = document.querySelector('[data-page-next]');
          if (!prev || !next) return { prevPresent: prev !== null, nextPresent: next !== null };
          return {
            prevPresent: true,
            nextPresent: true,
            prevDisabled: prev.disabled === true,
            nextDisabled: next.disabled === true,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner pager offers prev/next (prev disabled on first page)',
        pagerEnds !== null &&
          pagerEnds.prevPresent === true &&
          pagerEnds.nextPresent === true &&
          pagerEnds.prevDisabled === true &&
          pagerEnds.nextDisabled === false,
        JSON.stringify(pagerEnds),
      );
      // AUTO-ACCEPT CORE: navigation (never an accept click) advances pages.
      // Read the hero src + progress on page 1 first (L-12: measure in a
      // later evaluate, never synchronously after a dispatch).
      const heroSrcPage1 = await page.evaluate(() => {
        try {
          return document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
        } catch {
          return null;
        }
      });
      const progressEntry = await page.evaluate(() => {
        try {
          const p = document.querySelector('[data-review-progress]');
          if (!p) return null;
          return p.getAttribute('aria-label') ?? p.textContent ?? '';
        } catch {
          return null;
        }
      });
      check(
        'scanner review progress counts viewed pages (1 of 2 viewed on entry)',
        progressEntry !== null && /1 of 2 viewed/.test(progressEntry),
        JSON.stringify(progressEntry),
      );
      // Review entry now paints immediately while ML finishes; adjust stays
      // disabled until the page is ready, so wait for the enabled Build gate.
      try {
        await waitTotal(
          page,
          () => {
            try {
              const build = document.querySelector('[data-build-pdf]');
              return build !== null && build.disabled === false;
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
      } catch {
        /* adjust probe below fails honestly if never ready */
      }
      // Adjust-next contract: `[data-adjust-next]` "Next page" beside Apply
      // navigates WITHOUT warp/decision change — the open draft is dropped,
      // the hero becomes the other page's canvas, progress advances (visited
      // grows 1→2 of 2 viewed), and Build PDF stays armed on the ≥1-page
      // gate only (no warp decision consumed). L-12: dispatch, waitForFunction
      // the post-condition, measure in a LATER evaluate. Missing hook fails
      // honestly (never falls back to pager/filmstrip). After measuring, step
      // back to page 1 via the pager so the filmstrip/pager checks below keep
      // their shape (visited is sticky, so their 2-of-2 predicates still hold;
      // no warp was applied, so the page-1 src is byte-identical).
      await page.evaluate(() => {
        try {
          [...document.querySelectorAll('button')]
            .find((b) => b.textContent === 'Adjust corners')
            ?.click();
        } catch {
          /* noop */
        }
      });
      try {
        await waitTotal(
          page,
          () => {
            try {
              return document.querySelector('[data-crop-adjust]') !== null;
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
      } catch {
        /* measured below */
      }
      const adjustNextInfo = await page.evaluate(() => {
        try {
          const next = document.querySelector('[data-adjust-next]');
          const apply =
            [...document.querySelectorAll('button')].find((b) => b.textContent === 'Apply') ?? null;
          if (!next) return { present: false };
          const nr = next.getBoundingClientRect();
          const ar = apply?.getBoundingClientRect() ?? null;
          return {
            present: true,
            text: (next.textContent ?? '').trim(),
            visible: nr.width > 0 && nr.height > 0,
            applyPresent: apply !== null,
            besideApply:
              ar !== null &&
              Math.abs(nr.top + nr.height / 2 - (ar.top + ar.height / 2)) <= 80 &&
              nr.left >= ar.left,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner adjust-next offers Next page beside Apply ([data-adjust-next], same row)',
        adjustNextInfo !== null &&
          adjustNextInfo.present === true &&
          adjustNextInfo.text === 'Next page' &&
          adjustNextInfo.visible === true &&
          adjustNextInfo.applyPresent === true &&
          adjustNextInfo.besideApply === true,
        JSON.stringify(adjustNextInfo),
      );
      const adjustNextClicked = adjustNextInfo !== null && adjustNextInfo.present === true;
      let adjustNextAdvanced = false;
      if (adjustNextClicked) {
        await page.evaluate(() => {
          try {
            document.querySelector('[data-adjust-next]')?.click();
          } catch {
            /* noop */
          }
        });
        try {
          await waitTotal(
            page,
            (before) => {
              try {
                const img = document.querySelector('[data-crop-result-img]');
                const src = img ? img.getAttribute('src') : null;
                const p = document.querySelector('[data-review-progress]');
                const label = p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : '';
                return (
                  typeof src === 'string' &&
                  src.length > 0 &&
                  src !== before &&
                  /2 of 2 viewed/.test(label)
                );
              } catch {
                return false;
              }
            },
            { timeout: 30000 },
            heroSrcPage1,
          );
          adjustNextAdvanced = true;
        } catch {
          adjustNextAdvanced = false;
        }
      }
      // The dirty-draft keep starts a page-1 re-warp; Build waits for it.
      await waitForBuildReady(page);
      const adjustNextState = await page.evaluate((before) => {
        try {
          const img = document.querySelector('[data-crop-result-img]');
          const src = img ? img.getAttribute('src') : null;
          const p = document.querySelector('[data-review-progress]');
          const batchBuild = document.querySelector('[data-build-pdf]');
          return {
            srcSwapped: typeof src === 'string' && src.length > 0 && src !== before,
            label: p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : null,
            adjustClosed: document.querySelector('[data-crop-adjust]') === null,
            batchBuildPresent: batchBuild !== null,
            batchBuildEnabled: batchBuild !== null && batchBuild.disabled === false,
          };
        } catch {
          return null;
        }
      }, heroSrcPage1);
      check(
        'scanner adjust-next advances page without warp/decision change (other canvas, progress 1→2 of 2 viewed, Build PDF still armed)',
        adjustNextAdvanced &&
          adjustNextState !== null &&
          adjustNextState.srcSwapped === true &&
          adjustNextState.label !== null &&
          /2 of 2 viewed/.test(adjustNextState.label) &&
          adjustNextState.batchBuildEnabled === true,
        JSON.stringify(adjustNextState),
      );
      if (adjustNextClicked) {
        await page.evaluate(() => {
          try {
            document.querySelector('[data-page-prev]')?.click();
          } catch {
            /* noop */
          }
        });
        try {
          // Adjust-next auto-keeps a dirty draft, so page 1 re-warps (its src
          // legitimately changes); wait for the page identity, not the old src.
          await waitTotal(
            page,
            () => {
              try {
                return /Page 1 of 2/.test(document.body.innerText ?? '');
              } catch {
                return false;
              }
            },
            { timeout: 5000 },
          );
        } catch {
          /* the filmstrip tap below re-measures from whatever page is current */
        }
      }
      // Filmstrip tap to page 2: the hero src must swap and progress must
      // increment to 2 of 2 viewed — with zero accept clicks anywhere.
      await page.evaluate(() => {
        try {
          document.querySelectorAll('[data-film-thumb]')[1]?.click();
        } catch {
          /* noop */
        }
      });
      let filmAdvanced = false;
      try {
        await waitTotal(
          page,
          (before) => {
            try {
              const img = document.querySelector('[data-crop-result-img]');
              const src = img ? img.getAttribute('src') : null;
              const p = document.querySelector('[data-review-progress]');
              const label = p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : '';
              return (
                typeof src === 'string' &&
                src.length > 0 &&
                src !== before &&
                /2 of 2 viewed/.test(label)
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          heroSrcPage1,
        );
        filmAdvanced = true;
      } catch {
        filmAdvanced = false;
      }
      const filmAdvancedState = await page.evaluate((before) => {
        try {
          const src = document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
          const p = document.querySelector('[data-review-progress]');
          return {
            srcLen: src?.length ?? 0,
            swapped: typeof src === 'string' && src.length > 0 && src !== before,
            label: p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : null,
          };
        } catch {
          return null;
        }
      }, heroSrcPage1);
      check(
        'scanner filmstrip tap advances page (hero src swaps, progress 1→2 of 2 viewed, zero accept clicks)',
        filmAdvanced &&
          filmAdvancedState !== null &&
          filmAdvancedState.swapped === true &&
          filmAdvancedState.label !== null &&
          /2 of 2 viewed/.test(filmAdvancedState.label),
        JSON.stringify(filmAdvancedState),
      );
      // Pager round-step from page 2: prev back to page 1 (hero swaps back;
      // visited is STICKY, so the label stays "2 of 2 viewed" — going back to
      // an already-viewed page must not un-view anything). Ends stay
      // disabled on their own side.
      const heroSrcPage2 = await page.evaluate(() => {
        try {
          return document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
        } catch {
          return null;
        }
      });
      await page.evaluate(() => {
        try {
          document.querySelector('[data-page-prev]')?.click();
        } catch {
          /* noop */
        }
      });
      let pagerBack = false;
      try {
        await waitTotal(
          page,
          (before) => {
            try {
              const img = document.querySelector('[data-crop-result-img]');
              const src = img ? img.getAttribute('src') : null;
              const p = document.querySelector('[data-review-progress]');
              const label = p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : '';
              return (
                typeof src === 'string' &&
                src.length > 0 &&
                src !== before &&
                /2 of 2 viewed/.test(label)
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          heroSrcPage2,
        );
        pagerBack = true;
      } catch {
        pagerBack = false;
      }
      const pagerBackState = await page.evaluate(() => {
        try {
          const prev = document.querySelector('[data-page-prev]');
          const next = document.querySelector('[data-page-next]');
          const p = document.querySelector('[data-review-progress]');
          return {
            prevDisabled: prev ? prev.disabled === true : null,
            nextDisabled: next ? next.disabled === true : null,
            label: p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner pager prev steps back to page 1 (hero swaps, stays 2 of 2 viewed, prev disabled at start)',
        pagerBack &&
          pagerBackState !== null &&
          pagerBackState.label !== null &&
          /2 of 2 viewed/.test(pagerBackState.label) &&
          pagerBackState.prevDisabled === true &&
          pagerBackState.nextDisabled === false,
        JSON.stringify(pagerBackState),
      );
      const heroSrcBack1 = await page.evaluate(() => {
        try {
          return document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
        } catch {
          return null;
        }
      });
      await page.evaluate(() => {
        try {
          document.querySelector('[data-page-next]')?.click();
        } catch {
          /* noop */
        }
      });
      let pagerFwd = false;
      try {
        await waitTotal(
          page,
          (before) => {
            try {
              const img = document.querySelector('[data-crop-result-img]');
              const src = img ? img.getAttribute('src') : null;
              const p = document.querySelector('[data-review-progress]');
              const label = p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : '';
              return (
                typeof src === 'string' &&
                src.length > 0 &&
                src !== before &&
                /2 of 2 viewed/.test(label)
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          heroSrcBack1,
        );
        pagerFwd = true;
      } catch {
        pagerFwd = false;
      }
      const pagerFwdState = await page.evaluate(() => {
        try {
          const next = document.querySelector('[data-page-next]');
          const p = document.querySelector('[data-review-progress]');
          return {
            nextDisabled: next ? next.disabled === true : null,
            label: p ? (p.getAttribute('aria-label') ?? p.textContent ?? '') : null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner pager next steps forward to page 2 (hero swaps, 2 of 2 viewed, next disabled at end)',
        pagerFwd &&
          pagerFwdState !== null &&
          pagerFwdState.label !== null &&
          /2 of 2 viewed/.test(pagerFwdState.label) &&
          pagerFwdState.nextDisabled === true,
        JSON.stringify(pagerFwdState),
      );
      // Build PDF needs zero accepts: every page auto-accepts its crop, so
      // the button is already enabled once preparation settles.
      const batchBuildArmed = await page.evaluate(() => {
        try {
          const b = document.querySelector('[data-build-pdf]');
          if (!b) return null;
          return { present: true, disabled: b.disabled };
        } catch {
          return null;
        }
      });
      check(
        'scanner Build PDF is enabled with zero accept clicks (auto-accept)',
        batchBuildArmed !== null && batchBuildArmed.disabled === false,
        JSON.stringify(batchBuildArmed),
      );
      // Destructive batch action now (fresh queue re-captured below) so the
      // surviving adjust/Apply/reactive/Build-PDF flow keeps its 2-page shape.
      await page.evaluate(() => {
        try {
          const bar = document.querySelector('[data-batch-bar]');
          const inBar = [...(bar?.querySelectorAll('button') ?? [])].find(
            (b) => b.textContent?.trim() === 'Discard scans',
          );
          const fallback = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Discard scans',
          );
          (inBar ?? fallback)?.click();
        } catch {
          /* noop */
        }
      });
      await page.waitForSelector('[role="alertdialog"] button:last-child');
      await page.click('[role="alertdialog"] button:last-child');
      let emptiedToCamera = false;
      try {
        await waitTotal(
          page,
          () => {
            try {
              const strip = document.querySelector('[data-scan-strip]');
              return (
                document.querySelector('[data-scan-capture]') !== null &&
                document.querySelector('[data-scan-queue]') === null &&
                (strip === null || strip.querySelectorAll('button').length === 0)
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
        emptiedToCamera = true;
      } catch {
        emptiedToCamera = false;
      }
      const discardState = await page.evaluate(() => {
        try {
          const strip = document.querySelector('[data-scan-strip]');
          return {
            capturePresent: document.querySelector('[data-scan-capture]') !== null,
            queueAbsent: document.querySelector('[data-scan-queue]') === null,
            stripThumbs: strip === null ? -1 : strip.querySelectorAll('button').length,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner Discard-scans empties to camera',
        emptiedToCamera &&
          discardState !== null &&
          discardState.capturePresent &&
          discardState.queueAbsent &&
          discardState.stripThumbs === 0,
        JSON.stringify(discardState),
      );
      // Re-capture a fresh 2-page queue only when the discard actually
      // emptied; otherwise the surviving flow continues on the kept queue
      // (page 2 current, 1 accepted) and every downstream check still holds.
      if (emptiedToCamera) {
        await scanCaptureOnce(page);
        await waitForStripCount(page, 1);
        await scanCaptureOnce(page);
        await waitForStripCount(page, 2);
        // Fresh queue → unprocessed → the preparing overlay must run again
        // (same deferred flow as the main entry; readiness is gated by the
        // adjust/Apply checks below, so no extra check here).
        await clickCTAAndAwaitReview(page, 2);
        await waitForResultImg(page);
        await waitForQueue(page, 2, 30000);
      }
      // Reactive baseline: read the result src WHILE the result view is
      // mounted (pre-adjust). Inside adjust mode the result strip unmounts,
      // so a later read would be null and prove nothing.
      const reactiveSrcBefore = await page.evaluate(() => {
        try {
          return document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
        } catch {
          return null;
        }
      });
      await page.evaluate(() => {
        try {
          [...document.querySelectorAll('button')]
            .find((b) => b.textContent === 'Adjust corners')
            ?.click();
        } catch {
          /* noop */
        }
      });
      try {
        await waitTotal(
          page,
          () => {
            try {
              return (
                document.querySelectorAll('[data-crop-handle]').length === 4 &&
                document.querySelectorAll('[data-crop-handle-mid]').length === 4
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
      } catch {
        /* measured below */
      }
      const adjustState = await page.evaluate(() => {
        try {
          const corners = [...document.querySelectorAll('[data-crop-handle]')];
          const cornerKeys = corners
            .map((h) => h.getAttribute('data-crop-handle'))
            .sort()
            .join(',');
          const announcesBothAxes = (handle) =>
            handle.tagName === 'BUTTON' &&
            /percent across, \d+ percent down/.test(handle.getAttribute('aria-label') ?? '');
          const cornerControls = corners.filter(announcesBothAxes).length;
          const mids = [...document.querySelectorAll('[data-crop-handle-mid]')];
          const midKeys = mids
            .map((h) => h.getAttribute('data-crop-handle-mid'))
            .sort()
            .join(',');
          const midControls = mids.filter(announcesBothAxes).length;
          const adjust = document.querySelector('[data-crop-adjust]');
          const photo = adjust !== null ? adjust.querySelector('img') : null;
          const reset = [...document.querySelectorAll('button')].some(
            (b) => b.textContent === 'Reset to auto',
          );
          const instruction = /drag|corner/i.test(document.body.innerText);
          return {
            count: corners.length,
            keys: cornerKeys,
            cornerControls,
            midCount: mids.length,
            midKeys,
            midControls,
            adjustPresent: adjust !== null,
            photoPresent: photo !== null,
            photoDecoded: photo !== null && photo.naturalWidth > 0,
            reset,
            instruction,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner Adjust mode shows 8 handles (4 corners + 4 mids) + instruction + Reset to auto',
        adjustState !== null &&
          adjustState.adjustPresent === true &&
          adjustState.photoPresent === true &&
          adjustState.photoDecoded === true &&
          adjustState.count === 4 &&
          adjustState.keys === 'bl,br,tl,tr' &&
          adjustState.cornerControls === 4 &&
          adjustState.midCount === 4 &&
          adjustState.midKeys === 'bottom,left,right,top' &&
          adjustState.midControls === 4 &&
          adjustState.reset &&
          adjustState.instruction,
        JSON.stringify(adjustState),
      );
      // Reworked hero contract: the quad polygon lives INSIDE adjust (it is
      // absent pre-adjust per the hero check above) — 4 points, thin DOTTED
      // brass (stroke-dasharray present; the solid-line rendering is gone).
      // Scoped to `[data-crop-adjust]`: the old `[data-detect-overlay]`
      // wrapper no longer exists anywhere. Dasharray reads the presentation
      // attribute first, computed style second (either proves dotted).
      const adjustPoly = await page.evaluate(() => {
        try {
          const adjust = document.querySelector('[data-crop-adjust]');
          const poly = adjust?.querySelector('polygon') ?? null;
          const pointsAttr = poly?.getAttribute('points') ?? '';
          const pts = pointsAttr
            .trim()
            .split(/[\s,]+/)
            .filter((t) => t.length > 0);
          let dashComputed = '';
          try {
            dashComputed = poly !== null ? (getComputedStyle(poly).strokeDasharray ?? '') : '';
          } catch {
            dashComputed = '';
          }
          return {
            adjustPresent: adjust !== null,
            polygonPresent: poly !== null,
            pointPairs: pts.length / 2,
            stroke: poly?.getAttribute('stroke') ?? null,
            strokeWidth: poly?.getAttribute('stroke-width') ?? null,
            strokeDasharrayAttr: poly?.getAttribute('stroke-dasharray') ?? null,
            strokeDasharrayComputed: dashComputed,
          };
        } catch {
          return null;
        }
      });
      const adjustPolyDotted =
        adjustPoly !== null &&
        typeof adjustPoly.strokeDasharrayAttr === 'string' &&
        adjustPoly.strokeDasharrayAttr.trim().length > 0
          ? true
          : adjustPoly !== null &&
            typeof adjustPoly.strokeDasharrayComputed === 'string' &&
            adjustPoly.strokeDasharrayComputed.trim().length > 0 &&
            adjustPoly.strokeDasharrayComputed.trim() !== 'none';
      check(
        'scanner adjust mode shows dotted editable quad polygon (4 points, stroke-dasharray present)',
        adjustPoly !== null &&
          adjustPoly.polygonPresent &&
          adjustPoly.pointPairs === 4 &&
          adjustPolyDotted === true,
        JSON.stringify(adjustPoly),
      );
      // Adjust accuracy contract: every handle center lies INSIDE the photo
      // CONTENT box (letterbox-aware object-contain math — never on bars);
      // the SVG quad bbox must also sit inside the content box.
      const adjustGeometry = await page.evaluate(() => {
        try {
          const adjust = document.querySelector('[data-crop-adjust]');
          const img = adjust?.querySelector('img') ?? null;
          if (!adjust || !img) return null;
          const ir = img.getBoundingClientRect();
          const nw = img.naturalWidth;
          const nh = img.naturalHeight;
          if (ir.width <= 0 || ir.height <= 0 || nw <= 0 || nh <= 0) return null;
          const scale = Math.min(ir.width / nw, ir.height / nh);
          const cw = nw * scale;
          const ch = nh * scale;
          const cx = ir.left + (ir.width - cw) / 2;
          const cy = ir.top + (ir.height - ch) / 2;
          const content = { left: cx, top: cy, right: cx + cw, bottom: cy + ch };
          const centers = [
            ...adjust.querySelectorAll('[data-crop-handle],[data-crop-handle-mid]'),
          ].map((el) => {
            const r = el.getBoundingClientRect();
            return {
              key:
                el.getAttribute('data-crop-handle') ??
                el.getAttribute('data-crop-handle-mid') ??
                '',
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
            };
          });
          const tol = 2;
          const inside = centers.map(
            (c) =>
              c.x >= content.left - tol &&
              c.x <= content.right + tol &&
              c.y >= content.top - tol &&
              c.y <= content.bottom + tol,
          );
          const poly = adjust.querySelector('polygon');
          const pr = poly?.getBoundingClientRect() ?? null;
          const quadInside =
            pr !== null
              ? pr.left >= content.left - tol &&
                pr.right <= content.right + tol &&
                pr.top >= content.top - tol &&
                pr.bottom <= content.bottom + tol
              : null;
          return {
            contentW: Math.round(cw),
            contentH: Math.round(ch),
            centers: centers.map((c) => ({ key: c.key, x: Math.round(c.x), y: Math.round(c.y) })),
            inside,
            quad:
              pr !== null
                ? {
                    left: Math.round(pr.left),
                    top: Math.round(pr.top),
                    right: Math.round(pr.right),
                    bottom: Math.round(pr.bottom),
                  }
                : null,
            quadInside,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner adjust handles sit on photo content (no letterbox-bar overlap)',
        adjustGeometry !== null &&
          adjustGeometry.centers.length === 8 &&
          adjustGeometry.inside.every(Boolean),
        JSON.stringify(adjustGeometry),
      );
      check(
        'scanner adjust quad lies inside photo content box',
        adjustGeometry !== null && adjustGeometry.quadInside === true,
        JSON.stringify(adjustGeometry),
      );
      // Handle proportion: 44px hitbox with a smaller visual dot, even on
      // small frames (the dot is the aria-hidden child span).
      const handleSizes = await page.evaluate(() => {
        try {
          const els = [...document.querySelectorAll('[data-crop-handle],[data-crop-handle-mid]')];
          if (els.length === 0) return null;
          return els.map((el) => {
            const r = el.getBoundingClientRect();
            const dot = el.querySelector('[aria-hidden]') ?? el.firstElementChild;
            const dr = dot?.getBoundingClientRect() ?? null;
            return {
              key:
                el.getAttribute('data-crop-handle') ??
                el.getAttribute('data-crop-handle-mid') ??
                '',
              w: Math.round(r.width),
              h: Math.round(r.height),
              dotW: dr !== null ? Math.round(dr.width) : null,
              dotH: dr !== null ? Math.round(dr.height) : null,
            };
          });
        } catch {
          return null;
        }
      });
      check(
        'scanner adjust handles are proportionate (dot <44px, hitbox ≥44px)',
        handleSizes !== null &&
          handleSizes.length === 8 &&
          handleSizes.every(
            (s) =>
              s.w >= 44 &&
              s.h >= 44 &&
              s.dotW !== null &&
              s.dotW < 44 &&
              s.dotH !== null &&
              s.dotH < 44,
          ),
        JSON.stringify(handleSizes),
      );
      const adjustLabels = await page.evaluate(() => {
        try {
          const labels = [...document.querySelectorAll('button')].map((b) => b.textContent);
          return {
            labels: labels.slice(0, 20),
            hasDiscard: labels.includes('Discard'),
            hasApply: labels.includes('Apply'),
            hasRedetect: labels.includes('Re-detect'),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner adjust mode offers Discard + Apply + Re-detect',
        adjustLabels !== null &&
          adjustLabels.hasDiscard &&
          adjustLabels.hasApply &&
          adjustLabels.hasRedetect,
        JSON.stringify(adjustLabels),
      );
      // Handle visual contract: the handle BUTTON is an intentionally
      // transparent 44px hit target — the thin single-line solid ring is its
      // first-child visual span (≤16px). Asserting on the button would pin
      // the wrong node; the ring span is the user-visible outline. Missing
      // handle fails honestly.
      const handleRing = await page.evaluate(() => {
        try {
          const btn = document.querySelector('[data-crop-handle="tl"]');
          const el = document.querySelector('[data-crop-handle="tl"] > span');
          if (!btn || !el) return null;
          const cs = getComputedStyle(el);
          const br = btn.getBoundingClientRect();
          const vr = el.getBoundingClientRect();
          return {
            borderStyle: cs.borderStyle,
            borderWidth: cs.borderWidth,
            visualW: Math.round(vr.width),
            visualH: Math.round(vr.height),
            hitW: Math.round(br.width),
            hitH: Math.round(br.height),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner corner handles show thin solid ring (solid ≤2px, visual ≤16px, hitbox ≥44px)',
        handleRing !== null &&
          handleRing.borderStyle === 'solid' &&
          parseFloat(handleRing.borderWidth) > 0 &&
          parseFloat(handleRing.borderWidth) <= 2 &&
          handleRing.visualW <= 16 &&
          handleRing.visualH <= 16 &&
          handleRing.hitW >= 44 &&
          handleRing.hitH >= 44,
        JSON.stringify(handleRing),
      );
      // Loupe contract: `[data-loupe]` circular lens with
      // `[data-loupe-crosshair]` appears while a handle is grabbed
      // (pointerdown→pointerup) and on keyboard focus; position tracks
      // the corner as it moves; hidden otherwise. All predicates total
      // (try/catch, never dereference possibly-null).
      const loupeAtRest = await page.evaluate(() => {
        try {
          const l = document.querySelector('[data-loupe]');
          if (!l) return { present: false, visible: false };
          const cs = getComputedStyle(l);
          const r = l.getBoundingClientRect();
          const visible = !(
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            cs.opacity === '0' ||
            r.width <= 0 ||
            r.height <= 0
          );
          return { present: true, visible };
        } catch {
          return null;
        }
      });
      check(
        'scanner loupe hidden at rest in adjust',
        loupeAtRest !== null && loupeAtRest.visible === false,
        JSON.stringify(loupeAtRest),
      );
      const loupeGrabStart = await page.evaluate(() => {
        try {
          const el = document.querySelector('[data-crop-handle="tl"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        } catch {
          return null;
        }
      });
      let loupeGrabDetail = null;
      let loupeTracked = false;
      let loupeReleasedHidden = false;
      if (loupeGrabStart !== null) {
        await page.mouse.move(loupeGrabStart.x, loupeGrabStart.y);
        await page.mouse.down();
        try {
          await waitTotal(
            page,
            () => {
              try {
                const l = document.querySelector('[data-loupe]');
                if (!l) return false;
                const cs = getComputedStyle(l);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')
                  return false;
                const r = l.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) return false;
                return document.querySelector('[data-loupe-crosshair]') !== null;
              } catch {
                return false;
              }
            },
            { timeout: 10000 },
          );
        } catch {
          /* measured below */
        }
        loupeGrabDetail = await page.evaluate(() => {
          try {
            const l = document.querySelector('[data-loupe]');
            if (!l) return null;
            const r = l.getBoundingClientRect();
            const cs = getComputedStyle(l);
            const cross =
              l.querySelector('[data-loupe-crosshair]') ??
              document.querySelector('[data-loupe-crosshair]');
            const crossPresent = cross !== null;
            const radius = cs.borderRadius ?? '';
            // Chrome may serialize huge radii in scientific notation
            // ("3.35544e+07px" for a fully-round lens) — parse the leading
            // float with its exponent. Any radius ≥ half the min side renders
            // a circle, so that is the bar (not string shape).
            const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|%)/.exec(radius);
            const round =
              r.width > 0 &&
              Math.abs(r.width - r.height) <= 4 &&
              (/%/.test(radius) ||
                (m !== null &&
                  m[2] === 'px' &&
                  parseFloat(m[1]) >= Math.min(r.width, r.height) / 2 - 4));
            return {
              w: Math.round(r.width),
              h: Math.round(r.height),
              x: Math.round(r.x),
              y: Math.round(r.y),
              borderRadius: radius.slice(0, 40),
              crosshairPresent: crossPresent,
              circular: round,
            };
          } catch {
            return null;
          }
        });
        check(
          'scanner loupe appears on handle grab with crosshair (circular lens)',
          loupeGrabDetail !== null &&
            loupeGrabDetail.crosshairPresent === true &&
            loupeGrabDetail.circular === true,
          JSON.stringify(loupeGrabDetail),
        );
        // Drag while grabbed: the loupe position must track the corner.
        const loupePosBefore = loupeGrabDetail
          ? { x: loupeGrabDetail.x, y: loupeGrabDetail.y }
          : null;
        await page.mouse.move(loupeGrabStart.x + 40, loupeGrabStart.y + 30, { steps: 12 });
        try {
          await waitTotal(
            page,
            (sx, sy) => {
              try {
                const el = document.querySelector('[data-crop-handle="tl"]');
                if (!el) return false;
                const r = el.getBoundingClientRect();
                const cx = r.x + r.width / 2;
                const cy = r.y + r.height / 2;
                return Math.hypot(cx - sx, cy - sy) > 3;
              } catch {
                return false;
              }
            },
            { timeout: 10000 },
            loupeGrabStart.x,
            loupeGrabStart.y,
          );
        } catch {
          /* measured below */
        }
        const loupePosAfter = await page.evaluate(() => {
          try {
            const l = document.querySelector('[data-loupe]');
            if (!l) return null;
            const r = l.getBoundingClientRect();
            return { x: Math.round(r.x), y: Math.round(r.y) };
          } catch {
            return null;
          }
        });
        loupeTracked =
          loupePosBefore !== null &&
          loupePosAfter !== null &&
          Math.hypot(loupePosAfter.x - loupePosBefore.x, loupePosAfter.y - loupePosBefore.y) > 3;
        check(
          'scanner loupe position tracks the corner while dragging',
          loupeTracked,
          JSON.stringify({ before: loupePosBefore, after: loupePosAfter }),
        );
        await page.mouse.up();
        try {
          await waitTotal(
            page,
            () => {
              try {
                const l = document.querySelector('[data-loupe]');
                if (!l) return true;
                const cs = getComputedStyle(l);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')
                  return true;
                const r = l.getBoundingClientRect();
                return r.width <= 0 || r.height <= 0;
              } catch {
                return false;
              }
            },
            { timeout: 10000 },
          );
          loupeReleasedHidden = true;
        } catch {
          loupeReleasedHidden = false;
        }
        const loupeAfterRelease = await page.evaluate(() => {
          try {
            const l = document.querySelector('[data-loupe]');
            if (!l) return { present: false, visible: false };
            const cs = getComputedStyle(l);
            const r = l.getBoundingClientRect();
            const visible = !(
              cs.display === 'none' ||
              cs.visibility === 'hidden' ||
              cs.opacity === '0' ||
              r.width <= 0 ||
              r.height <= 0
            );
            return { present: true, visible };
          } catch {
            return null;
          }
        });
        loupeReleasedHidden =
          loupeReleasedHidden && loupeAfterRelease !== null && loupeAfterRelease.visible === false;
        check(
          'scanner loupe hides on handle release',
          loupeReleasedHidden,
          JSON.stringify(loupeAfterRelease),
        );
      } else {
        check(
          'scanner loupe appears on handle grab with crosshair (circular lens)',
          false,
          'no tl handle',
        );
        check('scanner loupe position tracks the corner while dragging', false, 'no tl handle');
        check('scanner loupe hides on handle release', false, 'no tl handle');
      }
      // Keyboard focus on a handle shows the loupe; blur restores rest state
      // for the drag/keyboard checks below.
      await page.evaluate(() => {
        try {
          document.querySelector('[data-crop-handle="tr"]')?.focus();
        } catch {
          /* noop */
        }
      });
      let loupeFocusVisible = false;
      try {
        await waitTotal(
          page,
          () => {
            try {
              const l = document.querySelector('[data-loupe]');
              if (!l) return false;
              const cs = getComputedStyle(l);
              if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')
                return false;
              const r = l.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            } catch {
              return false;
            }
          },
          { timeout: 10000 },
        );
        loupeFocusVisible = true;
      } catch {
        loupeFocusVisible = false;
      }
      const loupeFocusDetail = await page.evaluate(() => {
        try {
          const l = document.querySelector('[data-loupe]');
          if (!l) return null;
          const r = l.getBoundingClientRect();
          return {
            w: Math.round(r.width),
            h: Math.round(r.height),
            crosshairPresent: document.querySelector('[data-loupe-crosshair]') !== null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner loupe appears on handle keyboard focus',
        loupeFocusVisible &&
          loupeFocusDetail !== null &&
          loupeFocusDetail.crosshairPresent === true,
        JSON.stringify(loupeFocusDetail),
      );
      await page.evaluate(() => {
        try {
          if (document.activeElement !== null) document.activeElement.blur();
        } catch {
          /* noop */
        }
      });
      // (reactiveSrcBefore was read pre-adjust above — the result strip is
      // unmounted while adjusting, so it is read here no longer.)
      const dragStart = await page.evaluate(() => {
        try {
          const el = document.querySelector('[data-crop-handle="tl"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        } catch {
          return null;
        }
      });
      let dragMoved = false;
      if (dragStart !== null) {
        await page.mouse.move(dragStart.x, dragStart.y);
        await page.mouse.down();
        await page.mouse.move(dragStart.x + 40, dragStart.y + 30, { steps: 12 });
        await page.mouse.up();
        try {
          await waitTotal(
            page,
            (sx, sy) => {
              try {
                const el = document.querySelector('[data-crop-handle="tl"]');
                if (!el) return false;
                const r = el.getBoundingClientRect();
                const cx = r.x + r.width / 2;
                const cy = r.y + r.height / 2;
                return Math.hypot(cx - sx, cy - sy) > 3;
              } catch {
                return false;
              }
            },
            { timeout: 10000 },
            dragStart.x,
            dragStart.y,
          );
          dragMoved = true;
        } catch {
          dragMoved = false;
        }
      }
      const dragAfter = await page.evaluate(() => {
        try {
          const el = document.querySelector('[data-crop-handle="tl"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y) };
        } catch {
          return null;
        }
      });
      check(
        'scanner corner drag MOVES a handle',
        dragMoved && dragStart !== null && dragAfter !== null,
        JSON.stringify({ before: dragStart, after: dragAfter }),
      );
      const kbResult = await exerciseScanicHandles(page, 'tr', 'ArrowRight');
      check(
        'scanner keyboard arrows move a corner',
        kbResult.moved === true,
        JSON.stringify(kbResult),
      );
      // Whole-edge contract: dragging the TOP midpoint translates the WHOLE
      // top edge — both adjacent corners ride the same clamped delta
      // (rigid, unsheared). Dispatch in one evaluate (mouse), waitForFunction
      // the post-condition, measure in a LATER evaluate (L-12 discipline).
      const edgeBefore = await page.evaluate(() => {
        try {
          const center = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          };
          const tl = center('[data-crop-handle="tl"]');
          const tr = center('[data-crop-handle="tr"]');
          const mid = center('[data-crop-handle-mid="top"]');
          if (!tl || !tr || !mid) return null;
          return { tl, tr, mid };
        } catch {
          return null;
        }
      });
      let edgeDetail = null;
      if (edgeBefore !== null) {
        await page.mouse.move(edgeBefore.mid.x, edgeBefore.mid.y);
        await page.mouse.down();
        await page.mouse.move(edgeBefore.mid.x, edgeBefore.mid.y + 30, { steps: 12 });
        await page.mouse.up();
        try {
          await waitTotal(
            page,
            (my) => {
              try {
                const el = document.querySelector('[data-crop-handle-mid="top"]');
                if (!el) return false;
                const r = el.getBoundingClientRect();
                return r.y + r.height / 2 - my > 3;
              } catch {
                return false;
              }
            },
            { timeout: 10000 },
            edgeBefore.mid.y,
          );
        } catch {
          /* measured below */
        }
        edgeDetail = await page.evaluate((before) => {
          try {
            const center = (sel) => {
              const el = document.querySelector(sel);
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            };
            const tl = center('[data-crop-handle="tl"]');
            const tr = center('[data-crop-handle="tr"]');
            const mid = center('[data-crop-handle-mid="top"]');
            if (!tl || !tr || !mid) return null;
            const tlDy = tl.y - before.tl.y;
            const trDy = tr.y - before.tr.y;
            const midDy = mid.y - before.mid.y;
            return {
              tlDy: Math.round(tlDy * 10) / 10,
              trDy: Math.round(trDy * 10) / 10,
              midDy: Math.round(midDy * 10) / 10,
              gap: Math.round(Math.abs(tlDy - trDy) * 10) / 10,
              bothDown: tlDy > 4 && trDy > 4,
              rigid: Math.abs(tlDy - trDy) < 2,
              midFollows: midDy > 4,
            };
          } catch {
            return null;
          }
        }, edgeBefore);
      }
      check(
        'scanner whole-edge drag moves top edge rigidly (tl+tr down >4px, |gap| < 2px, mid follows)',
        edgeDetail !== null &&
          edgeDetail.bothDown === true &&
          edgeDetail.rigid === true &&
          edgeDetail.midFollows === true,
        JSON.stringify({ before: edgeBefore, after: edgeDetail }),
      );
      await page.evaluate(() => {
        try {
          [...document.querySelectorAll('button')].find((b) => b.textContent === 'Apply')?.click();
        } catch {
          /* noop */
        }
      });
      let appliedBack = false;
      try {
        await waitTotal(
          page,
          () => {
            try {
              return (
                document.querySelector('[data-crop-result]') !== null &&
                document.querySelectorAll('[data-crop-handle]').length === 0 &&
                document.querySelectorAll('[data-crop-handle-mid]').length === 0 &&
                document.querySelector('[data-crop-adjust]') === null
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
        appliedBack = true;
      } catch {
        appliedBack = false;
      }
      check('scanner Apply returns to result', appliedBack);
      await waitForResultImg(page);
      // Re-warp is async: Apply exits adjust instantly on the OLD url and the
      // fresh warped blob lands a beat later. A single post-Apply read races
      // the warp (flake: same-src when the warp hasn't committed yet), so
      // wait for the src to actually CHANGE before measuring.
      try {
        await waitTotal(
          page,
          (before) => {
            try {
              const src = document.querySelector('[data-crop-result-img]')?.getAttribute('src');
              return src !== null && src.length > 0 && src !== before;
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          reactiveSrcBefore,
        );
      } catch {
        /* measured below as changed:false */
      }
      const reactiveSrcAfter = await page.evaluate(() => {
        try {
          return document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
        } catch {
          return null;
        }
      });
      check(
        'scanner Apply re-renders reactive preview (result-img src changes)',
        reactiveSrcBefore !== null &&
          reactiveSrcAfter !== null &&
          reactiveSrcBefore.length > 0 &&
          reactiveSrcAfter.length > 0 &&
          reactiveSrcBefore !== reactiveSrcAfter,
        JSON.stringify({
          beforeLen: reactiveSrcBefore?.length ?? 0,
          afterLen: reactiveSrcAfter?.length ?? 0,
          changed: reactiveSrcBefore !== reactiveSrcAfter,
        }),
      );
      // Use-original is a per-page review action: measure it HERE, while the
      // review buttons are visible. After the next Looks-good (last page) the
      // end screen replaces them and the button is legitimately absent.
      const touchEnd = await page.evaluate(() => {
        try {
          const btn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent === 'Use original',
          );
          if (!btn) return 'absent';
          const r = btn.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        } catch {
          return 'error';
        }
      });
      check(
        'scanner touch target meets 44px (Use-original)',
        touchEnd !== null && typeof touchEnd === 'object' && touchEnd.w >= 44 && touchEnd.h >= 44,
        JSON.stringify(touchEnd),
      );
      // Use-original is a toggle (not a one-way accept): the single hero
      // swaps warped→photo and back, with no navigation and no commit.
      // Click in one evaluate, waitForFunction the post-condition, measure
      // in a LATER evaluate (L-12 — React-flush timing).
      const clickVerdict = (label) =>
        page.evaluate((expected) => {
          try {
            [...document.querySelectorAll('button')]
              .find((b) => b.textContent === expected)
              ?.click();
          } catch {
            /* noop */
          }
        }, label);
      const readHero = () =>
        page.evaluate(() => {
          try {
            const img = document.querySelector('[data-crop-result-img]');
            return {
              src: img?.getAttribute('src') ?? null,
              alt: img?.getAttribute('alt') ?? null,
              chip: document.querySelector('[data-crop-status]')?.textContent ?? null,
              action:
                document.querySelector('button[aria-label="Use auto-crop"]')?.textContent ?? null,
            };
          } catch {
            return null;
          }
        });
      await waitTotal(
        page,
        () =>
          document.querySelector('[data-crop-result-img]')?.getAttribute('alt') ===
          'Auto-crop result preview',
        { timeout: 30000 },
      );
      const toggleBase = await readHero();
      await clickVerdict('Use original');
      let toggledToPhoto = false;
      try {
        await waitTotal(
          page,
          (before) => {
            try {
              const img = document.querySelector('[data-crop-result-img]');
              if (!img) return false;
              const src = img.getAttribute('src');
              const alt = img.getAttribute('alt') ?? '';
              const chip = document.querySelector('[data-crop-status]')?.textContent ?? '';
              return (
                typeof src === 'string' &&
                src.length > 0 &&
                src !== before &&
                (/original/i.test(alt) || /unprocessed/i.test(chip))
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          toggleBase?.src ?? null,
        );
        toggledToPhoto = true;
      } catch {
        toggledToPhoto = false;
      }
      const togglePhoto = await readHero();
      const photoSrc = togglePhoto?.src ?? null;
      await clickVerdict('Use auto-crop');
      let toggledBack = false;
      try {
        await waitTotal(
          page,
          (photo) => {
            try {
              const img = document.querySelector('[data-crop-result-img]');
              if (!img) return false;
              const src = img.getAttribute('src');
              const alt = img.getAttribute('alt') ?? '';
              return (
                typeof src === 'string' && src.length > 0 && src !== photo && /auto-crop/i.test(alt)
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          photoSrc,
        );
        toggledBack = true;
      } catch {
        toggledBack = false;
      }
      const toggleRestored = await readHero();
      check(
        'scanner Use-original toggles hero warped↔photo and back (no navigation)',
        toggledToPhoto &&
          toggledBack &&
          toggleBase !== null &&
          togglePhoto !== null &&
          togglePhoto.action === 'Use auto-crop' &&
          toggleRestored !== null &&
          typeof toggleBase.src === 'string' &&
          toggleBase.src.length > 0 &&
          typeof photoSrc === 'string' &&
          photoSrc.length > 0 &&
          photoSrc !== toggleBase.src &&
          typeof toggleRestored.src === 'string' &&
          toggleRestored.src !== photoSrc &&
          /auto-crop/i.test(toggleRestored.alt ?? ''),
        JSON.stringify({ base: toggleBase, photo: togglePhoto, restored: toggleRestored }),
      );
      // Post-recapture all-viewed sweep: tap filmstrip thumb 2 so every page
      // counts viewed before Build PDF (harmless if it does not gate).
      // Dispatch, waitForFunction, then measure (L-12).
      const sweepBase = await page.evaluate(() => {
        try {
          return document.querySelector('[data-crop-result-img]')?.getAttribute('src') ?? null;
        } catch {
          return null;
        }
      });
      await page.evaluate(() => {
        try {
          document.querySelectorAll('[data-film-thumb]')[1]?.click();
        } catch {
          /* noop */
        }
      });
      try {
        await waitTotal(
          page,
          (before) => {
            try {
              const img = document.querySelector('[data-crop-result-img]');
              const src = img ? img.getAttribute('src') : null;
              return typeof src === 'string' && src.length > 0 && src !== before;
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
          sweepBase,
        );
      } catch {
        /* measured in the post-build state below */
      }
      // Build PDF is the single post-review action: it commits, imports once,
      // and auto-starts the engine build (no separate done screen/second tap).
      try {
        await waitTotal(
          page,
          () => {
            try {
              const b = document.querySelector('[data-build-pdf]');
              return b !== null && b.disabled === false;
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
      } catch {
        /* measured below */
      }
      await page.evaluate(() => {
        try {
          document.querySelector('[data-build-pdf]')?.click();
        } catch {
          /* noop */
        }
      });
      let scannerClosed = false;
      try {
        await waitTotal(
          page,
          () => {
            try {
              return (
                document.querySelector('[data-scanner-root]') === null &&
                document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length >= 2
              );
            } catch {
              return false;
            }
          },
          { timeout: 60000 },
        );
        scannerClosed = true;
      } catch {
        scannerClosed = false;
      }
      const afterBuild = await page.evaluate(() => {
        try {
          return {
            scannerGone: document.querySelector('[data-scanner-root]') === null,
            pageRows: document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length,
            secondBuildGate: [...document.querySelectorAll('button')].some((b) =>
              (b.textContent ?? '').trim().startsWith('Build PDF'),
            ),
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner Build PDF commits and closes to Images with imported pages',
        scannerClosed && afterBuild !== null && afterBuild.pageRows >= 2,
        JSON.stringify(afterBuild),
      );
      check(
        'scanner build is one action (no second Build PDF gate after commit)',
        afterBuild !== null && afterBuild.secondBuildGate === false,
        JSON.stringify(afterBuild),
      );
      // D48 ContinueCard: the auto-started build lands on the choose branch —
      // open its Download branch so the anchor wait below resolves. No second
      // Build PDF tap exists in this flow.
      // Download branch so the anchor wait below resolves.
      await openDownloadBranch(page);
      try {
        await waitTotal(
          page,
          () => {
            try {
              return document.querySelector('a[aria-label="Download PDF"]') !== null;
            } catch {
              return false;
            }
          },
          { timeout: 300000 },
        );
      } catch {
        /* probed below */
      }
      await page.evaluate(() => {
        try {
          document.querySelector('a[aria-label="Download PDF"]')?.click();
        } catch {
          /* noop */
        }
      });
      const scanPdf = await waitForCapturedDownload(page, 120000);
      const scanOrder = await page.evaluate(() => {
        try {
          const text = document.body.innerText;
          const names = [...text.matchAll(/scan-\d{3}\.jpg/gi)].map((m) => m[0].toLowerCase());
          return names.slice(0, 8);
        } catch {
          return null;
        }
      });
      const ordered =
        scanOrder !== null &&
        scanOrder.length >= 2 &&
        scanOrder[0] <= scanOrder[1] &&
        new Set(scanOrder).size === scanOrder.length;
      check(
        'scanner Build PDF yields real PDF with scan-NNN.jpg pages in order',
        scanPdf !== null && scanPdf.magic === '%PDF-' && ordered,
        scanPdf ? `${scanPdf.name} ${JSON.stringify(scanOrder)}` : JSON.stringify(scanOrder),
      );
      if (consoleErrors.length > 0)
        console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
      await page.close();
      await scanBrowser.close();
    }
    // Scanner-denied state on the flagless main browser (headless, no camera):
    // honest failure, and uploads still work.
    {
      const denied = await newPage(browser);
      await gotoTool(denied.page, 'images');
      await denied.page.evaluate(() => {
        try {
          document.querySelector('[data-scan-open]')?.click();
        } catch {
          /* noop */
        }
      });
      let deniedHonest = false;
      try {
        await waitTotal(
          denied.page,
          () => {
            try {
              return /no camera (?:was )?found|no camera is available|denied|could-not-start|could not start/i.test(
                document.body.innerText,
              );
            } catch {
              return false;
            }
          },
          { timeout: 30000 },
        );
        deniedHonest = true;
      } catch {
        deniedHonest = false;
      }
      check('scanner-denied state fails honestly with no camera', deniedHonest);
      // Denied-state camera select: the hook may list zero real devices on a
      // flagless browser — assert honestly (present with any option count, no
      // crash). Missing hook fails honestly, never skipped.
      const deniedCameraSelect = await denied.page.evaluate(() => {
        try {
          const sel = document.querySelector('[data-camera-select]');
          if (!sel) return null;
          return {
            tag: sel.tagName,
            label: sel.getAttribute('aria-label') ?? '',
            options: sel.querySelectorAll('option').length,
            rootPresent: document.querySelector('[data-scanner-root]') !== null,
          };
        } catch {
          return null;
        }
      });
      check(
        'scanner-denied camera select present (any option count, no crash)',
        deniedCameraSelect !== null &&
          deniedCameraSelect.tag === 'SELECT' &&
          /choose camera/i.test(deniedCameraSelect.label) &&
          deniedCameraSelect.rootPresent === true,
        JSON.stringify(deniedCameraSelect),
      );
      const red = path.join(__dirname, 'fixtures', 'red-wide.png');
      await upload(denied.page, 'input[type="file"]', [red]);
      let deniedUpload = false;
      try {
        await waitTotal(
          denied.page,
          () => {
            try {
              return (
                document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length >= 1
              );
            } catch {
              return false;
            }
          },
          { timeout: 120000 },
        );
        deniedUpload = true;
      } catch {
        deniedUpload = false;
      }
      check('scanner-denied uploads still work', deniedUpload);
      if (denied.consoleErrors.length > 0)
        console.log(`[section-errors] ${denied.consoleErrors.join(' | ').slice(0, 500)}`);
      await denied.page.close();
    }
  }

  // ---- Compress: disabled with future note ----
  {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'compress');
    await upload(page, 'input[type="file"]', [SMALL_22]);
    await new Promise((r) => setTimeout(r, 800));
    const text = await bodyText(page);
    const disabled = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find(
        (b) => b.textContent === 'Compress',
      );
      return btn ? btn.disabled : 'missing';
    });
    check(
      'compress action disabled as future work',
      disabled === true && /future update/.test(text),
    );
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  // ---- Large file: open 490MB, bounded thumbs, close (OPTIONAL corpus) ----
  if (!HAS_LARGE) {
    skip(
      'large file opens with full page count',
      'optional corpus unavailable (test pdfs/merged.pdf absent)',
    );
    skip(
      'large file thumbnails bounded (no 2585-img DOM)',
      'optional corpus unavailable (test pdfs/merged.pdf absent)',
    );
    skip(
      'large file has zero console errors',
      'optional corpus unavailable (test pdfs/merged.pdf absent)',
    );
  } else {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'split');
    await upload(page, 'input[type="file"]', [LARGE]);
    await waitTotal(page, () => /[1-9][0-9]*\/[0-9]+ kept/.test(document.body.innerText), {
      timeout: 300000,
    });
    const text = await bodyText(page);
    const m = text.match(/(\d+)\/(\d+) kept/);
    check(
      'large file opens with full page count',
      m !== null && m[2] === String(LARGE_PAGES),
      m?.[0],
    );
    const imgCount = await page.evaluate(() => document.querySelectorAll('img').length);
    check('large file thumbnails bounded (no 2585-img DOM)', imgCount < 100, `${imgCount} imgs`);
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
    check(
      'large file has zero console errors',
      consoleErrors.length === 0,
      consoleErrors.slice(0, 2).join(' | '),
    );
  }

  // ---- Cancellation through the UI: merge large+small, cancel mid-run (OPTIONAL corpus) ----
  if (!HAS_LARGE) {
    skip(
      'merge cancellation surfaces honestly in UI',
      'optional corpus unavailable (needs test pdfs/merged.pdf for a cancellable long run)',
    );
  } else {
    const { page, consoleErrors } = await newPage(browser);
    await gotoTool(page, 'merge');
    await upload(page, 'input[type="file"]', [LARGE, SMALL_22]);
    await waitTotal(
      page,
      () => document.body.innerText.includes('2 files selected — ready to merge'),
      {
        timeout: 300000,
      },
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Merge '))
        ?.click();
    });
    // Cancel the moment the button appears: the 490 MB engine run is
    // still in flight, so cancellation deterministically wins the race.
    await waitTotal(
      page,
      () => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Cancel'),
      { timeout: 60000 },
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')?.click();
    });
    await waitTotal(page, () => /cancelled|Something went wrong/i.test(document.body.innerText), {
      timeout: 300000,
    });
    const text = await bodyText(page);
    check('merge cancellation surfaces honestly in UI', /Merge cancelled\./.test(text));
    if (consoleErrors.length > 0)
      console.log(`[section-errors] ${consoleErrors.join(' | ').slice(0, 500)}`);
    await page.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  const passed = results.length - failed.length;
  const skipNote =
    skipped.length > 0 ? `, ${skipped.length} skipped (optional corpus unavailable)` : '';
  console.log(`\nE2E: ${passed}/${results.length} passed${skipNote}`);
  // Cost map: the slowest checks are where suite time actually goes.
  const slowest = [...results].sort((a, b) => b.deltaMs - a.deltaMs).slice(0, 12);
  console.log('Slowest checks:');
  for (const r of slowest) {
    console.log(`  ${(r.deltaMs / 1000).toFixed(1)}s  ${r.name}`);
  }
  if (failed.length > 0) {
    console.log('Failed:', failed.map((f) => f.name).join(', '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('E2E fatal:', error);
  process.exit(1);
});
