import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/**
 * Customer messages for Gulax hire (SMS + email), one per step of a contract.
 *
 * Gulax has no live SMS gateway or email sender wired for hire, so every message is written to the
 * workspace outbox (gulax_local_comms_capture) exactly as it would be sent, tagged with the contract
 * so the hire page and the Reminders outbox can show it. A customer's opt-outs
 * (gulax_customer_comm_prefs) are respected, and reminders are de-duplicated per contract per day.
 */

type Trx = Transaction<Database>;
export type HireNotice =
  | 'reserved' | 'deposit' | 'out' | 'extended' | 'returned' | 'settled' | 'cancelled' | 'due_soon' | 'overdue';

export interface HireNoticeExtra {
  amount?: number;
  invoiceNumber?: string;
  invoiceTotal?: number;
  depositApplied?: number;
  depositRefunded?: number;
  balanceDue?: number;
  reason?: string;
  dedupeKey?: string;
}

export interface HireNoticeResult {
  sent: Array<{ channel: 'sms' | 'email'; recipient: string }>;
  skipped: string[];
  deduplicated: boolean;
}

const TZ = 'Africa/Dar_es_Salaam';
const when = (d: unknown) => (d ? new Date(String(d)).toLocaleString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const money = (cur: string, n: unknown) => `${cur} ${Math.round(Number(n ?? 0)).toLocaleString('en-GB')}`;
const unitOf = (basis: string) => (basis === 'day' ? 'day' : basis === 'meter_hour' ? 'meter hour' : 'hour');

export async function notifyHire(trx: Trx, tenantId: string, contractId: string, notice: HireNotice, extra: HireNoticeExtra = {}): Promise<HireNoticeResult> {
  const result: HireNoticeResult = { sent: [], skipped: [], deduplicated: false };

  if (extra.dedupeKey) {
    const seen = await sql<any>`select 1 from gulax_local_comms_capture where tenant_id = ${tenantId}::uuid and action_links->>'dedupe' = ${extra.dedupeKey} limit 1`.execute(trx);
    if (seen.rows.length) { result.deduplicated = true; return result; }
  }

  const row = (await sql<any>`
    select c.contract_number, c.basis, c.rate::float8 as rate, c.currency, c.minimum_units::float8 as minimum_units, c.late_rate::float8 as late_rate,
           c.grace_minutes, c.deposit_required::float8 as deposit_required, c.deposit_held::float8 as deposit_held,
           c.agreed_start, c.agreed_end, c.out_at, c.returned_at,
           a.name as asset_name, a.permanent_code, cu.id as customer_id, cu.name as customer_name, cu.phone, cu.email, t.name as workspace
      from gulax_hire_contracts c
      join gulax_assets a on a.id = c.asset_id and a.tenant_id = c.tenant_id
      join customers cu on cu.id = c.customer_id and cu.tenant_id = c.tenant_id
      join tenants t on t.id = c.tenant_id
     where c.tenant_id = ${tenantId}::uuid and c.id = ${contractId}::uuid`.execute(trx)).rows[0];
  if (!row) return result;

  const pref = (await sql<any>`select consent_sms, consent_email from gulax_customer_comm_prefs
    where tenant_id = ${tenantId}::uuid and customer_id = ${row.customer_id}::uuid`.execute(trx)).rows[0];

  const cur = row.currency as string;
  const unit = unitOf(row.basis);
  const asset = `${row.asset_name} (${row.permanent_code})`;
  const no = row.contract_number as string;
  const ws = row.workspace as string;
  const lateTerms = `Late return: ${money(cur, row.late_rate)} per ${unit} after ${row.grace_minutes} min grace.`;
  const terms = [
    `Rate: ${money(cur, row.rate)} per ${unit}${Number(row.minimum_units) > 0 ? `, minimum ${row.minimum_units} ${unit}${Number(row.minimum_units) === 1 ? '' : 's'}` : ''}.`,
    lateTerms,
    Number(row.deposit_required) > 0 ? `Deposit: ${money(cur, row.deposit_required)}, taken before hand-over, applied to your invoice and any balance refunded.` : 'No deposit is required.',
  ];

  let title = '';
  let sms = '';
  let email: string[] = [];
  switch (notice) {
    case 'reserved':
      title = 'Hire reserved';
      sms = `${ws}: ${row.asset_name} is reserved for you ${when(row.agreed_start)} to ${when(row.agreed_end)} (${no}). ${terms[0]} ${Number(row.deposit_required) > 0 ? `Deposit ${money(cur, row.deposit_required)} due before hand-over.` : ''}`;
      email = [`Your hire of ${asset} is reserved from ${when(row.agreed_start)} to ${when(row.agreed_end)}.`, 'Terms:', ...terms.map(t => `• ${t}`)];
      break;
    case 'deposit':
      title = 'Deposit received';
      sms = `${ws}: deposit of ${money(cur, extra.amount)} received for ${no} (${row.asset_name}). It is held until return and applied to your invoice.`;
      email = [`We received your deposit of ${money(cur, extra.amount)} for ${no}. ${money(cur, row.deposit_held)} is now held.`, 'It is held, not spent: at settlement it is applied to your invoice and anything left is refunded.'];
      break;
    case 'out':
      title = 'Equipment handed over';
      sms = `${ws}: ${row.asset_name} handed over ${when(row.out_at)}. Please return by ${when(row.agreed_end)} (${no}). ${lateTerms}`;
      email = [`${asset} was handed over to you on ${when(row.out_at)}.`, `Please return it by ${when(row.agreed_end)}.`, lateTerms, 'Need it longer? Ask us to extend before the due time.'];
      break;
    case 'extended':
      title = 'Hire extended';
      sms = `${ws}: hire ${no} for ${row.asset_name} is extended. New return time: ${when(row.agreed_end)}.`;
      email = [`Your hire ${no} of ${asset} is extended.`, `New return time: ${when(row.agreed_end)}.`, ...(extra.reason ? [`Reason: ${extra.reason}`] : [])];
      break;
    case 'returned':
      title = 'Equipment returned';
      sms = `${ws}: ${row.asset_name} returned ${when(row.returned_at)} (${no}). Thank you. Your invoice follows.`;
      email = [`We checked in ${asset} on ${when(row.returned_at)}. Thank you.`, 'Your invoice follows once the hire is settled.'];
      break;
    case 'settled':
      title = `Invoice ${extra.invoiceNumber ?? ''}`.trim();
      sms = `${ws}: invoice ${extra.invoiceNumber} for hire ${no}: ${money(cur, extra.invoiceTotal)}. Deposit applied ${money(cur, extra.depositApplied)}${Number(extra.depositRefunded) > 0 ? `, refunded ${money(cur, extra.depositRefunded)}` : ''}. Balance due ${money(cur, extra.balanceDue)}.`;
      email = [
        `Invoice ${extra.invoiceNumber} for your hire of ${asset} (${no}).`,
        `Total: ${money(cur, extra.invoiceTotal)}`,
        `Deposit applied: ${money(cur, extra.depositApplied)}`,
        ...(Number(extra.depositRefunded) > 0 ? [`Deposit refunded to you: ${money(cur, extra.depositRefunded)}`] : []),
        `Balance due: ${money(cur, extra.balanceDue)}`,
      ];
      break;
    case 'cancelled':
      title = 'Hire cancelled';
      sms = `${ws}: hire ${no} for ${row.asset_name} is cancelled.${Number(extra.depositRefunded) > 0 ? ` Your deposit of ${money(cur, extra.depositRefunded)} is refunded.` : ''}`;
      email = [`Your hire ${no} of ${asset} is cancelled.`, ...(extra.reason ? [`Reason: ${extra.reason}`] : []), ...(Number(extra.depositRefunded) > 0 ? [`Your deposit of ${money(cur, extra.depositRefunded)} is refunded.`] : [])];
      break;
    case 'due_soon':
      title = 'Return due soon';
      sms = `${ws}: reminder, ${row.asset_name} (${no}) is due back ${when(row.agreed_end)}. Call us to extend if you need it longer.`;
      email = [`A reminder that ${asset} (${no}) is due back on ${when(row.agreed_end)}.`, lateTerms, 'If you need it longer, ask us to extend before then.'];
      break;
    case 'overdue':
      title = 'Return overdue';
      sms = `${ws}: ${row.asset_name} (${no}) was due back ${when(row.agreed_end)}. Late charges of ${money(cur, row.late_rate)} per ${unit} now apply. Please return it or call us to extend.`;
      email = [`${asset} (${no}) was due back on ${when(row.agreed_end)} and has not been returned.`, `Late charges of ${money(cur, row.late_rate)} per ${unit} now apply.`, 'Please return it, or contact us to extend the hire.'];
      break;
  }

  const links = (channel: string) => JSON.stringify({
    source: 'hire', contract_id: contractId, contract_number: no, notice, channel,
    delivery: 'captured_local', ...(extra.dedupeKey ? { dedupe: extra.dedupeKey } : {}),
  });
  const subject = `${ws} · ${no}: ${title}`;

  if (row.phone && pref?.consent_sms !== false) {
    await sql`insert into gulax_local_comms_capture (tenant_id, channel, recipient, subject, body, action_links)
      values (${tenantId}::uuid, 'sms', ${row.phone}, ${subject}, ${sms.replace(/\s+/g, ' ').trim().slice(0, 600)}, ${links('sms')}::jsonb)`.execute(trx);
    result.sent.push({ channel: 'sms', recipient: row.phone });
  } else result.skipped.push(row.phone ? 'sms: customer opted out' : 'sms: no phone number on file');

  if (row.email && pref?.consent_email !== false) {
    const bodyText = [`Hello ${row.customer_name},`, '', ...email, '', `${ws}`].join('\n');
    await sql`insert into gulax_local_comms_capture (tenant_id, channel, recipient, subject, body, action_links)
      values (${tenantId}::uuid, 'email', ${row.email}, ${subject}, ${bodyText.slice(0, 4000)}, ${links('email')}::jsonb)`.execute(trx);
    result.sent.push({ channel: 'email', recipient: row.email });
  } else result.skipped.push(row.email ? 'email: customer opted out' : 'email: no email address on file');

  return result;
}
