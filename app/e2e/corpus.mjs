/**
 * Minimal synthetic E2E helper — 100% synthetic, zero private corpus.
 *
 * No `test pdfs/`, no CORPUS_DIR, no skip guards. Every test generates
 * deterministic PDFs to os.tmpdir() and runs green on a fresh clone.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function pdfEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Deterministic minimal PDF: N blank US-Letter pages plus a standard Info
 * dict. ASCII metadata only (keeps the writer byte-exact under latin1).
 */
export function buildMinimalPdf({ pages, info = {} }) {
  if (!Number.isInteger(pages) || pages < 1) {
    throw new Error('buildMinimalPdf: pages must be a positive integer');
  }
  const kids = [];
  for (let i = 0; i < pages; i += 1) kids.push(`${3 + i} 0 R`);
  const objs = [];
  objs[1] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1');
  objs[2] = Buffer.from(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`, 'latin1');
  for (let i = 0; i < pages; i += 1) {
    objs[3 + i] = Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
      'latin1',
    );
  }
  const infoNum = 3 + pages;
  const entries = [];
  if (info.title !== undefined) entries.push(`/Title (${pdfEscape(info.title)})`);
  if (info.author !== undefined) entries.push(`/Author (${pdfEscape(info.author)})`);
  if (info.subject !== undefined) entries.push(`/Subject (${pdfEscape(info.subject)})`);
  if (info.keywords !== undefined) entries.push(`/Keywords (${pdfEscape(info.keywords)})`);
  if (info.creator !== undefined) entries.push(`/Creator (${pdfEscape(info.creator)})`);
  if (info.producer !== undefined) entries.push(`/Producer (${pdfEscape(info.producer)})`);
  entries.push("/CreationDate (D:20260101000000+05'30')");
  objs[infoNum] = Buffer.from(`<< ${entries.join(' ')} >>`, 'latin1');
  const size = infoNum + 1;

  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [0];
  const totalLength = () => parts.reduce((a, b) => a + b.length, 0);
  for (let n = 1; n <= infoNum; n += 1) {
    offsets[n] = totalLength();
    parts.push(Buffer.from(`${n} 0 obj\n`, 'latin1'), objs[n], Buffer.from('\nendobj\n', 'latin1'));
  }
  const xrefPos = totalLength();
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n <= infoNum; n += 1) {
    xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${size} /Root 1 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}

/**
 * Writes a synthetic stand-in PDF to a fresh OS temp dir (never the repo) and
 * returns its absolute path.
 */
export function writeSyntheticPdf({ name, pages, info }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, buildMinimalPdf({ pages, info }));
  return file;
}

/**
 * Resolve a Chrome binary for puppeteer-core. Checks CHROME_PATH first, then
 * Linux candidates, then Windows Chrome. Throws a diagnostic error if none
 * exists so CI failures are actionable instead of a cryptic spawn ENOENT.
 */
export function resolveChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore and continue
    }
  }
  throw new Error(
    'resolveChromePath: no Chrome binary found. Set CHROME_PATH to a Chrome/Chromium executable, or install one at /usr/bin/google-chrome (Linux) or the default Windows Chrome path.',
  );
}
