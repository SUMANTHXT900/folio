/**
 * Release guards for production releases (runs on `main` only).
 *
 * Reads app/package.json `version`, then verifies:
 * - docs/CHANGELOG.md contains a heading matching `^## v<version>\b`
 * - README.md contains `badge/version-<version>-`
 *
 * Prints a clear pass/fail report and exits non-zero on any drift, so a
 * version bump without changelog/badge updates can never reach production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'app', 'package.json'), 'utf8'));
const version = pkg.version;
if (typeof version !== 'string' || version.length === 0) {
  console.error('FAIL: app/package.json has no version string');
  process.exit(1);
}

const changelog = fs.readFileSync(path.join(root, 'docs', 'CHANGELOG.md'), 'utf8');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

let failed = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};

const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
check(
  `CHANGELOG has heading for v${version}`,
  new RegExp('^## v' + escaped + '\\b', 'm').test(changelog),
  `docs/CHANGELOG.md must contain "## v${version}"`,
);
check(
  `README badge matches v${version}`,
  readme.includes(`badge/version-${version}-`),
  `README.md must contain "badge/version-${version}-"`,
);

if (failed > 0) {
  console.error(`\nRelease guards: ${failed} check(s) failed for v${version}`);
  process.exit(1);
}
console.log(`\nRelease guards: all checks passed for v${version}`);
