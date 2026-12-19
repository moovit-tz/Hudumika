import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { LockscreenConfig, LockscreenWidgetId } from '@hudumika/types';
import { useAuth } from '../hooks/useAuth.js';
import { useIdleLock } from '../hooks/useIdleLock.js';
import { useIsDarkMode } from '../hooks/useIsDarkMode.js';
import { useBranding } from '../hooks/useBranding.js';
import { toggleThemeWithAnimation } from '../lib/theme.js';
import { Icon } from './Icon.js';
import { Input } from './ui/input.js';
import { Button } from './ui/button.js';
import { Banner } from './ui/alert.js';
import { PersonAvatar } from './PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import { skyFor } from './LockScene.js';
import { LockBackdrop } from './LockBackdrop.js';
import {
  LockWidgetsCanvas,
  WIDGET_META,
  isWidgetEnabled,
  type LockscreenContextData,
} from './LockWidgetsCanvas.js';
import {
  ALL_LOCKSCREEN_WIDGET_IDS,
  applyWidgetArrangement,
  cacheLockscreenConfig,
  readCachedLockscreenConfig,
  resolveLockscreenConfig,
  useLocationWeather,
  type ResolvedLockscreenConfig,
  type WidgetArrangementPreset,
} from '../lib/lockscreen.js';
import './LockScreen.css';

/** What is waiting, as counts only: a locked screen never shows who wrote or what about. */
interface Waiting { email: number | null; alerts: number | null; meetings: number | null; next: string | null }

function useWaiting(): Waiting {
  const [w, setW] = useState<Waiting>({ email: null, alerts: null, meetings: null, next: null });
  useEffect(() => {
    let live = true;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    const settle = (patch: Partial<Waiting>) => { if (live) setW(prev => ({ ...prev, ...patch })); };
    apiFetch<{ inbox?: number }>('/v1/emails/folder-counts').then(r => settle({ email: Number(r?.inbox ?? 0) })).catch(() => {});
    apiFetch<{ count?: number }>('/v1/notifications/unread-count').then(r => settle({ alerts: Number(r?.count ?? 0) })).catch(() => {});
    apiFetch<{ data?: { start_at: string; all_day?: boolean; category?: string }[] }>(`/v1/tasks/events?from=${start.toISOString()}&to=${end.toISOString()}`)
      .then(r => {
        const today = (r?.data ?? []).filter(e => !e.all_day && e.category !== 'holiday');
        const upcoming = today.map(e => new Date(e.start_at)).filter(d => d.getTime() > Date.now()).sort((a, b) => a.getTime() - b.getTime())[0];
        settle({ meetings: today.length, next: upcoming ? upcoming.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null });
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return w;
}

function useLockscreenContext(enabled: boolean): LockscreenContextData | null {
  const [ctx, setCtx] = useState<LockscreenContextData | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    apiFetch<LockscreenContextData>('/v1/auth/lockscreen-context')
      .then(res => { if (live && res) setCtx(res); })
      .catch(() => {});
    return () => { live = false; };
  }, [enabled]);
  return ctx;
}

function useNow(withSeconds = false): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const ms = withSeconds ? 1000 : 15_000;
    const t = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(t);
  }, [withSeconds]);
  return now;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function LockScreen() {
  const { user, updateUser, logout } = useAuth();
  const { unlock } = useIdleLock();
  const isDark = useIsDarkMode();
  const branding = useBranding(true);

  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The greeting comes first; the password card only once the person asks to unlock. */
  const [view, setView] = useState<'welcome' | 'unlock'>('welcome');
  const waiting = useWaiting();
  const unlockRef = useRef<HTMLButtonElement>(null);

  const savedConfig = useMemo(() => {
    const cached = readCachedLockscreenConfig(user?.id);
    return resolveLockscreenConfig(cached ?? user?.profile?.lockscreen);
  }, [user?.id, user?.profile?.lockscreen]);

  const [lsConfig, setLsConfig] = useState<ResolvedLockscreenConfig>(savedConfig);
  const [dobDraft, setDobDraft] = useState<string>(user?.profile?.date_of_birth || '');
  const [editMode, setEditMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [selectedWidget, setSelectedWidget] = useState<LockscreenWidgetId | null>(null);
  const [editingWidget, setEditingWidget] = useState<LockscreenWidgetId | null>(null);
  const tripleClickRef = useRef<{ count: number; lastTs: number; x: number; y: number }>({
    count: 0,
    lastTs: 0,
    x: 0,
    y: 0,
  });

  const handleOverlayPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (view !== 'welcome' || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, .ls-studio-bar, .ls-wedit-backdrop')) {
      tripleClickRef.current = { count: 0, lastTs: 0, x: 0, y: 0 };
      return;
    }
    const ts = performance.now();
    const prev = tripleClickRef.current;
    const closeInTime = ts - prev.lastTs <= 550;
    const closeInSpace = Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= 36;
    const count = closeInTime && closeInSpace ? prev.count + 1 : 1;
    tripleClickRef.current = { count, lastTs: ts, x: e.clientX, y: e.clientY };

    if (count >= 3) {
      tripleClickRef.current = { count: 0, lastTs: 0, x: 0, y: 0 };
      const widgetEl = target?.closest<HTMLElement>('[data-widget-id]');
      const widgetId = widgetEl?.getAttribute('data-widget-id') as LockscreenWidgetId | null;
      if (!editMode) {
        setEditMode(true);
        if (widgetId && ALL_LOCKSCREEN_WIDGET_IDS.includes(widgetId)) {
          setSelectedWidget(widgetId);
        }
      } else if (!dirty && !widgetEl) {
        setEditMode(false);
        setSelectedWidget(null);
        setEditingWidget(null);
      }
    }
  };

  useEffect(() => {
    if (!dirty) {
      setLsConfig(savedConfig);
    }
  }, [savedConfig, dirty]);

  const now = useNow(lsConfig.widget_settings.clock_seconds);

  const city = user?.profile?.city || 'Dar es Salaam';
  const country = user?.profile?.country || 'Tanzania';
  const weatherCity = lsConfig.widget_settings.weather_city_override.trim() || city;
  const weather = useLocationWeather(
    weatherCity,
    country,
    lsConfig.widgets.weather || lsConfig.weather_effect === 'auto',
  );
  const wantsContext =
    lsConfig.widgets.calendar ||
    lsConfig.widgets.holidays ||
    lsConfig.widgets.events ||
    lsConfig.widgets.milestones;
  const lsContext = useLockscreenContext(wantsContext);

  const applyConfigPatch = (patch: Partial<LockscreenConfig>) => {
    setLsConfig(prev => resolveLockscreenConfig({ ...prev, ...patch }));
    setDirty(true);
    setSavedNotice(false);
  };

  const handleSaveLayout = async () => {
    setSavingLayout(true);
    try {
      cacheLockscreenConfig(user?.id, lsConfig);
      const res = await apiFetch('/v1/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          profile: {
            lockscreen: lsConfig,
            ...(dobDraft ? { date_of_birth: dobDraft } : {}),
          },
        }),
      });
      if (res?.user) updateUser(res.user);
      setDirty(false);
      setEditMode(false);
      setSelectedWidget(null);
      setEditingWidget(null);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
    } catch {
      // Even if offline, localStorage cache preserves the layout across reloads.
      setDirty(false);
      setEditMode(false);
      setSelectedWidget(null);
      setEditingWidget(null);
    } finally {
      setSavingLayout(false);
    }
  };

  const handleCancelLayout = () => {
    setLsConfig(savedConfig);
    setDobDraft(user?.profile?.date_of_birth || '');
    setDirty(false);
    setEditMode(false);
    setSelectedWidget(null);
    setEditingWidget(null);
  };

  const handleApplyPreset = (preset: WidgetArrangementPreset) => {
    const enabledMap: Record<LockscreenWidgetId, boolean> = {
      clock: isWidgetEnabled(lsConfig, 'clock'),
      weather: isWidgetEnabled(lsConfig, 'weather'),
      calendar: isWidgetEnabled(lsConfig, 'calendar'),
      events: isWidgetEnabled(lsConfig, 'events'),
      milestones: isWidgetEnabled(lsConfig, 'milestones'),
    };
    const nextLayouts = applyWidgetArrangement(lsConfig.widget_order, enabledMap, preset);
    applyConfigPatch({ widget_layouts: nextLayouts });
  };

  const toggleWidgetChip = (id: LockscreenWidgetId) => {
    const currentlyOn = isWidgetEnabled(lsConfig, id);
    if (id === 'calendar') {
      applyConfigPatch({
        widgets: { ...lsConfig.widgets, calendar: !currentlyOn, holidays: !currentlyOn },
      });
    } else {
      applyConfigPatch({
        widgets: { ...lsConfig.widgets, [id]: !currentlyOn },
      });
    }
  };

  useEffect(() => {
    if (view === 'unlock') inputRef.current?.focus();
    else if (!editMode && !editingWidget) unlockRef.current?.focus();
  }, [view, editMode, editingWidget]);

  // Like a device lock screen: any key opens the password card, Escape goes back to the greeting.
  // Suspended while editing or rearranging widgets so typing / Escape behaves cleanly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editingWidget && e.key === 'Escape') {
        e.preventDefault();
        setEditingWidget(null);
        return;
      }
      if (editMode && e.key === 'Escape') {
        e.preventDefault();
        if (!dirty) {
          setEditMode(false);
          setSelectedWidget(null);
        }
        return;
      }
      if (editMode || editingWidget) return;
      if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) {
        return;
      }

      if (view === 'unlock' && e.key === 'Escape' && !submitting) { setPassword(''); setError(null); setView('welcome'); return; }
      if (view === 'welcome' && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'Enter' || e.key === ' ' || e.key.length === 1)) {
        if (document.activeElement instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return;
        e.preventDefault(); setView('unlock');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, submitting, editMode, editingWidget, dirty]);

  const handleKeyActivity = (e: React.KeyboardEvent) => {
    if (e.getModifierState) {
      setCapsLock(e.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setError(null);
    setSubmitting(true);
    try {
      const result = await unlock(password, needs2fa ? totp : undefined);
      if (result === 'needs_2fa') {
        setNeeds2fa(true);
        setError(null);
      }
    } catch (err: any) {
      setError(err.message || 'Incorrect password');
    } finally {
      setSubmitting(false);
    }
  };

  const firstName = (user?.name || '').trim().split(/\s+/)[0] || 'there';
  const rows = [
    waiting.email ? { icon: 'mail' as const, label: 'Email', text: `${plural(waiting.email, 'unread message')} in your inbox` } : null,
    waiting.alerts ? { icon: 'bell' as const, label: 'Notifications', text: `${plural(waiting.alerts, 'new notification')}` } : null,
    waiting.meetings ? { icon: 'calendar' as const, label: 'Calendar', text: waiting.next ? `Next at ${waiting.next} · ${plural(waiting.meetings, 'event')} today` : `${plural(waiting.meetings, 'event')} today, none left` } : null,
  ].filter((r): r is NonNullable<typeof r> => r !== null);
  const loaded = waiting.email !== null || waiting.alerts !== null || waiting.meetings !== null;

  const todayHoliday = useMemo(
    () => lsContext?.holidays.find(h => h.isToday) ?? null,
    [lsContext?.holidays],
  );
  const selfBirthdayToday = useMemo(() => {
    if (lsContext?.celebrations.some(c => c.kind === 'birthday' && c.isSelf && c.isToday)) return true;
    const dob = dobDraft || user?.profile?.date_of_birth;
    if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
    const md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return dob.slice(5, 10) === md;
  }, [dobDraft, lsContext?.celebrations, now, user?.profile?.date_of_birth]);

  const sky = skyFor(now, isDark);
  const hasRichMediaBg = lsConfig.bg_mode !== 'landscape';
  const overlayToneClass = hasRichMediaBg && isDark
    ? 'ls-sky-night'
    : hasRichMediaBg && (lsConfig.bg_mode === 'image' || lsConfig.bg_mode === 'slider' || lsConfig.bg_mode === 'video')
    ? 'ls-sky-media'
    : `ls-sky-${sky}`;

  return (
    <div
      className={`ls-overlay ${overlayToneClass}${isDark ? ' ls-dark' : ''}`}
      data-view={view}
      onPointerDownCapture={handleOverlayPointerDownCapture}
    >
      <LockBackdrop
        config={lsConfig}
        sky={sky}
        isDark={isDark}
        autoWeatherEffect={weather?.autoEffect ?? 'none'}
      />

      {/* Top-Right Compact Controls: Edit indicator ONLY visible once triple-clicked + Theme Switcher */}
      <div className="ls-top-controls">
        {view === 'welcome' && (
          <>
            {savedNotice && !editMode && (
              <span className="ls-saved-pill" role="status">
                <Icon name="checkCircle" size={12} />
                <span>Layout saved</span>
              </span>
            )}
            {editMode && (
              <button
                type="button"
                className="ls-customize-btn is-active"
                onClick={handleCancelLayout}
                title="Exit widget editing"
                data-ui-native-button=""
              >
                <Icon name="sliders" size={13} />
                <span>{dirty ? 'Exit editing' : 'Done editing'}</span>
              </button>
            )}
          </>
        )}

        <button
          type="button"
          className="ls-theme-toggle"
          data-theme-switcher=""
          onClick={(e) => toggleThemeWithAnimation(e, !isDark)}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        >
          <Icon name={isDark ? 'sun' : 'moon'} size={18} />
        </button>
      </div>

      {/* Draggable & Resizable Widgets Canvas (Full Viewport) */}
      {view === 'welcome' && (
        <LockWidgetsCanvas
          config={lsConfig}
          now={now}
          city={city}
          country={country}
          firstName={firstName}
          dateOfBirth={dobDraft}
          onChangeDateOfBirth={dob => {
            setDobDraft(dob);
            setDirty(true);
          }}
          weather={weather}
          lsContext={lsContext}
          waitingMeetings={{ count: waiting.meetings, next: waiting.next }}
          editMode={editMode}
          selectedWidget={selectedWidget}
          onSelectWidget={setSelectedWidget}
          editingWidget={editingWidget}
          onEditWidget={id => {
            setEditingWidget(id);
            if (id) setEditMode(true);
          }}
          onChangeConfig={applyConfigPatch}
          onInteractionStart={() => {
            setEditMode(true);
            setDirty(true);
          }}
        />
      )}

      {view === 'welcome' && (
        <div className="ls-stage">
          <main className="ls-welcome" aria-label="Locked">
            <PersonAvatar userId={(user as any)?.id} name={user?.name ?? 'User'} size={56} hideStatus style={{ borderRadius: '50%' }} />
            <h1 className="ls-hello">
              {selfBirthdayToday ? `Happy Birthday, ${firstName}!` : `Hello, ${firstName}!`}
            </h1>
            <p className="ls-hello-sub">
              {todayHoliday && lsConfig.widgets.holidays
                ? `Happy ${todayHoliday.name}. Your workspace is locked.`
                : 'Your workspace is locked. Here’s what’s waiting.'}
            </p>
            <div className="ls-welcome-actions">
              <Button ref={unlockRef} type="button" size="lg" onClick={() => setView('unlock')}>
                <Icon name="lock" size={14} />
                <span>Unlock</span>
              </Button>
              <Button type="button" variant="outline" size="lg" className="ls-welcome-out" onClick={logout}>
                <Icon name="logOut" size={14} />
                <span>Log out</span>
              </Button>
            </div>

            {(editMode || dirty) && (
              <div className="ls-studio-bar" role="toolbar" aria-label="Lockscreen widget layout toolbar">
                <div className="ls-studio-row">
                  <div className="ls-studio-chips">
                    {ALL_LOCKSCREEN_WIDGET_IDS.map(id => {
                      const active = isWidgetEnabled(lsConfig, id);
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`ls-studio-chip${active ? ' is-on' : ''}`}
                          onClick={() => toggleWidgetChip(id)}
                          title={`Toggle ${WIDGET_META[id].label}`}
                          data-ui-native-button=""
                        >
                          <Icon name={WIDGET_META[id].icon} size={11} />
                          <span>{WIDGET_META[id].shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="ls-studio-row">
                  <div className="ls-studio-presets">
                    <button
                      type="button"
                      className="ls-studio-preset"
                      onClick={() => handleApplyPreset('default')}
                      data-ui-native-button=""
                    >
                      Balanced
                    </button>
                    <button
                      type="button"
                      className="ls-studio-preset"
                      onClick={() => handleApplyPreset('top-bottom')}
                      data-ui-native-button=""
                    >
                      Top &amp; Bottom
                    </button>
                    <button
                      type="button"
                      className="ls-studio-preset"
                      onClick={() => handleApplyPreset('right-rail')}
                      data-ui-native-button=""
                    >
                      Right
                    </button>
                    <button
                      type="button"
                      className="ls-studio-preset"
                      onClick={() => handleApplyPreset('left-rail')}
                      data-ui-native-button=""
                    >
                      Left
                    </button>
                  </div>
                  <div className="ls-studio-save-btns">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      disabled={savingLayout}
                      onClick={handleCancelLayout}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 text-xs"
                      disabled={savingLayout}
                      onClick={() => { void handleSaveLayout(); }}
                    >
                      <Icon name="save" size={12} />
                      <span>{savingLayout ? 'Saving…' : 'Save layout'}</span>
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <p className="ls-summary" role="status">
              {!loaded ? 'Checking what’s new…' : rows.length > 0 ? 'While you were away' : 'Nothing new while you were away.'}
            </p>
            {rows.length > 0 && (
              <ul className="ls-waiting">
                {rows.map(r => (
                  <li key={r.label}>
                    <button type="button" onClick={() => setView('unlock')} aria-label={`${r.label}: ${r.text}. Unlock to open`}>
                      <Icon name={r.icon} size={15} />
                      <strong>{r.label}</strong>
                      <span>{r.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="ls-hint">
              {editMode
                ? 'Drag any widget to reposition, pull edges/corners to resize, then click Save layout'
                : 'Press any key or tap Unlock to enter your password'}
            </p>
          </main>
        </div>
      )}

      {/* Main Lock Screen Card */}
      {view === 'unlock' && (
      <div className="ls-card">
        {/* Status Badge */}
        <div className="ls-badge">
          <Icon name="lock" size={12} color="var(--teal)" />
          <span>Locked</span>
        </div>

        {/* User Avatar with Status Ring */}
        <div className="ls-avatar-wrap">
          <div className="ls-avatar-ring">
            <PersonAvatar
              userId={(user as any)?.id}
              name={user?.name ?? 'User'}
              size={82}
              hideStatus
              style={{ borderRadius: '50%' }}
            />
          </div>
          <div className="ls-avatar-emblem">
            <Icon name="lock" size={12} />
          </div>
        </div>

        {/* User Identity */}
        <div className="ls-identity">
          <div className="ls-name">{user?.name || 'Workspace User'}</div>
          <div className="ls-subtitle">Enter your password to unlock</div>
        </div>

        {/* Error Display */}
        {error && (
          <div className="ls-error">
            <Banner variant="error">{error}</Banner>
          </div>
        )}

        {/* Unlock Form */}
        <form onSubmit={handleSubmit} noValidate className="ls-form">
          {/* Password Field */}
          <div className="ls-field">
            <div className="ls-field-icon">
              <Icon name="key" size={15} />
            </div>
            <Input
              ref={inputRef}
              type={showPass ? 'text' : 'password'}
              placeholder="Enter password…"
              value={password}
              onChange={e => setPassword(e.target.value)}
              onKeyDown={handleKeyActivity}
              onKeyUp={handleKeyActivity}
              autoComplete="current-password"
              className={`ls-input ${!showPass ? 'password-masked' : ''}`}
              data-1p-ignore=""
              data-lpignore="true"
              data-bwignore=""
              data-form-type="other"
            />
            <button data-ui-native-button=""
              type="button"
              className="ls-eye-btn"
              onClick={() => {
                setShowPass(p => !p);
                setTimeout(() => inputRef.current?.focus(), 0);
              }}
              onMouseDown={e => e.preventDefault()}
              title={showPass ? 'Hide password' : 'Show password'}
              aria-label={showPass ? 'Hide password' : 'Show password'}
            >
              <Icon name={showPass ? 'eyeOff' : 'eye'} size={16} />
            </button>
          </div>

          {/* CapsLock Warning */}
          {capsLock && (
            <div className="ls-caps">
              <Icon name="alertTriangle" size={12} color="var(--gold, #d97706)" />
              <span>Caps Lock is on</span>
            </div>
          )}

          {/* 2FA Input (Conditional) */}
          {needs2fa && (
            <div className="ls-field">
              <div className="ls-field-icon">
                <Icon name="shield" size={15} color="var(--teal)" />
              </div>
              <Input
                type="text"
                inputMode="numeric"
                placeholder="6-digit authenticator code"
                value={totp}
                onChange={e => setTotp(e.target.value)}
                autoComplete="one-time-code"
                autoFocus
                className="ls-input"
              />
            </div>
          )}

          {/* Action Buttons Row */}
          <div className="ls-actions">
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={logout}
              className="ls-btn-logout"
              aria-label="Log out"
              title="Log out"
            >
              <Icon name="logOut" size={14} />
              <span>Log out</span>
            </Button>
            <Button
              type="submit"
              size="lg"
              disabled={submitting || !password}
              className="ls-btn-unlock"
            >
              {submitting ? (
                <span>Unlocking…</span>
              ) : (
                <>
                  <span>Unlock</span>
                  <Icon name="arrowRight" size={14} />
                </>
              )}
            </Button>
          </div>
        </form>

        {/* Security Footer */}
        <div className="ls-footer">
          <Icon name="shield" size={12} color="var(--teal)" />
          <span>Encrypted Session · {branding.platformName || 'Hudumika'} Security</span>
        </div>
        <button type="button" className="ls-back" onClick={() => { setPassword(''); setError(null); setView('welcome'); }} disabled={submitting}>
          Back to the lock screen
        </button>
      </div>
      )}
    </div>
  );
}
