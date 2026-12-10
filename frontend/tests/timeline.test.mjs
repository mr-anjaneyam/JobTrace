import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/timeline.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const {
  DEFAULT_TIMELINE_WINDOW,
  formatTimelineButtonLabel,
  isJobActiveAt,
  isJobInTimelineWindow,
  resolveTimelineBounds,
} = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

test('opening is visible only before its exact expiry boundary', () => {
  const job = { first_seen: 100, deadline_at: 200 };
  assert.equal(isJobActiveAt(job, 99), false);
  assert.equal(isJobActiveAt(job, 100), true);
  assert.equal(isJobActiveAt(job, 199), true);
  assert.equal(isJobActiveAt(job, 200), false);
  assert.equal(isJobActiveAt(job, 250), false);
});

test('reopened jobs are absent in the closed gap, in both scrub directions', () => {
  const job = { expires_at: 500, periods: [
    { opened_at: 100, closed_at: 200 }, { opened_at: 400, closed_at: null },
  ] };
  for (const time of [450, 300, 150, 300, 450]) {
    assert.equal(isJobActiveAt(job, time), time !== 300);
  }
  assert.equal(isJobActiveAt(job, 500), false);
});

test('aggregator expiry and discarded jobs vanish without another poll', () => {
  assert.equal(isJobActiveAt({ first_seen: 1, expires_at: 100 }, 100), false);
  assert.equal(isJobActiveAt({ first_seen: 1, closed_at: 100 }, 100), false);
  assert.equal(isJobActiveAt({ first_seen: 1 }, 100), true);
});

test('timeline defaults to a 7d open window on load', () => {
  assert.deepEqual(DEFAULT_TIMELINE_WINDOW, { preset: '7d', includeClosed: false });
  const now = 20 * 86400;
  const bounds = resolveTimelineBounds(DEFAULT_TIMELINE_WINDOW, now, null);
  assert.deepEqual(bounds, { from: 13 * 86400, to: 20 * 86400, includeClosed: false });
});

test('windowed filtering handles 2h, 2d, reopens, and includeClosed toggles', () => {
  const now = 10 * 86400;
  const hour2 = { first_seen: now - 3600 };
  const day2 = { first_seen: now - 2 * 86400 + 60 };
  const old = { first_seen: now - 15 * 86400 };
  const reopenedRecently = {
    periods: [
      { opened_at: now - 15 * 86400, closed_at: now - 10 * 86400 },
      { opened_at: now - 1800, closed_at: null },
    ],
  };
  const closedRecently = { first_seen: now - 3600, closed_at: now - 600 };

  const bounds2h = resolveTimelineBounds({ preset: '2h', includeClosed: false }, now, null);
  assert.equal(isJobInTimelineWindow(hour2, bounds2h), true);
  assert.equal(isJobInTimelineWindow(day2, bounds2h), false);
  assert.equal(isJobInTimelineWindow(reopenedRecently, bounds2h), true);
  assert.equal(isJobInTimelineWindow(closedRecently, bounds2h), false);

  const bounds2hWithClosed = resolveTimelineBounds({ preset: '2h', includeClosed: true }, now, null);
  assert.equal(isJobInTimelineWindow(closedRecently, bounds2hWithClosed), true);
  assert.equal(isJobInTimelineWindow(old, bounds2hWithClosed), false);

  const bounds2d = resolveTimelineBounds({ preset: '2d', includeClosed: false }, now, null);
  assert.equal(isJobInTimelineWindow(day2, bounds2d), true);
  assert.equal(isJobInTimelineWindow(old, bounds2d), false);
});

test('custom bounds, rolling durations, and dynamic dropup button labels', () => {
  const now = 10 * 86400;
  const swapped = resolveTimelineBounds({ preset: 'custom', from: 500, to: 200, includeClosed: true }, now, null);
  assert.deepEqual(swapped, { from: 200, to: 500, includeClosed: true });

  const rolling = resolveTimelineBounds({ preset: 'rolling', duration: 5 * 86400, includeClosed: false }, now, null);
  assert.deepEqual(rolling, { from: 5 * 86400, to: 10 * 86400, includeClosed: false });

  assert.deepEqual(
    formatTimelineButtonLabel({ preset: 'rolling', duration: 5 * 86400 }, rolling, true),
    { desktop: 'Last 5d', mobile: '5d' },
  );
  assert.deepEqual(
    formatTimelineButtonLabel({ preset: 'rolling', duration: 2 * 3600 }, { from: now - 7200, to: now, includeClosed: false }, true),
    { desktop: 'Last 2h', mobile: '2h' },
  );
  assert.deepEqual(
    formatTimelineButtonLabel({ preset: 'custom', from: now - 5 * 86400, to: now - 86400 }, { from: now - 5 * 86400, to: now - 86400, includeClosed: false }, false),
    { desktop: '4d range', mobile: '4d' },
  );
  assert.deepEqual(
    formatTimelineButtonLabel({ preset: 'all' }, { from: null, to: now, includeClosed: false }, true),
    { desktop: 'All open', mobile: 'All' },
  );
});
