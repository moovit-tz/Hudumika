/**
 * Illustrations for the new-policy wizard. Plain inline SVG painted with the theme's own colours
 * through CSS classes (pa-*), so they follow Classic / Atmosphere and light / dark.
 */

export function CarArt() {
  return (
    <svg className="pa" viewBox="0 0 320 180" role="img" aria-label="Car">
      <ellipse className="pa-ts" cx="160" cy="158" rx="130" ry="10" />
      <circle className="pa-bs" cx="160" cy="86" r="78" />
      <path className="pa-s pa-line" d="M48 128c0-14 8-24 22-27l34-7 28-28c6-6 14-9 22-9h58c9 0 17 4 23 10l26 27 24 5c12 3 19 12 19 24v13c0 4-3 7-7 7H55c-4 0-7-3-7-7z" />
      <path className="pa-b" d="M48 128c0-14 8-24 22-27l34-7h170l24 5c12 3 19 12 19 24v13c0 4-3 7-7 7H55c-4 0-7-3-7-7z" opacity=".9" />
      <path className="pa-glass" d="M112 92l24-24c4-4 10-7 16-7h20v31zM184 61h22c7 0 13 3 17 8l20 23h-59z" />
      <rect className="pa-s" x="196" y="104" width="16" height="4" rx="2" />
      <rect className="pa-s" x="132" y="104" width="16" height="4" rx="2" />
      <circle className="pa-t" cx="98" cy="146" r="20" /><circle className="pa-s" cx="98" cy="146" r="9" />
      <circle className="pa-t" cx="236" cy="146" r="20" /><circle className="pa-s" cx="236" cy="146" r="9" />
      <rect className="pa-s" x="290" y="116" width="10" height="6" rx="3" />
    </svg>
  )
}

export function CertificateArt() {
  return (
    <svg className="pa" viewBox="0 0 320 180" role="img" aria-label="Policy certificate">
      <circle className="pa-bs" cx="160" cy="90" r="80" />
      <rect className="pa-s pa-line" x="96" y="22" width="128" height="150" rx="10" transform="rotate(-4 160 97)" />
      <g transform="rotate(-4 160 97)">
        <rect className="pa-ts" x="112" y="42" width="70" height="8" rx="4" />
        <rect className="pa-ts" x="112" y="60" width="96" height="6" rx="3" />
        <rect className="pa-ts" x="112" y="74" width="84" height="6" rx="3" />
        <rect className="pa-ts" x="112" y="88" width="92" height="6" rx="3" />
        <rect className="pa-ts" x="112" y="102" width="60" height="6" rx="3" />
        <circle className="pa-b" cx="190" cy="140" r="18" />
        <path className="pa-stroke-s" d="M182 140l6 6 11-12" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <rect className="pa-s pa-line" x="200" y="104" width="74" height="62" rx="8" />
      <rect className="pa-b" x="200" y="104" width="74" height="16" rx="8" />
      <rect className="pa-b" x="200" y="112" width="74" height="8" />
      <circle className="pa-ts" cx="216" cy="134" r="4" /><circle className="pa-ts" cx="236" cy="134" r="4" /><circle className="pa-ts" cx="256" cy="134" r="4" />
      <circle className="pa-ts" cx="216" cy="150" r="4" /><circle className="pa-b" cx="236" cy="150" r="5" /><circle className="pa-ts" cx="256" cy="150" r="4" />
    </svg>
  )
}

export function ShieldArt({ level }: { level: number }) {
  // level 1–4: how much of the shield is filled (act only → comprehensive)
  const h = [0, 34, 60, 92, 124][Math.max(1, Math.min(4, level))]
  return (
    <svg className="pa" viewBox="0 0 320 180" role="img" aria-label="Cover level">
      <circle className="pa-bs" cx="160" cy="90" r="80" />
      <defs><clipPath id="pa-shield"><path d="M160 18l62 22v46c0 40-26 68-62 82-36-14-62-42-62-82V40z" /></clipPath></defs>
      <path className="pa-s pa-line" d="M160 18l62 22v46c0 40-26 68-62 82-36-14-62-42-62-82V40z" />
      <rect className="pa-b" x="90" y={168 - h} width="140" height={h} clipPath="url(#pa-shield)" opacity=".85" />
      <path className="pa-t" d="M128 104c0-6 4-10 10-11l8-2 8-9c2-2 5-3 7-3h14c3 0 6 1 8 3l8 9 7 1c5 1 8 5 8 10v6c0 2-1 3-3 3h-82c-2 0-3-1-3-3z" opacity=".85" />
      <circle className="pa-s" cx="144" cy="114" r="7" /><circle className="pa-s" cx="186" cy="114" r="7" />
    </svg>
  )
}

export function AddonsArt() {
  return (
    <svg className="pa" viewBox="0 0 320 180" role="img" aria-label="Extras">
      <circle className="pa-bs" cx="160" cy="90" r="80" />
      <rect className="pa-s pa-line" x="70" y="40" width="80" height="58" rx="12" />
      <path className="pa-b" d="M92 82l14-26h8l14 26z" opacity=".9" /><rect className="pa-ts" x="84" y="84" width="52" height="5" rx="2.5" />
      <rect className="pa-s pa-line" x="170" y="40" width="80" height="58" rx="12" />
      <path className="pa-stroke-b" d="M190 78c10-22 30-22 40 0" strokeWidth="8" strokeLinecap="round" />
      <rect className="pa-s pa-line" x="70" y="108" width="80" height="58" rx="12" />
      <path className="pa-b" d="M110 120l18 7v12c0 10-8 17-18 21-10-4-18-11-18-21v-12z" opacity=".9" />
      <rect className="pa-s pa-line" x="170" y="108" width="80" height="58" rx="12" />
      <circle className="pa-b" cx="210" cy="137" r="16" opacity=".9" /><path className="pa-stroke-s" d="M210 128v18M201 137h18" strokeWidth="5" strokeLinecap="round" />
    </svg>
  )
}
