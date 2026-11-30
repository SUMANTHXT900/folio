/**
 * Fast dev & PR browser gate — target <20 seconds.
 *
 * 1 headless browser, 1 reused tab, zero screenshots, zero ONNX ML.
 * Two 3-page synthetic PDFs in os.tmpdir(); verifies against --dev <url>
 * with zero console errors and zero failed requests:
 * home (7 cards), merge, split, metadata, images.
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
  process.env.FOLIO_CHROME_NO_SANDBOX === '1' || process.env.CI === 'true'
    ? ['--no-sandbox']
    : [];

const RUN_DL_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-smoke-dl-'));
const pdfA = writeSyntheticPdf({ name: 'smoke-a.pdf', pages: 3 });
const pdfB = writeSyntheticPdf({ name: 'smoke-b.pdf', pages: 3, info: { title: 'Smoke Title' } });

const results = [];
function check(name, ok, details) {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? ` - ${details}` : ''}`);
}

async function waitTotal(page, fn, { timeout = 60000, poll = 250 } = {}) {
  const start = Date.now();
  for (;;) {
    const ok = await page.evaluate(fn).catch(() => false);
    if (ok) return;
    if (Date.now() - start > timeout) throw new Error('waitTotal timed out');
    await new Promise((r) => setTimeout(r, poll));
  }
}

const consoleErrors = [];
const failedRequests = [];

const browser = await puppeteer.launch({
  executablePath: resolveChromePath(),
  headless: true,
  args: [...NO_SANDBOX, '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300));
});
page.on('requestfailed', (req) => {
  failedRequests.push(`${req.url().slice(0, 160)} ${req.failure()?.errorText ?? ''}`);
});
try {
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: RUN_DL_DIR });
} catch {
  // CDP download path is best-effort; disk assertion below still applies.
}

async function gotoTool(tool) {
  await page.goto(`${DEV_URL}/#/${tool}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('main h1', { timeout: 30000 });
}

async function upload(files) {
  const input = await page.waitForSelector('input[type="file"]', { timeout: 30000 });
  await input.uploadFile(...files);
}

async function waitForDownload(timeoutMs = 60000) {
  const seen = new Set();
  const start = Date.now();
  for (;;) {
    const files = fs.readdirSync(RUN_DL_DIR);
    for (const f of files) {
      if (f.endsWith('.crdownload') || f.endsWith('.tmp') || seen.has(f)) continue;
      const full = path.join(RUN_DL_DIR, f);
      try {
        const stat = fs.statSync(full);
        if (stat.size === 0) continue;
        seen.add(f);
        return full;
      } catch {
        continue;
      }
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

// 1. Home renders all 7 tool cards.
await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('a[href="#/merge"]', { timeout: 30000 });
{
  const text = await page.evaluate(() => document.body.innerText);
  const tools = ['Merge', 'Split', 'Rearrange', 'Rotate', 'Compress', 'Metadata', 'Images'];
  const missing = tools.filter((name) => !text.includes(name));
  check('home shows all 7 tool cards', missing.length === 0, missing.join(', ') || 'all present');
}

// 2. Merge combines both 3-page PDFs via real WASM worker.
await gotoTool('merge');
await upload([pdfA, pdfB]);
await waitTotal(page, () => document.body.innerText.includes('2 files selected — ready to merge'), {
  timeout: 60000,
});
await page.evaluate(() => {
  [...document.querySelectorAll('button')]
    .find((b) => b.textContent?.startsWith('Merge '))
    ?.click();
});
await waitTotal(page, () => document.querySelector('a[aria-label="Download PDF"]') !== null, {
  timeout: 120000,
});
await page.evaluate(() => document.querySelector('a[aria-label="Download PDF"]')?.click());
{
  const file = await waitForDownload();
  check('merge combines two 3-page PDFs', file !== null && magic(file) === '%PDF-', file ?? 'no file');
}

// 3. Split loads a 3-page PDF, toggles 1 page off, downloads.
await gotoTool('split');
await upload([pdfA]);
await waitTotal(page, () => /[1-9][0-9]*\/[0-9]+ kept/.test(document.body.innerText), {
  timeout: 60000,
});
{
  const imgs = await page.evaluate(() => document.querySelectorAll('img').length);
  check('split renders thumbnails', imgs >= 3, `${imgs} imgs`);
}
await page.evaluate(() => {
  [...document.querySelectorAll('.grid button')]
    .find((b) => b.textContent?.includes('Page 1'))
    ?.click();
});
await waitTotal(page, () => document.body.innerText.includes('2/3 kept'), { timeout: 60000 });
await page.evaluate(() => {
  [...document.querySelectorAll('button')]
    .find((b) => b.textContent?.startsWith('Create PDF'))
    ?.click();
});
await waitTotal(page, () => document.querySelector('a[download]') !== null, { timeout: 120000 });
await page.evaluate(() => document.querySelector('a[download]')?.click());
{
  const file = await waitForDownload();
  check('split toggles 1 page off and downloads', file !== null && magic(file) === '%PDF-', file ?? 'no file');
}

// 4. Metadata reads synthetic title, patches it, verifies round-trip.
await gotoTool('metadata');
await upload([pdfB]);
await waitTotal(page, () => document.body.innerText.includes('Smoke Title'), { timeout: 60000 });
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
await waitTotal(page, () => document.body.innerText.includes('Smoke Patched'), { timeout: 60000 });
{
  const text = await page.evaluate(() => document.body.innerText);
  check('metadata patch round-trips in UI', text.includes('Smoke Patched'));
}

// 5. Images uploads fixtures, builds PDF, downloads.
await gotoTool('images');
{
  const red = path.join(__dirname, 'fixtures', 'red-wide.png');
  const blue = path.join(__dirname, 'fixtures', 'blue-tall.jpg');
  await upload([red, blue]);
  await waitTotal(
    page,
    () => document.querySelectorAll('ul[aria-label="Pages in PDF order"] > li').length === 2,
    { timeout: 120000 },
  );
  await page.evaluate(() => {
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent?.startsWith('Build PDF'))
      ?.click();
  });
  await waitTotal(page, () => document.querySelector('a[aria-label="Download PDF"]') !== null, {
    timeout: 120000,
  });
  await page.evaluate(() => document.querySelector('a[aria-label="Download PDF"]')?.click());
  const file = await waitForDownload();
  check('images builds PDF from fixtures', file !== null && magic(file) === '%PDF-', file ?? 'no file');
}

check('zero console errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));
check('zero failed requests', failedRequests.length === 0, failedRequests.slice(0, 2).join(' | '));

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\nSmoke: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
