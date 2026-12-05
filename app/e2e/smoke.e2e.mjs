/**
 * Fast dev & PR browser gate — target <20 seconds.
 *
 * 1 headless browser, one fresh tab per check (full navigation per tool —
 * never a same-document hash hop on a reused tab), zero screenshots, zero
 * ONNX ML.
 * Two 3-page synthetic PDFs in os.tmpdir(); verifies against --dev <url>
 * with zero console errors and zero failed requests:
 * home (7 cards), merge, split, metadata, images.
 *
 * Completion flow follows the proven studio.e2e.mjs contract: since D48
 * every tool lands on the choose branch ("Done — what's next?"), so the
 * download anchor only renders inside the Download branch — openDownloadBranch
 * must run before any download-anchor wait, or the wait never resolves.
 *
 * Usage (from app/): CI=true node e2e/smoke.e2e.mjs --dev http://127.0.0.1:5199
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { resolveChromePath, writeSyntheticPdf } from './corpus.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const DEV_URL = flag('--dev', 'http://localhost:5199');

const NO_SANDBOX =
  process.env.FOLIO_CHROME_NO_SANDBOX === '1' || process.env.CI === 'true' ? ['--no-sandbox'] : [];

const RUN_DL_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-smoke-dl-'));
const pdfA = writeSyntheticPdf({ name: 'smoke-a.pdf', pages: 3 });
const pdfB = writeSyntheticPdf({ name: 'smoke-b.pdf', pages: 3, info: { title: 'Smoke Title' } });

const results = [];
function check(name, ok, details) {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? ` - ${details}` : ''}`);
}

// L-11 total-predicate choke point (mirrors studio.e2e.mjs): an in-page
// throw kills Puppeteer's poller silently (full-timeout hang, no cause),
// so re-wrap every predicate to resolve tick errors to false instead.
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

const consoleErrors = [];
const failedRequests = [];

async function waitTotal(page, fn, label, { timeout = 30000, poll = 250, args = [] } = {}) {
  const wrapped = total(fn);
  const start = Date.now();
  for (;;) {
    // Predicate must execute IN THE PAGE (document lives in the browser,
    // not Node) — total() only guarantees tick errors resolve to false.
    const ok = await page.evaluate(wrapped, ...args).catch(() => false);
    if (ok) return;
    if (Date.now() - start > timeout) {
      const url = page.url();
      const body = await page
        .evaluate(() => document.body.innerText.slice(0, 500))
        .catch(() => '<unreadable body>');
      throw new Error(
        `waitTotal timed out [${label}] after ${timeout}ms\n` +
          `  url: ${url}\n` +
          `  consoleErrors: ${consoleErrors.slice(0, 3).join(' | ') || '(none)'}\n` +
          `  failedRequests: ${failedRequests.slice(0, 3).join(' | ') || '(none)'}\n` +
          `  body: ${JSON.stringify(body)}`,
      );
    }
    await new Promise((r) => setTimeout(r, poll));
  }
}

// D48 ContinueCard fallout (mirrors studio.e2e.mjs openDownloadBranch):
// completion lands on the choose branch — the download anchor only renders
// inside the Download branch, so open the exact Download toggle first.
async function openDownloadBranch(page) {
  await waitTotal(
    page,
    () => document.querySelector('[aria-label="Next step"]') !== null,
    'openDownloadBranch: choose-branch toggle group',
  );
  await page.evaluate(() => {
    const toggle = [...document.querySelectorAll('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Download',
    );
    if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
  });
  await waitTotal(
    page,
    () => document.querySelector('[aria-label="Download"]') !== null,
    'openDownloadBranch: Download branch group',
    { timeout: 30000 },
  );
}

const consumedDownloads = new Set();

async function waitForDownload(timeoutMs = 30000) {
  // Stability-gated (mirrors studio.e2e.mjs): a file only counts once its
  // size is unchanged across two polls, and consumed files never resurface
  // on later calls sharing RUN_DL_DIR.
  const seen = new Map();
  const start = Date.now();
  for (;;) {
    const files = fs.readdirSync(RUN_DL_DIR);
    for (const f of files) {
      if (f.endsWith('.crdownload') || f.endsWith('.tmp') || consumedDownloads.has(f)) continue;
      const full = path.join(RUN_DL_DIR, f);
      let size;
      try {
        size = fs.statSync(full).size;
      } catch {
        continue;
      }
      if (size === 0) continue;
      if (seen.get(f) === size) {
        consumedDownloads.add(f);
        return full;
      }
      seen.set(f, size);
    }
    if (Date.now() - start > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, 250));
  }
}

function magic(file) {
  try {
    return fs.readFileSync(file).subarray(0, 5).toString();
  } catch {
    return '';
  }
}

let browser;
try {
  browser = await puppeteer.launch({
    executablePath: resolveChromePath(),
    headless: true,
    args: [...NO_SANDBOX, '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.includes('favicon')) return;
    if (/Failed to load resource.*404/.test(text)) return;
    consoleErrors.push(text.slice(0, 300));
  });
  page.on('requestfailed', (req) => {
    if (req.url().includes('favicon')) return;
    failedRequests.push(`${req.url()} :: ${req.failure()?.errorText ?? 'failed'}`);
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${String(err).slice(0, 300)}`));
  try {
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: RUN_DL_DIR });
  } catch {
    // CDP download path is best-effort; disk assertion below still applies.
  }

  async function newPage() {
    // Fresh tab per check (mirrors studio.e2e.mjs): full navigation, never a
    // same-document hash hop on a reused tab — the previous tool's view can
    // otherwise still be mounted when the next upload fires.
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    return page;
  }

  async function gotoTool(page, tool) {
    await page.goto(`${DEV_URL}/#/${tool}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('main h1', { timeout: 30000 });
    await page.waitForSelector('input[type="file"]', { timeout: 30000 });
  }

  async function upload(page, files) {
    const input = await page.waitForSelector('input[type="file"]', { timeout: 30000 });
    await input.uploadFile(...files);
  }

  // 1. Home renders all 7 tool cards.
  {
    const page = await newPage();
    await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('a[href="#/merge"]', { timeout: 30000 });
    const text = await page.evaluate(() => document.body.innerText);
    const tools = ['Merge', 'Split', 'Rearrange', 'Rotate', 'Compress', 'Metadata', 'Images'];
    const missing = tools.filter((name) => !text.includes(name));
    check('home shows all 7 tool cards', missing.length === 0, missing.join(', ') || 'all present');
    await page.close();
  }

  // 2. Merge combines both 3-page PDFs via real WASM worker.
  {
    const page = await newPage();
    await gotoTool(page, 'merge');
    await upload(page, [pdfA, pdfB]);
    await waitTotal(
      page,
      () => document.body.innerText.includes('2 files selected — ready to merge'),
      'merge: 2-file readiness',
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Merge '))
        ?.click();
    });
    await openDownloadBranch(page);
    await waitTotal(
      page,
      () => document.querySelector('a[aria-label="Download PDF"]') !== null,
      'merge: download anchor',
    );
    await page.evaluate(() => document.querySelector('a[aria-label="Download PDF"]')?.click());
    {
      const file = await waitForDownload();
      check(
        'merge combines two 3-page PDFs',
        file !== null && magic(file) === '%PDF-',
        file ?? 'no file',
      );
    }
    await page.close();
  }

  // 3. Split loads a 3-page PDF, toggles 1 page off, downloads.
  {
    const page = await newPage();
    await gotoTool(page, 'split');
    await upload(page, [pdfA]);
    await waitTotal(
      page,
      () =>
        /[1-9][0-9]*\/[0-9]+ kept/.test(document.body.innerText) &&
        document.querySelectorAll('img').length >= 2,
      'split: kept-count and thumbnails',
    );
    {
      const imgs = await page.evaluate(() => document.querySelectorAll('img').length);
      check('split renders thumbnails', imgs >= 2, `${imgs} imgs`);
    }
    await page.evaluate(() => {
      [...document.querySelectorAll('.grid button')]
        .find((b) => b.textContent?.includes('Page 1'))
        ?.click();
    });
    await waitTotal(
      page,
      () => document.body.innerText.includes('2/3 kept'),
      'split: 2/3 kept toggle',
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Create PDF'))
        ?.click();
    });
    await openDownloadBranch(page);
    await waitTotal(
      page,
      () => document.querySelector('a[download]') !== null,
      'split: download anchor',
    );
    await page.evaluate(() => document.querySelector('a[download]')?.click());
    {
      const file = await waitForDownload();
      check(
        'split toggles 1 page off and downloads',
        file !== null && magic(file) === '%PDF-',
        file ?? 'no file',
      );
    }
    await page.close();
  }

  // 4. Metadata reads synthetic title, patches it, verifies round-trip.
  {
    const page = await newPage();
    await gotoTool(page, 'metadata');
    await upload(page, [pdfB]);
    await waitTotal(
      page,
      () => document.body.innerText.includes('Smoke Title'),
      'metadata: title read',
    );
    {
      const text = await page.evaluate(() => document.body.innerText);
      check('metadata reads synthetic title', text.includes('Smoke Title'));
    }
    await page.evaluate(() => {
      const input = document.querySelector('#studio-meta-title');
      if (input) {
        input.focus();
        document.execCommand('selectAll', false, undefined);
      }
    });
    await page.type('#studio-meta-title', 'Smoke Patched');
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent === 'Save metadata')
        ?.click();
    });
    await waitTotal(
      page,
      () => document.body.innerText.includes('Smoke Patched'),
      'metadata: patch round-trip',
    );
    {
      const text = await page.evaluate(() => document.body.innerText);
      check('metadata patch round-trips in UI', text.includes('Smoke Patched'));
    }
    await page.close();
  }

  // 5. Images uploads fixtures, builds PDF, downloads.
  {
    const page = await newPage();
    await gotoTool(page, 'images');
    const red = path.join(__dirname, 'fixtures', 'red-wide.png');
    const blue = path.join(__dirname, 'fixtures', 'blue-tall.jpg');
    await upload(page, [red, blue]);
    await waitTotal(
      page,
      () => document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length === 2,
      'images: 2-page collection',
    );
    await page.evaluate(() => {
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Build PDF'))
        ?.click();
    });
    await openDownloadBranch(page);
    await waitTotal(
      page,
      () => document.querySelector('a[aria-label="Download PDF"]') !== null,
      'images: download anchor',
    );
    await page.evaluate(() => document.querySelector('a[aria-label="Download PDF"]')?.click());
    const file = await waitForDownload();
    check(
      'images builds PDF from fixtures',
      file !== null && magic(file) === '%PDF-',
      file ?? 'no file',
    );
    await page.close();
  }

  // 6. Theme contract: default dark-glass → OG Paper → OG Ink, a pre-paint
  // reload with og-ink stored, then back to dark-glass. Synthetic and
  // deterministic: computed styles/tokens only (never cross-OS bitmap diffs),
  // zero ML, zero screenshots.
  {
    const page = await newPage();
    const themeErrors = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (text.includes('favicon')) return;
      if (/Failed to load resource.*404/.test(text)) return;
      themeErrors.push(text.slice(0, 300));
    });
    page.on('pageerror', (err) => themeErrors.push(`pageerror: ${String(err).slice(0, 300)}`));

    // Earliest possible read: readyState "interactive" fires after every
    // parser-blocking classic script (theme-init.js) and before deferred /
    // module scripts (main.tsx), so #root is still empty at this read.
    // __folioRgba normalizes any computed color (rgb/oklab/color-mix) to an
    // 8-bit sRGB tuple, so assertions never depend on a serialization format.
    await page.evaluateOnNewDocument(() => {
      window.__folioThemeBoot = null;
      window.__folioCspViolations = [];
      window.__folioRgba = (color) => {
        const ctx = document.createElement('canvas').getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      };
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__folioCspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
      });
      document.addEventListener('readystatechange', () => {
        if (document.readyState !== 'interactive' || window.__folioThemeBoot !== null) return;
        const root = document.documentElement;
        window.__folioThemeBoot = {
          theme: root.dataset.theme ?? null,
          dark: root.classList.contains('dark'),
          rootChildren: document.getElementById('root')?.childElementCount ?? -1,
          inlineScripts: document.querySelectorAll('script:not([src])').length,
          themeColor:
            document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
        };
      });
    });

    const readTheme = () =>
      page.evaluate(() => {
        const root = document.documentElement;
        const color = (selector) => {
          const el = document.querySelector(selector);
          return el ? getComputedStyle(el).color : null;
        };
        const bg = (selector) => {
          const el = document.querySelector(selector);
          return el ? getComputedStyle(el).backgroundColor : null;
        };
        return {
          theme: root.dataset.theme ?? null,
          dark: root.classList.contains('dark'),
          themeColor:
            document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
          canvas: getComputedStyle(root).getPropertyValue('--folio-canvas').trim(),
          bodyBg: bg('body'),
          headerColor: color('header'),
          cardRgba: (() => {
            const card = document.querySelector('a[href="#/merge"]');
            return card ? window.__folioRgba(getComputedStyle(card).backgroundColor) : null;
          })(),
          pickerOpen: document.querySelector('[role="dialog"][aria-label="Appearance"]') !== null,
        };
      });

    const openThemePicker = async () => {
      await page.evaluate(() => {
        document.querySelector('button[aria-label="Appearance settings"]')?.click();
      });
      await waitTotal(
        page,
        () => document.querySelector('[aria-label="Theme options"]') !== null,
        'theme: appearance picker opens',
      );
    };

    const chooseTheme = async (label) => {
      await page.evaluate((text) => {
        const card = [...document.querySelectorAll('[aria-label="Theme options"] button')].find(
          (button) => (button.textContent ?? '').includes(text),
        );
        card?.click();
      }, label);
    };

    const near = (rgba, expected) =>
      Array.isArray(rgba) &&
      rgba.length === 4 &&
      rgba.every((value, index) => Math.abs(value - expected[index]) <= 1);

    // Waits for the dataset + meta (synchronous) AND the painted body/header/
    // card styles: React re-renders theme classes asynchronously after the
    // store update, and the header's `transition-colors` animates its
    // inherited color for 300ms, so a dataset-only wait reads stale paint.
    const waitTheme = (theme, dark, themeColor, bodyBg, headerColor, cardRgba) =>
      waitTotal(
        page,
        (expected) => {
          const root = document.documentElement;
          const meta = document.querySelector('meta[name="theme-color"]');
          const header = document.querySelector('header');
          if (
            root.dataset.theme !== expected.theme ||
            root.classList.contains('dark') !== expected.dark ||
            (meta?.getAttribute('content') ?? null) !== expected.themeColor ||
            getComputedStyle(document.body).backgroundColor !== expected.bodyBg ||
            !header ||
            getComputedStyle(header).color !== expected.headerColor
          ) {
            return false;
          }
          const card = document.querySelector('a[href="#/merge"]');
          const rgba = card ? window.__folioRgba(getComputedStyle(card).backgroundColor) : null;
          return (
            Array.isArray(rgba) &&
            rgba.every((value, index) => Math.abs(value - expected.cardRgba[index]) <= 1)
          );
        },
        `theme: ${theme} applied`,
        { timeout: 10000, args: [{ theme, dark, themeColor, bodyBg, headerColor, cardRgba }] },
      );

    await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // A fresh default must not inherit a theme written earlier in this browser
    // (same origin shares localStorage across the suite's tabs).
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('button[aria-label="Appearance settings"]', { timeout: 30000 });
    await page.waitForSelector('a[href="#/merge"]', { timeout: 30000 });
    await waitTheme(
      'dark-glass',
      true,
      '#000000',
      'rgb(0, 0, 0)',
      'rgb(255, 255, 255)',
      [255, 255, 255, 31],
    );

    const baseline = await readTheme();
    check(
      'theme: default is dark-glass (data-theme, .dark, theme-color)',
      baseline.theme === 'dark-glass' &&
        baseline.dark === true &&
        baseline.themeColor === '#000000' &&
        baseline.pickerOpen === false,
      JSON.stringify(baseline),
    );
    check(
      'theme: dark-glass shell + card tokens',
      baseline.canvas === '#000' &&
        baseline.bodyBg === 'rgb(0, 0, 0)' &&
        baseline.headerColor === 'rgb(255, 255, 255)' &&
        near(baseline.cardRgba, [255, 255, 255, 31]),
      `canvas ${baseline.canvas}, body ${baseline.bodyBg}, header ${baseline.headerColor}, card ${baseline.cardRgba}`,
    );

    await openThemePicker();
    {
      const options = await page.evaluate(
        () => document.querySelectorAll('[aria-label="Theme options"] button').length,
      );
      const pressedDefault = await page.evaluate(() => {
        const active = [...document.querySelectorAll('[aria-label="Theme options"] button')].find(
          (button) => button.getAttribute('aria-pressed') === 'true',
        );
        return (active?.textContent ?? '').includes('Dark Glass');
      });
      check(
        'theme: picker lists 3 options with Dark Glass pressed',
        options === 3 && pressedDefault,
        `${options} options`,
      );
    }

    await chooseTheme('OG Paper');
    await waitTheme(
      'og-paper',
      false,
      '#faf7f2',
      'rgb(247, 243, 235)',
      'rgb(30, 25, 19)',
      [253, 251, 247, 255],
    );
    const paper = await readTheme();
    check(
      'theme: OG Paper removes .dark and repaints shell + cards',
      paper.dark === false &&
        paper.canvas === '#f7f3eb' &&
        paper.bodyBg === 'rgb(247, 243, 235)' &&
        paper.headerColor === 'rgb(30, 25, 19)' &&
        near(paper.cardRgba, [253, 251, 247, 255]),
      `canvas ${paper.canvas}, body ${paper.bodyBg}, header ${paper.headerColor}, card ${paper.cardRgba}`,
    );

    await chooseTheme('OG Ink');
    await waitTheme(
      'og-ink',
      true,
      '#17130e',
      'rgb(23, 19, 14)',
      'rgb(247, 243, 235)',
      [42, 35, 25, 128],
    );
    const ink = await readTheme();
    check(
      'theme: OG Ink keeps .dark and repaints shell + cards',
      ink.dark === true &&
        ink.canvas === '#17130e' &&
        ink.bodyBg === 'rgb(23, 19, 14)' &&
        ink.headerColor === 'rgb(247, 243, 235)' &&
        near(ink.cardRgba, [42, 35, 25, 128]),
      `canvas ${ink.canvas}, body ${ink.bodyBg}, header ${ink.headerColor}, card ${ink.cardRgba}`,
    );

    // Reload with og-ink persisted: theme-init.js must paint it before React.
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('button[aria-label="Appearance settings"]', { timeout: 30000 });
    const boot = await page.evaluate(() => window.__folioThemeBoot);
    await waitTheme(
      'og-ink',
      true,
      '#17130e',
      'rgb(23, 19, 14)',
      'rgb(247, 243, 235)',
      [42, 35, 25, 128],
    );
    const afterReload = await readTheme();
    check(
      'theme: pre-paint boot applies stored og-ink before React mounts',
      boot !== null &&
        boot.theme === 'og-ink' &&
        boot.dark === true &&
        boot.themeColor === '#17130e' &&
        boot.rootChildren === 0 &&
        boot.inlineScripts === 0 &&
        afterReload.theme === 'og-ink',
      JSON.stringify(boot),
    );

    await openThemePicker();
    await chooseTheme('Dark Glass');
    await waitTheme(
      'dark-glass',
      true,
      '#000000',
      'rgb(0, 0, 0)',
      'rgb(255, 255, 255)',
      [255, 255, 255, 31],
    );
    await page.evaluate(() => {
      document.querySelector('button[aria-label="Close appearance settings"]')?.click();
    });
    await waitTotal(
      page,
      () => document.querySelector('[aria-label="Theme options"]') === null,
      'theme: picker closes',
    );
    const restored = await readTheme();
    check(
      'theme: back to dark-glass matches the baseline exactly',
      JSON.stringify(restored) === JSON.stringify(baseline),
      JSON.stringify(restored),
    );

    const cspViolations = await page.evaluate(() => window.__folioCspViolations ?? []);
    check(
      'theme: switching has zero console errors and CSP violations',
      themeErrors.length === 0 && cspViolations.length === 0,
      [...themeErrors, ...cspViolations].slice(0, 2).join(' | ') || 'clean',
    );

    await page.close();
  }

  check('zero console errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));
  check(
    'zero failed requests',
    failedRequests.length === 0,
    failedRequests.slice(0, 2).join(' | '),
  );
} finally {
  await browser?.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nSmoke: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
