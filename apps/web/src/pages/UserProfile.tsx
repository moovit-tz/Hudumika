import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  LockscreenBgMode,
  LockscreenConfig,
  LockscreenWeatherEffect,
  LockscreenWidgetId,
  LockscreenWidgetsConfig,
} from '@hudumika/types';
import { Link, Navigate, useSearchParams } from '../lib/router.js';
import { useAuth } from '../hooks/useAuth.js';
import { useIdleLock } from '../hooks/useIdleLock.js';
import { useIsDarkMode } from '../hooks/useIsDarkMode.js';
import { usePageSEO } from '../hooks/usePageSEO.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { Icon, type IconName } from '../components/Icon.js';
import { PageHeader } from '../components/PageHeader.js';
import { AvatarPicker } from '../components/AvatarPicker.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { LockBackdrop } from '../components/LockBackdrop.js';
import {
  LockWidgetsCanvas,
  WIDGET_META,
  isWidgetEnabled,
  type LockscreenContextData,
} from '../components/LockWidgetsCanvas.js';
import { skyFor } from '../components/LockScene.js';
import {
  LOCKSCREEN_SCENE_PRESETS,
  LOCKSCREEN_VIDEO_PRESETS,
  applyWidgetArrangement,
  cacheLockscreenConfig,
  readCachedLockscreenConfig,
  resolveLockscreenConfig,
  useLocationWeather,
  type WidgetArrangementPreset,
} from '../lib/lockscreen.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/ui/card.js';
import { FeaturedIcon } from '../components/ui/featured-icon.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import { Switch } from '../components/ui/switch.js';
import { Textarea } from '../components/ui/textarea.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { SkeletonPage } from '../components/ui/skeleton.js';
import { ButtonSpinner } from '../components/ui/spinner.js';
import { Tip } from '../components/ui/tooltip.js';
import './UserProfile.css';

const COUNTRY_DEFAULTS: Record<string, { city: string; timezone?: string }> = {
  Tanzania: { city: 'Dar es Salaam', timezone: 'Africa/Dar_es_Salaam' },
  Kenya: { city: 'Nairobi', timezone: 'Africa/Nairobi' },
  Uganda: { city: 'Kampala', timezone: 'Africa/Kampala' },
  Rwanda: { city: 'Kigali', timezone: 'Africa/Kigali' },
  Burundi: { city: 'Bujumbura', timezone: 'Africa/Kigali' },
  Ethiopia: { city: 'Addis Ababa', timezone: 'Africa/Nairobi' },
  Zambia: { city: 'Lusaka' }, Malawi: { city: 'Lilongwe' }, Mozambique: { city: 'Maputo' },
};
const TIMEZONES = [
  ['Africa/Dar_es_Salaam', 'Dar es Salaam (UTC+3)'], ['Africa/Nairobi', 'Nairobi (UTC+3)'],
  ['Africa/Kampala', 'Kampala (UTC+3)'], ['Africa/Kigali', 'Kigali (UTC+2)'], ['UTC', 'UTC'],
];
const ONDI_LINKS: { label: string; desc: string; path: string; icon: IconName }[] = [
  { label: 'Security',  desc: 'Password, 2FA, sessions',      path: 'security',  icon: 'lock'       },
  { label: 'Privacy',   desc: 'Visibility and data controls',  path: 'privacy',   icon: 'shield'     },
  { label: 'Devices',   desc: 'Trusted devices and apps',      path: 'devices',   icon: 'smartphone' },
  { label: 'Activity',  desc: 'Login and audit history',       path: 'activity',  icon: 'activity'   },
];

const BG_MODE_OPTIONS: { id: LockscreenBgMode; label: string; icon: IconName }[] = [
  { id: 'landscape', label: 'Landscape',    icon: 'sun'     },
  { id: 'aurora',    label: 'Aurora Water', icon: 'sparkle' },
  { id: 'image',     label: 'Photo',        icon: 'image'   },
  { id: 'slider',    label: 'Slider',       icon: 'layers'  },
  { id: 'video',     label: 'Video',        icon: 'video'   },
];

const WEATHER_EFFECT_OPTIONS: { value: LockscreenWeatherEffect; label: string }[] = [
  { value: 'auto',     label: 'Auto (match live location weather)' },
  { value: 'rain',     label: 'Rain & water droplets' },
  { value: 'mist',     label: 'Coastal mist & fog' },
  { value: 'sunbeams', label: 'Warm sunbeams' },
  { value: 'snow',     label: 'Snowfall' },
  { value: 'stars',    label: 'Starry night sky' },
  { value: 'none',     label: 'No weather overlay' },
];

const ARRANGEMENT_PRESETS: { id: WidgetArrangementPreset; label: string }[] = [
  { id: 'default',    label: 'Balanced' },
  { id: 'top-bottom', label: 'Top & Bottom' },
  { id: 'right-rail', label: 'Right Stack' },
  { id: 'left-rail',  label: 'Left Stack' },
  { id: 'corners',    label: 'Four Corners' },
];

const VIRTUAL_STAGE_W = 1366;
const VIRTUAL_STAGE_H = 768;

export const UserProfile: React.FC = () => {
  usePageSEO('My Profile', 'Your workspace profile and preferences.');
  const { user, updateUser } = useAuth();
  const { lock } = useIdleLock();
  const isDark = useIsDarkMode();
  const [params] = useSearchParams();

  const buildInitialForm = () => {
    const cachedLs = readCachedLockscreenConfig(user?.id);
    const resolvedLs = resolveLockscreenConfig(cachedLs ?? user?.profile?.lockscreen);
    return {
      name:             user?.name || '',
      bio:              user?.profile?.bio || '',
      website:          user?.profile?.website || '',
      city:             user?.profile?.city || 'Dar es Salaam',
      country:          user?.profile?.country || 'Tanzania',
      timezone:         user?.profile?.timezone || 'Africa/Dar_es_Salaam',
      language:         user?.profile?.language || 'en',
      date_of_birth:    user?.profile?.date_of_birth || '',
      cover_url:        user?.profile?.cover_url || '',
      cover_position:   user?.profile?.cover_position || { x: 50, y: 50 },
      lockscreen:       resolvedLs,
    };
  };

  const [form, setForm]                   = useState(buildInitialForm);
  const [saving, setSaving]               = useState(false);
  const [saved, setSaved]                 = useState(false);
  const [error, setError]                 = useState<string | null>(null);
  const [dragging, setDragging]           = useState(false);
  const [slideUrlInput, setSlideUrlInput] = useState('');
  const [detectingLoc, setDetectingLoc]   = useState(false);

  // Interactive Lockscreen Preview & Widget Studio state
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale]   = useState(0.5);
  const [previewNow, setPreviewNow]       = useState(() => new Date());
  const [lsContext, setLsContext]         = useState<LockscreenContextData | null>(null);
  const [selectedWidget, setSelectedWidget] = useState<LockscreenWidgetId | null>('weather');
  const [editingWidget, setEditingWidget]   = useState<LockscreenWidgetId | null>(null);
  const [dragRowId, setDragRowId]           = useState<LockscreenWidgetId | null>(null);

  const coverInput   = useRef<HTMLInputElement>(null);
  const lsPhotoInput = useRef<HTMLInputElement>(null);
  const lsSlideInput = useRef<HTMLInputElement>(null);
  const coverBanner  = useRef<HTMLDivElement>(null);
  const dragStart    = useRef<{ x: number; y: number; posX: number; posY: number } | null>(null);

  const resolvedPreview = useMemo(() => resolveLockscreenConfig(form.lockscreen), [form.lockscreen]);
  const weatherCity = resolvedPreview.widget_settings.weather_city_override.trim() || form.city;
  const liveWeather = useLocationWeather(weatherCity, form.country, true);

  // Keep preview clock & real context data live in the Profile editor
  useEffect(() => {
    const t = window.setInterval(() => setPreviewNow(new Date()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let live = true;
    apiFetch<LockscreenContextData>('/v1/auth/lockscreen-context')
      .then(res => { if (live && res) setLsContext(res); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  // Measure preview wrapper width so the 1366x768 virtual stage scales 1:1 with the real LockScreen
  useEffect(() => {
    const el = previewWrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 80) setPreviewScale(w / VIRTUAL_STAGE_W);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const savePatch = async (patch: Record<string, unknown>) => {
    setSaving(true); setSaved(false); setError(null);
    try {
      const res = await apiFetch('/v1/auth/me', { method: 'PATCH', body: JSON.stringify(patch) });
      if (res?.user) {
        updateUser(res.user);
        if (res.user.profile?.lockscreen) {
          cacheLockscreenConfig(res.user.id, res.user.profile.lockscreen);
        }
      }
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally { setSaving(false); }
  };

  const updateField = (key: 'name' | 'bio' | 'website' | 'city' | 'country' | 'timezone' | 'language' | 'date_of_birth', value: string) => {
    setForm(c => ({ ...c, [key]: value })); setSaved(false);
  };

  const updateLockscreen = (patch: Partial<LockscreenConfig>) => {
    setForm(c => {
      const next = resolveLockscreenConfig({ ...c.lockscreen, ...patch });
      cacheLockscreenConfig(user?.id, next);
      return { ...c, lockscreen: next };
    });
    setSaved(false);
  };

  const updateWidgetToggle = (key: keyof LockscreenWidgetsConfig, enabled: boolean) => {
    if (key === 'calendar') {
      updateLockscreen({
        widgets: {
          ...form.lockscreen.widgets,
          calendar: enabled,
          holidays: enabled,
        },
      });
      return;
    }
    updateLockscreen({
      widgets: {
        ...form.lockscreen.widgets,
        [key]: enabled,
      },
    });
  };

  const moveWidgetOrder = (id: LockscreenWidgetId, direction: -1 | 1) => {
    const order = [...resolvedPreview.widget_order];
    const idx = order.indexOf(id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= order.length) return;
    [order[idx], order[targetIdx]] = [order[targetIdx], order[idx]];
    updateLockscreen({ widget_order: order });
  };

  const reorderWidgetsByDrop = (sourceId: LockscreenWidgetId, targetId: LockscreenWidgetId) => {
    if (sourceId === targetId) return;
    const order = resolvedPreview.widget_order.filter(x => x !== sourceId);
    const targetIdx = order.indexOf(targetId);
    order.splice(targetIdx < 0 ? order.length : targetIdx, 0, sourceId);
    updateLockscreen({ widget_order: order });
  };

  const handleApplyArrangement = (preset: WidgetArrangementPreset) => {
    const enabledMap: Record<LockscreenWidgetId, boolean> = {
      clock: isWidgetEnabled(resolvedPreview, 'clock'),
      weather: isWidgetEnabled(resolvedPreview, 'weather'),
      calendar: isWidgetEnabled(resolvedPreview, 'calendar'),
      events: isWidgetEnabled(resolvedPreview, 'events'),
      milestones: isWidgetEnabled(resolvedPreview, 'milestones'),
    };
    const nextLayouts = applyWidgetArrangement(resolvedPreview.widget_order, enabledMap, preset);
    updateLockscreen({ widget_layouts: nextLayouts });
  };

  const buildFullProfilePayload = () => {
    const { name, ...profile } = form;
    return {
      name,
      profile: {
        ...profile,
        cover_url: profile.cover_url || null,
        date_of_birth: profile.date_of_birth || undefined,
      },
    };
  };

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    cacheLockscreenConfig(user?.id, form.lockscreen);
    void savePatch(buildFullProfilePayload());
  };

  const handleQuickSaveLockscreen = () => {
    cacheLockscreenConfig(user?.id, form.lockscreen);
    void savePatch(buildFullProfilePayload());
  };

  const handlePreviewLockscreen = async () => {
    cacheLockscreenConfig(user?.id, form.lockscreen);
    await savePatch(buildFullProfilePayload());
    lock();
  };

  const detectBrowserLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      showAlert('Browser geolocation is not available.');
      return;
    }
    setDetectingLoc(true);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        try {
          const r = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`,
          );
          if (r.ok) {
            const j = await r.json();
            const addr = j?.address || {};
            const detectedCity = addr.city || addr.town || addr.municipality || addr.state || form.city;
            const detectedCountry = addr.country || form.country;
            setForm(c => ({
              ...c,
              city: detectedCity,
              country: COUNTRY_DEFAULTS[detectedCountry] ? detectedCountry : c.country,
            }));
            setSaved(false);
          }
        } catch {
          showAlert('Could not resolve city name from coordinates.');
        } finally {
          setDetectingLoc(false);
        }
      },
      () => {
        setDetectingLoc(false);
        showAlert('Location permission was declined. You can type your city directly.');
      },
      { timeout: 8000 },
    );
  };

  const uploadLockscreenPhoto = (event: React.ChangeEvent<HTMLInputElement>, target: 'image' | 'slider') => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { showAlert('Choose an image file.'); return; }
    if (file.size > 4 * 1024 * 1024) { showAlert('Choose an image under 4 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      if (target === 'image') {
        updateLockscreen({ bg_mode: 'image', image_url: dataUrl });
      } else {
        const nextSlides = [...form.lockscreen.slider_images, dataUrl].slice(0, 8);
        updateLockscreen({ bg_mode: 'slider', slider_images: nextSlides });
      }
    };
    reader.readAsDataURL(file);
  };

  const togglePresetInSlider = (presetUrl: string) => {
    const exists = form.lockscreen.slider_images.includes(presetUrl);
    if (exists) {
      if (form.lockscreen.slider_images.length <= 1) return;
      updateLockscreen({
        slider_images: form.lockscreen.slider_images.filter(u => u !== presetUrl),
      });
    } else {
      updateLockscreen({
        slider_images: [...form.lockscreen.slider_images, presetUrl].slice(0, 8),
      });
    }
  };

  const addCustomSlideUrl = () => {
    const clean = slideUrlInput.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean) && !clean.startsWith('data:image/')) {
      showAlert('Enter a valid https:// image URL.');
      return;
    }
    updateLockscreen({
      slider_images: [...form.lockscreen.slider_images, clean].slice(0, 8),
    });
    setSlideUrlInput('');
  };

  const removeSlideAt = (index: number) => {
    if (form.lockscreen.slider_images.length <= 1) return;
    updateLockscreen({
      slider_images: form.lockscreen.slider_images.filter((_, idx) => idx !== index),
    });
  };

  const uploadCover = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { showAlert('Choose an image.'); return; }
    if (file.size > 5 * 1024 * 1024) { showAlert('Choose an image under 5 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const cover_url = String(reader.result);
      const cover_position = { x: 50, y: 50 };
      setForm(c => ({ ...c, cover_url, cover_position }));
      void savePatch({ profile: { cover_url, cover_position } });
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const removeCover = () => {
    setForm(c => ({ ...c, cover_url: '' }));
    void savePatch({ profile: { cover_url: null } });
  };

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' || event.button !== 0 || !form.cover_url || saving) return;
    dragStart.current = { x: event.clientX, y: event.clientY, posX: form.cover_position.x, posY: form.cover_position.y };
    setDragging(true); event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    const rect  = coverBanner.current?.getBoundingClientRect();
    if (!start || !rect) return;
    setForm(c => ({ ...c, cover_position: {
      x: Math.min(100, Math.max(0, start.posX - (event.clientX - start.x) / rect.width * 100)),
      y: Math.min(100, Math.max(0, start.posY - (event.clientY - start.y) / rect.height * 100)),
    } }));
  };
  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return;
    dragStart.current = null; setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    void savePatch({ profile: { cover_position: form.cover_position } });
  };

  const legacyTab = params.get('tab');
  if (legacyTab === 'security' || legacyTab === 'activity' || legacyTab === 'privacy') {
    return <Navigate to={`/ondi/personal/${legacyTab}`} replace />;
  }
  if (!user) return <SkeletonPage variant="detail" />;

  const isStaff       = user.role !== 'CUSTOMER';
  const locationLabel = [form.city, form.country !== 'Other' ? form.country : ''].filter(Boolean).join(', ');
  const firstName     = (form.name || user.name || 'there').trim().split(/\s+/)[0];

  const previewSky = skyFor(previewNow, isDark);
  const hasRichMediaBg = resolvedPreview.bg_mode !== 'landscape';
  const previewToneClass = hasRichMediaBg && isDark
    ? 'ls-sky-night'
    : hasRichMediaBg && (resolvedPreview.bg_mode === 'image' || resolvedPreview.bg_mode === 'slider' || resolvedPreview.bg_mode === 'video')
    ? 'ls-sky-media'
    : `ls-sky-${previewSky}`;

  const selectedBox = selectedWidget ? resolvedPreview.widget_layouts[selectedWidget] : null;

  return (
    <div className="up-root">
      <PageHeader
        crumbs={['Workspace', 'Profile']}
        titlePlain="My" titleEm="profile"
        subtitle="Your workspace profile, preferences, and lockscreen experience."
      />

      {/* ── Identity Hero ── */}
      <Card className="up-hero-card">

        {/* Cover photo area */}
        {form.cover_url ? (
          <div
            ref={coverBanner}
            className={`up-cover has-cover${dragging ? ' is-dragging' : ''}`}
            style={{
              backgroundImage: `url("${form.cover_url}")`,
              backgroundPosition: `${form.cover_position.x}% ${form.cover_position.y}%`,
            }}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {/* Bottom scrim + drag hint */}
            <div className="up-cover-scrim">
              <span className="up-cover-drag-hint">
                <Icon name="hand" size={12} /> Drag to reposition
              </span>
            </div>
            {/* Frosted icon buttons — top right */}
            <div className="up-cover-actions" onPointerDown={e => e.stopPropagation()}>
              <Tip label="Change cover photo" side="bottom">
                <button
                  type="button"
                  className="up-cover-btn"
                  aria-label="Change cover photo"
                  disabled={saving}
                  onClick={e => { e.stopPropagation(); coverInput.current?.click(); }}
                  data-ui-native-button=""
                >
                  <Icon name="camera" size={13} />
                </button>
              </Tip>
              <Tip label="Remove cover photo" side="bottom">
                <button
                  type="button"
                  className="up-cover-btn is-remove"
                  aria-label="Remove cover photo"
                  disabled={saving}
                  onClick={e => { e.stopPropagation(); removeCover(); }}
                  data-ui-native-button=""
                >
                  <Icon name="trash" size={13} />
                </button>
              </Tip>
            </div>
          </div>
        ) : (
          <Tip label="Upload a workspace profile cover photo">
            <button
              type="button"
              className="up-cover is-empty"
              onClick={() => coverInput.current?.click()}
              data-ui-native-button=""
            >
              <span className="up-cover-empty-icon"><Icon name="camera" size={13} /></span>
              <span className="up-cover-empty-label">Add a cover photo</span>
            </button>
          </Tip>
        )}

        {/* Identity strip */}
        <CardContent className={`up-identity${form.cover_url ? ' has-cover' : ''}`}>
          <div className="up-id-avatar">
            <AvatarPicker id={user.id} kind="people" name={user.name} size={56} controls="compact" ring={Boolean(form.cover_url)} />
          </div>
          <div className="up-id-body">
            <div className="up-id-name">{user.name}</div>
            <div className="up-id-email">{user.email}</div>
            <div className="up-id-chips">
              <Badge variant="brand">{user.role.replaceAll('_', ' ').toLowerCase()}</Badge>
              {locationLabel && (
                <span className="up-id-location">
                  <Icon name="mapPin" size={11} /> {locationLabel}
                </span>
              )}
              {liveWeather && (
                <span className="up-id-location">
                  <Icon name={liveWeather.icon} size={11} /> {liveWeather.tempC}°C · {liveWeather.condition}
                </span>
              )}
            </div>
          </div>
        </CardContent>

        <input ref={coverInput} type="file" accept="image/*" hidden onChange={uploadCover} />
        <input ref={lsPhotoInput} type="file" accept="image/*" hidden onChange={e => uploadLockscreenPhoto(e, 'image')} />
        <input ref={lsSlideInput} type="file" accept="image/*" hidden onChange={e => uploadLockscreenPhoto(e, 'slider')} />
      </Card>

      {/* ── 2-col body ── */}
      <div className="up-main-grid">

        {/* Left — form */}
        <form className="up-form" onSubmit={handleSave}>

          <Card>
            <CardHeader className="up-ch">
              <CardTitle>About you</CardTitle>
              <CardDescription>Your display name and short introduction.</CardDescription>
            </CardHeader>
            <CardContent className="up-cc up-fields">
              <div className="up-field">
                <Label htmlFor="up-name">Full name</Label>
                <Input id="up-name" autoComplete="name" required value={form.name}
                  className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                  onChange={e => updateField('name', e.target.value)} />
              </div>
              <div className="up-field">
                <Label htmlFor="up-website">Website</Label>
                <Input id="up-website" type="url" placeholder="https://" value={form.website}
                  className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                  onChange={e => updateField('website', e.target.value)} />
              </div>
              <div className="up-field up-field-wide">
                <div className="up-bio-row">
                  <Label htmlFor="up-bio">Bio</Label>
                  <span className="up-char-count">{form.bio.length}/500</span>
                </div>
                <Textarea id="up-bio" rows={2} maxLength={500} value={form.bio}
                  className="text-xs py-1.5 resize-none rounded-[var(--task-radius,var(--r,8px))]"
                  onChange={e => updateField('bio', e.target.value)} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="up-ch">
              <div className="up-ch-row">
                <div>
                  <CardTitle>Preferences</CardTitle>
                  <CardDescription>Location, time zone, and language used across apps and weather widgets.</CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={detectingLoc}
                  onClick={detectBrowserLocation}
                  className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                >
                  <Icon name="mapPin" size={12} />
                  <span>{detectingLoc ? 'Detecting…' : 'Detect city'}</span>
                </Button>
              </div>
            </CardHeader>
            <CardContent className="up-cc up-fields">
              <div className="up-field">
                <Label htmlFor="up-country">Country</Label>
                <Select value={form.country} onValueChange={country => {
                  const d = COUNTRY_DEFAULTS[country];
                  setForm(c => ({ ...c, country, city: d?.city ?? c.city, timezone: d?.timezone ?? c.timezone }));
                  setSaved(false);
                }}>
                  <SelectTrigger id="up-country" className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"><SelectValue /></SelectTrigger>
                  <SelectContent className="rounded-[var(--task-radius,var(--r,8px))]">
                    {[...Object.keys(COUNTRY_DEFAULTS), 'Other'].map(c =>
                      <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="up-field">
                <Label htmlFor="up-city">City</Label>
                <Input id="up-city" autoComplete="address-level2" value={form.city}
                  className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                  onChange={e => updateField('city', e.target.value)} />
              </div>
              <div className="up-field">
                <Label htmlFor="up-timezone">Time zone</Label>
                <Select value={form.timezone} onValueChange={v => updateField('timezone', v)}>
                  <SelectTrigger id="up-timezone" className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"><SelectValue /></SelectTrigger>
                  <SelectContent className="rounded-[var(--task-radius,var(--r,8px))]">
                    {TIMEZONES.map(([v, l]) => <SelectItem key={v} value={v} className="text-xs">{l}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="up-field">
                <Label htmlFor="up-language">Language</Label>
                <Select value={form.language} onValueChange={v => updateField('language', v)}>
                  <SelectTrigger id="up-language" className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"><SelectValue /></SelectTrigger>
                  <SelectContent className="rounded-[var(--task-radius,var(--r,8px))]">
                    <SelectItem value="en" className="text-xs">English</SelectItem>
                    <SelectItem value="sw" className="text-xs">Kiswahili</SelectItem>
                    <SelectItem value="ar" className="text-xs">Arabic</SelectItem>
                    <SelectItem value="fr" className="text-xs">French</SelectItem>
                    <SelectItem value="zh" className="text-xs">Chinese</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* ── Lockscreen Background, Interactive Draggable/Resizable Preview & Widgets ── */}
          <Card id="lockscreen-settings">
            <CardHeader className="up-ch">
              <div className="up-ch-row">
                <div>
                  <CardTitle>Lockscreen</CardTitle>
                  <CardDescription>
                    Drag, resize, edit, and rearrange widgets directly in the live preview or on the lockscreen.
                  </CardDescription>
                </div>
                <div className="up-ls-header-actions">
                  {saved && (
                    <span className="up-ls-saved-tag">
                      <Icon name="checkCircle" size={12} />
                      <span>Saved</span>
                    </span>
                  )}
                  <Tip label="Save lockscreen layout, widgets, and background">
                    <Button
                      type="button"
                      size="sm"
                      disabled={saving}
                      onClick={handleQuickSaveLockscreen}
                      className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                    >
                      {saving ? <ButtonSpinner /> : <Icon name="save" size={12} />}
                      <span>{saving ? 'Saving…' : 'Save layout'}</span>
                    </Button>
                  </Tip>
                  <Tip label="Save changes and open your live workspace lockscreen">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={saving}
                      onClick={() => { void handlePreviewLockscreen(); }}
                      className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                    >
                      <Icon name="lock" size={12} />
                      <span>Preview lockscreen</span>
                    </Button>
                  </Tip>
                </div>
              </div>
            </CardHeader>

            <CardContent className="up-cc up-ls-section">
              {/* 1:1 Proportional Interactive Drag & Resize Preview Stage */}
              <div
                ref={previewWrapRef}
                className="up-ls-preview-wrap"
                style={{ height: `${Math.round(VIRTUAL_STAGE_H * previewScale)}px` }}
              >
                <div
                  className={`up-ls-virtual-stage ${previewToneClass}${isDark ? ' ls-dark' : ''}`}
                  style={{
                    width: `${VIRTUAL_STAGE_W}px`,
                    height: `${VIRTUAL_STAGE_H}px`,
                    transform: `scale(${previewScale})`,
                  }}
                >
                  <LockBackdrop
                    config={resolvedPreview}
                    sky={previewSky}
                    isDark={isDark}
                    autoWeatherEffect={liveWeather?.autoEffect ?? 'none'}
                    preview
                  />

                  {/* Miniature Centered Greeting Reference */}
                  <div className="up-ls-center-ghost" aria-hidden="true">
                    <PersonAvatar userId={user.id} name={user.name} size={50} hideStatus style={{ borderRadius: '50%' }} />
                    <div className="up-ls-ghost-hello">Hello, {firstName}!</div>
                    <div className="up-ls-ghost-sub">Your workspace is locked. Here’s what’s waiting.</div>
                    <div className="up-ls-ghost-btns">
                      <span className="up-ls-ghost-btn is-primary">Unlock</span>
                      <span className="up-ls-ghost-btn">Log out</span>
                    </div>
                  </div>

                  {/* Live Draggable, Resizable, Editable Widgets */}
                  <LockWidgetsCanvas
                    config={resolvedPreview}
                    now={previewNow}
                    city={form.city}
                    country={form.country}
                    firstName={firstName}
                    dateOfBirth={form.date_of_birth}
                    onChangeDateOfBirth={dob => updateField('date_of_birth', dob)}
                    weather={liveWeather}
                    lsContext={lsContext}
                    editMode={true}
                    preview={true}
                    selectedWidget={selectedWidget}
                    onSelectWidget={setSelectedWidget}
                    editingWidget={editingWidget}
                    onEditWidget={setEditingWidget}
                    onChangeConfig={updateLockscreen}
                  />
                </div>
              </div>

              {/* Arrangement Presets & Selected Widget Readout Bar */}
              <div className="up-ls-arrange-bar">
                <div className="up-ls-arrange-presets">
                  <span className="up-ls-arrange-lbl">Arrange:</span>
                  {ARRANGEMENT_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className="up-ls-arrange-btn"
                      onClick={() => handleApplyArrangement(p.id)}
                      data-ui-native-button=""
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {selectedWidget && selectedBox ? (
                  <div className="up-ls-sel-meta">
                    <span className="up-ls-sel-coords">
                      {WIDGET_META[selectedWidget].shortLabel} · X {Math.round(selectedBox.x)}% · Y {Math.round(selectedBox.y)}% · {Math.round(selectedBox.w)}%×{Math.round(selectedBox.h)}%
                    </span>
                    <button
                      type="button"
                      className="up-ls-arrange-btn is-accent"
                      onClick={() => setEditingWidget(editingWidget === selectedWidget ? null : selectedWidget)}
                      data-ui-native-button=""
                    >
                      <Icon name="sliders" size={11} />
                      <span>Edit {WIDGET_META[selectedWidget].shortLabel}</span>
                    </button>
                  </div>
                ) : (
                  <span className="up-ls-subnote">Click, drag, or pull corners on any widget in preview</span>
                )}
              </div>

              {/* Background Mode Segmented Bar */}
              <div className="up-ls-group">
                <Label>Background style</Label>
                <div className="up-ls-modes" role="radiogroup" aria-label="Lockscreen background mode">
                  {BG_MODE_OPTIONS.map(opt => {
                    const active = resolvedPreview.bg_mode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`up-ls-mode-btn${active ? ' is-active' : ''}`}
                        onClick={() => updateLockscreen({
                          bg_mode: opt.id,
                          ...(opt.id === 'aurora' ? { water_ripples: true } : {}),
                        })}
                        data-ui-native-button=""
                      >
                        <Icon name={opt.icon} size={13} />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Mode-Specific Media Picker */}
              {resolvedPreview.bg_mode === 'image' && (
                <div className="up-ls-media-box">
                  <div className="up-ls-row-between">
                    <Label>Choose scene or custom photo</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                      onClick={() => lsPhotoInput.current?.click()}
                    >
                      <Icon name="upload" size={12} />
                      <span>Upload photo</span>
                    </Button>
                  </div>
                  <div className="up-ls-presets">
                    {LOCKSCREEN_SCENE_PRESETS.map(preset => {
                      const selected = resolvedPreview.image_url === preset.url;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`up-ls-preset-card${selected ? ' is-selected' : ''}`}
                          onClick={() => updateLockscreen({ image_url: preset.url })}
                          data-ui-native-button=""
                        >
                          <span className="up-ls-preset-thumb" style={{ backgroundImage: `url("${preset.url}")` }} />
                          <span className="up-ls-preset-title">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="up-field">
                    <Label htmlFor="up-ls-image-url">Or paste photo URL</Label>
                    <Input
                      id="up-ls-image-url"
                      type="url"
                      placeholder="https://example.com/wallpaper.jpg"
                      value={resolvedPreview.image_url.startsWith('data:') ? '' : resolvedPreview.image_url}
                      className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                      onChange={e => updateLockscreen({ image_url: e.target.value })}
                    />
                  </div>
                </div>
              )}

              {resolvedPreview.bg_mode === 'slider' && (
                <div className="up-ls-media-box">
                  <div className="up-ls-row-between">
                    <Label>Slideshow scenes ({resolvedPreview.slider_images.length} active)</Label>
                    <div className="up-ls-inline-controls">
                      <Select
                        value={String(resolvedPreview.slider_interval_sec)}
                        onValueChange={v => updateLockscreen({ slider_interval_sec: Number(v) })}
                      >
                        <SelectTrigger className="h-7 text-xs w-[118px] rounded-[var(--task-radius,var(--r,8px))]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="rounded-[var(--task-radius,var(--r,8px))]">
                          <SelectItem value="6" className="text-xs">Every 6 sec</SelectItem>
                          <SelectItem value="12" className="text-xs">Every 12 sec</SelectItem>
                          <SelectItem value="20" className="text-xs">Every 20 sec</SelectItem>
                          <SelectItem value="30" className="text-xs">Every 30 sec</SelectItem>
                          <SelectItem value="60" className="text-xs">Every 1 min</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                        onClick={() => lsSlideInput.current?.click()}
                      >
                        <Icon name="plus" size={12} />
                        <span>Upload slide</span>
                      </Button>
                    </div>
                  </div>

                  <div className="up-ls-presets">
                    {LOCKSCREEN_SCENE_PRESETS.map(preset => {
                      const included = resolvedPreview.slider_images.includes(preset.url);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`up-ls-preset-card${included ? ' is-selected' : ''}`}
                          onClick={() => togglePresetInSlider(preset.url)}
                          data-ui-native-button=""
                        >
                          <span className="up-ls-preset-thumb" style={{ backgroundImage: `url("${preset.url}")` }} />
                          <span className="up-ls-preset-title">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="up-ls-url-adder">
                    <Input
                      type="url"
                      placeholder="Add image URL to slider (https://…)"
                      value={slideUrlInput}
                      className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                      onChange={e => setSlideUrlInput(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                      onClick={addCustomSlideUrl}
                    >
                      Add URL
                    </Button>
                  </div>

                  {resolvedPreview.slider_images.some(u => !LOCKSCREEN_SCENE_PRESETS.some(p => p.url === u)) && (
                    <div className="up-ls-custom-slides">
                      {resolvedPreview.slider_images.map((u, idx) => {
                        const isPreset = LOCKSCREEN_SCENE_PRESETS.some(p => p.url === u);
                        if (isPreset) return null;
                        return (
                          <div key={`${idx}-${u.slice(0, 24)}`} className="up-ls-custom-slide-chip">
                            <span className="up-ls-custom-slide-thumb" style={{ backgroundImage: `url("${u}")` }} />
                            <span>Custom slide #{idx + 1}</span>
                            <button
                              type="button"
                              onClick={() => removeSlideAt(idx)}
                              aria-label="Remove slide"
                              data-ui-native-button=""
                            >
                              <Icon name="close" size={11} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {resolvedPreview.bg_mode === 'video' && (
                <div className="up-ls-media-box">
                  <Label>Ambient motion loop or video URL</Label>
                  <div className="up-ls-video-presets">
                    {LOCKSCREEN_VIDEO_PRESETS.map(vp => {
                      const selected = resolvedPreview.video_url === vp.url;
                      return (
                        <button
                          key={vp.id}
                          type="button"
                          className={`up-ls-video-card${selected ? ' is-selected' : ''}`}
                          onClick={() => updateLockscreen({ video_url: vp.url })}
                          data-ui-native-button=""
                        >
                          <Icon name="video" size={13} />
                          <div className="up-ls-video-card-text">
                            <strong>{vp.label}</strong>
                            <span>{vp.subtitle}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="up-field">
                    <Label htmlFor="up-ls-video-url">Custom MP4 / WebM video URL</Label>
                    <Input
                      id="up-ls-video-url"
                      type="url"
                      placeholder="https://example.com/ambient-water.mp4"
                      value={resolvedPreview.video_url.startsWith('builtin:') ? '' : resolvedPreview.video_url}
                      className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                      onChange={e => updateLockscreen({ video_url: e.target.value || LOCKSCREEN_VIDEO_PRESETS[0].url })}
                    />
                  </div>
                </div>
              )}

              {/* Water Ripples & Weather Atmosphere Controls */}
              <div className="up-ls-fx-grid">
                <div className="up-ls-fx-row">
                  <div className="up-ls-fx-info">
                    <span className="up-ls-fx-title">Interactive water surface</span>
                    <span className="up-ls-fx-desc">Pointer wake, click ripples, and ambient water droplets</span>
                  </div>
                  <Switch
                    checked={resolvedPreview.water_ripples || resolvedPreview.bg_mode === 'aurora'}
                    disabled={resolvedPreview.bg_mode === 'aurora'}
                    onCheckedChange={checked => updateLockscreen({ water_ripples: checked })}
                    aria-label="Toggle interactive water surface"
                  />
                </div>

                <div className="up-field">
                  <Label htmlFor="up-ls-weather-fx">Weather atmosphere effect</Label>
                  <Select
                    value={resolvedPreview.weather_effect}
                    onValueChange={v => updateLockscreen({ weather_effect: v as LockscreenWeatherEffect })}
                  >
                    <SelectTrigger id="up-ls-weather-fx" className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-[var(--task-radius,var(--r,8px))]">
                      {WEATHER_EFFECT_OPTIONS.map(o => (
                        <SelectItem key={o.value} value={o.value} className="text-xs">{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Rearrangeable & Editable Lockscreen Widgets List */}
              <div className="up-ls-group">
                <div className="up-ls-row-between">
                  <Label>Lockscreen widgets (drag or use arrows to rearrange, edit, or toggle)</Label>
                  <span className="up-ls-subnote">Frosted opaque surfaces · Hudumika typography</span>
                </div>
                <div className="up-ls-widget-list">
                  {resolvedPreview.widget_order.map((id, idx) => {
                    const meta = WIDGET_META[id];
                    const enabled = isWidgetEnabled(resolvedPreview, id);
                    const isSelected = selectedWidget === id;
                    return (
                      <div
                        key={id}
                        draggable
                        onDragStart={() => setDragRowId(id)}
                        onDragOver={e => e.preventDefault()}
                        onDrop={() => {
                          if (dragRowId) reorderWidgetsByDrop(dragRowId, id);
                          setDragRowId(null);
                        }}
                        onDragEnd={() => setDragRowId(null)}
                        onClick={() => setSelectedWidget(id)}
                        className={`up-ls-widget-row${isSelected ? ' is-selected' : ''}${dragRowId === id ? ' is-dragging' : ''}`}
                      >
                        <div className="up-ls-reorder-btns" onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            className="up-ls-order-btn"
                            disabled={idx === 0}
                            aria-label={`Move ${meta.label} up`}
                            title="Move up"
                            onClick={() => moveWidgetOrder(id, -1)}
                            data-ui-native-button=""
                          >
                            <Icon name="chevronUp" size={11} />
                          </button>
                          <button
                            type="button"
                            className="up-ls-order-btn"
                            disabled={idx === resolvedPreview.widget_order.length - 1}
                            aria-label={`Move ${meta.label} down`}
                            title="Move down"
                            onClick={() => moveWidgetOrder(id, 1)}
                            data-ui-native-button=""
                          >
                            <Icon name="chevronDown" size={11} />
                          </button>
                        </div>

                        <span className="up-ls-widget-icon">
                          <Icon name={meta.icon} size={13} />
                        </span>

                        <div className="up-ls-widget-text">
                          <span className="up-ls-widget-name">{meta.label}</span>
                          <span className="up-ls-widget-desc">{meta.desc}</span>
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px] rounded-[var(--task-radius,var(--r,8px))]"
                          onClick={e => {
                            e.stopPropagation();
                            setSelectedWidget(id);
                            setEditingWidget(editingWidget === id ? null : id);
                          }}
                        >
                          <Icon name="sliders" size={11} />
                          <span>Edit</span>
                        </Button>

                        <div onClick={e => e.stopPropagation()}>
                          <Switch
                            checked={enabled}
                            onCheckedChange={checked => updateWidgetToggle(id, checked)}
                            aria-label={`Toggle ${meta.label} widget`}
                          />
                        </div>
                      </div>
                    );
                  })}

                  {/* Dedicated Public Holidays Recognition sub-toggle */}
                  <div className="up-ls-widget-row">
                    <span className="up-ls-reorder-spacer" aria-hidden="true" />
                    <span className="up-ls-widget-icon">
                      <Icon name="flag" size={13} />
                    </span>
                    <div className="up-ls-widget-text">
                      <span className="up-ls-widget-name">Date &amp; Public Holidays Recognition</span>
                      <span className="up-ls-widget-desc">Highlight statutory, religious, and workspace holidays on clock &amp; calendar</span>
                    </div>
                    <Switch
                      checked={Boolean(resolvedPreview.widgets.holidays)}
                      onCheckedChange={checked => updateWidgetToggle('holidays', checked)}
                      aria-label="Toggle Date & Public Holidays recognition"
                    />
                  </div>
                </div>
              </div>

              {/* Birthday & Custom Milestone Inputs */}
              <div className="up-fields up-ls-dates-grid">
                <div className="up-field">
                  <Label htmlFor="up-dob">Your birthday (for lockscreen celebration)</Label>
                  <Input
                    id="up-dob"
                    type="date"
                    value={form.date_of_birth}
                    className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                    onChange={e => updateField('date_of_birth', e.target.value)}
                  />
                </div>
                <div className="up-field">
                  <Label htmlFor="up-ms-date">Custom milestone date</Label>
                  <Input
                    id="up-ms-date"
                    type="date"
                    value={resolvedPreview.custom_milestone.date}
                    className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                    onChange={e => updateLockscreen({
                      custom_milestone: {
                        ...resolvedPreview.custom_milestone,
                        date: e.target.value,
                      },
                    })}
                  />
                </div>
                <div className="up-field up-field-wide">
                  <Label htmlFor="up-ms-title">Custom company or personal milestone title</Label>
                  <Input
                    id="up-ms-title"
                    placeholder="e.g. Q4 Fleet Rollout, ISO Audit, Annual Gala"
                    maxLength={80}
                    value={resolvedPreview.custom_milestone.title}
                    className="h-8 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                    onChange={e => updateLockscreen({
                      custom_milestone: {
                        ...resolvedPreview.custom_milestone,
                        title: e.target.value,
                      },
                    })}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Save bar */}
          <div className="up-save-bar">
            <span
              role={error ? 'alert' : 'status'}
              className={`up-save-status${error ? ' is-error' : saved ? ' is-saved' : ''}`}
            >
              {saved && <Icon name="checkCircle" size={13} />}
              {error || (saved ? 'All changes saved.' : 'Save your changes when ready.')}
            </span>
            <div className="up-save-actions">
              <Tip label="Discard unsaved changes">
                <Button type="button" variant="outline" size="sm" disabled={saving}
                  className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]"
                  onClick={() => { setForm(buildInitialForm()); setSaved(false); setError(null); }}>
                  Reset
                </Button>
              </Tip>
              <Tip label="Save profile information, preferences, and lockscreen settings">
                <Button type="submit" size="sm" disabled={saving}
                  className="h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]">
                  {saving && <ButtonSpinner />}{saving ? 'Saving…' : 'Save changes'}
                </Button>
              </Tip>
            </div>
          </div>
        </form>

        {/* Right — sidebar */}
        <aside className="up-sidebar" aria-label="Account and employment">
          <Card>
            <CardHeader className="up-sidebar-ch">
              <FeaturedIcon variant="brand" size="sm"><Icon name="shield" size={14} /></FeaturedIcon>
              <div className="up-sidebar-ch-text">
                <CardTitle>Ondi</CardTitle>
                <CardDescription>Identity &amp; account settings</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="up-cc up-nav-list">
              <Tip label="Open full Ondi identity portal">
                <Button asChild size="sm" className="up-nav-primary h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]">
                  <Link to="/ondi/personal">
                    Open Ondi
                    <Icon name="externalLink" size={12} style={{ marginLeft: 'auto' }} />
                  </Link>
                </Button>
              </Tip>
              <div className="up-nav-links">
                {ONDI_LINKS.map(item => (
                  <Tip key={item.path} label={item.desc} side="left">
                    <Link to={`/ondi/personal/${item.path}`} className="up-nav-link">
                      <span className="up-nav-link-icon"><Icon name={item.icon} size={13} /></span>
                      <span className="up-nav-link-body">
                        <span className="up-nav-link-label">{item.label}</span>
                        <span className="up-nav-link-desc">{item.desc}</span>
                      </span>
                      <Icon name="chevronRight" size={12} className="up-nav-link-arrow" />
                    </Link>
                  </Tip>
                ))}
              </div>
            </CardContent>
          </Card>

          {isStaff && (
            <Card>
              <CardHeader className="up-sidebar-ch">
                <FeaturedIcon variant="success" size="sm"><Icon name="building" size={14} /></FeaturedIcon>
                <div className="up-sidebar-ch-text">
                  <CardTitle>Axis</CardTitle>
                  <CardDescription>Employment, leave &amp; pay</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="up-cc up-nav-list">
                <Tip label="Open Axis self-service employee portal">
                  <Button asChild size="sm" className="up-nav-primary h-7 text-xs rounded-[var(--task-radius,var(--r,8px))]">
                    <Link to="/nexushr/me">
                      My HR portal
                      <Icon name="externalLink" size={12} style={{ marginLeft: 'auto' }} />
                    </Link>
                  </Button>
                </Tip>
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
};
