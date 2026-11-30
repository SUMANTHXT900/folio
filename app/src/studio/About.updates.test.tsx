/**
 * About UpdateCard tests (simple auto-apply update flow).
 *
 * The PWA store (`usePwaUpdate` / `updateManager`) is mocked at the module
 * boundary with one mutable snapshot — no worker, no navigation.
 * `releaseNotes` is wrapped with an override switch so the empty-list
 * fallback is asserted without touching the real notes.
 * `window.location.hostname` is stubbed per test to drive the production /
 * non-production notes branches.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import About, { formatNoteDate } from './About';
import type { UpdateSnapshot } from '../pwa/updateManager';
import type { ReleaseNote } from './releaseNotes';

const { snapshotState, managerMock, notesOverride } = vi.hoisted(() => ({
  snapshotState: {
    phase: 'idle',
    checking: false,
    statusText: 'Tap Update to check for the latest version.',
    canCheck: true,
    updatedFrom: null,
  } as UpdateSnapshot,
  managerMock: { checkForUpdates: vi.fn(), applyUpdate: vi.fn() },
  notesOverride: { value: null as ReleaseNote[] | null },
}));

vi.mock('../pwa/usePwaUpdate', () => ({
  usePwaUpdate: () => snapshotState,
  updateManager: managerMock,
}));

vi.mock('./releaseNotes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./releaseNotes')>();
  return {
    ...actual,
    get RELEASE_NOTES() {
      return notesOverride.value ?? actual.RELEASE_NOTES;
    },
  };
});

const realLocation = window.location;

function stubHostname(hostname: string) {
  Object.defineProperty(window, 'location', {
    value: { hostname },
    configurable: true,
    writable: true,
  });
}

function setSnapshot(patch: Partial<UpdateSnapshot>) {
  Object.assign(snapshotState, patch);
  if (!('updatedFrom' in patch) && 'updatedFrom' in snapshotState) {
    delete (snapshotState as unknown as Record<string, unknown>).updatedFrom;
  }
}

function card(): HTMLElement {
  const el = document.getElementById('app-updates');
  if (!el) throw new Error('expected #app-updates section to exist');
  return el;
}

function renderAbout(patch?: Record<string, unknown>, hostname = 'localhost'): void {
  if (patch) setSnapshot(patch as Parameters<typeof setSnapshot>[0]);
  stubHostname(hostname);
  render(<About />);
}

beforeEach(() => {
  setSnapshot({
    phase: 'idle',
    checking: false,
    statusText: 'Tap Update to check for the latest version.',
    canCheck: true,
  });
  notesOverride.value = null;
  managerMock.checkForUpdates.mockClear();
  managerMock.applyUpdate.mockClear();
  stubHostname('localhost');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'location', {
    value: realLocation,
    configurable: true,
    writable: true,
  });
});

describe('UpdateCard structure', () => {
  it('anchors the card as #app-updates with sticky-header clearance', () => {
    render(<About />);
    const el = card();
    expect(el.classList.contains('scroll-mt-24')).toBe(true);
  });

  it('offers one Update button that runs the check on tap (no confirm step)', () => {
    render(<About />);
    const update = screen.getByRole('button', { name: 'Update' });
    expect(update.hasAttribute('disabled')).toBe(false);
    fireEvent.click(update);
    expect(managerMock.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(managerMock.checkForUpdates).toHaveBeenCalledWith(true);
    expect(managerMock.applyUpdate).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'checking',
      patch: {
        phase: 'checking',
        checking: true,
        statusText: 'Checking for updates…',
        canCheck: false,
      },
      button: 'Checking…',
    },
    {
      name: 'applying',
      patch: {
        phase: 'applying',
        checking: false,
        statusText: 'Updating… reloading now.',
        canCheck: false,
      },
      button: 'Updating…',
    },
  ])('names the $name state with a disabled button (no dead tap)', ({ patch, button }) => {
    renderAbout(patch);
    const busy = screen.getByRole('button', { name: button });
    expect(busy.hasAttribute('disabled')).toBe(true);
  });

  it('keeps the local copy verbatim (E2E asserts Preview build)', () => {
    setSnapshot({
      phase: 'local',
      checking: false,
      statusText: 'Preview build — update checks run on the deployed site.',
      canCheck: false,
    });
    render(<About />);
    expect(
      within(card()).getByText('Preview build — update checks run on the deployed site.'),
    ).not.toBeNull();
  });

  it('always shows the running version and build stamp (freshness proof on every host)', () => {
    render(<About />);
    const text = card().textContent ?? '';
    expect(text).toMatch(/v\d+\.\d+/);
    expect(text).toContain('Built');
  });
});

describe('UpdateCard version proof', () => {
  it('renders Updated v{from} → v{now} after an applied update', () => {
    setSnapshot({
      phase: 'up-to-date',
      checking: false,
      statusText: 'Folio is up to date.',
      canCheck: true,
      updatedFrom: '0.0.0-proof',
    });
    render(<About />);
    const badgeText = card().querySelector('span.font-mono')?.textContent ?? '';
    const now = badgeText.replace(/^v/, '');
    expect(screen.getByText(`Updated v0.0.0-proof → v${now}`)).not.toBeNull();
  });

  it('renders no proof line for a same-version compare', () => {
    render(<About />);
    const badgeText = card().querySelector('span.font-mono')?.textContent ?? '';
    const now = badgeText.replace(/^v/, '');
    cleanup();
    setSnapshot({
      phase: 'up-to-date',
      checking: false,
      statusText: 'Folio is up to date.',
      canCheck: true,
      updatedFrom: now,
    });
    render(<About />);
    expect(within(card()).getByText('Folio is up to date.')).not.toBeNull();
    expect(screen.queryByText(/^Updated v/)).toBeNull();
  });

  it('renders no proof line without the manager field', () => {
    setSnapshot({
      phase: 'up-to-date',
      checking: false,
      statusText: 'Folio is up to date.',
      canCheck: true,
    });
    render(<About />);
    expect(screen.queryByText(/^Updated v/)).toBeNull();
  });
});

describe('UpdateCard what-changed notes', () => {
  it('links non-production hosts to the Build channel card below (same-page target present)', () => {
    stubHostname('localhost');
    render(<About />);
    const block = screen.getByLabelText('What changed');
    expect(card().contains(block)).toBe(true);
    const link = screen.getByRole('link', {
      name: "See what's new in the Build channel card below.",
    });
    expect(block.contains(link)).toBe(true);
    expect(link.getAttribute('href')).toBe('#build-channel');
    // Same-page scroll target: the DevChannelCard section carries the id.
    expect(document.getElementById('build-channel')).not.toBeNull();
  });

  it('never duplicates dev-wave copy on non-production hosts', () => {
    stubHostname('dev-folio-pdf.pages.dev');
    render(<About />);
    // A DEV_NOTES-only line lives in the channel card, not in the update card.
    const updateText = card().textContent ?? '';
    expect(updateText).not.toContain('Main-lens default scoring.');
  });

  it('renders only the current and previous production notes (no version list)', () => {
    stubHostname('folio-pdf.pages.dev');
    notesOverride.value = [
      { build: 'v9.9.2 current', date: '2026-11-30', notes: ['Current note line.'] },
      { build: 'v9.9.1 previous', date: '2026-11-24', notes: ['Previous note line.'] },
      { build: 'v9.9.0 older', date: '2026-11-10', notes: ['Older note line.'] },
    ];
    render(<About />);
    const block = screen.getByLabelText('What changed');
    expect(card().contains(block)).toBe(true);
    // The release you are on, and the one before it:
    expect(block.textContent).toContain('v9.9.2 current');
    expect(block.textContent).toContain('Current note line.');
    expect(block.textContent).toContain('v9.9.1 previous');
    expect(block.textContent).toContain('Previous note line.');
    // Older releases are not rendered at all — no expandable archive.
    expect(block.textContent).not.toContain('v9.9.0 older');
    expect(block.textContent).not.toContain('Older note line.');
    expect(block.querySelectorAll('[data-note-tone]')).toHaveLength(2);
    expect(block.querySelector('details')).toBeNull();
    // Dates read as dates, not raw ISO.
    expect(block.textContent).toContain('Nov 30, 2026');
  });

  it('never lets dev-wave copy pose as production release notes', () => {
    stubHostname('folio-pdf.pages.dev');
    render(<About />);
    const block = screen.getByLabelText('What changed');
    expect(block.textContent).not.toContain('Main-lens default scoring.');
    expect(block.textContent).not.toContain('D35/D36 scanner UX');
    expect(block.textContent).not.toContain('D58');
  });

  it('trims the Build channel wave list to the current and previous wave', () => {
    stubHostname('dev-folio-pdf.pages.dev');
    render(<About />);
    const channelCard = screen.getByLabelText('Build channel');
    expect(channelCard.querySelectorAll('[data-note-tone]')).toHaveLength(2);
    expect(channelCard.querySelector('details')).toBeNull();
    // Third-newest shipped wave is no longer rendered as a collapsible row.
    expect(channelCard.textContent).not.toContain('v1.12.8 full-frame scanner');
  });

  it('formats note dates and passes unexpected labels through', () => {
    expect(formatNoteDate('2026-11-30')).toBe('Nov 30, 2026');
    expect(formatNoteDate('2026-01-05')).toBe('Jan 5, 2026');
    expect(formatNoteDate('now · latest')).toBe('now · latest');
    expect(formatNoteDate('2026-13-01')).toBe('2026-13-01');
  });

  it('falls back honestly when production ships no notes', () => {
    stubHostname('folio-pdf.pages.dev');
    notesOverride.value = [];
    render(<About />);
    const block = screen.getByLabelText('What changed');
    const badgeText = card().querySelector('span.font-mono')?.textContent ?? '';
    const now = badgeText.replace(/^v/, '');
    expect(block.textContent).toContain(
      `Update installed (v${now}). What's-new notes aren't included with this build.`,
    );
  });
});

describe('Version tree channel gating', () => {
  it('strips the dev suffix on production (no dev leak in the version tree)', () => {
    stubHostname('folio-pdf.pages.dev');
    render(<About />);
    const tree = screen.getByLabelText('Version history');
    expect(tree.textContent).not.toMatch(/·\s*dev/);
  });

  it('keeps the dev suffix off-production (dev-preview still shows the working version)', () => {
    stubHostname('dev-folio-pdf.pages.dev');
    render(<About />);
    const tree = screen.getByLabelText('Version history');
    expect(tree.textContent).toMatch(/·\s*dev/);
  });
});
