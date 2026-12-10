import type { ApiJob } from './api';

export const HISTORY_SECONDS = 30 * 86400;
export const MIN_WINDOW_SECONDS = 60;

export type TimelinePreset = 'all' | '2h' | '6h' | '24h' | '2d' | '7d' | 'rolling' | 'custom';

export interface TimelineWindow {
  preset: TimelinePreset;
  /** Duration in seconds for preset === 'rolling'. */
  duration?: number;
  /** Epoch seconds for preset === 'custom'. */
  from?: number;
  to?: number;
  /** Keep roles that opened in [from, to] even if closed/expired before `to`. */
  includeClosed?: boolean;
}

export interface TimelineBounds {
  from: number | null;
  to: number;
  includeClosed: boolean;
}

export const DEFAULT_TIMELINE_WINDOW: TimelineWindow = {
  preset: '7d',
  includeClosed: false,
};

export const TIMELINE_PRESET_SECONDS: Record<'2h' | '6h' | '24h' | '2d' | '7d', number> = {
  '2h': 2 * 3600,
  '6h': 6 * 3600,
  '24h': 24 * 3600,
  '2d': 2 * 86400,
  '7d': 7 * 86400,
};

export function resolveTimelineBounds(
  window: TimelineWindow,
  now: number,
  cursor: number | null,
): TimelineBounds {
  if (window.preset === 'custom') {
    const rawTo = window.to ?? now;
    const rawFrom = window.from ?? Math.max(now - HISTORY_SECONDS, rawTo - TIMELINE_PRESET_SECONDS['7d']);
    return {
      from: Math.min(rawFrom, rawTo),
      to: Math.max(rawFrom, rawTo),
      includeClosed: Boolean(window.includeClosed),
    };
  }
  const at = cursor ?? now;
  if (window.preset === 'all') {
    return { from: null, to: at, includeClosed: false };
  }
  const span = window.preset === 'rolling'
    ? Math.max(MIN_WINDOW_SECONDS, window.duration ?? TIMELINE_PRESET_SECONDS['7d'])
    : TIMELINE_PRESET_SECONDS[window.preset];
  return {
    from: at - span,
    to: at,
    includeClosed: Boolean(window.includeClosed),
  };
}

export function formatDurationLabel(seconds: number): { desktop: string; mobile: string } {
  const sec = Math.max(MIN_WINDOW_SECONDS, seconds);
  if (sec < 3600) {
    const mins = Math.max(1, Math.round(sec / 60));
    return { desktop: `${mins}m`, mobile: `${mins}m` };
  }
  if (sec < 2 * 86400) {
    const totalMins = Math.round(sec / 60);
    const hours = Math.floor(totalMins / 60);
    const remMins = totalMins % 60;
    if (hours < 6 && remMins >= 5) {
      return { desktop: `${hours}h ${remMins}m`, mobile: `${hours}h` };
    }
    const roundedHours = Math.max(1, Math.round(sec / 3600));
    if (roundedHours === 48) return { desktop: '2d', mobile: '2d' };
    return { desktop: `${roundedHours}h`, mobile: `${roundedHours}h` };
  }
  const totalHours = Math.round(sec / 3600);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (remHours === 0) {
    return { desktop: `${days}d`, mobile: `${days}d` };
  }
  if (days < 7) {
    return { desktop: `${days}d ${remHours}h`, mobile: `${days}d` };
  }
  const roundedDays = Math.round(sec / 86400);
  return { desktop: `${roundedDays}d`, mobile: `${roundedDays}d` };
}

export function formatTimelineButtonLabel(
  window: TimelineWindow,
  bounds: TimelineBounds,
  isLive: boolean,
): { desktop: string; mobile: string } {
  if (window.preset === 'all' || bounds.from == null) {
    return { desktop: 'All open', mobile: 'All' };
  }
  const dur = formatDurationLabel(bounds.to - bounds.from);
  if (isLive) {
    return { desktop: `Last ${dur.desktop}`, mobile: dur.mobile };
  }
  return { desktop: `${dur.desktop} range`, mobile: dur.mobile };
}

export function isJobActiveAt(job: ApiJob, at: number): boolean {
  return isJobInTimelineWindow(job, { from: null, to: at, includeClosed: false });
}

export function isJobInTimelineWindow(job: ApiJob, bounds: TimelineBounds): boolean {
  const periods = job.periods ?? [{ opened_at: job.first_seen, closed_at: job.closed_at }];
  return periods.some((period) => {
    if (period.opened_at == null || period.opened_at > bounds.to) return false;
    if (bounds.from != null && period.opened_at < bounds.from) return false;
    if (bounds.from != null && bounds.includeClosed) return true;
    const end = period.closed_at ?? job.expires_at ?? job.deadline_at;
    return end == null || bounds.to < end;
  });
}
