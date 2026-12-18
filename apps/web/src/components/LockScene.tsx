import React from 'react';

/**
 * The lock screen's backdrop: layered hills under a sky that follows the time of day, drawn here
 * so no photo has to be fetched or licensed. Flat fills only. Dark mode always gets the night sky.
 */
export type LockSky = 'dawn' | 'day' | 'dusk' | 'night';

export function skyFor(date: Date, dark: boolean): LockSky {
  if (dark) return 'night';
  const h = date.getHours();
  if (h >= 5 && h < 8) return 'dawn';
  if (h >= 8 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

const PALETTES: Record<LockSky, { sky: string; sun: string; hills: [string, string, string, string] }> = {
  dawn: { sky: '#efd9c9', sun: '#fff3e2', hills: ['#c9b3ad', '#a88f8f', '#7d6a72', '#4f4552'] },
  day: { sky: '#d3e2ea', sun: '#fbf7ea', hills: ['#a9bfcb', '#86a0b0', '#5f7b8e', '#3c5366'] },
  dusk: { sky: '#e9cfc0', sun: '#fbe3c8', hills: ['#b79a98', '#8e7581', '#655468', '#3b3346'] },
  night: { sky: '#151c29', sun: '#e9e6da', hills: ['#25324a', '#1d283b', '#161f2f', '#0f1622'] },
};

const STARS: [number, number, number][] = [
  [120, 90, 1.6], [260, 170, 1.1], [410, 60, 1.3], [560, 140, 1], [720, 80, 1.5], [880, 190, 1.1], [990, 70, 1.2],
  [1130, 150, 1.6], [1270, 95, 1], [1420, 180, 1.3], [1520, 60, 1.1], [330, 260, 0.9], [1060, 250, 1], [640, 230, 0.9],
];

export const LockScene: React.FC<{ sky: LockSky }> = ({ sky }) => {
  const p = PALETTES[sky];
  const sunAt = sky === 'dawn' ? [380, 330] : sky === 'dusk' ? [1220, 330] : sky === 'night' ? [1240, 170] : [1080, 210];
  return (
    <svg className="ls-scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect width="1600" height="900" fill={p.sky} />
      {sky === 'night' && STARS.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#e9e6da" opacity="0.7" />)}
      <circle cx={sunAt[0]} cy={sunAt[1]} r={sky === 'night' ? 34 : 58} fill={p.sun} />
      {sky === 'night' && <circle cx={sunAt[0] + 14} cy={sunAt[1] - 10} r={30} fill={p.sky} />}
      {/* Far ridge with a snow-capped peak, then nearer and darker hills. */}
      <path d="M0 520 L140 470 L260 500 L420 430 L520 455 L640 380 L700 345 L760 380 L860 440 L980 410 L1100 455 L1240 400 L1380 450 L1500 420 L1600 445 L1600 900 L0 900 Z" fill={p.hills[0]} />
      <path d="M660 365 L700 345 L740 368 L722 376 L700 366 L682 378 Z" fill={sky === 'night' ? '#3a4a63' : '#f4f6f6'} />
      <path d="M0 600 L180 540 L330 575 L470 520 L620 560 L780 510 L920 555 L1080 515 L1230 560 L1400 520 L1600 570 L1600 900 L0 900 Z" fill={p.hills[1]} />
      <path d="M0 690 L160 640 L300 670 L470 620 L640 665 L820 625 L990 672 L1160 630 L1330 668 L1480 640 L1600 660 L1600 900 L0 900 Z" fill={p.hills[2]} />
      <path d="M0 790 L220 740 L420 770 L640 735 L860 775 L1080 740 L1300 778 L1480 750 L1600 765 L1600 900 L0 900 Z" fill={p.hills[3]} />
    </svg>
  );
};
