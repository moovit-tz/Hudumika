import type { IconName } from '../components/Icon.js';

/**
 * Ondi permissions in plain words. An app asks for codes such as
 * `customers.read customers.write`; people should read "View, add and edit
 * customers". Codes for the same records become one line.
 */
export interface ScopePermission {
  key: string;
  icon: IconName;
  title: string;
  /** What the app can do, one sentence each. */
  details: string[];
  /** The codes this line stands for: ticking the line grants all of them. */
  scopes: string[];
  /** Needed to sign in at all, so it can't be unticked. */
  required?: boolean;
}

const IDENTITY: Record<string, string> = {
  openid: 'Confirm that it is you signing in, with your role and workspace',
  profile: 'See your name',
  email: 'See your email address',
};

const RESOURCES: Record<string, { icon: IconName; noun: string; covers?: string; verbs?: Record<string, string>; notes?: Record<string, string> }> = {
  gulax: { icon: 'tool', noun: 'workshop records', covers: 'Vehicles, job cards, estimates, insurance and parts' },
  customers: { icon: 'users', noun: 'customers', verbs: { delete: 'archive' }, notes: { delete: 'Archived customers are hidden, not erased' } },
  suppliers: { icon: 'truck', noun: 'suppliers', verbs: { delete: 'deactivate' }, notes: { delete: 'Deactivated suppliers stay on past records' } },
  invoices: { icon: 'invoice', noun: 'invoices', verbs: { write: 'create and edit' } },
  contacts: { icon: 'contact', noun: 'contacts' },
  crm: { icon: 'target', noun: 'CRM records' },
  documents: { icon: 'document', noun: 'documents' },
  email: { icon: 'mail', noun: 'workspace email', verbs: { write: 'send and update' } },
  sms: { icon: 'messageSquare', noun: 'workspace SMS', verbs: { write: 'send and update' } },
  employees: { icon: 'briefcase', noun: 'employee records' },
  hr: { icon: 'briefcase', noun: 'employee records' },
  finance: { icon: 'bankNote', noun: 'finance records' },
  notes: { icon: 'edit', noun: 'notes' },
  orders: { icon: 'package', noun: 'orders' },
  compliance: { icon: 'shield', noun: 'compliance records' },
};

const VERBS: Record<string, string> = { read: 'view', write: 'add and edit', upload: 'upload', delete: 'delete', export: 'export' };
const VERB_ORDER = Object.keys(VERBS);

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** ['view', 'add and edit', 'delete'] → "view, add, edit and delete" */
function joinVerbs(verbs: string[]): string {
  const words = [...new Set(verbs.flatMap(v => v.split(' and ')))];
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * @param descriptions the server's own description per scope. Used for any
 * permission this list does not know, so a new one is never shown as a bare code.
 */
export function describeScopes(scopes: string[], descriptions: Record<string, string> = {}): ScopePermission[] {
  const unique = [...new Set(scopes)];
  const out: ScopePermission[] = [];

  const identity = Object.keys(IDENTITY).filter(s => unique.includes(s));
  if (identity.length > 0) {
    const shared = [unique.includes('profile') && 'name', unique.includes('email') && 'email address'].filter(Boolean);
    out.push({
      key: 'identity', icon: 'user',
      title: shared.length > 0 ? `See your ${shared.join(' and ')}` : 'Confirm it’s you',
      details: identity.map(s => IDENTITY[s]),
      scopes: identity,
      required: true,
    });
  }

  const groups = new Map<string, string[]>();
  for (const scope of unique) {
    if (scope in IDENTITY) continue;
    const resource = scope.split('.')[0];
    const operation = scope.split('.').pop() ?? '';
    // Narrow scopes (contacts.phone.read) and unknown ones keep their own line.
    if (RESOURCES[resource] && VERBS[operation] && scope.split('.').length === 2) {
      groups.set(resource, [...(groups.get(resource) ?? []), operation]);
    } else {
      out.push({ key: scope, icon: RESOURCES[resource]?.icon ?? 'key', title: descriptions[scope] || scope, details: [], scopes: [scope] });
    }
  }

  for (const [resource, operations] of groups) {
    const r = RESOURCES[resource];
    const sorted = operations.sort((a, b) => VERB_ORDER.indexOf(a) - VERB_ORDER.indexOf(b));
    const verb = (op: string) => r.verbs?.[op] ?? VERBS[op];
    out.push({
      key: resource, icon: r.icon,
      title: `${capital(joinVerbs(sorted.map(verb)))} ${r.noun}`,
      details: [
        ...(r.covers ? [r.covers] : []),
        ...sorted.flatMap(op => (r.notes?.[op] ? [r.notes[op]] : [])),
      ],
      scopes: sorted.map(op => `${resource}.${op}`),
    });
  }
  return out;
}
