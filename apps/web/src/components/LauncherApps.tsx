import React from 'react';
import { ENV } from '../lib/env.js';
import { gerejiAppUrl } from '../lib/gereji-app.js';
import { squirclePath, SQUIRCLE_PATH_40 } from '../lib/squircle.js';
import { DEFAULT_APP_COLORS } from '../lib/appDefaults.js';

// ── Launcher app list ──────────────────────────────────────────
// Shared between AppHeader (mobile app icon, collapsed-sidebar icon) and
// AppLauncher (the switcher panel itself) — kept in its own module so
// both can use it without one depending on the other's internals.

/** Apps that are SuperAdmin-only internal tooling, never shown to customer/staff users. */
export const INTERNAL_APP_IDS = new Set(['lens']);

/** Internal platform tooling open to all authenticated Hudumika staff (non-customer roles). */
export const STAFF_INTERNAL_APP_IDS = new Set(['design-system']);

/** Apps only some roles can use. The launcher hides them from everyone else
 *  (the API refuses them too). Zentra: zentra.routes.ts VIEW roles. */
export const ROLE_GATED_APPS: Record<string, readonly string[]> = {
  zentra: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'],
  // Pulse: pulse.routes.ts PULSE_ROLES.
  pulse: ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SALES'],
};
export const roleCanOpenApp = (appId: string, role?: string | null) => !ROLE_GATED_APPS[appId] || ROLE_GATED_APPS[appId].includes(role ?? '');

export const LAUNCHER_APPS: Array<{ id: string; name: string; color: string; path: string }> = [
  { id: 'design-system', name: 'Design System', color: DEFAULT_APP_COLORS['design-system'], path: '/design-system' },
  { id: 'lens',      name: 'Source',     color: DEFAULT_APP_COLORS.lens,     path: '/lens'      },
  { id: 'clearos',   name: 'ClearOS',  color: DEFAULT_APP_COLORS.clearos,  path: '/clearos'   },
  { id: 'finops',    name: 'FinOps',   color: DEFAULT_APP_COLORS.finops,   path: '/finance'   },
  { id: 'nexushr',   name: 'Axis',     color: DEFAULT_APP_COLORS.nexushr,  path: '/nexushr'   },
  { id: 'bliss',     name: 'Bliss',    color: DEFAULT_APP_COLORS.bliss,    path: '/bliss'     },
  { id: 'complyos',  name: 'Custodia', color: DEFAULT_APP_COLORS.complyos, path: '/complyos'  },
  { id: 'crm',       name: 'CRM',      color: DEFAULT_APP_COLORS.crm,      path: '/crm'       },
  { id: 'cloud',     name: 'Cloud',    color: DEFAULT_APP_COLORS.cloud,    path: '/cloud'     },
  { id: 'email',     name: 'Email',    color: DEFAULT_APP_COLORS.email,    path: '/email'     },
  { id: 'contacts',  name: 'Contacts', color: DEFAULT_APP_COLORS.contacts, path: '/contacts'  },
  { id: 'store',     name: 'Store',    color: DEFAULT_APP_COLORS.store,    path: '/store'     },
  { id: 'ondi',     name: 'Account & Security', color: DEFAULT_APP_COLORS.ondi, path: '/ondi/personal' },
  { id: 'tracking',  name: 'HuduFreight', color: DEFAULT_APP_COLORS.tracking, path: '/tracking'  },
  { id: 'workspace', name: 'Admin',    color: DEFAULT_APP_COLORS.workspace, path: '/workspace' },
  { id: 'calendar',  name: 'Calendar', color: DEFAULT_APP_COLORS.calendar, path: '/calendar'  },
  { id: 'tasks',     name: 'Tasks',    color: DEFAULT_APP_COLORS.tasks,    path: '/tasks'     },
  { id: 'cargotracker',  name: 'CargoTracker', color: DEFAULT_APP_COLORS.cargotracker, path: '/cargotracker' },
  { id: 'seal',      name: 'SEAL',     color: DEFAULT_APP_COLORS.seal,     path: '/seal'      },
  { id: 'studio',    name: 'Studio',   color: DEFAULT_APP_COLORS.studio,   path: '/studio'    },
  { id: 'notes',     name: 'Notes',    color: DEFAULT_APP_COLORS.notes,    path: '/notes'     },
  // CMS ('onesite') and Onsite ('onsite') are two separate real apps, one
  // letter apart in their id — CMS is content/website management (/cms,
  // CMSShell.tsx), Onsite is domains/DNS/hosting infrastructure (/onsite).
  // CMS previously had no entry here at all, so it appeared in neither this
  // launcher nor the workspace hub (WorkspaceHome builds its grid from this
  // same list) and was reachable only by typing /cms directly.
  { id: 'onesite',   name: 'CMS',      color: DEFAULT_APP_COLORS.onesite,  path: '/cms'       },
  { id: 'onsite',    name: 'Onsite',   color: DEFAULT_APP_COLORS.onsite,   path: '/onsite'    },
  { id: 'hudubi',    name: 'HuduBI',   color: DEFAULT_APP_COLORS.hudubi,   path: '/hudubi'    },
  { id: 'petti',     name: 'Petti',    color: DEFAULT_APP_COLORS.petti,    path: '/petti'     },
  { id: 'pos',       name: 'POS',      color: DEFAULT_APP_COLORS.pos,      path: '/pos'       },
  { id: 'sign',      name: 'eSign',    color: DEFAULT_APP_COLORS.sign,     path: '/sign'      },
  { id: 'sms',       name: 'SMS',      color: DEFAULT_APP_COLORS.sms,      path: '/sms'       },
  { id: 'projects',  name: 'Projects', color: DEFAULT_APP_COLORS.projects, path: '/projects'  },
  { id: 'developer', name: 'Developer', color: DEFAULT_APP_COLORS.developer, path: '/developer' },
  { id: 'tuma',      name: 'Tuma',      color: DEFAULT_APP_COLORS.tuma,     path: ENV.TUMA_PORTAL_URL || (ENV.DEV ? 'http://localhost:3100/en/portal' : '/tuma') },
  // /sso, not root — LexCore's root ('/') is its public marketing Landing
  // page with no auth check at all; /sso is the auto-start-Ondi entry point
  // (SsoStart.tsx) that actually lands a Hudumika-signed-in user straight
  // into the dashboard, matching Tuma's launcher entry behavior.
  { id: 'lexcore',   name: 'LexCore',   color: DEFAULT_APP_COLORS.lexcore,  path: ENV.LEXCORE_URL || (ENV.DEV ? 'http://localhost:5175/sso' : '/lexcore/sso') },
  // /sso (not the bare origin) — same reasoning as LexCore above: this is
  // the auto-start-Ondi entry point, not a page with its own sign-in click.
  // Ngao is Hudumika's PDPC/GDPR compliance product, a separate codebase
  // (D:\Apps\Ngao) forked from LexCore's scaffold — not an internal route.
  { id: 'ngao',      name: 'Ngao',      color: DEFAULT_APP_COLORS.ngao,     path: ENV.NGAO_URL || (ENV.DEV ? 'http://localhost:5176/sso' : '/ngao/sso') },
  ...(ENV.DEV || ENV.STRIDE_URL ? [{ id: 'stride', name: 'Stride', color: '#4f46e5', path: ENV.STRIDE_URL || 'http://localhost:3101/' }] : []),
  // The standalone Gereji app (gereji/gereji-app) via its Ondi entry; lib/gereji-app.ts.
  { id: 'gereji',    name: 'Gereji',    color: DEFAULT_APP_COLORS.gereji,   path: gerejiAppUrl() ?? '/gereji' },
  { id: 'zentra',    name: 'Zentra',    color: DEFAULT_APP_COLORS.zentra,   path: '/zentra'    },
  { id: 'pulse',     name: 'Pulse',     color: DEFAULT_APP_COLORS.pulse,    path: '/pulse'     },
];

// ── App SVG icons for launcher ─────────────────────────────────

export const LAUNCHER_SVG_ICONS: Record<string, React.ReactElement> = {
  // Stacked layers + accent grid: Hudumika Design System internal app.
  'design-system': (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><polygon points="20 7 32 13 20 19 8 13 20 7" fill="white" fillOpacity="0.25"/><polyline points="8 20 20 26 32 20"/><polyline points="8 27 20 33 32 27"/></g>),
  // A heartbeat line: Pulse, the marketing suite.
  pulse:  (<g stroke="white" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M7 21H13L16 13L21 28L25 17L27 21H33"/></g>),
  zentra: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 7L31 11.5V19.5C31 26 26.5 30.5 20 33C13.5 30.5 9 26 9 19.5V11.5L20 7Z"/><path d="M16 19.5L19 22.5L25 16.5" strokeWidth="2.4"/></g>),
  // A lens: what the tool is for — looking closely at the platform itself.
  lens:     (<g stroke="white" strokeWidth="2.4" fill="none" strokeLinecap="round"><circle cx="17" cy="17" r="9"/><line x1="24" y1="24" x2="32" y2="32"/><line x1="13.5" y1="17" x2="20.5" y2="17" opacity="0.7"/><line x1="17" y1="13.5" x2="17" y2="20.5" opacity="0.7"/></g>),
  // A globe — content/website, distinct on purpose from onsite's server-rack
  // glyph just below, so the two never render as the same icon.
  onesite:  (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round"><circle cx="20" cy="20" r="13"/><ellipse cx="20" cy="20" rx="5" ry="13"/><line x1="7" y1="20" x2="33" y2="20" opacity="0.75"/></g>),
  onsite:   (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="7" width="24" height="8" rx="2"/><rect x="6" y="21" width="24" height="8" rx="2"/><circle cx="11" cy="11" r="1.6" fill="white" stroke="none"/><circle cx="11" cy="25" r="1.6" fill="white" stroke="none"/><line x1="17" y1="11" x2="25" y2="11" opacity="0.75"/><line x1="17" y1="25" x2="25" y2="25" opacity="0.75"/><line x1="18" y1="15" x2="18" y2="21" opacity="0.6"/></g>),
  studio:   (<g fill="white"><path d="M11 8H29V12H11Z" /><path d="M11 15H29V19H11Z" opacity="0.8" /><path d="M11 22H29V26H11Z" opacity="0.6" /><circle cx="7" cy="10" r="2.5" /><circle cx="7" cy="17" r="2.5" /><circle cx="7" cy="24" r="2.5" /></g>),
  clearos:  (<g stroke="white" strokeWidth="2.3" fill="none" strokeLinecap="round" strokeLinejoin="round"><circle cx="20" cy="12" r="3"/><path d="M16 10.5L24 10.5"/><line x1="20" y1="15" x2="20" y2="30"/><line x1="12" y1="21" x2="28" y2="21"/><path d="M20 30 C14.5 30 11 27.5 11 24"/><path d="M20 30 C25.5 30 29 27.5 29 24"/></g>),
  finops:   (<g fill="white"><rect x="8" y="25" width="6.5" height="8" rx="2"/><rect x="17" y="18.5" width="6.5" height="14.5" rx="2" opacity="0.8"/><rect x="26" y="11" width="6.5" height="22" rx="2" opacity="0.65"/></g>),
  complyos: (<g><path d="M8 6H21L28 13V32C28 33.1 27.1 34 26 34H8C6.9 34 6 33.1 6 32V8C6 6.9 6.9 6 8 6Z" fill="none" stroke="#22c55e" strokeWidth="2.8" strokeLinejoin="round" /><path d="M21 6V13H28" fill="#facc15" stroke="#22c55e" strokeWidth="2.8" strokeLinejoin="round" /><path d="M21 17C25.5 17 29 19 29 23C29 28 24.5 31.5 21 33C17.5 31.5 13 28 13 23C13 19 16.5 17 21 17Z" fill="#facc15" stroke="#22c55e" strokeWidth="2.8" strokeLinejoin="round" /><path d="M17 23L19.8 25.8L25 20" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" /></g>),
  bliss:    (<g><path d="M7,3H25Q29,3 29,7V20Q29,24 25,24H13L8,31L12,24H7Q3,24 3,20V7Q3,3 7,3Z" fill="white"/><line x1="10" y1="11" x2="24" y2="11" stroke="#7c3aed" strokeWidth="2" strokeLinecap="round"/><line x1="10" y1="16" x2="20" y2="16" stroke="#7c3aed" strokeWidth="2" strokeLinecap="round"/></g>),
  nexushr:    (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L32 13L32 27L20 34L8 27L8 13Z" opacity="0.25" fill="white"/><circle cx="20" cy="12" r="2" fill="white"/><circle cx="14" cy="22" r="2" fill="white"/><circle cx="26" cy="22" r="2" fill="white"/><line x1="20" y1="12" x2="14" y2="22"/><line x1="20" y1="12" x2="26" y2="22"/><line x1="14" y1="22" x2="26" y2="22"/><circle cx="20" cy="19" r="3.5" fill="white"/></g>),
  cloud:    (<g><path d="M27.5 18C27 13.5 23.2 10 18.8 10C15.5 10 12.5 12 11 15C8 15.7 5.5 18.2 5.5 21.5C5.5 24.8 8.2 27.5 11.5 27.5L28.5 27.5C31.5 27.5 34 25 34 22C34 19.2 31.8 17 28.5 16.7Z" fill="white" opacity="0.9"/><g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><line x1="20" y1="23.5" x2="20" y2="34"/><path d="M15.5 29L20 34L24.5 29"/></g></g>),
  ai:       (<g fill="white"><path d="M20 5L22.2 16L33 18.5L22.2 21L20 32L17.8 21L7 18.5L17.8 16Z"/><path d="M31 6L31.9 9L35 9.8L31.9 10.6L31 13.5L30.1 10.6L27 9.8L30.1 9Z" opacity="0.5"/><circle cx="8.5" cy="30" r="2" opacity="0.4"/></g>),
  workspace:(<g fill="white"><rect x="7.5" y="7.5" width="7.5" height="7.5" rx="2"/><rect x="16.5" y="7.5" width="7.5" height="7.5" rx="2"/><rect x="25" y="7.5" width="7.5" height="7.5" rx="2" opacity="0.55"/><rect x="7.5" y="16.5" width="7.5" height="7.5" rx="2"/><rect x="16.5" y="16.5" width="7.5" height="7.5" rx="2" opacity="0.8"/><rect x="25" y="16.5" width="7.5" height="7.5" rx="2" opacity="0.5"/><rect x="7.5" y="25" width="7.5" height="7.5" rx="2" opacity="0.65"/><rect x="16.5" y="25" width="7.5" height="7.5" rx="2" opacity="0.45"/><rect x="25" y="25" width="7.5" height="7.5" rx="2" opacity="0.3"/></g>),
  email:    (<g><rect x="6" y="11" width="28" height="20" rx="3" fill="white" opacity="0.95"/><path d="M6 14L20 23L34 14" stroke="#0078d4" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"/></g>),
  crm:      (<g fill="white"><circle cx="20" cy="11" r="4.5"/><path d="M10.5 33C10.5 26.5 14.7 22.5 20 22.5C25.3 22.5 29.5 26.5 29.5 33Z"/><circle cx="10" cy="17" r="3" opacity="0.6"/><path d="M4 31C4 26.5 6.7 23.5 10 23.5" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.6"/><circle cx="30" cy="17" r="3" opacity="0.6"/><path d="M36 31C36 26.5 33.3 23.5 30 23.5" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.6"/></g>),
  contacts: (<g fill="white"><circle cx="20" cy="12" r="5"/><path d="M10 28C10 22.5 14.5 19 20 19C25.5 19 30 22.5 30 28Z"/><circle cx="10" cy="18" r="3" opacity="0.6"/><path d="M4 27C4 23.5 6.5 21 10 21" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.6"/><circle cx="30" cy="18" r="3" opacity="0.6"/><path d="M36 27C36 23.5 33.5 21 30 21" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.6"/></g>),
  store:    (<g fill="white"><rect x="6" y="6" width="12" height="12" rx="2.5"/><rect x="22" y="6" width="12" height="12" rx="2.5"/><rect x="6" y="22" width="12" height="12" rx="2.5"/><rect x="22" y="22" width="12" height="12" rx="2.5" opacity="0.45"/><line x1="28" y1="25" x2="28" y2="31" stroke="#8b5cf6" strokeWidth="2.5" strokeLinecap="round"/><line x1="25" y1="28" x2="31" y2="28" stroke="#8b5cf6" strokeWidth="2.5" strokeLinecap="round"/></g>),
  seal:     (<g stroke="white" strokeWidth="2.3" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L31 11V20C31 27 26.5 31.5 20 34C13.5 31.5 9 27 9 20V11L20 6Z"/><path d="M15 20L18.5 23.5L26 15" strokeWidth="2.5"/></g>),
  inventory: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M6 13L20 6L34 13V27L20 34L6 27Z"/><path d="M6 13L20 20L34 13"/><line x1="20" y1="20" x2="20" y2="34"/></g>),
  // Ondi's real glyph — the exact two paths from the source ondi-icon-white.svg
  // (a 0-3000 viewBox), scaled 40/3000 to fit this file's own 0-40 grid rather
  // than a hand-approximated stand-in for it.
  ondi:    (<g transform="scale(0.0133333)" fill="white">
    <path d="M1500,414.97c208.63,0,377.95,169.32,377.95,377.95s-169.32,377.95-377.95,377.95-377.95-169.32-377.95-377.95,169.32-377.95,377.95-377.95Z"/>
    <path d="M2203.95,2350.38c0,129.53-104.89,234.65-234.65,234.65s-234.65-105.12-234.65-234.65v-234.65c0-129.3-105.12-234.65-234.65-234.65s-234.65,105.37-234.65,234.65v234.65c0,129.53-104.89,234.65-234.65,234.65s-234.65-105.12-234.65-234.65v-234.65c0-388.12,315.85-703.97,703.97-703.97s703.97,315.85,703.97,703.97v234.65h-.02Z"/>
  </g>),
  tracking: (<g><path d="M20 4C13 4 8 9.5 8 16C8 25 20 36 20 36C20 36 32 25 32 16C32 9.5 27 4 20 4Z" fill="white"/><circle cx="20" cy="16" r="5.5" fill="#0891b2"/></g>),
  calendar: (<g fill="white"><path d="M11 9h18v3H11z" /><path d="M11 14h18v15H11z" opacity="0.6"/><rect x="15" y="6" width="2" height="5" rx="1" fill="white" /><rect x="23" y="6" width="2" height="5" rx="1" fill="white" /></g>),
  notes:    (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="7" width="22" height="26" rx="3"/><line x1="14" y1="14" x2="26" y2="14"/><line x1="14" y1="20" x2="26" y2="20"/><line x1="14" y1="26" x2="21" y2="26"/></g>),
  tasks:    (<g stroke="white" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M14 20l4 4 8-8" /><circle cx="20" cy="20" r="10" /></g>),
  demurrage: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L34 30H6Z"/><line x1="20" y1="15" x2="20" y2="23"/><circle cx="20" cy="27" r="0.6" fill="white"/></g>),
  cargotracker: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="10" width="17" height="14"/><path d="M21 15h6l5 5v4h-11z"/><circle cx="11" cy="27" r="2.3" fill="white" stroke="none"/><circle cx="26" cy="27" r="2.3" fill="white" stroke="none"/></g>),
  hudubi: (<g fill="white"><rect x="8" y="24" width="5.5" height="10" rx="1.5"/><rect x="17.25" y="16" width="5.5" height="18" rx="1.5" opacity="0.85"/><rect x="26.5" y="8" width="5.5" height="26" rx="1.5" opacity="0.7"/><path d="M7 18 L16 11 L23 15 L33 6" stroke="#fcd34d" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"/><circle cx="33" cy="6" r="2" fill="#fcd34d"/></g>),
  petti: (<g><path d="M7 12C7 9.8 8.8 8 11 8H27C29.2 8 31 9.8 31 12V13H11C8.8 13 7 14.8 7 17V26C7 28.2 8.8 30 11 30H29C30.7 30 32 28.7 32 27V16C32 14.3 30.7 13 29 13" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/><path d="M7 17V27C7 29.2 8.8 31 11 31H29C30.7 31 32 29.7 32 28V16" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" opacity="0.55"/><circle cx="25.5" cy="21.5" r="2.4" fill="#facc15"/></g>),
  sign: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M31 9L27 5L13 19L11 25L17 23L31 9Z" /><path d="M9 31C16 31 20 28 31 28" opacity="0.75" /></g>),
  sms: (<path fillRule="evenodd" fill="white" d="M7,7H33Q36,7 36,10V24Q36,27 33,27H16L9,34L11,27H7Q4,27 4,24V10Q4,7 7,7Z M15,17 A2,2,0,1,0,11,17 A2,2,0,1,0,15,17Z M22,17 A2,2,0,1,0,18,17 A2,2,0,1,0,22,17Z M29,17 A2,2,0,1,0,25,17 A2,2,0,1,0,29,17Z" />),
  // Kanban board — three columns of stacked task cards, distinct from
  // Tasks' single checkmark-circle (a to-do list) and Workspace's uniform
  // 3x3 grid (an app launcher).
  projects: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="8" width="9" height="24" rx="2"/><rect x="16.5" y="8" width="9" height="16" rx="2" opacity="0.8"/><rect x="27" y="8" width="7" height="20" rx="2" opacity="0.6"/></g>),
  developer: (<g stroke="white" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round"><polyline points="13 14 7 20 13 26" /><polyline points="27 14 33 20 27 26" /><line x1="22" y1="12" x2="18" y2="28" /></g>),
  tuma: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="12" width="24" height="16" rx="3"/><path d="M8 18h24"/><circle cx="14" cy="31" r="2.5" fill="white" stroke="none"/><circle cx="26" cy="31" r="2.5" fill="white" stroke="none"/><path d="M16 8h8v4h-8z" fill="white" stroke="none" opacity="0.7"/></g>),
  lexcore: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><line x1="20" y1="6" x2="20" y2="18"/><path d="M12 18L20 6L28 18"/><rect x="10" y="18" width="20" height="4" rx="1"/><line x1="15" y1="22" x2="15" y2="34"/><line x1="25" y1="22" x2="25" y2="34"/><line x1="12" y1="34" x2="28" y2="34"/></g>),
  ngao: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L31 11V20C31 27 26.5 31.5 20 34C13.5 31.5 9 27 9 20V11L20 6Z"/><circle cx="20" cy="18" r="4"/><line x1="20" y1="22" x2="20" y2="27"/></g>),
  stride: (<path d="M8 21h7l4-10 5 18 4-8h4" stroke="white" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>),
  gereji: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M14 8C10 8 7 11 7 15C7 19 10 22 14 22C16 22 17.5 21.2 18.5 20L21.5 20C22.5 21.2 24 22 26 22C30 22 33 19 33 15C33 11 30 8 26 8C24 8 22.5 8.8 21.5 10L18.5 10C17.5 8.8 16 8 14 8Z"/><circle cx="14" cy="15" r="2.5" fill="white" stroke="none"/><circle cx="26" cy="15" r="2.5" fill="white" stroke="none"/><path d="M12 26h16l2 8H10z" opacity="0.7"/></g>),
  route6: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="9" width="18" height="15" rx="2.5"/><path d="M22 14h7l4 4.5v5.5h-11z"/><circle cx="10" cy="27.5" r="2.5" fill="white" stroke="none"/><circle cx="27" cy="27.5" r="2.5" fill="white" stroke="none"/><path d="M10 16h6" strokeWidth="2" opacity="0.8"/></g>),
  // Not part of LAUNCHER_APPS (that list is shared with the header/AppLauncher
  // switcher, which every tenant user sees, unfiltered by role) — this icon is
  // only referenced directly, by id, from WorkspaceHome's own SUPER_ADMIN-only
  // "SuperAdmin" tile, so a regular tenant user never sees this entry anywhere.
  superadmin: (<g stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L31 11V20C31 27 26.5 31.5 20 34C13.5 31.5 9 27 9 20V11L20 6Z"/><path d="M15.5 19.5L18.5 22.5L25 15.5" strokeWidth="2.5"/></g>),
};

export function LauncherAppSvg({
  id,
  color,
  logoUrl,
  size = 52,
  sharp = false,
}: {
  id: string;
  color: string;
  logoUrl?: string;
  size?: number;
  sharp?: boolean;
}) {
  const [broken, setBroken] = React.useState(false);
  React.useEffect(() => setBroken(false), [logoUrl]);
  // Every app icon platform-wide — vector brand icon or a custom uploaded
  // logo — is clipped to the same squircle, not a fixed-pixel border-radius,
  // unless sharp is explicitly requested (e.g. sharp matrix grid view).
  // The vector path (SQUIRCLE_PATH_40) is precomputed once for the shared
  // 40×40 viewBox; the custom-logo div clips to its own rendered `size`
  // since it isn't drawn in viewBox units.
  const customClip = React.useMemo(() => (sharp ? undefined : `path('${squirclePath(size)}')`), [sharp, size]);
  // A stale/invalid saved logo URL (deleted upload, bad path) must never show
  // the browser's broken-image glyph — fall back to the vector brand icon.
  if (logoUrl && !broken) {
    return (
      <div
        className="app-lnch-custom-icon"
        style={{
          '--lnch-bg': color,
          '--lnch-sz': `${size}px`,
          clipPath: customClip,
          borderRadius: sharp ? 0 : undefined,
        } as React.CSSProperties}
      >
        <img src={logoUrl} alt={id} className="app-lnch-custom-icon-img" onError={() => setBroken(true)} />
      </div>
    );
  }
  return (
    // No CSS clip-path here — the squircle fill path below already makes corners
    // transparent. A redundant clip-path at the same boundary doubles the AA edge
    // and produces a visible fringe at the corners.
    <svg viewBox="0 0 40 40" width={size} height={size} className="app-lnch-svg-icon">
      {sharp ? (
        <rect width="40" height="40" fill={color} />
      ) : (
        <path d={SQUIRCLE_PATH_40} fill={color} />
      )}
      {LAUNCHER_SVG_ICONS[id] ?? <rect x="10" y="10" width="20" height="20" rx={sharp ? 0 : 4} fill="white" opacity="0.7"/>}
    </svg>
  );
}
