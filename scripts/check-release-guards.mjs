/**
 * Release guards for production releases (runs on `main` only).
 *
 * Reads app/package.json `version`, then verifies:
 * - app/package-lock.json top-level `version` and `packages[""].version` match
 * - docs/CHANGELOG.md contains a heading matching `^## v<version>\b`
 * - README.md contains `badge/version-<version>-`
 * - top entry in app/src/studio/releaseNotes.ts starts with `v<version>`
 * - top entry in app/src/studio/devNotes.ts starts with `v<version>`
 *
 * Prints a clear pass/fail report and exits non-zero on any drift, so a
 * version bump without lockfile/notes/changelog/badge updates never ships.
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

const lock = JSON.parse(fs.readFileSync(path.join(root, 'app', 'package-lock.json'), 'utf8'));
const changelog = fs.readFileSync(path.join(root, 'docs', 'CHANGELOG.md'), 'utf8');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const releaseNotes = fs.readFileSync(
  path.join(root, 'app', 'src', 'studio', 'releaseNotes.ts'),
  'utf8',
);
const devNotes = fs.readFileSync(path.join(root, 'app', 'src', 'studio', 'devNotes.ts'), 'utf8');

let failed = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};

const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const versionBuildRe = new RegExp(`^v${escaped}(?:\\s|$)`);
const firstBuild = (source, arrayName) => {
  const idx = source.indexOf(arrayName);
  if (idx === -1) return null;
  const m = source.slice(idx).match(/build:\s*['"]([^'"]+)['"]/);
  return m ? m[1] : null;
};

check(
  `package-lock top-level version matches v${version}`,
  lock.version === version,
  `app/package-lock.json version is "${lock.version}"`,
);
check(
  `package-lock root package version matches v${version}`,
  lock.packages?.['']?.version === version,
  `app/package-lock.json packages[""].version is "${lock.packages?.['']?.version}"`,
);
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

const topRelease = firstBuild(releaseNotes, 'RELEASE_NOTES');
check(
  `Top RELEASE_NOTES entry matches v${version}`,
  topRelease !== null && versionBuildRe.test(topRelease),
  `app/src/studio/releaseNotes.ts top entry is "${topRelease}"`,
);

const topDev = firstBuild(devNotes, 'DEV_NOTES');
check(
  `Top DEV_NOTES entry matches v${version}`,
  topDev !== null && versionBuildRe.test(topDev),
  `app/src/studio/devNotes.ts top entry is "${topDev}"`,
);

if (failed > 0) {
  console.error(`\nRelease guards: ${failed} check(s) failed for v${version}`);
  process.exit(1);
}
console.log(`\nRelease guards: all checks passed for v${version}`);
