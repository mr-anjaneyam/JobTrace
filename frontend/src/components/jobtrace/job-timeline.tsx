import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { CalendarClock, ChevronUp, Pause, Play, Radio, X } from 'lucide-react';
import {
  DEFAULT_TIMELINE_WINDOW,
  HISTORY_SECONDS,
  MIN_WINDOW_SECONDS,
  TIMELINE_PRESET_SECONDS,
  formatTimelineButtonLabel,
  resolveTimelineBounds,
  type TimelineWindow,
} from '@/lib/timeline';
import '@/timeline.css';

type Props = {
  now: number;
  value: number | null;
  onChange: (value: number | null) => void;
  window: TimelineWindow;
  onWindowChange: (window: TimelineWindow) => void;
  count: number;
  loading: boolean;
  truncated: boolean;
};

type PresetChoice = 'all' | '2h' | '6h' | '24h' | '2d' | '7d' | 'custom';

const PRESET_OPTIONS: { value: PresetChoice; label: string }[] = [
  { value: 'all', label: 'All open' },
  { value: '2h', label: '2h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
  { value: '2d', label: '2d' },
  { value: '7d', label: '7d' },
  { value: 'custom', label: 'Custom' },
];

const dateLabel = (value: number) => new Date(value * 1000).toLocaleString([], {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function toLocalInputValue(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, y, m, d, h, min] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), 0, 0);
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms / 1000 : null;
}

function matchingPresetChoice(win: TimelineWindow): PresetChoice {
  if (win.preset === 'rolling') {
    const dur = win.duration ?? 0;
    for (const key of ['2h', '6h', '24h', '2d', '7d'] as const) {
      if (Math.abs(dur - TIMELINE_PRESET_SECONDS[key]) <= 60) return key;
    }
    return 'custom';
  }
  return win.preset;
}

export function JobTimeline({
  now,
  value,
  onChange,
  window: timelineWindow,
  onWindowChange,
  count,
  loading,
  truncated,
}: Props) {
  const [playing, setPlaying] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draggingKind, setDraggingKind] = useState<'start' | 'end' | 'range' | null>(null);

  const start = now - HISTORY_SECONDS;
  const bounds = useMemo(
    () => resolveTimelineBounds(timelineWindow, now, value),
    [timelineWindow, now, value],
  );
  const isLive = value === null && timelineWindow.preset !== 'custom';
  const at = Math.max(start, Math.min(now, timelineWindow.preset === 'custom' ? bounds.to : (value ?? now)));
  const leftEpoch = bounds.from == null ? start : Math.max(start, Math.min(at, bounds.from));

  const [draftPreset, setDraftPreset] = useState<PresetChoice>(() => matchingPresetChoice(timelineWindow));
  const [draftFrom, setDraftFrom] = useState(() => toLocalInputValue(leftEpoch));
  const [draftTo, setDraftTo] = useState(() => toLocalInputValue(bounds.to));
  const [draftIncludeClosed, setDraftIncludeClosed] = useState(Boolean(timelineWindow.includeClosed));
  const [draftError, setDraftError] = useState<string | null>(null);

  const cursor = useRef(value);
  const end = useRef(now);
  const windowRef = useRef(timelineWindow);
  const boundsRef = useRef(bounds);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    kind: 'start' | 'end' | 'range';
    anchorEpoch: number;
    initFrom: number;
    initTo: number;
  } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fromInputRef = useRef<HTMLInputElement>(null);

  cursor.current = value;
  end.current = now;
  windowRef.current = timelineWindow;
  boundsRef.current = bounds;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      setReducedMotion(media.matches);
      if (media.matches) setPlaying(false);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setPopoverOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  useEffect(() => {
    if (!playing) return;
    let frame: number;
    let previous = performance.now();
    const animate = (time: number) => {
      if (time - previous >= 32) {
        const dt = time - previous;
        previous = time;
        const win = windowRef.current;
        if (win.preset === 'custom') {
          const curBounds = boundsRef.current;
          const span = Math.max(MIN_WINDOW_SECONDS, curBounds.to - (curBounds.from ?? curBounds.to - 7 * 86400));
          const winStart = end.current - HISTORY_SECONDS;
          const next = Math.max(winStart, curBounds.to) + dt * HISTORY_SECONDS / 30000;
          if (next >= end.current) {
            onChange(null);
            onWindowChange({ preset: 'rolling', duration: span, includeClosed: Boolean(win.includeClosed) });
            setPlaying(false);
            return;
          }
          onWindowChange({ ...win, from: next - span, to: next });
        } else {
          const next = (cursor.current ?? end.current - HISTORY_SECONDS)
            + dt * HISTORY_SECONDS / 30000;
          if (next >= end.current) {
            onChange(null);
            setPlaying(false);
            return;
          }
          cursor.current = next;
          onChange(next);
        }
      }
      frame = requestAnimationFrame(animate);
    };
    const pauseWhenHidden = () => { if (document.hidden) setPlaying(false); };
    frame = requestAnimationFrame(animate);
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
    };
  }, [playing, onChange, onWindowChange]);

  const goLive = () => {
    setPlaying(false);
    onChange(null);
    if (timelineWindow.preset === 'custom') {
      const span = Math.max(MIN_WINDOW_SECONDS, bounds.to - (bounds.from ?? bounds.to - 7 * 86400));
      onWindowChange({
        preset: 'rolling',
        duration: span,
        includeClosed: Boolean(timelineWindow.includeClosed),
      });
    }
  };

  const applyLeftVertex = (nextFrom: number) => {
    setPlaying(false);
    const currentEnd = isLive ? now : bounds.to;
    const clampedFrom = Math.max(start, Math.min(currentEnd - MIN_WINDOW_SECONDS, nextFrom));
    if (isLive) {
      onWindowChange({
        preset: 'rolling',
        duration: Math.max(MIN_WINDOW_SECONDS, now - clampedFrom),
        includeClosed: Boolean(timelineWindow.includeClosed),
      });
    } else {
      onChange(null);
      onWindowChange({
        preset: 'custom',
        from: clampedFrom,
        to: currentEnd,
        includeClosed: Boolean(timelineWindow.includeClosed),
      });
    }
  };

  const applyRightVertex = (nextTo: number, snapNearLive = false) => {
    setPlaying(false);
    const snapCutoff = snapNearLive ? now - Math.max(MIN_WINDOW_SECONDS, HISTORY_SECONDS * 0.004) : now;
    if (nextTo >= snapCutoff) {
      goLive();
      return;
    }
    if (timelineWindow.preset === 'all') {
      onChange(Math.max(start, nextTo));
      return;
    }
    const currentStart = bounds.from ?? start;
    const clampedTo = Math.max(currentStart + MIN_WINDOW_SECONDS, Math.min(now, nextTo));
    onChange(null);
    onWindowChange({
      preset: 'custom',
      from: currentStart,
      to: clampedTo,
      includeClosed: Boolean(timelineWindow.includeClosed),
    });
  };

  const xToEpoch = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return now;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return start + ratio * HISTORY_SECONDS;
  };

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (loading || event.button !== 0) return;
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    event.preventDefault();
    const startPx = rect.left + (windowStartPct / 100) * rect.width;
    const endPx = rect.left + (windowEndPct / 100) * rect.width;
    const x = event.clientX;
    const hitLeft = Math.abs(x - startPx) <= 14;
    const hitRight = Math.abs(x - endPx) <= 14;

    let kind: 'start' | 'end' | 'range';
    let jumped = false;
    if (hitLeft && hitRight) {
      kind = x < (startPx + endPx) / 2 ? 'start' : 'end';
    } else if (hitLeft) {
      kind = 'start';
    } else if (hitRight) {
      kind = 'end';
    } else if (timelineWindow.preset !== 'all' && x > startPx + 14 && x < endPx - 14) {
      kind = 'range';
    } else {
      kind = Math.abs(x - startPx) <= Math.abs(x - endPx) ? 'start' : 'end';
      jumped = true;
    }

    const currentFrom = bounds.from ?? start;
    const currentTo = isLive ? now : bounds.to;
    dragRef.current = {
      kind,
      anchorEpoch: xToEpoch(x),
      initFrom: currentFrom,
      initTo: currentTo,
    };
    setDraggingKind(kind);
    event.currentTarget.setPointerCapture(event.pointerId);

    if (jumped) {
      if (kind === 'start') applyLeftVertex(xToEpoch(x));
      else applyRightVertex(xToEpoch(x), true);
    }
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const epoch = xToEpoch(event.clientX);
    if (drag.kind === 'start') {
      applyLeftVertex(epoch);
    } else if (drag.kind === 'end') {
      applyRightVertex(epoch, true);
    } else {
      const span = Math.max(MIN_WINDOW_SECONDS, drag.initTo - drag.initFrom);
      const delta = epoch - drag.anchorEpoch;
      const nextFrom = Math.max(start, Math.min(now - span, drag.initFrom + delta));
      const nextTo = nextFrom + span;
      setPlaying(false);
      onChange(null);
      if (nextTo >= now - Math.max(MIN_WINDOW_SECONDS, HISTORY_SECONDS * 0.004)) {
        onWindowChange({
          preset: 'rolling',
          duration: span,
          includeClosed: Boolean(windowRef.current.includeClosed),
        });
      } else {
        onWindowChange({
          preset: 'custom',
          from: nextFrom,
          to: nextTo,
          includeClosed: Boolean(windowRef.current.includeClosed),
        });
      }
    }
  };

  const handleTrackPointerUp = () => {
    dragRef.current = null;
    setDraggingKind(null);
  };

  const handleLeftKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (loading) return;
    const curFrom = bounds.from ?? start;
    const maxLeft = (isLive ? now : bounds.to) - MIN_WINDOW_SECONDS;
    const target = event.key === 'Home' ? start
      : event.key === 'End' ? maxLeft
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? curFrom - 3600
      : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? curFrom + 3600
      : event.key === 'PageDown' ? curFrom - 86400
      : event.key === 'PageUp' ? curFrom + 86400
      : null;
    if (target !== null) {
      event.preventDefault();
      applyLeftVertex(target);
    }
  };

  const handleRightKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (loading) return;
    const minRight = timelineWindow.preset === 'all' ? start : (bounds.from ?? start) + MIN_WINDOW_SECONDS;
    const target = event.key === 'Home' ? minRight
      : event.key === 'End' ? now
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? at - 3600
      : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? at + 3600
      : event.key === 'PageDown' ? at - 86400
      : event.key === 'PageUp' ? at + 86400
      : null;
    if (target !== null) {
      event.preventDefault();
      applyRightVertex(target, false);
    }
  };

  const togglePopover = () => {
    if (!popoverOpen) {
      setDraftPreset(matchingPresetChoice(timelineWindow));
      setDraftFrom(toLocalInputValue(leftEpoch));
      setDraftTo(toLocalInputValue(bounds.to));
      setDraftIncludeClosed(Boolean(timelineWindow.includeClosed));
      setDraftError(null);
    }
    setPopoverOpen((open) => !open);
  };

  const handleSelectPreset = (preset: PresetChoice) => {
    setDraftPreset(preset);
    setDraftError(null);
    if (preset === 'custom') {
      setTimeout(() => fromInputRef.current?.focus(), 0);
      return;
    }
    setPlaying(false);
    onChange(null);
    if (preset === 'all') {
      onWindowChange({ preset: 'all', includeClosed: false });
      setPopoverOpen(false);
      return;
    }
    onWindowChange({ preset, includeClosed: draftIncludeClosed });
    setPopoverOpen(false);
  };

  const handleIncludeClosedChange = (includeClosed: boolean) => {
    setDraftIncludeClosed(includeClosed);
    if (timelineWindow.preset !== 'all') {
      onWindowChange({ ...timelineWindow, includeClosed });
    }
  };

  const handleApply = () => {
    if (draftPreset === 'custom') {
      const parsedFrom = fromLocalInputValue(draftFrom);
      const parsedTo = fromLocalInputValue(draftTo);
      if (parsedFrom == null || parsedTo == null) {
        setDraftError('Enter valid start and end times.');
        return;
      }
      if (parsedFrom > parsedTo) {
        setDraftError('Start time must be before end time.');
        return;
      }
      setPlaying(false);
      onChange(null);
      onWindowChange({
        preset: 'custom',
        from: parsedFrom,
        to: parsedTo,
        includeClosed: draftIncludeClosed,
      });
      setPopoverOpen(false);
      return;
    }
    setPlaying(false);
    onChange(null);
    if (draftPreset === 'all') {
      onWindowChange({ preset: 'all', includeClosed: false });
    } else {
      onWindowChange({ preset: draftPreset, includeClosed: draftIncludeClosed });
    }
    setPopoverOpen(false);
  };

  const handleReset = () => {
    setPlaying(false);
    onChange(null);
    onWindowChange(DEFAULT_TIMELINE_WINDOW);
    setPopoverOpen(false);
  };

  const buttonLabel = formatTimelineButtonLabel(timelineWindow, bounds, isLive);
  const label = timelineWindow.preset === 'custom'
    ? `${dateLabel(bounds.from ?? start)} - ${dateLabel(bounds.to)}`
    : isLive
      ? 'Live'
      : dateLabel(at);

  const windowEndPct = Math.max(0, Math.min(100, ((at - start) / HISTORY_SECONDS) * 100));
  const windowStartPct = bounds.from == null
    ? 0
    : Math.max(0, Math.min(windowEndPct, ((bounds.from - start) / HISTORY_SECONDS) * 100));

  const countWord = timelineWindow.includeClosed && timelineWindow.preset !== 'all' ? 'shown' : 'open';
  const countText = loading ? 'Loading...' : `${count} ${countWord}${truncated ? ' (limited)' : ''}`;
  const isBounded = timelineWindow.preset !== 'all';

  return (
    <>
      {popoverOpen && (
        <div
          ref={popoverRef}
          className="timeline-popover"
          role="dialog"
          aria-label="Timeframe Window"
        >
          <div className="timeline-popover-head">
            <div>
              <h4 className="timeline-popover-title">Timeframe Window</h4>
              <p className="timeline-popover-sub">Filter roles by when they opened</p>
            </div>
            <button
              type="button"
              className="timeline-popover-close"
              onClick={() => setPopoverOpen(false)}
              aria-label="Close timeframe window"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="timeline-preset-grid" role="group" aria-label="Timeframe presets">
            {PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`timeline-preset-chip ${draftPreset === opt.value ? 'is-active' : ''}`}
                aria-pressed={draftPreset === opt.value}
                onClick={() => handleSelectPreset(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="timeline-range-fields">
            <div className="timeline-field">
              <label htmlFor="timeline-from">From</label>
              <input
                ref={fromInputRef}
                id="timeline-from"
                type="datetime-local"
                value={draftFrom}
                onChange={(event) => {
                  setDraftFrom(event.target.value);
                  setDraftPreset('custom');
                  setDraftError(null);
                }}
              />
            </div>

            <div className="timeline-field">
              <div className="timeline-field-row">
                <label htmlFor="timeline-to">To</label>
                <button
                  type="button"
                  className="timeline-now-btn"
                  onClick={() => {
                    setDraftTo(toLocalInputValue(now));
                    setDraftPreset('custom');
                    setDraftError(null);
                  }}
                >
                  Now
                </button>
              </div>
              <input
                id="timeline-to"
                type="datetime-local"
                value={draftTo}
                onChange={(event) => {
                  setDraftTo(event.target.value);
                  setDraftPreset('custom');
                  setDraftError(null);
                }}
              />
            </div>

            {draftError && <p className="timeline-popover-error" role="alert">{draftError}</p>}
          </div>

          <div className="timeline-scope-list">
            <label className={`timeline-scope-option ${draftPreset === 'all' ? 'is-disabled' : ''}`}>
              <input
                type="radio"
                name="timeline-scope"
                checked={!draftIncludeClosed || draftPreset === 'all'}
                disabled={draftPreset === 'all'}
                onChange={() => handleIncludeClosedChange(false)}
              />
              <span>Still open at end time</span>
            </label>
            <label className={`timeline-scope-option ${draftPreset === 'all' ? 'is-disabled' : ''}`}>
              <input
                type="radio"
                name="timeline-scope"
                checked={draftIncludeClosed && draftPreset !== 'all'}
                disabled={draftPreset === 'all'}
                onChange={() => handleIncludeClosedChange(true)}
              />
              <span>Include closed in range</span>
            </label>
          </div>

          <div className="timeline-popover-foot">
            <button type="button" className="timeline-reset-btn" onClick={handleReset}>
              Reset to 7d
            </button>
            <button type="button" className="timeline-apply-btn" onClick={handleApply}>
              Apply
            </button>
          </div>
        </div>
      )}

      <section className="job-timeline" aria-label="Opening history">
        <button
          className="timeline-play"
          aria-label={playing ? 'Pause timeline' : 'Play timeline'}
          disabled={loading || reducedMotion}
          title={reducedMotion ? 'Playback is off for reduced motion; use the slider' : 'Replay the last 30 days'}
          onClick={() => {
            if (!playing) {
              if (timelineWindow.preset === 'custom') {
                if (at >= now - 1) {
                  const span = Math.max(3600, bounds.to - (bounds.from ?? bounds.to - 7 * 86400));
                  onWindowChange({ ...timelineWindow, from: start - span, to: start });
                }
              } else if (value === null) {
                onChange(start);
              }
            }
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </button>

        <span className="timeline-label" title={`${label} · ${countText}`}>
          <strong>{label}</strong>
          <span className="timeline-count" title={truncated ? 'History is limited to 4,000 jobs' : undefined}>
            {countText}
          </span>
        </span>

        <div
          ref={trackRef}
          className={`timeline-track ${loading ? 'is-disabled' : ''}`}
          style={{
            '--window-start': `${windowStartPct}%`,
            '--window-end': `${windowEndPct}%`,
          } as CSSProperties}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={handleTrackPointerUp}
        >
          <div className="timeline-rail" aria-hidden="true">
            <div className="timeline-range-fill" />
          </div>

          <div
            role="slider"
            tabIndex={loading ? -1 : 0}
            className={`timeline-vertex is-start ${draggingKind === 'start' ? 'is-dragging' : ''}`}
            aria-label="Opening window start"
            aria-disabled={loading || undefined}
            aria-valuemin={start}
            aria-valuemax={Math.max(start, at - MIN_WINDOW_SECONDS)}
            aria-valuenow={leftEpoch}
            aria-valuetext={`${timelineWindow.preset === 'all' ? 'All open' : dateLabel(leftEpoch)}, ${buttonLabel.desktop}`}
            onKeyDown={handleLeftKeyDown}
          />

          <div
            role="slider"
            tabIndex={loading ? -1 : 0}
            className={`timeline-vertex is-end ${draggingKind === 'end' ? 'is-dragging' : ''}`}
            aria-label="Opening history time"
            aria-disabled={loading || undefined}
            aria-valuemin={timelineWindow.preset === 'all' ? start : Math.min(now, leftEpoch + MIN_WINDOW_SECONDS)}
            aria-valuemax={now}
            aria-valuenow={at}
            aria-valuetext={`${label}, ${buttonLabel.desktop}, ${countText}`}
            onKeyDown={handleRightKeyDown}
          />
        </div>

        <button
          ref={triggerRef}
          type="button"
          className={`timeline-window-btn ${isBounded ? 'is-bounded' : ''}`}
          aria-label={`Timeframe window: ${buttonLabel.desktop}`}
          aria-expanded={popoverOpen}
          aria-haspopup="dialog"
          disabled={loading}
          onClick={togglePopover}
        >
          <CalendarClock size={14} aria-hidden="true" className="timeline-window-icon" />
          <span className="timeline-window-desktop">{buttonLabel.desktop}</span>
          <span className="timeline-window-mobile">{buttonLabel.mobile}</span>
          <ChevronUp size={13} aria-hidden="true" className={`timeline-window-chevron ${popoverOpen ? 'is-open' : ''}`} />
        </button>

        <button
          className={`timeline-live ${isLive ? 'is-live' : ''}`}
          onClick={goLive}
          aria-pressed={isLive}
          disabled={loading}
        >
          <Radio size={14} aria-hidden="true" /> Live
        </button>
      </section>
    </>
  );
}
