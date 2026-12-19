import React, { useMemo, useRef, useState } from 'react';
import type {
  LockscreenConfig,
  LockscreenWidgetBox,
  LockscreenWidgetId,
  LockscreenWidgetSettings,
} from '@hudumika/types';
import {
  DEFAULT_WIDGET_LAYOUTS,
  WIDGET_SIZE_LIMITS,
  clampWidgetBox,
  type LiveWeatherSnapshot,
  type ResolvedLockscreenConfig,
} from '../lib/lockscreen.js';
import { Icon, type IconName } from './Icon.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Label } from './ui/label.js';
import { Switch } from './ui/switch.js';
import './LockScreen.css';

export interface LockscreenContextData {
  today: string;
  countryCode: string;
  company: {
    name: string;
    foundedAt: string | null;
    daysActive: number;
    yearsActive: number;
    anniversaryDaysUntil: number | null;
    isAnniversaryToday: boolean;
  };
  holidays: {
    date: string;
    name: string;
    category: string;
    isDayOff: boolean;
    daysUntil: number;
    isToday: boolean;
  }[];
  celebrations: {
    kind: 'birthday' | 'work_anniversary';
    label: string;
    date: string;
    daysUntil: number;
    isToday: boolean;
    isSelf: boolean;
  }[];
  projectMilestones: {
    upcomingCount: number;
    dueThisWeekCount: number;
  };
}

export const WIDGET_META: Record<
  LockscreenWidgetId,
  { label: string; shortLabel: string; desc: string; icon: IconName }
> = {
  clock: {
    label: 'Clock & Date',
    shortLabel: 'Clock',
    desc: 'Time, date, custom label, and optional location pill',
    icon: 'clock',
  },
  weather: {
    label: 'Location & Live Weather',
    shortLabel: 'Weather',
    desc: 'Temperature, condition, humidity, and wind for your city',
    icon: 'mapPin',
  },
  calendar: {
    label: 'Calendar & Holidays',
    shortLabel: 'Calendar',
    desc: 'Mini monthly calendar grid and public holiday recognition',
    icon: 'calendar',
  },
  events: {
    label: 'Birthdays & Celebrations',
    shortLabel: 'Events',
    desc: 'Your birthday, teammate birthdays, anniversaries, and custom event',
    icon: 'star',
  },
  milestones: {
    label: 'Company & Custom Milestones',
    shortLabel: 'Milestones',
    desc: 'Workspace founding milestone, project milestones, and custom countdown',
    icon: 'award',
  },
};

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface DragResizeSession {
  mode: 'drag' | 'resize';
  dir?: ResizeDir;
  id: LockscreenWidgetId;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startBox: LockscreenWidgetBox;
  moved: boolean;
}

export interface LockWidgetsCanvasProps {
  config: ResolvedLockscreenConfig;
  now: Date;
  city: string;
  country: string;
  firstName: string;
  dateOfBirth?: string;
  onChangeDateOfBirth?: (dob: string) => void;
  weather: LiveWeatherSnapshot | null;
  lsContext: LockscreenContextData | null;
  waitingMeetings?: { count: number | null; next: string | null };
  editMode: boolean;
  preview?: boolean;
  selectedWidget: LockscreenWidgetId | null;
  onSelectWidget: (id: LockscreenWidgetId | null) => void;
  editingWidget: LockscreenWidgetId | null;
  onEditWidget: (id: LockscreenWidgetId | null) => void;
  onChangeConfig: (patch: Partial<LockscreenConfig>) => void;
  onInteractionStart?: () => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function formatRelativeDays(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 0) return `${Math.abs(days)}d ago`;
  return `in ${days}d`;
}

function toDisplayTemp(tempC: number, unit: 'C' | 'F'): string {
  if (unit === 'F') return `${Math.round((tempC * 9) / 5 + 32)}°F`;
  return `${tempC}°C`;
}

function buildMonthGrid(now: Date, mondayFirst: boolean): {
  monthName: string;
  headers: string[];
  cells: (number | null)[];
} {
  const year = now.getFullYear();
  const month = now.getMonth();
  const rawDow = new Date(year, month, 1).getDay(); // Sun = 0
  const firstDow = mondayFirst ? (rawDow + 6) % 7 : rawDow;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  return {
    monthName: now.toLocaleDateString([], { month: 'long', year: 'numeric' }),
    headers: mondayFirst ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'],
    cells,
  };
}

export function isWidgetEnabled(config: ResolvedLockscreenConfig, id: LockscreenWidgetId): boolean {
  if (id === 'calendar') return Boolean(config.widgets.calendar || config.widgets.holidays);
  return Boolean(config.widgets[id]);
}

export const LockWidgetsCanvas: React.FC<LockWidgetsCanvasProps> = ({
  config,
  now,
  city,
  country,
  firstName,
  dateOfBirth,
  onChangeDateOfBirth,
  weather,
  lsContext,
  waitingMeetings,
  editMode,
  preview = false,
  selectedWidget,
  onSelectWidget,
  editingWidget,
  onEditWidget,
  onChangeConfig,
  onInteractionStart,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<DragResizeSession | null>(null);
  const [activeId, setActiveId] = useState<LockscreenWidgetId | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ xCenter: boolean; yCenter: boolean }>({
    xCenter: false,
    yCenter: false,
  });

  const ws = config.widget_settings;
  const monthGrid = useMemo(
    () => buildMonthGrid(now, ws.calendar_monday_first),
    [now, ws.calendar_monday_first],
  );

  const todayHoliday = useMemo(
    () => lsContext?.holidays.find(h => h.isToday) ?? null,
    [lsContext?.holidays],
  );
  const nextHoliday = useMemo(
    () => lsContext?.holidays.find(h => h.daysUntil > 0) ?? null,
    [lsContext?.holidays],
  );
  const monthHolidayDays = useMemo(() => {
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-`;
    const map = new Map<number, string>();
    for (const h of lsContext?.holidays ?? []) {
      if (h.date.startsWith(ym)) {
        const d = Number(h.date.slice(8, 10));
        if (d >= 1 && d <= 31) map.set(d, h.name);
      }
    }
    return map;
  }, [lsContext?.holidays, now]);

  const selfBirthdayToday = useMemo(() => {
    if (lsContext?.celebrations.some(c => c.kind === 'birthday' && c.isSelf && c.isToday)) return true;
    if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return false;
    const md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return dateOfBirth.slice(5, 10) === md;
  }, [dateOfBirth, lsContext?.celebrations, now]);

  const customEventItem = useMemo(() => {
    const title = ws.custom_event.title.trim();
    const date = ws.custom_event.date.trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const targetMid = new Date(`${date}T00:00:00`).getTime();
    if (Number.isNaN(targetMid)) return null;
    const diff = Math.round((targetMid - todayMid) / 86_400_000);
    return { title, date, daysUntil: diff, isToday: diff === 0 };
  }, [now, ws.custom_event.date, ws.custom_event.title]);

  const customMilestoneItem = useMemo(() => {
    const title = config.custom_milestone.title.trim();
    const date = config.custom_milestone.date.trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const targetMid = new Date(`${date}T00:00:00`).getTime();
    if (Number.isNaN(targetMid)) return null;
    const diff = Math.round((targetMid - todayMid) / 86_400_000);
    return { title, date, daysUntil: diff, isToday: diff === 0 };
  }, [config.custom_milestone.date, config.custom_milestone.title, now]);

  const patchWidgetBox = (id: LockscreenWidgetId, nextBox: LockscreenWidgetBox) => {
    onChangeConfig({
      widget_layouts: {
        ...config.widget_layouts,
        [id]: clampWidgetBox(id, nextBox),
      },
    });
  };

  const patchWidgetSettings = (patch: Partial<LockscreenWidgetSettings>) => {
    onChangeConfig({
      widget_settings: {
        ...config.widget_settings,
        ...patch,
      },
    });
  };

  const hideWidget = (id: LockscreenWidgetId) => {
    if (id === 'calendar') {
      onChangeConfig({
        widgets: { ...config.widgets, calendar: false, holidays: false },
      });
    } else {
      onChangeConfig({
        widgets: { ...config.widgets, [id]: false },
      });
    }
    if (selectedWidget === id) onSelectWidget(null);
    if (editingWidget === id) onEditWidget(null);
  };

  const resetSingleWidget = (id: LockscreenWidgetId) => {
    patchWidgetBox(id, DEFAULT_WIDGET_LAYOUTS[id]);
  };

  const beginDragOrResize = (
    e: React.PointerEvent<HTMLElement>,
    id: LockscreenWidgetId,
    mode: 'drag' | 'resize',
    dir?: ResizeDir,
  ) => {
    if (!editMode || e.button !== 0) return;
    // Ignore clicks originating from toolbar buttons or form controls inside the widget
    const target = e.target as HTMLElement | null;
    if (mode === 'drag' && target?.closest('button, input, select, textarea, a, [data-no-drag]')) {
      return;
    }
    e.stopPropagation();
    onSelectWidget(id);

    sessionRef.current = {
      mode,
      dir,
      id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: { ...config.widget_layouts[id] },
      moved: false,
    };
    setActiveId(id);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveDragOrResize = (e: React.PointerEvent<HTMLElement>) => {
    const sess = sessionRef.current;
    const stage = stageRef.current;
    if (!sess || !stage || sess.pointerId !== e.pointerId) return;

    const pxDx = e.clientX - sess.startClientX;
    const pxDy = e.clientY - sess.startClientY;
    if (!sess.moved && Math.hypot(pxDx, pxDy) < 3) return;
    if (!sess.moved) {
      sess.moved = true;
      onInteractionStart?.();
    }

    const rect = stage.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const dxPct = (pxDx / rect.width) * 100;
    const dyPct = (pxDy / rect.height) * 100;

    if (sess.mode === 'drag') {
      let nextX = sess.startBox.x + dxPct;
      let nextY = sess.startBox.y + dyPct;
      const centerX = nextX + sess.startBox.w / 2;
      const centerY = nextY + sess.startBox.h / 2;
      const snapX = Math.abs(centerX - 50) <= 1.2;
      const snapY = Math.abs(centerY - 50) <= 1.2;
      if (snapX) nextX = 50 - sess.startBox.w / 2;
      if (snapY) nextY = 50 - sess.startBox.h / 2;
      setSnapGuides({ xCenter: snapX, yCenter: snapY });
      patchWidgetBox(sess.id, {
        x: nextX,
        y: nextY,
        w: sess.startBox.w,
        h: sess.startBox.h,
      });
      return;
    }

    // Resize mode across 8 directions
    const dir = sess.dir || 'se';
    const lim = WIDGET_SIZE_LIMITS[sess.id];
    let { x, y, w, h } = sess.startBox;

    if (dir.includes('e')) {
      w = Math.min(lim.maxW, Math.max(lim.minW, sess.startBox.w + dxPct));
    }
    if (dir.includes('s')) {
      h = Math.min(lim.maxH, Math.max(lim.minH, sess.startBox.h + dyPct));
    }
    if (dir.includes('w')) {
      const rightEdge = sess.startBox.x + sess.startBox.w;
      const proposedW = Math.min(lim.maxW, Math.max(lim.minW, sess.startBox.w - dxPct));
      x = rightEdge - proposedW;
      w = proposedW;
    }
    if (dir.includes('n')) {
      const bottomEdge = sess.startBox.y + sess.startBox.h;
      const proposedH = Math.min(lim.maxH, Math.max(lim.minH, sess.startBox.h - dyPct));
      y = bottomEdge - proposedH;
      h = proposedH;
    }

    patchWidgetBox(sess.id, { x, y, w, h });
  };

  const endDragOrResize = (e: React.PointerEvent<HTMLElement>) => {
    const sess = sessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    sessionRef.current = null;
    setActiveId(null);
    setSnapGuides({ xCenter: false, yCenter: false });
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const visibleWidgets = useMemo(
    () => config.widget_order.filter(id => isWidgetEnabled(config, id)),
    [config],
  );

  const effectiveCity = ws.weather_city_override.trim() || weather?.city || city;

  const renderWidgetContent = (id: LockscreenWidgetId) => {
    if (id === 'clock') {
      const timeStr = now.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        ...(ws.clock_seconds ? { second: '2-digit' } : {}),
        hour12: !ws.clock_24h,
      });
      const showLocInClock = ws.clock_show_location || !config.widgets.weather;
      return (
        <div className="ls-wbody ls-wbody-clock">
          <div className="ls-wclock-top">
            <span className="ls-wclock-date">
              {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
            {ws.clock_label.trim() && <span className="ls-widget-tag">{ws.clock_label.trim()}</span>}
          </div>
          <div className="ls-wclock-time">{timeStr}</div>
          {(showLocInClock || (config.widgets.holidays && todayHoliday)) && (
            <div className="ls-wclock-chips">
              {showLocInClock && (
                <span className="ls-wclock-chip">
                  <Icon name="mapPin" size={11} />
                  <span>{[effectiveCity, country !== 'Other' ? country : ''].filter(Boolean).join(', ')}</span>
                </span>
              )}
              {config.widgets.holidays && todayHoliday && (
                <span className="ls-wclock-chip is-accent">
                  <Icon name="flag" size={11} />
                  <span>{todayHoliday.name}</span>
                </span>
              )}
            </div>
          )}
        </div>
      );
    }

    if (id === 'weather') {
      return (
        <div className="ls-wbody ls-wbody-weather">
          <header className="ls-widget-hd">
            <span className="ls-widget-title">
              <Icon name="mapPin" size={12} />
              <span>{effectiveCity}</span>
            </span>
            <span className="ls-widget-tag">{country !== 'Other' ? country : 'Local'}</span>
          </header>
          {weather ? (
            <div className="ls-wx-body">
              <div className="ls-wx-main">
                <span className="ls-wx-temp">{toDisplayTemp(weather.tempC, ws.weather_unit)}</span>
                <div className="ls-wx-cond">
                  <span className="ls-wx-cond-label">
                    <Icon name={weather.icon} size={13} />
                    {weather.condition}
                  </span>
                  <span className="ls-wx-feels">
                    Feels {toDisplayTemp(weather.feelsLikeC, ws.weather_unit)}
                  </span>
                </div>
              </div>
              {ws.weather_detailed && (
                <div className="ls-wx-stats">
                  <span>Humidity {weather.humidity}%</span>
                  <span>Wind {weather.windKmh} km/h</span>
                </div>
              )}
            </div>
          ) : (
            <div className="ls-widget-empty">Recognizing weather for {effectiveCity}…</div>
          )}
        </div>
      );
    }

    if (id === 'calendar') {
      return (
        <div className="ls-wbody ls-wbody-calendar">
          <header className="ls-widget-hd">
            <span className="ls-widget-title">
              <Icon name="calendar" size={12} />
              <span>{monthGrid.monthName}</span>
            </span>
            <span className="ls-widget-tag">
              {todayHoliday ? 'Holiday' : now.toLocaleDateString([], { weekday: 'short' })}
            </span>
          </header>

          {config.widgets.calendar && (
            <div className="ls-cal-grid" aria-hidden="true">
              {monthGrid.headers.map((d, i) => (
                <span key={i} className="ls-cal-dow">{d}</span>
              ))}
              {monthGrid.cells.map((day, idx) => {
                if (!day) return <span key={`e-${idx}`} className="ls-cal-cell is-empty" />;
                const isToday = day === now.getDate();
                const holidayName = monthHolidayDays.get(day);
                return (
                  <span
                    key={day}
                    title={holidayName || undefined}
                    className={`ls-cal-cell${isToday ? ' is-today' : ''}${holidayName ? ' is-holiday' : ''}`}
                  >
                    {day}
                  </span>
                );
              })}
            </div>
          )}

          {config.widgets.holidays && (todayHoliday || nextHoliday) && (
            <div className="ls-holiday-strip">
              <Icon name="flag" size={12} />
              <div className="ls-holiday-text">
                <strong>{(todayHoliday ?? nextHoliday)!.name}</strong>
                <span>
                  {todayHoliday
                    ? (todayHoliday.isDayOff ? 'Today · Public holiday' : 'Today · Observance')
                    : `${formatRelativeDays(nextHoliday!.daysUntil)} · ${new Date(`${nextHoliday!.date}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`}
                </span>
              </div>
            </div>
          )}
        </div>
      );
    }

    if (id === 'events') {
      const otherCelebrations = (lsContext?.celebrations ?? []).filter(
        c => !(c.kind === 'birthday' && c.isSelf && c.isToday),
      );
      return (
        <div className="ls-wbody ls-wbody-list">
          <header className="ls-widget-hd">
            <span className="ls-widget-title">
              <Icon name="star" size={12} />
              <span>Birthdays &amp; Events</span>
            </span>
            <span className="ls-widget-tag">
              {waitingMeetings?.count ? `${waitingMeetings.count} today` : 'Schedule'}
            </span>
          </header>
          <ul className="ls-ms-list">
            {selfBirthdayToday && (
              <li className="ls-ms-item is-highlight">
                <Icon name="star" size={13} />
                <div className="ls-ms-body">
                  <strong>Happy Birthday, {firstName}!</strong>
                  <span>Wishing you a great year ahead</span>
                </div>
                <span className="ls-ms-pill">Today</span>
              </li>
            )}

            {customEventItem && (
              <li className={`ls-ms-item${customEventItem.isToday ? ' is-highlight' : ''}`}>
                <Icon name="calendar" size={13} />
                <div className="ls-ms-body">
                  <strong>{customEventItem.title}</strong>
                  <span>
                    {new Date(`${customEventItem.date}T00:00:00`).toLocaleDateString([], {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                </div>
                <span className="ls-ms-pill">{formatRelativeDays(customEventItem.daysUntil)}</span>
              </li>
            )}

            {otherCelebrations.slice(0, 3).map((c, idx) => (
              <li key={`${c.kind}-${idx}`} className={`ls-ms-item${c.isToday ? ' is-highlight' : ''}`}>
                <Icon name={c.kind === 'birthday' ? 'star' : 'award'} size={13} />
                <div className="ls-ms-body">
                  <strong>{c.label}</strong>
                  <span>
                    {new Date(`${c.date}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}
                  </span>
                </div>
                <span className="ls-ms-pill">{formatRelativeDays(c.daysUntil)}</span>
              </li>
            ))}

            {!selfBirthdayToday && !customEventItem && otherCelebrations.length === 0 && (
              <li className="ls-ms-item">
                <Icon name="calendar" size={13} />
                <div className="ls-ms-body">
                  <strong>
                    {waitingMeetings?.count
                      ? `${plural(waitingMeetings.count, 'event')} scheduled today`
                      : 'No birthdays this week'}
                  </strong>
                  <span>
                    {waitingMeetings?.next
                      ? `Next at ${waitingMeetings.next}`
                      : 'Click edit to add a birthday or event'}
                  </span>
                </div>
              </li>
            )}
          </ul>
        </div>
      );
    }

    // 'milestones'
    return (
      <div className="ls-wbody ls-wbody-list">
        <header className="ls-widget-hd">
          <span className="ls-widget-title">
            <Icon name="award" size={12} />
            <span>Company Milestones</span>
          </span>
          {lsContext?.company?.name && (
            <span className="ls-widget-tag">{lsContext.company.name}</span>
          )}
        </header>
        <ul className="ls-ms-list">
          {customMilestoneItem && (
            <li className={`ls-ms-item${customMilestoneItem.isToday ? ' is-highlight' : ''}`}>
              <Icon name="target" size={13} />
              <div className="ls-ms-body">
                <strong>{customMilestoneItem.title}</strong>
                <span>
                  {new Date(`${customMilestoneItem.date}T00:00:00`).toLocaleDateString([], {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </div>
              <span className="ls-ms-pill">{formatRelativeDays(customMilestoneItem.daysUntil)}</span>
            </li>
          )}

          {lsContext?.company && (
            <li className={`ls-ms-item${lsContext.company.isAnniversaryToday ? ' is-highlight' : ''}`}>
              <Icon name="building" size={13} />
              <div className="ls-ms-body">
                <strong>
                  {lsContext.company.isAnniversaryToday
                    ? `${lsContext.company.name} Anniversary!`
                    : `${lsContext.company.name}`}
                </strong>
                <span>
                  {lsContext.company.yearsActive >= 1
                    ? `${plural(lsContext.company.yearsActive, 'year')} · Day ${lsContext.company.daysActive.toLocaleString()} active`
                    : `Day ${lsContext.company.daysActive.toLocaleString()} in operation`}
                </span>
              </div>
              {lsContext.company.anniversaryDaysUntil !== null &&
                lsContext.company.anniversaryDaysUntil <= 30 && (
                  <span className="ls-ms-pill">
                    {formatRelativeDays(lsContext.company.anniversaryDaysUntil)}
                  </span>
                )}
            </li>
          )}

          {(lsContext?.projectMilestones.upcomingCount ?? 0) > 0 && (
            <li className="ls-ms-item">
              <Icon name="flag" size={13} />
              <div className="ls-ms-body">
                <strong>Project Milestones</strong>
                <span>
                  {lsContext!.projectMilestones.dueThisWeekCount > 0
                    ? `${plural(lsContext!.projectMilestones.dueThisWeekCount, 'milestone')} due this week`
                    : `${plural(lsContext!.projectMilestones.upcomingCount, 'open milestone')} scheduled`}
                </span>
              </div>
              <span className="ls-ms-pill">{lsContext!.projectMilestones.upcomingCount}</span>
            </li>
          )}

          {!customMilestoneItem && !lsContext?.company && (
            <li className="ls-ms-item">
              <Icon name="target" size={13} />
              <div className="ls-ms-body">
                <strong>Workspace Milestones</strong>
                <span>Click edit to set a launch or company milestone</span>
              </div>
            </li>
          )}
        </ul>
      </div>
    );
  };

  const RESIZE_DIRS: ResizeDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  return (
    <div
      ref={stageRef}
      className={`ls-wcanvas${editMode ? ' is-editing' : ''}${preview ? ' is-preview' : ''}`}
      onPointerDown={e => {
        if (e.target === e.currentTarget) {
          onSelectWidget(null);
        }
      }}
    >
      {/* Magnetic Center Alignment Guides */}
      {snapGuides.xCenter && <div className="ls-snap-line is-x" aria-hidden="true" />}
      {snapGuides.yCenter && <div className="ls-snap-line is-y" aria-hidden="true" />}

      {visibleWidgets.map((id, orderIdx) => {
        const box = config.widget_layouts[id] ?? DEFAULT_WIDGET_LAYOUTS[id];
        const isSelected = editMode && (selectedWidget === id || activeId === id);
        return (
          <section
            key={id}
            data-widget-id={id}
            aria-label={WIDGET_META[id].label}
            className={`ls-widget ls-wcard${isSelected ? ' is-selected' : ''}${activeId === id ? ' is-active' : ''}`}
            style={{
              left: `${box.x}%`,
              top: `${box.y}%`,
              width: `${box.w}%`,
              height: `${box.h}%`,
              zIndex: isSelected ? 12 : 4 + orderIdx,
            }}
            onPointerDown={editMode ? e => beginDragOrResize(e, id, 'drag') : undefined}
            onPointerMove={editMode ? moveDragOrResize : undefined}
            onPointerUp={editMode ? endDragOrResize : undefined}
            onPointerCancel={editMode ? endDragOrResize : undefined}
          >
            {/* Widget Action Pill — rendered ONLY once triple-click editMode is active */}
            {editMode && (
              <div className={`ls-wcard-toolbar${box.y < 4.5 ? ' is-below' : ''}`} data-no-drag="">
                <span className="ls-wcard-grip" title="Drag to move widget">
                  <Icon name="menu" size={10} />
                  <span>{WIDGET_META[id].shortLabel}</span>
                </span>
                <div className="ls-wcard-actions">
                  <button
                    type="button"
                    className="ls-wcard-btn"
                    title={`Edit ${WIDGET_META[id].label}`}
                    aria-label={`Edit ${WIDGET_META[id].label}`}
                    onClick={e => {
                      e.stopPropagation();
                      onSelectWidget(id);
                      onEditWidget(editingWidget === id ? null : id);
                    }}
                    data-ui-native-button=""
                  >
                    <Icon name="sliders" size={11} />
                  </button>
                  <button
                    type="button"
                    className="ls-wcard-btn"
                    title="Reset widget size & position"
                    aria-label={`Reset ${WIDGET_META[id].label} position`}
                    onClick={e => {
                      e.stopPropagation();
                      onInteractionStart?.();
                      resetSingleWidget(id);
                    }}
                    data-ui-native-button=""
                  >
                    <Icon name="refresh" size={11} />
                  </button>
                  <button
                    type="button"
                    className="ls-wcard-btn is-danger"
                    title={`Hide ${WIDGET_META[id].label}`}
                    aria-label={`Hide ${WIDGET_META[id].label}`}
                    onClick={e => {
                      e.stopPropagation();
                      onInteractionStart?.();
                      hideWidget(id);
                    }}
                    data-ui-native-button=""
                  >
                    <Icon name="eyeOff" size={11} />
                  </button>
                </div>
              </div>
            )}

            <div className="ls-wcard-inner">{renderWidgetContent(id)}</div>

            {/* 8-way resize handles — rendered ONLY once triple-click editMode is active */}
            {editMode &&
              RESIZE_DIRS.map(dir => (
                <span
                  key={dir}
                  data-no-drag=""
                  data-resize-dir={dir}
                  className={`ls-resize-handle is-${dir}`}
                  onPointerDown={e => beginDragOrResize(e, id, 'resize', dir)}
                  onPointerMove={moveDragOrResize}
                  onPointerUp={endDragOrResize}
                  onPointerCancel={endDragOrResize}
                />
              ))}
          </section>
        );
      })}

      {/* Inline Frosted Widget Settings Popover */}
      {editingWidget && (
        <div
          className="ls-wedit-backdrop"
          data-no-drag=""
          onPointerDown={e => {
            if (e.target === e.currentTarget) onEditWidget(null);
          }}
        >
          <div className="ls-wedit-card" role="dialog" aria-label={`Edit ${WIDGET_META[editingWidget].label}`}>
            <div className="ls-wedit-hd">
              <div className="ls-wedit-title">
                <Icon name={WIDGET_META[editingWidget].icon} size={14} />
                <span>Edit {WIDGET_META[editingWidget].label}</span>
              </div>
              <button
                type="button"
                className="ls-wcard-btn"
                aria-label="Close widget editor"
                onClick={() => onEditWidget(null)}
                data-ui-native-button=""
              >
                <Icon name="close" size={13} />
              </button>
            </div>

            <div className="ls-wedit-body">
              {editingWidget === 'clock' && (
                <>
                  <div className="ls-wedit-field">
                    <Label htmlFor="lsw-clock-label">Custom tag / greeting label</Label>
                    <Input
                      id="lsw-clock-label"
                      placeholder="e.g. HQ Dar es Salaam, Focus Mode"
                      maxLength={32}
                      value={ws.clock_label}
                      className="h-8 text-xs"
                      onChange={e => {
                        onInteractionStart?.();
                        patchWidgetSettings({ clock_label: e.target.value });
                      }}
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>24-hour clock format</span>
                    <Switch
                      checked={ws.clock_24h}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        patchWidgetSettings({ clock_24h: v });
                      }}
                      aria-label="24-hour clock format"
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>Show seconds</span>
                    <Switch
                      checked={ws.clock_seconds}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        patchWidgetSettings({ clock_seconds: v });
                      }}
                      aria-label="Show seconds"
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>Show city badge inside clock</span>
                    <Switch
                      checked={ws.clock_show_location}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        patchWidgetSettings({ clock_show_location: v });
                      }}
                      aria-label="Show city badge inside clock"
                    />
                  </div>
                </>
              )}

              {editingWidget === 'weather' && (
                <>
                  <div className="ls-wedit-field">
                    <Label htmlFor="lsw-wx-city">City override (leave blank for profile city)</Label>
                    <Input
                      id="lsw-wx-city"
                      placeholder={city}
                      maxLength={60}
                      value={ws.weather_city_override}
                      className="h-8 text-xs"
                      onChange={e => {
                        onInteractionStart?.();
                        patchWidgetSettings({ weather_city_override: e.target.value });
                      }}
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>Use Fahrenheit (°F)</span>
                    <Switch
                      checked={ws.weather_unit === 'F'}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        patchWidgetSettings({ weather_unit: v ? 'F' : 'C' });
                      }}
                      aria-label="Use Fahrenheit"
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>Show humidity &amp; wind row</span>
                    <Switch
                      checked={ws.weather_detailed}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        patchWidgetSettings({ weather_detailed: v });
                      }}
                      aria-label="Show humidity and wind"
                    />
                  </div>
                </>
              )}

              {editingWidget === 'calendar' && (
                <>
                  <div className="ls-wedit-toggle">
                    <span>Show monthly calendar grid</span>
                    <Switch
                      checked={config.widgets.calendar}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        onChangeConfig({
                          widgets: {
                            ...config.widgets,
                            calendar: v,
                            holidays: v ? config.widgets.holidays : true,
                          },
                        });
                      }}
                      aria-label="Show monthly calendar grid"
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>Start week on Monday</span>
                    <Switch
                      checked={ws.calendar_monday_first}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        patchWidgetSettings({ calendar_monday_first: v });
                      }}
                      aria-label="Start week on Monday"
                    />
                  </div>
                  <div className="ls-wedit-toggle">
                    <span>Recognize public &amp; workspace holidays</span>
                    <Switch
                      checked={config.widgets.holidays}
                      onCheckedChange={v => {
                        onInteractionStart?.();
                        onChangeConfig({ widgets: { ...config.widgets, holidays: v } });
                      }}
                      aria-label="Recognize public holidays"
                    />
                  </div>
                </>
              )}

              {editingWidget === 'events' && (
                <>
                  {onChangeDateOfBirth && (
                    <div className="ls-wedit-field">
                      <Label htmlFor="lsw-dob">Your birthday</Label>
                      <Input
                        id="lsw-dob"
                        type="date"
                        value={dateOfBirth || ''}
                        className="h-8 text-xs"
                        onChange={e => {
                          onInteractionStart?.();
                          onChangeDateOfBirth(e.target.value);
                        }}
                      />
                    </div>
                  )}
                  <div className="ls-wedit-field">
                    <Label htmlFor="lsw-ev-title">Pinned celebration / event title</Label>
                    <Input
                      id="lsw-ev-title"
                      placeholder="e.g. Team Retreat, Board Review"
                      maxLength={70}
                      value={ws.custom_event.title}
                      className="h-8 text-xs"
                      onChange={e => {
                        onInteractionStart?.();
                        patchWidgetSettings({
                          custom_event: { ...ws.custom_event, title: e.target.value },
                        });
                      }}
                    />
                  </div>
                  <div className="ls-wedit-field">
                    <Label htmlFor="lsw-ev-date">Pinned celebration / event date</Label>
                    <Input
                      id="lsw-ev-date"
                      type="date"
                      value={ws.custom_event.date}
                      className="h-8 text-xs"
                      onChange={e => {
                        onInteractionStart?.();
                        patchWidgetSettings({
                          custom_event: { ...ws.custom_event, date: e.target.value },
                        });
                      }}
                    />
                  </div>
                </>
              )}

              {editingWidget === 'milestones' && (
                <>
                  <div className="ls-wedit-field">
                    <Label htmlFor="lsw-ms-title">Custom milestone title</Label>
                    <Input
                      id="lsw-ms-title"
                      placeholder="e.g. Q4 Fleet Rollout, ISO Certification"
                      maxLength={80}
                      value={config.custom_milestone.title}
                      className="h-8 text-xs"
                      onChange={e => {
                        onInteractionStart?.();
                        onChangeConfig({
                          custom_milestone: { ...config.custom_milestone, title: e.target.value },
                        });
                      }}
                    />
                  </div>
                  <div className="ls-wedit-field">
                    <Label htmlFor="lsw-ms-date">Custom milestone date</Label>
                    <Input
                      id="lsw-ms-date"
                      type="date"
                      value={config.custom_milestone.date}
                      className="h-8 text-xs"
                      onChange={e => {
                        onInteractionStart?.();
                        onChangeConfig({
                          custom_milestone: { ...config.custom_milestone, date: e.target.value },
                        });
                      }}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="ls-wedit-ft">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => {
                  onInteractionStart?.();
                  resetSingleWidget(editingWidget);
                }}
              >
                Reset box
              </Button>
              <Button type="button" size="sm" className="h-7 text-xs" onClick={() => onEditWidget(null)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
