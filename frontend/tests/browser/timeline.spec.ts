import { test, expect, type Page } from '@playwright/test';
import type { ApiJob } from '../../src/lib/api';

const NOW = Date.UTC(2026, 10, 19, 12) / 1000;
const DAY = 86400;

function toLocalInput(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function workspace(page: Page) {
  await page.clock.install({ time: new Date((NOW - 60) * 1000) });
  await page.clock.pauseAt(new Date(NOW * 1000));
  const state = { fail: false, requests: 0, closed: new Set<string>() };
  const jobs: ApiJob[] = [
    { id: 'steady', company: 'Acme', title: 'Engineer', source: 'greenhouse', location: 'Remote',
      url: 'https://example.com/job', domain: '', score: 8, reason: '', first_seen: NOW - 20 * DAY },
    { id: 'recent2h', company: 'Acme', title: 'Fresh engineer', source: 'greenhouse', location: 'Remote',
      url: 'https://example.com/job', domain: '', score: 8, reason: '', first_seen: NOW - 3600 },
    { id: 'expires', company: 'Acme', title: 'Expiring engineer', source: 'greenhouse', location: 'Remote',
      url: 'https://example.com/job', domain: '', score: 7, reason: '', first_seen: NOW - 2 * DAY + 60, deadline_at: NOW + 5 },
    { id: 'past', company: 'Acme', title: 'Closed engineer', source: 'greenhouse', location: 'Remote',
      url: 'https://example.com/job', domain: '', score: 6, reason: '', first_seen: NOW - 10 * DAY, closed_at: NOW - DAY },
    { id: 'closedRecent', company: 'Acme', title: 'Recently closed engineer', source: 'greenhouse', location: 'Remote',
      url: 'https://example.com/job', domain: '', score: 6, reason: '', first_seen: NOW - 3 * DAY, closed_at: NOW - DAY },
    { id: 'survivor', company: 'Acme', title: 'Continuing engineer', source: 'greenhouse', location: 'Remote',
      url: 'https://example.com/job', domain: '', score: 9, reason: '', first_seen: NOW - 20 * DAY },
  ];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/onboarding/status') {
      return route.fulfill({ json: { completed: true, name: '', scan: { state: 'idle' } } });
    }
    if (path.endsWith('/verify')) return route.fulfill({ json: { ok: true, active: true, verified: true } });
    if (path === '/api/state') {
      state.requests++;
      if (state.fail) return route.fulfill({ status: 503, json: { detail: 'Busy' } });
      const now = await page.evaluate(() => Date.now() / 1000);
      const history = jobs.map((j) => {
        const closed = state.closed.has(j.id) ? NOW : j.closed_at ?? (j.deadline_at && j.deadline_at <= now ? j.deadline_at : null);
        return { ...j, closed_at: closed, expires_at: closed ?? j.deadline_at,
          periods: [{ opened_at: j.first_seen, closed_at: closed }] };
      });
      return route.fulfill({ json: {
        jobs: history.filter((j) => j.closed_at == null), scanning: false, scoring: false, companies: [],
        stats: { checked: 4, total: 4, closed: 2, would_apply: 4, avg: 8, threshold: 6 },
        timeline: { start: now - 30 * DAY, end: now, jobs: history, truncated: false },
      } });
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected test request' } });
  });
  await page.goto('/');
  // Defaults to Last 7d: shows recent2h and expires (steady & survivor are 20d old)
  await expect(page.locator('.gmap-pin[data-state="open"]')).toHaveCount(2);
  await expect(page.locator('.timeline-window-btn')).toHaveAttribute('aria-label', 'Timeframe window: Last 7d');
  return state;
}

async function selectPreset(page: Page, label: string) {
  await page.locator('.timeline-window-btn').click();
  await expect(page.getByRole('dialog', { name: 'Timeframe Window' })).toBeVisible();
  await page.getByRole('button', { name: label, exact: true }).click();
}

async function dragVertex(page: Page, roleName: string, targetEpoch: number) {
  const startEpoch = NOW - 30 * DAY;
  const track = page.locator('.timeline-track');
  const trackBox = (await track.boundingBox())!;
  const vertex = page.getByRole('slider', { name: roleName });
  const vBox = (await vertex.boundingBox())!;
  const ratio = Math.max(0, Math.min(1, (targetEpoch - startEpoch) / (30 * DAY)));
  const startX = vBox.x + vBox.width / 2;
  const startY = vBox.y + vBox.height / 2;
  const endX = trackBox.x + ratio * trackBox.width;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, startY, { steps: 6 });
  await page.mouse.up();
}

test('defaults to 7d on open and filters presets, closed toggle, and custom range', async ({ page }) => {
  await workspace(page);
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="expires"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="steady"][data-state="open"]')).toHaveCount(0);

  await selectPreset(page, '2h');
  await expect(page.locator('.gmap-pin[data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="expires"][data-state="open"]')).toHaveCount(0);

  await selectPreset(page, '2d');
  await expect(page.locator('.gmap-pin[data-state="open"]')).toHaveCount(2);

  // Include closed roles within 7d
  await page.locator('.timeline-window-btn').click();
  await page.getByLabel('Include closed in range').check();
  await page.getByRole('button', { name: '7d', exact: true }).click();
  await expect(page.locator('[data-job-id="closedRecent"][data-state="open"]')).toHaveCount(1);

  // Custom range around 10d ago shows past role and switches pill to History
  await page.locator('.timeline-window-btn').click();
  await page.getByLabel('Still open at end time').check();
  await page.getByLabel('From', { exact: true }).fill(toLocalInput(NOW - 11 * DAY));
  await page.getByLabel('To', { exact: true }).fill(toLocalInput(NOW - 9 * DAY));
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.locator('.gmap-radar-status-badge')).toContainText('JobTrace History');
  await expect(page.locator('.timeline-window-btn')).toContainText('2d range');
  await expect(page.locator('[data-job-id="past"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(0);

  // Clicking Now sets the To field and Reset returns to default 7d Live
  await page.locator('.timeline-window-btn').click();
  await page.getByRole('button', { name: 'Now', exact: true }).click();
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(toLocalInput(NOW));
  await page.getByRole('button', { name: 'Reset to 7d', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.timeline-window-btn')).toHaveAttribute('aria-label', 'Timeframe window: Last 7d');
  await expect(page.locator('.gmap-pin[data-state="open"]')).toHaveCount(2);
});

test('two adjustable vertices update window and side dropup label dynamically', async ({ page }) => {
  await workspace(page);
  const startSlider = page.getByRole('slider', { name: 'Opening window start' });
  const endSlider = page.getByRole('slider', { name: 'Opening history time' });

  // Adjust left vertex forward from 7d -> 24h via keyboard: Live remains on, button updates dynamically
  await startSlider.focus();
  for (let i = 0; i < 6; i++) await startSlider.press('PageUp');
  await expect(page.locator('.timeline-window-desktop')).toHaveText('Last 24h');
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="expires"][data-state="open"]')).toHaveCount(0);

  // Drag left vertex back to ~12d ago: older 20d jobs stay hidden, 2d job returns, button updates dynamically
  await dragVertex(page, 'Opening window start', NOW - 12 * DAY);
  await expect(page.locator('.timeline-window-desktop')).toHaveText('Last 12d');
  await expect(page.locator('[data-job-id="expires"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="steady"][data-state="open"]')).toHaveCount(0);

  // Drag right vertex backward to 3d ago while left stays at 12d ago -> 9d range, shows past role
  await dragVertex(page, 'Opening history time', NOW - 3 * DAY);
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.timeline-window-desktop')).toHaveText('9d range');
  await expect(page.locator('[data-job-id="past"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(0);

  // Drag right vertex back to Live edge -> restores Live with current span (Last 12d)
  await dragVertex(page, 'Opening history time', NOW);
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.timeline-window-desktop')).toHaveText('Last 12d');
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(1);
  await expect(endSlider).toHaveAttribute('aria-valuenow', String(NOW));
});

test('known expiry removes pins between polls', async ({ page }) => {
  const state = await workspace(page);
  const requests = state.requests;
  await page.clock.fastForward(6500);
  await expect(page.locator('[data-job-id="expires"][data-state="open"]')).toHaveCount(0);
  expect(state.requests).toBe(requests);
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(1);
});

test('polling removes closed selections without changing surviving coordinates or zoom', async ({ page }) => {
  const state = await workspace(page);
  await selectPreset(page, 'All open');
  await expect(page.locator('.gmap-pin[data-state="open"]')).toHaveCount(4);
  await page.getByRole('button', { name: 'Zoom in (+)', exact: true }).click();
  await page.clock.runFor(500);
  await page.locator('[data-job-id="steady"]').focus();
  await page.locator('[data-job-id="steady"]').press('Enter');
  await expect(page.locator('.gmap-place-card')).toBeVisible();
  await page.clock.runFor(700);
  const transform = await page.locator('.gmap-transform-content').getAttribute('style');
  const position = await page.locator('[data-job-id="survivor"]').getAttribute('style');
  state.closed.add('steady');
  await page.clock.fastForward(15000);
  await expect(page.locator('[data-job-id="steady"][data-state="open"]')).toHaveCount(0);
  await expect(page.locator('.gmap-place-card[data-state="open"]')).toHaveCount(0);
  expect(await page.locator('.gmap-transform-content').getAttribute('style')).toBe(transform);
  expect(await page.locator('[data-job-id="survivor"]').getAttribute('style')).toBe(position);
});

test('historical scrubbing restores closed jobs and paused playback does not drift', async ({ page }) => {
  await workspace(page);
  await selectPreset(page, 'All open');
  await dragVertex(page, 'Opening history time', NOW - 3 * DAY);
  await expect(page.locator('[data-job-id="past"][data-state="open"]')).toHaveCount(1);
  await expect(page.locator('[data-job-id="expires"][data-state="open"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Play timeline', exact: true }).click();
  await page.clock.runFor(300);
  await page.getByRole('button', { name: 'Pause timeline', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Opening history time' });
  const paused = await slider.getAttribute('aria-valuenow');
  await page.clock.fastForward(1500);
  expect(await slider.getAttribute('aria-valuenow')).toBe(paused);
  await slider.press('End');
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-job-id="past"][data-state="open"]')).toHaveCount(0);
});

test('failed polls keep cached jobs and show a recoverable error', async ({ page }) => {
  const state = await workspace(page);
  state.fail = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('alert')).toContainText('Live updates paused');
  await expect(page.locator('[data-job-id="recent2h"][data-state="open"]')).toHaveCount(1);
  state.fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('timeline, popover, and zoom controls remain reachable across viewport sizes', async ({ page }) => {
  await workspace(page);
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [320, 640], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(500);
    const hidden = await page.locator('.job-timeline button,.job-timeline [role="slider"],.gmap-ctrl-btn').evaluateAll((nodes) =>
      nodes.filter((node) => {
        const r = node.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || !node.contains(hit);
      }).map((node) => node.getAttribute('aria-label') || node.textContent),
    );
    expect(hidden, `${width}x${height}`).toEqual([]);
    const overlap = await page.evaluate(() => {
      const bar = document.querySelector('.job-timeline')!.getBoundingClientRect();
      const others = ['.gmap-ctrl-cluster', '.gmap-explore-trigger-wrap', '.gmap-status-cluster'];
      return {
        slim: bar.height <= 60 && bar.bottom === innerHeight,
        covered: others.filter((selector) => {
          const r = document.querySelector(selector)!.getBoundingClientRect();
          return r.bottom > bar.top && r.top < bar.bottom;
        }),
      };
    });
    expect(overlap, `${width}x${height}`).toEqual({ slim: true, covered: [] });
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator('.timeline-window-btn').click();
  const popBox = await page.getByRole('dialog', { name: 'Timeframe Window' }).boundingBox();
  expect(popBox).not.toBeNull();
  expect(popBox!.x).toBeGreaterThanOrEqual(0);
  expect(popBox!.x + popBox!.width).toBeLessThanOrEqual(320);
  expect(popBox!.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Timeframe Window' })).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('button', { name: 'Play timeline', exact: true })).toBeDisabled();
  await page.getByRole('slider', { name: 'Opening history time' }).press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('dots keep the original look: no extra graph chrome is added', async ({ page }) => {
  await workspace(page);
  await expect(page.locator('.pin-body .company-mark')).toHaveCount(2);
  await expect(page.locator('.pin-score-badge')).toHaveCount(2);
  await expect(page.locator('.gmap-corner-watermark')).toHaveCount(4);
  await expect(page.locator('.graph-key, .graph-density-cell, .opportunity-graph')).toHaveCount(0);
});
