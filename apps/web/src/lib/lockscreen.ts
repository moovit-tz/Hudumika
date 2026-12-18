import { useEffect, useState } from 'react';
import type {
  LockscreenBgMode,
  LockscreenConfig,
  LockscreenWeatherEffect,
  LockscreenWidgetBox,
  LockscreenWidgetId,
  LockscreenWidgetSettings,
  LockscreenWidgetsConfig,
} from '@hudumika/types';
import type { IconName } from '../components/Icon.js';

export const ALL_LOCKSCREEN_WIDGET_IDS: LockscreenWidgetId[] = [
  'clock',
  'weather',
  'calendar',
  'events',
  'milestones',
];

export const DEFAULT_WIDGET_LAYOUTS: Record<LockscreenWidgetId, LockscreenWidgetBox> = {
  clock:      { x: 2.2,  y: 3.5,  w: 20.5, h: 16.0 },
  weather:    { x: 77.2, y: 8.0,  w: 20.8, h: 17.5 },
  calendar:   { x: 77.2, y: 27.0, w: 20.8, h: 33.5 },
  events:     { x: 2.2,  y: 69.5, w: 21.5, h: 25.5 },
  milestones: { x: 77.2, y: 62.0, w: 20.8, h: 30.0 },
};

export const WIDGET_SIZE_LIMITS: Record<
  LockscreenWidgetId,
  { minW: number; maxW: number; minH: number; maxH: number }
> = {
  clock:      { minW: 13, maxW: 48, minH: 11, maxH: 38 },
  weather:    { minW: 15, maxW: 46, minH: 13, maxH: 36 },
  calendar:   { minW: 16, maxW: 44, minH: 23, maxH: 56 },
  events:     { minW: 16, maxW: 46, minH: 14, maxH: 48 },
  milestones: { minW: 16, maxW: 46, minH: 15, maxH: 50 },
};

export type WidgetArrangementPreset = 'default' | 'right-rail' | 'left-rail' | 'top-bottom' | 'corners';

export function clampWidgetBox(id: LockscreenWidgetId, box: LockscreenWidgetBox): LockscreenWidgetBox {
  const lim = WIDGET_SIZE_LIMITS[id];
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const w = round1(Math.min(lim.maxW, Math.max(lim.minW, Number.isFinite(box.w) ? box.w : DEFAULT_WIDGET_LAYOUTS[id].w)));
  const h = round1(Math.min(lim.maxH, Math.max(lim.minH, Number.isFinite(box.h) ? box.h : DEFAULT_WIDGET_LAYOUTS[id].h)));
  const x = round1(Math.min(Math.max(0.8, Number.isFinite(box.x) ? box.x : DEFAULT_WIDGET_LAYOUTS[id].x), 99.2 - w));
  const y = round1(Math.min(Math.max(1.2, Number.isFinite(box.y) ? box.y : DEFAULT_WIDGET_LAYOUTS[id].y), 98.8 - h));
  return { x, y, w, h };
}

export function applyWidgetArrangement(
  order: LockscreenWidgetId[],
  enabledMap: Record<LockscreenWidgetId, boolean>,
  preset: WidgetArrangementPreset,
): Record<LockscreenWidgetId, LockscreenWidgetBox> {
  const out: Record<LockscreenWidgetId, LockscreenWidgetBox> = { ...DEFAULT_WIDGET_LAYOUTS };
  if (preset === 'default') return out;

  const activeIds = order.filter(id => enabledMap[id]);
  if (activeIds.length === 0) return out;

  if (preset === 'right-rail' || preset === 'left-rail') {
    const xPos = preset === 'right-rail' ? 77.2 : 2.2;
    let curY = preset === 'right-rail' ? 8.0 : 3.5;
    const availH = 90.0;
    const perH = Math.max(14, Math.min(26, (availH - (activeIds.length - 1) * 1.5) / activeIds.length));
    for (const id of activeIds) {
      const h = id === 'calendar' ? Math.max(perH, 27) : perH;
      out[id] = clampWidgetBox(id, { x: xPos, y: curY, w: 20.8, h });
      curY += out[id].h + 1.5;
    }
    return out;
  }

  if (preset === 'top-bottom') {
    // Splits widgets across top bar and bottom dock (including centered positions)
    const topGroup = activeIds.slice(0, Math.ceil(activeIds.length / 2));
    const botGroup = activeIds.slice(Math.ceil(activeIds.length / 2));
    const placeRow = (ids: LockscreenWidgetId[], yBase: number, isBottom: boolean) => {
      if (!ids.length) return;
      const gap = 2.0;
      const w = Math.min(22, (92 - (ids.length - 1) * gap) / ids.length);
      const totalW = ids.length * w + (ids.length - 1) * gap;
      let curX = (100 - totalW) / 2;
      for (const id of ids) {
        const h = id === 'calendar' ? 28 : id === 'clock' ? 15.5 : 19;
        const y = isBottom ? 96.5 - h : yBase;
        out[id] = clampWidgetBox(id, { x: curX, y, w, h });
        curX += out[id].w + gap;
      }
    };
    placeRow(topGroup, 3.0, false);
    placeRow(botGroup, 74.0, true);
    return out;
  }

  // 'corners'
  const slots: LockscreenWidgetBox[] = [
    { x: 2.2,  y: 3.5,  w: 21, h: 17 },
    { x: 76.8, y: 8.0,  w: 21, h: 18 },
    { x: 2.2,  y: 71.0, w: 21, h: 25 },
    { x: 76.8, y: 66.0, w: 21, h: 29 },
    { x: 39.5, y: 78.0, w: 21, h: 18 },
  ];
  activeIds.forEach((id, idx) => {
    const s = slots[idx % slots.length];
    out[id] = clampWidgetBox(id, {
      x: s.x,
      y: s.y,
      w: s.w,
      h: id === 'calendar' ? Math.max(26, s.h) : s.h,
    });
  });
  return out;
}

export interface ResolvedWidgetSettings {
  clock_24h: boolean;
  clock_seconds: boolean;
  clock_show_location: boolean;
  clock_label: string;
  weather_unit: 'C' | 'F';
  weather_city_override: string;
  weather_detailed: boolean;
  calendar_monday_first: boolean;
  custom_event: { title: string; date: string };
}

export interface ResolvedLockscreenConfig {
  bg_mode: LockscreenBgMode;
  image_url: string;
  slider_images: string[];
  slider_interval_sec: number;
  video_url: string;
  water_ripples: boolean;
  weather_effect: LockscreenWeatherEffect;
  widgets: Required<LockscreenWidgetsConfig>;
  widget_order: LockscreenWidgetId[];
  widget_layouts: Record<LockscreenWidgetId, LockscreenWidgetBox>;
  widget_settings: ResolvedWidgetSettings;
  custom_milestone: { title: string; date: string };
}

export interface LockscreenPresetScene {
  id: string;
  label: string;
  subtitle: string;
  url: string;
}

export interface LockscreenPresetVideo {
  id: string;
  label: string;
  subtitle: string;
  url: string;
  poster: string;
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
}

export const LOCKSCREEN_SCENE_PRESETS: LockscreenPresetScene[] = [
  {
    id: 'indian-ocean',
    label: 'Indian Ocean Cove',
    subtitle: 'Deep coastal teal & horizon glow',
    url: svgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0b2239"/>
            <stop offset="48%" stop-color="#134e5e"/>
            <stop offset="100%" stop-color="#1f7a8c"/>
          </linearGradient>
          <radialGradient id="sun" cx="72%" cy="32%" r="38%">
            <stop offset="0%" stop-color="#9be7ff" stop-opacity="0.55"/>
            <stop offset="55%" stop-color="#2ec4b6" stop-opacity="0.18"/>
            <stop offset="100%" stop-color="#0b2239" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#125e73"/>
            <stop offset="45%" stop-color="#0d3b4c"/>
            <stop offset="100%" stop-color="#071e29"/>
          </linearGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#sky)"/>
        <rect width="1600" height="900" fill="url(#sun)"/>
        <circle cx="1150" cy="275" r="66" fill="#e0fbfc" opacity="0.82"/>
        <path d="M0 500 Q340 455 720 492 T1600 478 L1600 900 L0 900 Z" fill="#0f4c5c" opacity="0.7"/>
        <rect y="520" width="1600" height="380" fill="url(#sea)"/>
        <ellipse cx="1150" cy="565" rx="230" ry="10" fill="#a8f9ff" opacity="0.24"/>
        <ellipse cx="1150" cy="610" rx="170" ry="7" fill="#a8f9ff" opacity="0.18"/>
        <ellipse cx="1150" cy="660" rx="115" ry="5" fill="#a8f9ff" opacity="0.14"/>
        <path d="M0 680 C260 650 420 715 700 690 C980 665 1280 725 1600 688 L1600 900 L0 900 Z" fill="#062836" opacity="0.72"/>
      </svg>
    `),
  },
  {
    id: 'kilimanjaro-dawn',
    label: 'Kilimanjaro Dawn',
    subtitle: 'Alpine ridge & warm morning mist',
    url: svgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
        <defs>
          <linearGradient id="ksky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#1e293b"/>
            <stop offset="45%" stop-color="#475569"/>
            <stop offset="78%" stop-color="#d9a384"/>
            <stop offset="100%" stop-color="#f3d5b5"/>
          </linearGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#ksky)"/>
        <circle cx="480" cy="310" r="64" fill="#fff3db" opacity="0.9"/>
        <path d="M0 590 L220 555 L460 510 L690 365 L830 345 L970 368 L1190 505 L1420 548 L1600 572 L1600 900 L0 900 Z" fill="#334155"/>
        <path d="M690 365 L830 345 L970 368 L930 392 L855 378 L800 390 L732 384 Z" fill="#f8fafc" opacity="0.92"/>
        <rect y="560" width="1600" height="85" fill="#f8fafc" opacity="0.16"/>
        <path d="M0 665 Q420 620 840 658 T1600 645 L1600 900 L0 900 Z" fill="#1e293b"/>
        <path d="M0 760 Q510 725 1030 765 T1600 748 L1600 900 L0 900 Z" fill="#0f172a"/>
      </svg>
    `),
  },
  {
    id: 'zanzibar-lagoon',
    label: 'Zanzibar Lagoon',
    subtitle: 'Turquoise shallows & sunlit clouds',
    url: svgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
        <defs>
          <linearGradient id="zsky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#cffafe"/>
            <stop offset="50%" stop-color="#99f6e4"/>
            <stop offset="100%" stop-color="#38bdf8"/>
          </linearGradient>
          <linearGradient id="zwater" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0d9488"/>
            <stop offset="55%" stop-color="#0f766e"/>
            <stop offset="100%" stop-color="#134e4a"/>
          </linearGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#zsky)"/>
        <circle cx="1220" cy="200" r="62" fill="#ffffff" opacity="0.88"/>
        <path d="M120 260 Q240 215 360 255 T620 260 Z" fill="#ffffff" opacity="0.45"/>
        <path d="M840 310 Q960 270 1100 308 T1360 310 Z" fill="#ffffff" opacity="0.4"/>
        <rect y="485" width="1600" height="415" fill="url(#zwater)"/>
        <path d="M0 535 Q400 505 800 535 T1600 530 L1600 900 L0 900 Z" fill="#115e59" opacity="0.58"/>
        <path d="M0 695 Q380 660 820 700 T1600 685 L1600 900 L0 900 Z" fill="#042f2e" opacity="0.65"/>
      </svg>
    `),
  },
  {
    id: 'serengeti-dusk',
    label: 'Serengeti Dusk',
    subtitle: 'Amber horizon & twilight hills',
    url: svgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
        <defs>
          <linearGradient id="ssky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#1e1b4b"/>
            <stop offset="45%" stop-color="#581c87"/>
            <stop offset="78%" stop-color="#c2410c"/>
            <stop offset="100%" stop-color="#f59e0b"/>
          </linearGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#ssky)"/>
        <circle cx="960" cy="465" r="88" fill="#fde68a" opacity="0.85"/>
        <path d="M0 580 Q320 535 680 572 T1320 560 L1600 575 L1600 900 L0 900 Z" fill="#311042"/>
        <path d="M0 680 Q440 648 920 682 T1600 672 L1600 900 L0 900 Z" fill="#1c0a29"/>
        <path d="M0 770 Q520 748 1080 775 T1600 765 L1600 900 L0 900 Z" fill="#0f0617"/>
      </svg>
    `),
  },
  {
    id: 'gmtl-cobalt',
    label: 'GMTL Cobalt Water',
    subtitle: 'Architectural deep cobalt & cyan sheen',
    url: svgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
        <defs>
          <linearGradient id="gsky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#132247"/>
            <stop offset="52%" stop-color="#1e3a6e"/>
            <stop offset="100%" stop-color="#0f294a"/>
          </linearGradient>
          <radialGradient id="gglow" cx="56%" cy="38%" r="44%">
            <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.34"/>
            <stop offset="55%" stop-color="#2563eb" stop-opacity="0.16"/>
            <stop offset="100%" stop-color="#132247" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#gsky)"/>
        <rect width="1600" height="900" fill="url(#gglow)"/>
        <path d="M0 690 L1600 670 L1600 900 L0 900 Z" fill="#0c1730" opacity="0.82"/>
        <line x1="0" y1="680" x2="1600" y2="665" stroke="#38bdf8" stroke-opacity="0.22" stroke-width="2"/>
      </svg>
    `),
  },
];

export const LOCKSCREEN_VIDEO_PRESETS: LockscreenPresetVideo[] = [
  {
    id: 'builtin:ocean-stream',
    label: 'Calm Ocean Water (Built-in Motion)',
    subtitle: 'Zero-bandwidth fluid ocean caustics & waves',
    url: 'builtin:ocean-stream',
    poster: LOCKSCREEN_SCENE_PRESETS[0].url,
  },
  {
    id: 'builtin:monsoon-glass',
    label: 'Tropical Rain on Glass (Built-in Motion)',
    subtitle: 'Ambient coastal rain & subtle water sheen',
    url: 'builtin:monsoon-glass',
    poster: LOCKSCREEN_SCENE_PRESETS[4].url,
  },
  {
    id: 'builtin:alpine-drift',
    label: 'Highland Cloud Drift (Built-in Motion)',
    subtitle: 'Slow misty mountain horizon motion',
    url: 'builtin:alpine-drift',
    poster: LOCKSCREEN_SCENE_PRESETS[1].url,
  },
];

const LS_CACHE_PREFIX = 'hudumika_lockscreen_cfg:';
const WEATHER_CACHE_PREFIX = 'hudumika_ls_weather:';

export function resolveLockscreenConfig(raw?: LockscreenConfig | null): ResolvedLockscreenConfig {
  const defaultSlides = [
    LOCKSCREEN_SCENE_PRESETS[0].url,
    LOCKSCREEN_SCENE_PRESETS[1].url,
    LOCKSCREEN_SCENE_PRESETS[2].url,
  ];
  const slides = Array.isArray(raw?.slider_images) && raw!.slider_images.filter(Boolean).length > 0
    ? raw!.slider_images.filter(Boolean)
    : defaultSlides;

  const interval = Number(raw?.slider_interval_sec);

  const rawOrder = Array.isArray(raw?.widget_order) ? raw!.widget_order : [];
  const seen = new Set<LockscreenWidgetId>();
  const widget_order: LockscreenWidgetId[] = [];
  for (const id of rawOrder) {
    if (ALL_LOCKSCREEN_WIDGET_IDS.includes(id) && !seen.has(id)) {
      seen.add(id);
      widget_order.push(id);
    }
  }
  for (const id of ALL_LOCKSCREEN_WIDGET_IDS) {
    if (!seen.has(id)) widget_order.push(id);
  }

  const widget_layouts: Record<LockscreenWidgetId, LockscreenWidgetBox> = {
    clock:      clampWidgetBox('clock',      raw?.widget_layouts?.clock      ?? DEFAULT_WIDGET_LAYOUTS.clock),
    weather:    clampWidgetBox('weather',    raw?.widget_layouts?.weather    ?? DEFAULT_WIDGET_LAYOUTS.weather),
    calendar:   clampWidgetBox('calendar',   raw?.widget_layouts?.calendar   ?? DEFAULT_WIDGET_LAYOUTS.calendar),
    events:     clampWidgetBox('events',     raw?.widget_layouts?.events     ?? DEFAULT_WIDGET_LAYOUTS.events),
    milestones: clampWidgetBox('milestones', raw?.widget_layouts?.milestones ?? DEFAULT_WIDGET_LAYOUTS.milestones),
  };

  const ws: LockscreenWidgetSettings = raw?.widget_settings ?? {};

  return {
    bg_mode: raw?.bg_mode || 'landscape',
    image_url: raw?.image_url || LOCKSCREEN_SCENE_PRESETS[0].url,
    slider_images: slides,
    slider_interval_sec: Number.isFinite(interval) && interval >= 4 ? Math.min(120, Math.round(interval)) : 12,
    video_url: raw?.video_url || LOCKSCREEN_VIDEO_PRESETS[0].url,
    water_ripples: raw?.water_ripples ?? false,
    weather_effect: raw?.weather_effect || 'auto',
    widgets: {
      clock: raw?.widgets?.clock ?? true,
      weather: raw?.widgets?.weather ?? true,
      calendar: raw?.widgets?.calendar ?? true,
      holidays: raw?.widgets?.holidays ?? true,
      events: raw?.widgets?.events ?? true,
      milestones: raw?.widgets?.milestones ?? true,
    },
    widget_order,
    widget_layouts,
    widget_settings: {
      clock_24h: ws.clock_24h ?? true,
      clock_seconds: ws.clock_seconds ?? false,
      clock_show_location: ws.clock_show_location ?? false,
      clock_label: ws.clock_label || '',
      weather_unit: ws.weather_unit === 'F' ? 'F' : 'C',
      weather_city_override: ws.weather_city_override || '',
      weather_detailed: ws.weather_detailed ?? true,
      calendar_monday_first: ws.calendar_monday_first ?? true,
      custom_event: {
        title: ws.custom_event?.title || '',
        date: ws.custom_event?.date || '',
      },
    },
    custom_milestone: {
      title: raw?.custom_milestone?.title || '',
      date: raw?.custom_milestone?.date || '',
    },
  };
}

export function cacheLockscreenConfig(userId: string | undefined, cfg: LockscreenConfig): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${LS_CACHE_PREFIX}${userId}`, JSON.stringify(cfg));
  } catch { /* quota */ }
}

export function readCachedLockscreenConfig(userId: string | undefined): LockscreenConfig | null {
  if (!userId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${LS_CACHE_PREFIX}${userId}`);
    return raw ? (JSON.parse(raw) as LockscreenConfig) : null;
  } catch {
    return null;
  }
}

// ── Live Location & Weather Recognition ──────────────────────

const KNOWN_CITY_COORDS: Record<string, { lat: number; lon: number; label: string }> = {
  'dar es salaam': { lat: -6.7924, lon: 39.2083, label: 'Dar es Salaam' },
  'arusha':        { lat: -3.3869, lon: 36.6830, label: 'Arusha' },
  'mwanza':        { lat: -2.5164, lon: 32.9175, label: 'Mwanza' },
  'dodoma':        { lat: -6.1630, lon: 35.7516, label: 'Dodoma' },
  'zanzibar':      { lat: -6.1659, lon: 39.2026, label: 'Zanzibar' },
  'mbeya':         { lat: -8.9094, lon: 33.4608, label: 'Mbeya' },
  'tanga':         { lat: -5.0689, lon: 39.0988, label: 'Tanga' },
  'morogoro':      { lat: -6.8278, lon: 37.6591, label: 'Morogoro' },
  'moshi':         { lat: -3.3500, lon: 37.3333, label: 'Moshi' },
  'nairobi':       { lat: -1.2921, lon: 36.8219, label: 'Nairobi' },
  'mombasa':       { lat: -4.0435, lon: 39.6682, label: 'Mombasa' },
  'kampala':       { lat: 0.3476,  lon: 32.5825, label: 'Kampala' },
  'kigali':        { lat: -1.9441, lon: 30.0619, label: 'Kigali' },
  'bujumbura':     { lat: -3.3614, lon: 29.3599, label: 'Bujumbura' },
  'lusaka':        { lat: -15.3875, lon: 28.3228, label: 'Lusaka' },
  'lilongwe':      { lat: -13.9626, lon: 33.7741, label: 'Lilongwe' },
  'maputo':        { lat: -25.9692, lon: 32.5732, label: 'Maputo' },
  'addis ababa':   { lat: 9.0320,  lon: 38.7469, label: 'Addis Ababa' },
  'johannesburg':  { lat: -26.2041, lon: 28.0473, label: 'Johannesburg' },
  'dubai':         { lat: 25.2048, lon: 55.2708, label: 'Dubai' },
  'london':        { lat: 51.5072, lon: -0.1276, label: 'London' },
};

export interface LiveWeatherSnapshot {
  city: string;
  country: string;
  tempC: number;
  feelsLikeC: number;
  humidity: number;
  windKmh: number;
  code: number;
  isDay: boolean;
  condition: string;
  icon: IconName;
  autoEffect: Exclude<LockscreenWeatherEffect, 'auto'>;
  fetchedAt: number;
}

export function describeWmoWeather(code: number, isDay: boolean): {
  condition: string;
  icon: IconName;
  autoEffect: Exclude<LockscreenWeatherEffect, 'auto'>;
} {
  if (code === 0 || code === 1) {
    return {
      condition: code === 0 ? (isDay ? 'Clear sky' : 'Clear night') : (isDay ? 'Mostly clear' : 'Mostly clear'),
      icon: isDay ? 'sun' : 'moon',
      autoEffect: isDay ? 'sunbeams' : 'stars',
    };
  }
  if (code === 2 || code === 3) {
    return {
      condition: code === 2 ? 'Partly cloudy' : 'Overcast',
      icon: isDay ? 'sun' : 'moon',
      autoEffect: isDay ? 'none' : 'stars',
    };
  }
  if (code === 45 || code === 48) {
    return { condition: 'Mist & fog', icon: 'cloudRain', autoEffect: 'mist' };
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return {
      condition: code < 60 ? 'Light drizzle' : code === 61 || code === 80 ? 'Light rain' : 'Rain showers',
      icon: 'cloudRain',
      autoEffect: 'rain',
    };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'Snow', icon: 'sparkle', autoEffect: 'snow' };
  }
  if (code >= 95) {
    return { condition: 'Thunderstorm', icon: 'zap', autoEffect: 'rain' };
  }
  return { condition: isDay ? 'Fair' : 'Calm night', icon: isDay ? 'sun' : 'moon', autoEffect: 'none' };
}

export function useLocationWeather(cityRaw?: string, countryRaw?: string, enabled = true): LiveWeatherSnapshot | null {
  const city = (cityRaw || 'Dar es Salaam').trim() || 'Dar es Salaam';
  const country = (countryRaw || 'Tanzania').trim() || 'Tanzania';
  const cacheKey = `${WEATHER_CACHE_PREFIX}${city.toLowerCase()}|${country.toLowerCase()}`;

  const [weather, setWeather] = useState<LiveWeatherSnapshot | null>(() => {
    if (typeof localStorage === 'undefined') return null;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (!cached) return null;
      const parsed = JSON.parse(cached) as LiveWeatherSnapshot;
      return parsed && typeof parsed.tempC === 'number' ? parsed : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (!enabled) return;
    let live = true;

    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as LiveWeatherSnapshot;
        if (parsed && Date.now() - parsed.fetchedAt < 15 * 60_000) {
          setWeather(parsed);
          return;
        }
      }
    } catch { /* ignore */ }

    const run = async () => {
      try {
        let coords = KNOWN_CITY_COORDS[city.toLowerCase()];
        let resolvedCity = coords?.label || city;
        if (!coords) {
          const geoRes = await fetch(
            `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
          );
          if (geoRes.ok) {
            const geoJson = await geoRes.json();
            const hit = geoJson?.results?.[0];
            if (hit && typeof hit.latitude === 'number' && typeof hit.longitude === 'number') {
              coords = { lat: hit.latitude, lon: hit.longitude, label: hit.name || city };
              resolvedCity = coords.label;
            }
          }
        }
        if (!coords) coords = KNOWN_CITY_COORDS['dar es salaam'];

        const wxRes = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day&timezone=auto`,
        );
        if (!wxRes.ok) return;
        const wxJson = await wxRes.json();
        const cur = wxJson?.current;
        if (!cur || typeof cur.temperature_2m !== 'number') return;

        const code = Number(cur.weather_code ?? 0);
        const isDay = Number(cur.is_day ?? 1) === 1;
        const desc = describeWmoWeather(code, isDay);
        const snap: LiveWeatherSnapshot = {
          city: resolvedCity,
          country,
          tempC: Math.round(cur.temperature_2m),
          feelsLikeC: Math.round(Number(cur.apparent_temperature ?? cur.temperature_2m)),
          humidity: Math.round(Number(cur.relative_humidity_2m ?? 0)),
          windKmh: Math.round(Number(cur.wind_speed_10m ?? 0)),
          code,
          isDay,
          condition: desc.condition,
          icon: desc.icon,
          autoEffect: desc.autoEffect,
          fetchedAt: Date.now(),
        };
        try { localStorage.setItem(cacheKey, JSON.stringify(snap)); } catch { /* ignore */ }
        if (live) setWeather(snap);
      } catch {
        // Offline fallback keeps cached snapshot if any; never throws on lock screen.
      }
    };

    void run();
    return () => { live = false; };
  }, [city, country, cacheKey, enabled]);

  return weather;
}
