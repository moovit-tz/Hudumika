import { z } from 'zod';

/**
 * The catalogue of events a Studio workflow can be triggered by.
 *
 * This replaces the hardcoded 8-item array that `/v1/workflow-studio/integrations`
 * used to return. That array described integrations that sounded plausible but
 * had no relationship to anything the platform emits — which is how three
 * seeded workflows shipped bound to `shipment.created`, `shipment.arrived` and
 * `penalty.high_risk`, none of which exist (see migration 157).
 *
 * The rule that stops that recurring: **a DOMAIN_EVENT trigger may only appear
 * here if a real `emitDomainEvent` call site emits it.** `npm run check:triggers`
 * (scripts/check-triggers.ts) greps the emitters and fails when the two disagree.
 */

export type AppId =
  | 'clearos' | 'finops' | 'nexushr' | 'bliss' | 'complyos' | 'crm'
  | 'tracking' | 'cargotracker' | 'seal' | 'inventory' | 'studio' | 'ondi'
  | 'cloud' | 'email' | 'onsite' | 'tasks' | 'workspace' | 'projects'
  | 'onesite' | 'pulse' | 'petti';

export type TriggerKind = 'DOMAIN_EVENT' | 'SCHEDULE' | 'MANUAL';

export interface TriggerDef {
  /** For DOMAIN_EVENT this must equal the `type` passed to emitDomainEvent. */
  id: string;
  kind: TriggerKind;
  app: AppId;
  label: string;
  description: string;
  /** The entity the event is about — drives Studio's entity-scoped run view. */
  entityType: string | null;
  /** Validates the payload the emitter actually sends. */
  payloadSchema: z.ZodTypeAny;
  /** Real field names and representative values, for the UI field picker and dry runs. */
  samplePayload: Record<string, unknown>;
}

/**
 * Payload shapes below are taken from the emitting call sites, not invented:
 * shipment.service.ts:141/170/614/624 and declaration.service.ts:170.
 * `.passthrough()` because an emitter may add fields before this file catches up —
 * an unexpected extra field must never drop an event on the floor.
 */
export const TRIGGERS: TriggerDef[] = [
  {
    id: 'project.issue.resolved', kind: 'DOMAIN_EVENT', app: 'projects',
    label: 'Project issue resolved', description: 'A project issue has been marked as resolved.',
    entityType: 'project_issue', payloadSchema: z.object({ projectId: z.string().uuid() }).passthrough(),
    samplePayload: { projectId: '3213be7c-2327-4c7b-8154-04417d7eefa1' },
  },
  {
    id: 'project.change_request.submitted', kind: 'DOMAIN_EVENT', app: 'projects',
    label: 'Project change submitted', description: 'A project change request has been submitted for review.',
    entityType: 'project_change_request', payloadSchema: z.object({ projectId: z.string().uuid() }).passthrough(),
    samplePayload: { projectId: '3213be7c-2327-4c7b-8154-04417d7eefa1' },
  },
  {
    id: 'onsite.wordpress.installed', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'WordPress installed', description: 'A hosting provider completed a WordPress installation.',
    entityType: 'onsite_website', payloadSchema: z.object({ admin_user: z.string() }).passthrough(),
    samplePayload: { admin_user: 'site-admin' },
  },
  {
    id: 'onsite.domain.renewed', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Domain renewed', description: 'A registrar completed domain renewal.',
    entityType: 'onsite_domain', payloadSchema: z.object({ domain: z.string(), years: z.number(), new_expiry: z.string() }).passthrough(),
    samplePayload: { domain: 'example.tz', years: 1, new_expiry: '2027-10-12T00:00:00.000Z' },
  },

  {
    id: 'cloud.file.quarantined', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File quarantined', description: 'Malware scanning quarantined a stored file.', entityType: 'document',
    payloadSchema: z.object({ name: z.string(), signature: z.string().nullable() }).passthrough(),
    samplePayload: { name: 'document.pdf', signature: 'Malware signature' },
  },
  {
    id: 'cloud.file.missing_from_storage', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File missing', description: 'Storage verification could not locate a registered file.', entityType: 'document',
    payloadSchema: z.object({ name: z.string() }).passthrough(), samplePayload: { name: 'document.pdf' },
  },
  {
    id: 'cloud.file.retention_expired', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File retention expired', description: 'A file reached the end of its retention period.', entityType: 'document',
    payloadSchema: z.object({ name: z.string(), retentionClass: z.string().nullable(), expiredAt: z.string() }).passthrough(),
    samplePayload: { name: 'document.pdf', retentionClass: 'STANDARD', expiredAt: '2026-10-07T00:00:00Z' },
  },
  {
    id: 'cloud.drive.admin_override', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'Drive admin override', description: 'An administrator accessed a drive using a recorded override reason.', entityType: 'cloud_drive',
    payloadSchema: z.object({ reason: z.string() }).passthrough(), samplePayload: { reason: 'Support investigation' },
  },
  {
    id: 'file.link.revoked', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File link revoked', description: 'A public file link was revoked.', entityType: 'document',
    payloadSchema: z.object({ name: z.string() }).passthrough(), samplePayload: { name: 'document.pdf' },
  },
  {
    id: 'file.invite.created', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File invitation created', description: 'An email invitation to a file was created.', entityType: 'document',
    payloadSchema: z.object({ name: z.string(), email: z.string(), expires_days: z.number() }).passthrough(),
    samplePayload: { name: 'document.pdf', email: 'recipient@example.com', expires_days: 7 },
  },
  {
    id: 'file.invite.revoked', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File invitation revoked', description: 'An email invitation to a file was revoked.', entityType: 'document',
    payloadSchema: z.object({ email: z.string() }).passthrough(), samplePayload: { email: 'recipient@example.com' },
  },
  {
    id: 'document.saved', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'Document saved', description: 'An application saved or replaced a managed document.', entityType: null,
    payloadSchema: z.object({ fileId: z.string(), filename: z.string(), documentType: z.string(), replaced: z.boolean() }).passthrough(),
    samplePayload: { fileId: 'document-id', filename: 'document.pdf', documentType: 'REPORT', replaced: false },
  },
  {
    id: 'email.attachment.saved_to_drive', kind: 'DOMAIN_EVENT', app: 'email',
    label: 'Attachment saved to Drive', description: 'An email attachment was saved into Cloud Drive.', entityType: 'email',
    payloadSchema: z.object({ fileId: z.string(), filename: z.string(), driveId: z.string().nullable() }).passthrough(),
    samplePayload: { fileId: 'document-id', filename: 'attachment.pdf', driveId: null },
  },
  {
    id: 'finance.industries.updated', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'Finance industries updated', description: 'The workspace changed its finance industry configuration.', entityType: 'finance_configuration',
    payloadSchema: z.object({ previousIndustries: z.array(z.string()), industries: z.array(z.string()) }).passthrough(),
    samplePayload: { previousIndustries: [], industries: ['logistics'] },
  },
  {
    id: 'finance.business_line.created', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'Business line created', description: 'A finance business line was created.', entityType: 'finance_business_line',
    payloadSchema: z.object({ name: z.string(), code: z.string().nullable() }).passthrough(),
    samplePayload: { name: 'Operations', code: 'OPS' },
  },
  {
    id: 'shipment.case_opened',
    kind: 'DOMAIN_EVENT',
    app: 'clearos',
    label: 'Clearance case opened',
    description: 'A new shipment clearance case was created.',
    entityType: 'shipment',
    payloadSchema: z.object({
      refNumber: z.string(),
      customerId: z.string().nullable(),
      assignedTo: z.string().nullable(),
    }).passthrough(),
    samplePayload: { refNumber: 'CLR-2026-0142', customerId: null, assignedTo: null },
  },
  {
    id: 'shipment.stage_advanced',
    kind: 'DOMAIN_EVENT',
    app: 'clearos',
    label: 'Clearance stage advanced',
    description: 'A shipment moved to a new stage in its clearance workflow.',
    entityType: 'shipment',
    // No previousStage: the emitter sends only the stage moved to, plus the
    // transition note. Use {{shipment.stage}} for the current record.
    payloadSchema: z.object({
      stage: z.string(),
      note: z.string().nullable(),
    }).passthrough(),
    samplePayload: { stage: 'CUSTOMS_ASSESSMENT', note: null },
  },
  {
    id: 'shipment.sla_breach',
    kind: 'DOMAIN_EVENT',
    app: 'clearos',
    label: 'SLA breached',
    description: 'A shipment passed its stage SLA deadline.',
    entityType: 'shipment',
    payloadSchema: z.object({
      // A string, not a number: the emitter builds it with String(Math.round(…))
      // and falls back to '0'. Declaring it z.number() made the trigger node
      // reject every real event.
      hoursExceeded: z.string(),
      stage: z.string(),
    }).passthrough(),
    samplePayload: { hoursExceeded: '6', stage: 'CUSTOMS_ASSESSMENT' },
  },
  {
    id: 'shipment.demurrage_risk',
    kind: 'DOMAIN_EVENT',
    app: 'clearos',
    label: 'Demurrage risk detected',
    description: 'Container free time is running out on a shipment still in clearance.',
    entityType: 'shipment',
    // `hoursLeft` goes to the notification template, not to this event — the
    // event carries only freeTimeEnd and stage. Advertising hoursLeft here
    // would let an author write {{payload.hoursLeft}} and get nothing.
    payloadSchema: z.object({
      freeTimeEnd: z.string(),
      stage: z.string(),
    }).passthrough(),
    samplePayload: { freeTimeEnd: 'Mon Aug 04 2026 00:00:00 GMT+0300', stage: 'PORT_CLEARANCE' },
  },
  {
    id: 'declaration.released',
    kind: 'DOMAIN_EVENT',
    app: 'clearos',
    label: 'Declaration released',
    description: 'A customs declaration was released — duty settled, cargo cleared.',
    entityType: 'declaration',
    payloadSchema: z.object({
      shipmentId: z.string().nullable(),
      tancisRef: z.string().nullable(),
      tansadNumber: z.string().nullable(),
    }).passthrough(),
    samplePayload: { shipmentId: null, tancisRef: 'TZ-DEC-2026-8841', tansadNumber: null },
  },

  // ── Journey milestones ────────────────────────────────────────────────
  // Added so a consignment's whole path — cleared, warehoused, hauled,
  // dispatched, billed — is reachable from Studio instead of stopping at the
  // customs boundary. Each is emitted at a real mutation point.
  {
    id: 'seal.lot_received',
    kind: 'DOMAIN_EVENT',
    app: 'seal',
    label: 'Cargo received into the warehouse',
    description: 'A lot was booked into a bonded compartment — where storage, billing and dispatch all start.',
    entityType: 'seal_lot',
    payloadSchema: z.object({
      description: z.string(),
      customsStatus: z.string(),
      entryReference: z.string().nullable(),
    }).passthrough(),
    samplePayload: { description: 'Ceramic floor tiles', customsStatus: 'FOREIGN_DUTY_SUSPENDED', entryReference: null },
  },
  {
    id: 'seal.order_dispatched',
    kind: 'DOMAIN_EVENT',
    app: 'seal',
    label: 'Goods dispatched from the warehouse',
    description: 'A fulfilment order left the gate — the handover from warehousing to haulage.',
    entityType: 'seal_fulfillment_order',
    payloadSchema: z.object({
      reference: z.string().nullable(),
      vehicleId: z.string().nullable(),
      carrierNote: z.string().nullable(),
    }).passthrough(),
    samplePayload: { reference: 'FO-2026-0031', vehicleId: null, carrierNote: null },
  },
  {
    id: 'trip.created',
    kind: 'DOMAIN_EVENT',
    app: 'tracking',
    label: 'Haulage trip booked',
    description: 'A fleet trip was created. When it carries a clearance case it is linked to that shipment.',
    entityType: 'trip',
    payloadSchema: z.object({
      shipmentId: z.string().nullable(),
      origin: z.string().nullable(),
      destination: z.string().nullable(),
      jobType: z.string(),
    }).passthrough(),
    samplePayload: { shipmentId: null, origin: 'Dar es Salaam Port', destination: 'Mwanza', jobType: 'CLEARANCE_LINKED' },
  },
  {
    id: 'invoice.payment_recorded',
    kind: 'DOMAIN_EVENT',
    app: 'finops',
    label: 'Payment received on an invoice',
    description: 'Money landed against a sales invoice — the closing leg of a consignment.',
    entityType: 'invoice',
    payloadSchema: z.object({
      amount: z.number(),
      method: z.string().nullable(),
      customerId: z.string().nullable(),
    }).passthrough(),
    samplePayload: { amount: 2500000, method: 'BANK_TRANSFER', customerId: null },
  },
  {
    id: 'pos.sale_completed', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS sale completed',
    description: 'A till sale completed, reduced inventory and posted to the finance ledger.',
    entityType: 'pos_sale',
    payloadSchema: z.object({ saleNumber:z.string(), customerId:z.string().nullable(), total:z.number(), currency:z.string(),
      paymentMethods:z.array(z.string()).optional(), recoveredPosting:z.boolean().optional() }).passthrough(),
    samplePayload: { saleNumber:'POS-261008120000-A1B2', customerId:null, total:45000, currency:'TZS', paymentMethods:['CASH'] },
  },
  {
    id: 'pos.sale_refunded', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS sale refunded',
    description: 'A posted till sale was refunded and its accounting was reversed.',
    entityType: 'pos_sale',
    payloadSchema: z.object({ saleNumber:z.string(), customerId:z.string().nullable(), total:z.number(), currency:z.string(), reason:z.string(),
      inventoryReturned:z.boolean() }).passthrough(),
    samplePayload: { saleNumber:'POS-261008120000-A1B2', customerId:null, total:45000, currency:'TZS', reason:'Customer return', inventoryReturned:true },
  },
  {
    id: 'pos.sale_line_returned', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS sale line returned', description: 'One or more items from a posted till sale were returned and accounted for.', entityType: 'pos_sale',
    payloadSchema: z.object({ saleNumber: z.string(), customerId: z.string().nullable(), total: z.number(), currency: z.string(), reason: z.string(), inventoryReturned: z.boolean() }).passthrough(),
    samplePayload: { saleNumber: 'POS-261008120000-A1B2', customerId: null, total: 12000, currency: 'TZS', reason: 'Damaged item', inventoryReturned: true },
  },
  {
    id: 'pos.promotion_created', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS promotion created', description: 'A manager created a discount promotion.', entityType: 'pos_promotion',
    payloadSchema: z.object({ name: z.string(), product_id: z.string().nullable(), category: z.string().nullable(), discount_type: z.string(), discount_value: z.number(), site_id: z.string().nullable() }).passthrough(),
    samplePayload: { name: 'Seasonal offer', product_id: null, category: 'Accessories', discount_type: 'PERCENT', discount_value: 10, site_id: null },
  },
  {
    id: 'pos.promotion_updated', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS promotion updated', description: 'A manager changed a promotion.', entityType: 'pos_promotion',
    payloadSchema: z.object({ active: z.boolean(), ends_at: z.string().nullable() }).passthrough(),
    samplePayload: { active: true, ends_at: null },
  },
  {
    id: 'pos.promotion_deleted', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS promotion deleted', description: 'A manager deleted a promotion.', entityType: 'pos_promotion',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'Seasonal offer' },
  },
  {
    id: 'pos.site_price_set', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS outlet price set', description: 'A manager set a product price override for an outlet.', entityType: 'pos_site_product_price',
    payloadSchema: z.object({ site_id: z.string(), product_id: z.string(), price: z.number(), currency: z.string() }).passthrough(),
    samplePayload: { site_id: '00000000-0000-0000-0000-000000000000', product_id: '00000000-0000-0000-0000-000000000001', price: 25000, currency: 'TZS' },
  },
  {
    id: 'pos.site_price_removed', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS outlet price removed', description: 'A manager removed an outlet product price override.', entityType: 'pos_site_product_price',
    payloadSchema: z.object({ site_id: z.string(), product_id: z.string() }).passthrough(),
    samplePayload: { site_id: '00000000-0000-0000-0000-000000000000', product_id: '00000000-0000-0000-0000-000000000001' },
  },
  {
    id: 'pos.sale_voided', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'POS sale voided', description: 'A manager voided a sale in an open register shift.', entityType: 'pos_sale',
    payloadSchema: z.object({ saleNumber: z.string(), customerId: z.string().nullable(), total: z.number(), currency: z.string(), reason: z.string(), inventoryReturned: z.boolean() }).passthrough(),
    samplePayload: { saleNumber: 'POS-261008120000-A1B2', customerId: null, total: 45000, currency: 'TZS', reason: 'Wrong item', inventoryReturned: true },
  },
  {
    id: 'comply.renewal_started',
    kind: 'DOMAIN_EVENT',
    app: 'complyos',
    label: 'Licence renewal opened',
    description: 'A certificate is approaching expiry and an automatic renewal cycle has been created.',
    entityType: 'comply_certificate',
    payloadSchema: z.object({
      renewalId: z.string(),
      expiryDate: z.string().nullable(),
    }).passthrough(),
    samplePayload: { renewalId: '…', expiryDate: '2026-09-30' },
  },

  // ── CRM ──────────────────────────────────────────────────────────────
  // Emitted at real mutation points in leads.routes.ts / deals.routes.ts.
  {
    id: 'lead.created',
    kind: 'DOMAIN_EVENT',
    app: 'crm',
    label: 'Lead captured',
    description: 'A new lead was added to the CRM.',
    entityType: 'lead',
    payloadSchema: z.object({
      company: z.string(),
      source: z.string(),
      value: z.number(),
    }).passthrough(),
    samplePayload: { company: 'Msomi Logistics', source: 'Web Form', value: 0 },
  },
  {
    id: 'lead.stage_changed',
    kind: 'DOMAIN_EVENT',
    app: 'crm',
    label: 'Lead stage changed',
    description: 'A lead moved to a different funnel stage.',
    entityType: 'lead',
    payloadSchema: z.object({
      from: z.string(),
      to: z.string(),
      company: z.string(),
    }).passthrough(),
    samplePayload: { from: 'NEW', to: 'QUALIFIED', company: 'Msomi Logistics' },
  },
  {
    id: 'deal.created',
    kind: 'DOMAIN_EVENT',
    app: 'crm',
    label: 'Deal created',
    description: 'A new deal was added to the pipeline (directly or by converting a lead).',
    entityType: 'deal',
    payloadSchema: z.object({
      name: z.string(),
      value: z.number(),
      fromLead: z.boolean(),
    }).passthrough(),
    samplePayload: { name: 'Msomi annual clearing contract', value: 5000000, fromLead: true },
  },
  {
    id: 'deal.stage_changed',
    kind: 'DOMAIN_EVENT',
    app: 'crm',
    label: 'Deal stage changed',
    description: 'A deal moved to a different pipeline stage — including won/lost.',
    entityType: 'deal',
    payloadSchema: z.object({
      from: z.string(),
      to: z.string(),
      name: z.string(),
      value: z.number(),
    }).passthrough(),
    samplePayload: { from: 'PROPOSAL', to: 'NEGOTIATION', name: 'Msomi annual clearing contract', value: 5000000 },
  },
  {
    id: 'expense.approved', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'Expense approved', description: 'An expense was approved — e.g. tell the person who filed it, or queue it for payment.',
    entityType: 'expense', payloadSchema: z.object({ amount: z.number(), status: z.string() }).passthrough(),
    samplePayload: { amount: 45000, status: 'approved' },
  },
  {
    id: 'expense_report.reimbursed', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'Expense report reimbursed', description: 'An expense report was paid back to the employee.',
    entityType: 'expense_report', payloadSchema: z.object({ amount: z.number(), status: z.string() }).passthrough(),
    samplePayload: { amount: 120000, status: 'reimbursed' },
  },
  {
    id: 'payroll.run_approved', kind: 'DOMAIN_EVENT', app: 'nexushr',
    label: 'Payroll run approved', description: 'A payroll run was approved for payment.',
    entityType: 'payroll_run', payloadSchema: z.object({ amount: z.number(), total: z.number(), count: z.number(), self_approved: z.boolean() }).passthrough(),
    samplePayload: { amount: 25000000, total: 19800000, count: 42, self_approved: false },
  },
  {
    id: 'petti.withdrawal_approved', kind: 'DOMAIN_EVENT', app: 'petti',
    label: 'Petty cash request approved', description: 'A petty cash withdrawal was approved and is waiting to be released.',
    entityType: 'petti_withdrawal', payloadSchema: z.object({ amount: z.number(), status: z.string() }).passthrough(),
    samplePayload: { amount: 30000, status: 'approved' },
  },
  {
    id: 'petti.withdrawal_disbursed', kind: 'DOMAIN_EVENT', app: 'petti',
    label: 'Petty cash released', description: 'Petty cash was paid out from a wallet.',
    entityType: 'petti_withdrawal', payloadSchema: z.object({ amount: z.number(), status: z.string() }).passthrough(),
    samplePayload: { amount: 30000, status: 'disbursed' },
  },
  {
    id: 'user.role_changed', kind: 'DOMAIN_EVENT', app: 'ondi',
    label: 'User role changed (identity)', description: 'An administrator changed a person’s role in Account & Security.',
    entityType: 'user', payloadSchema: z.object({ userId: z.string(), role: z.string(), previous_role: z.string().nullable(), new_role: z.string() }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', role: 'MANAGER', previous_role: 'SENIOR', new_role: 'MANAGER' },
  },
  {
    id: 'hr.assignment_changed', kind: 'DOMAIN_EVENT', app: 'nexushr',
    label: 'Worker job changed', description: 'A worker was hired, moved, promoted, given an extra assignment or offboarded in Axis — e.g. update their access, cost centre or equipment.',
    entityType: 'hr_assignment', payloadSchema: z.object({ userId: z.string(), change: z.string(), effectiveDate: z.string() }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', change: 'TRANSFER', effectiveDate: '2026-12-01', assignmentId: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'cms.form_submitted',
    kind: 'DOMAIN_EVENT',
    app: 'onesite',
    label: 'Website form submitted',
    description: 'Someone sent a form on your website — e.g. alert sales, or reply to them.',
    entityType: 'cms_form_submission',
    payloadSchema: z.object({
      formId: z.string(),
      formKey: z.string(),
    }).passthrough(),
    samplePayload: { formId: '3213be7c-2327-4c7b-8154-04417d7eefa1', formKey: 'contact_us' },
  },
  {
    id: 'pulse.campaign_launched',
    kind: 'DOMAIN_EVENT',
    app: 'pulse',
    label: 'Marketing campaign launched',
    description: 'A Pulse campaign was sent or scheduled — e.g. tell the sales team what just went out.',
    entityType: 'pulse_campaign',
    payloadSchema: z.object({
      name: z.string(),
      channel: z.string(),
      scheduled_at: z.string().nullable(),
    }).passthrough(),
    samplePayload: { name: 'March rate update', channel: 'email', scheduled_at: null },
  },
  {
    id: 'pulse.journey_step_reached',
    kind: 'DOMAIN_EVENT',
    app: 'pulse',
    label: 'Person reached a journey step',
    description: 'Someone in a Pulse journey reached a "Start a Studio workflow" step — hand them to any automation.',
    entityType: 'pulse_journey',
    payloadSchema: z.object({
      journeyId: z.string(),
      journeyName: z.string(),
      stepId: z.string(),
      stepLabel: z.string().nullable(),
      source: z.string(),
      personId: z.string(),
      personName: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
    }).passthrough(),
    samplePayload: { journeyId: '3213be7c-2327-4c7b-8154-04417d7eefa1', journeyName: 'New lead nurture', stepId: 'handoff', stepLabel: 'Hand to sales', source: 'leads', personId: '5e2c6a88-c036-4b82-abbc-8f46771c6b33', personName: 'Amina Mollel', email: 'amina@example.com', phone: null },
  },
  {
    id: 'deal.won',
    kind: 'DOMAIN_EVENT',
    app: 'crm',
    label: 'Deal won',
    description: 'A deal was marked won — the obvious hook for "raise an invoice", "notify finance", "start onboarding".',
    entityType: 'deal',
    payloadSchema: z.object({
      name: z.string(),
      value: z.number(),
      customerId: z.string().nullable(),
    }).passthrough(),
    samplePayload: { name: 'Msomi annual clearing contract', value: 5000000, customerId: null },
  },
  {
    id: 'deal.lost',
    kind: 'DOMAIN_EVENT',
    app: 'crm',
    label: 'Deal lost',
    description: 'A deal was marked lost, with a reason.',
    entityType: 'deal',
    payloadSchema: z.object({
      name: z.string(),
      value: z.number(),
      reason: z.string().nullable(),
    }).passthrough(),
    samplePayload: { name: 'Msomi annual clearing contract', value: 5000000, reason: 'Went with a competitor on price' },
  },

  // Non-event triggers. These need no emitter, so they are exempt from the
  // check above — the scheduler and the Run button are their emitters.
  {
    id: 'schedule.daily',
    kind: 'SCHEDULE',
    app: 'studio',
    label: 'Every day',
    description: 'Runs once a day at a configured hour.',
    entityType: null,
    payloadSchema: z.object({ runAt: z.string() }).passthrough(),
    samplePayload: { runAt: '2026-08-01T03:00:00.000Z' },
  },
  {
    id: 'schedule.hourly',
    kind: 'SCHEDULE',
    app: 'studio',
    label: 'Every hour',
    description: 'Runs at the top of every hour.',
    entityType: null,
    payloadSchema: z.object({ runAt: z.string() }).passthrough(),
    samplePayload: { runAt: '2026-08-01T14:00:00.000Z' },
  },
  {
    id: 'manual.run',
    kind: 'MANUAL',
    app: 'studio',
    label: 'Run manually',
    description: 'Only runs when someone presses Run.',
    entityType: null,
    payloadSchema: z.object({}).passthrough(),
    samplePayload: {},
  },

  {
    // Emitted by shipments.routes.ts:1225 when a cost is booked against a
    // shipment. It was added for the estimate-vs-actual intelligence loop and
    // never registered here, so check:triggers has been failing on it — an
    // event nothing could subscribe to.
    id: 'shipment.cost_recorded',
    kind: 'DOMAIN_EVENT',
    app: 'finops',
    label: 'Cost recorded against a shipment',
    description: 'An expense line was booked to a consignment, under a charge head.',
    entityType: 'shipment',
    payloadSchema: z.object({
      expenseId: z.string(), chargeHead: z.string().nullable(), amountTzs: z.number(),
    }).passthrough(),
    samplePayload: { expenseId: '00000000-0000-0000-0000-000000000000', chargeHead: 'TRANSPORT', amountTzs: 450000 },
  },

  /*
   * NexusHR. Emitted from hr.routes.ts — leave POST/PATCH and the two
   * staff PATCH handlers. Before these, HR was reachable from other apps but
   * announced nothing, so no app could ever respond to something that happened
   * to a person: a clearing officer going on leave, or being deactivated while
   * still holding open consignments.
   */
  {
    id: 'hr.leave_requested',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Leave requested',
    description: 'A staff member submitted a leave request. Fires before anyone has approved it.',
    entityType: 'leave',
    payloadSchema: z.object({
      userId: z.string(), leaveType: z.string(), fromDate: z.string(), toDate: z.string(), days: z.number(),
    }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', leaveType: 'Annual Leave', fromDate: '2026-09-01', toDate: '2026-09-05', days: 5 },
  },
  {
    id: 'hr.leave_approved',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Leave approved',
    description: 'A leave request was approved — the person will actually be away.',
    entityType: 'leave',
    payloadSchema: z.object({
      userId: z.string(), leaveType: z.string(), fromDate: z.string(), toDate: z.string(),
      days: z.number(), decidedBy: z.string(),
    }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', leaveType: 'Annual Leave', fromDate: '2026-09-01', toDate: '2026-09-05', days: 5, decidedBy: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'hr.leave_rejected',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Leave rejected',
    description: 'A leave request was turned down.',
    entityType: 'leave',
    payloadSchema: z.object({
      userId: z.string(), leaveType: z.string(), fromDate: z.string(), toDate: z.string(),
      days: z.number(), decidedBy: z.string(),
    }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', leaveType: 'Sick Leave', fromDate: '2026-09-01', toDate: '2026-09-02', days: 2, decidedBy: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'hr.staff_role_changed',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Staff role changed',
    description: 'Someone\'s role changed, which changes what they can reach in every app.',
    entityType: 'user',
    payloadSchema: z.object({
      userId: z.string(), name: z.string().nullable(), email: z.string().nullable(),
      role: z.string(), changedBy: z.string(),
      previous_role: z.string().nullable().optional(), new_role: z.string().optional(),
    }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', name: 'Jane Mwangi', email: 'jane@example.com', role: 'SENIOR', changedBy: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'hr.staff_deactivated',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Staff deactivated',
    description: 'A staff member was deactivated — anything still assigned to them needs a new owner.',
    entityType: 'user',
    payloadSchema: z.object({
      userId: z.string(), name: z.string().nullable(), active: z.boolean(), changedBy: z.string(),
    }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', name: 'Jane Mwangi', active: false, changedBy: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'hr.staff_reactivated',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Staff reactivated',
    description: 'A previously deactivated staff member was switched back on.',
    entityType: 'user',
    payloadSchema: z.object({
      userId: z.string(), name: z.string().nullable(), active: z.boolean(), changedBy: z.string(),
    }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', name: 'Jane Mwangi', active: true, changedBy: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'hr.holidays_synced',
    kind: 'DOMAIN_EVENT',
    app: 'nexushr',
    label: 'Holidays synced',
    description: 'Public holidays were updated for the tenant country.',
    entityType: 'hr_holidays',
    payloadSchema: z.object({
      countries: z.array(z.string()).optional(),
      years: z.array(z.number()).optional(),
      added: z.number().optional(),
      updated: z.number().optional(),
    }).passthrough(),
    samplePayload: { countries: ['TZ'], years: [2026], added: 12, updated: 2 },
  },
  /*
   * Bliss. Emitted from support.routes.ts (ticket_created inside
   * createTicketRow, reassigned/resolved inside PATCH /tickets/:id/status)
   * and support-rules.job.ts (sla_escalated, both the rule-driven pass and
   * the universal fallback for tenants with no configured rule). Studio
   * already had an action that creates a Bliss ticket
   * (studio/actions.ts:support.create_ticket) but nothing to react to
   * inside Bliss — these four close that loop, and are what
   * /studio/workflows?app=bliss is actually for now that the module's own
   * in-app automation UI (SupportSettings.tsx, BlissAutomations.tsx) has
   * been retired in Studio's favor.
   */
  {
    id: 'support.ticket_created',
    kind: 'DOMAIN_EVENT',
    app: 'bliss',
    label: 'Support ticket created',
    description: 'A new customer conversation was opened — via the inbox, the customer portal, WhatsApp, or inbound email.',
    entityType: 'support_ticket',
    payloadSchema: z.object({
      channel: z.string(), priority: z.string(), category: z.string(), assignedTo: z.string().nullable(),
    }).passthrough(),
    samplePayload: { channel: 'WHATSAPP', priority: 'HIGH', category: 'Demurrage Dispute', assignedTo: null },
  },
  {
    id: 'support.ticket_reassigned',
    kind: 'DOMAIN_EVENT',
    app: 'bliss',
    label: 'Ticket reassigned',
    description: 'A ticket was assigned or handed off to a different agent.',
    entityType: 'support_ticket',
    payloadSchema: z.object({
      assignedTo: z.string().nullable(), previousAssignedTo: z.string().nullable(),
    }).passthrough(),
    samplePayload: { assignedTo: '00000000-0000-0000-0000-000000000000', previousAssignedTo: null },
  },
  {
    id: 'support.ticket_resolved',
    kind: 'DOMAIN_EVENT',
    app: 'bliss',
    label: 'Ticket resolved',
    description: 'An agent marked a ticket resolved — the moment CSAT/NPS follow-up becomes relevant.',
    entityType: 'support_ticket',
    payloadSchema: z.object({
      priority: z.string(), category: z.string(), resolutionSeconds: z.number(),
    }).passthrough(),
    samplePayload: { priority: 'NORMAL', category: 'Document Issue', resolutionSeconds: 14400 },
  },
  {
    id: 'support.sla_escalated',
    kind: 'DOMAIN_EVENT',
    app: 'bliss',
    label: 'Ticket SLA escalated',
    description: 'A ticket crossed its SLA escalation point — a configured threshold if the tenant has one, otherwise the deadline itself.',
    entityType: 'support_ticket',
    payloadSchema: z.object({
      priority: z.string(), category: z.string(), elapsedPercent: z.number(),
    }).passthrough(),
    samplePayload: { priority: 'URGENT', category: 'Clearance Delay', elapsedPercent: 92 },
  },

  {
    id: 'ondi.oauth_client_registered',
    kind: 'DOMAIN_EVENT',
    app: 'ondi',
    label: 'OAuth client registered',
    description: 'An admin registered a new outbound OAuth/SSO client application (ondi.routes.ts POST /oauth-clients).',
    entityType: 'oauth_client',
    payloadSchema: z.object({
      clientId: z.string(), name: z.string(), firstParty: z.boolean(),
    }).passthrough(),
    samplePayload: { clientId: 'corp-helpdesk', name: 'Corporate Helpdesk', firstParty: false },
  },
  {
    id: 'ondi.oauth_consent_granted',
    kind: 'DOMAIN_EVENT',
    app: 'ondi',
    label: 'OAuth consent granted',
    description: 'A user authorized an app to sign in with Ondi, or pre-connected one of the platform\'s own first-party apps (ondi-oauth.routes.ts POST /authorize/approve, POST /consents/preauthorize).',
    entityType: 'oauth_consent',
    payloadSchema: z.object({
      clientId: z.string(), clientName: z.string(), scopes: z.array(z.string()),
    }).passthrough(),
    samplePayload: { clientId: 'corp-helpdesk', clientName: 'Corporate Helpdesk', scopes: ['openid', 'profile', 'email'] },
  },
  {
    id: 'ondi.oauth_consent_revoked',
    kind: 'DOMAIN_EVENT',
    app: 'ondi',
    label: 'OAuth consent revoked',
    description: 'A user revoked a previously-granted app\'s access to their Ondi identity (ondi-oauth.routes.ts DELETE /consents/:id).',
    entityType: 'oauth_consent',
    payloadSchema: z.object({
      clientId: z.string(), clientName: z.string(),
    }).passthrough(),
    samplePayload: { clientId: 'corp-helpdesk', clientName: 'Corporate Helpdesk' },
  },

  /*
   * The 33 entries below were found by running `npm run check:triggers`
   * against the real emitters — every one of them already fires in
   * production code (files.routes.ts, onsite.routes.ts, hr.routes.ts,
   * hr-cases.routes.ts, bills.routes.ts, tasks.routes.ts, fleetOps.routes.ts,
   * auth.routes.ts, settings.routes.ts, shipments.routes.ts,
   * workflow.service.ts, onsite-backups.routes.ts) but had no Studio trigger
   * to react to it. Payload shapes were read directly off each call site,
   * not guessed — the same discipline the file's own header describes.
   */

  // ── Cloud (Drive) ────────────────────────────────────────────────────
  {
    id: 'file.uploaded', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File uploaded', description: 'A new file was uploaded into Cloud.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string(), size: z.number(), type: z.string(), envelope_id: z.string().optional() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf', size: 204800, type: 'pdf' },
  },
  {
    id: 'file.renamed', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File renamed', description: 'A file or folder was renamed.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'BL-8841-final.pdf' },
  },
  {
    id: 'file.starred', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File starred/unstarred', description: 'A file was starred or unstarred.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string(), starred: z.boolean() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf', starred: true },
  },
  {
    id: 'file.moved', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File moved', description: 'A file or folder was moved to a different folder.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string(), to_parent_id: z.string().nullable() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf', to_parent_id: null },
  },
  {
    id: 'file.trashed', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File trashed', description: 'A file was moved to Trash.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf' },
  },
  {
    id: 'file.restored', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File restored from Trash', description: 'A file was restored out of Trash.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf' },
  },
  {
    id: 'file.permanently_deleted', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File permanently deleted', description: 'A file was permanently deleted — by a platform SuperAdmin, or by the customer who owns it.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf' },
  },
  {
    id: 'file.shared', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File sharing changed', description: 'A file\'s sharing list was replaced.',
    entityType: 'document',
    payloadSchema: z.object({
      shared: z.array(z.object({ name: z.string(), role: z.string() })).optional(),
      added: z.array(z.object({ name: z.string(), role: z.string(), type: z.string() })).optional(),
      removed: z.array(z.object({ name: z.string(), role: z.string(), type: z.string() })).optional(),
      changed: z.array(z.object({ name: z.string(), from: z.string(), to: z.string() })).optional(),
    }).passthrough(),
    samplePayload: { shared: [{ name: 'Grace Osei', role: 'Editor' }] },
  },
  {
    id: 'file.commented', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File commented', description: 'Someone posted a comment on a file.',
    entityType: 'document',
    payloadSchema: z.object({ comment_id: z.string() }).passthrough(),
    samplePayload: { comment_id: '00000000-0000-0000-0000-000000000000' },
  },
  {
    id: 'file.version_uploaded', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'New file version uploaded', description: 'A new content version was uploaded for an existing file.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string(), size: z.number() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf', size: 210000 },
  },
  {
    id: 'file.version_restored', kind: 'DOMAIN_EVENT', app: 'cloud',
    label: 'File version restored', description: 'A file\'s content was rolled back to a previous version.',
    entityType: 'document',
    payloadSchema: z.object({ name: z.string(), restored_version_id: z.string() }).passthrough(),
    samplePayload: { name: 'BL-8841.pdf', restored_version_id: '00000000-0000-0000-0000-000000000000' },
  },

  // ── Onsite (AgencyHost) ──────────────────────────────────────────────
  {
    id: 'onsite.domain.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Domain added', description: 'A domain was registered directly in Onsite.',
    entityType: 'onsite_domain',
    payloadSchema: z.object({ domain: z.string() }).passthrough(),
    samplePayload: { domain: 'client-shop.co.tz' },
  },
  {
    id: 'onsite.domain.updated', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Domain updated', description: 'A domain\'s settings were changed.',
    entityType: 'onsite_domain',
    payloadSchema: z.object({ domain: z.string(), fields: z.array(z.string()) }).passthrough(),
    samplePayload: { domain: 'client-shop.co.tz', fields: ['auto_renew'] },
  },
  {
    id: 'onsite.domain.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Domain removed', description: 'A domain was removed from Onsite.',
    entityType: 'onsite_domain',
    payloadSchema: z.object({ domain: z.string() }).passthrough(),
    samplePayload: { domain: 'client-shop.co.tz' },
  },
  {
    id: 'onsite.domain.requested', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Domain purchase requested', description: 'A staff member requested a domain found via Domain Search (no connected registrar yet, so this records a pending request).',
    entityType: 'onsite_domain',
    payloadSchema: z.object({ domain: z.string(), registrar_connected: z.boolean().optional() }).passthrough(),
    samplePayload: { domain: 'client-shop.co.tz' },
  },
  {
    id: 'onsite.dns_record.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'DNS record added', description: 'A DNS record was added under a domain.',
    entityType: 'onsite_dns_record',
    payloadSchema: z.object({ domain_id: z.string(), name: z.string(), dns_type: z.string(), provider: z.string().optional(), operation: z.string().optional() }).passthrough(),
    samplePayload: { domain_id: '00000000-0000-0000-0000-000000000000', name: 'www', dns_type: 'A' },
  },
  {
    id: 'onsite.dns_record.published', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'DNS record published', description: 'A DNS record was published and re-read from its provider.',
    entityType: 'onsite_dns_record',
    payloadSchema: z.object({ domain: z.string(), name: z.string(), dns_type: z.string(), provider: z.string() }).passthrough(),
    samplePayload: { domain: 'example.tz', name: 'www', dns_type: 'A', provider: 'hostinger' },
  },
  {
    id: 'onsite.dns_record.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'DNS record deleted', description: 'A DNS record was deleted under a domain.',
    entityType: 'onsite_dns_record',
    payloadSchema: z.object({ name: z.string(), dns_type: z.string(), warned: z.string().nullable() }).passthrough(),
    samplePayload: { name: 'www', dns_type: 'A', warned: null },
  },
  {
    id: 'onsite.application.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Application registered', description: 'A new deployable application was registered in Onsite.',
    entityType: 'onsite_application',
    payloadSchema: z.object({ name: z.string(), runtime: z.string() }).passthrough(),
    samplePayload: { name: 'client-storefront', runtime: 'node' },
  },
  {
    id: 'onsite.deployment.triggered', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Deployment triggered', description: 'A deployment was triggered and accepted by the real CI provider.',
    entityType: 'onsite_deployment',
    payloadSchema: z.object({ application_id: z.string(), branch: z.string(), ci_provider: z.string() }).passthrough(),
    samplePayload: { application_id: '00000000-0000-0000-0000-000000000000', branch: 'main', ci_provider: 'github' },
  },
  {
    id: 'onsite.server.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Server added', description: 'A server was registered in Onsite.',
    entityType: 'onsite_server',
    payloadSchema: z.object({ name: z.string(), provider: z.string() }).passthrough(),
    samplePayload: { name: 'prod-web-01', provider: 'digitalocean' },
  },
  {
    id: 'onsite.server.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Server removed', description: 'A server was removed from Onsite.',
    entityType: 'onsite_server',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'prod-web-01' },
  },
  {
    id: 'onsite.website.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Website added', description: 'A website was registered in Onsite.',
    entityType: 'onsite_website',
    payloadSchema: z.object({ name: z.string(), type: z.string() }).passthrough(),
    samplePayload: { name: 'client-shop', type: 'php' },
  },
  {
    id: 'onsite.website.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Website removed', description: 'A website was removed from Onsite.',
    entityType: 'onsite_website',
    payloadSchema: z.object({ name: z.string() }).passthrough(),
    samplePayload: { name: 'client-shop' },
  },
  {
    id: 'onsite.backup.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Config backup created', description: 'A staff member manually snapshotted the full tenant Onsite configuration.',
    entityType: 'onsite_backup',
    payloadSchema: z.object({ trigger: z.string(), size_bytes: z.number() }).passthrough(),
    samplePayload: { trigger: 'manual', size_bytes: 1048576 },
  },
  {
    id: 'onsite.backup.restored', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Config backup restored', description: 'A tenant\'s Onsite configuration was restored from a previous backup.',
    entityType: 'onsite_backup',
    // created_at is a JS Date at the emit call site, but emitDomainEvent
    // JSON.stringifies the payload before persisting — read back out of
    // domain_events (what Studio's runner sees) it's an ISO string.
    payloadSchema: z.object({ created_at: z.string() }).passthrough(),
    samplePayload: { created_at: '2026-08-01T03:00:00.000Z' },
  },

  {
    id: 'onsite.domain.transfer_requested', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Domain transfer requested', description: 'A domain transfer was recorded with an EPP code.',
    entityType: 'onsite_domain',
    payloadSchema: z.object({ domain: z.string(), epp_provided: z.boolean(), registrar_connected: z.boolean().optional() }).passthrough(),
    samplePayload: { domain: 'example.com', epp_provided: true },
  },
  {
    id: 'onsite.subdomain.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Subdomain created', description: 'A new subdomain DNS record was added to a domain.',
    entityType: 'onsite_dns_record',
    payloadSchema: z.object({ subdomain: z.string(), type: z.string(), value: z.string() }).passthrough(),
    samplePayload: { subdomain: 'blog.example.com', type: 'A', value: '203.0.113.10' },
  },
  {
    id: 'onsite.subdomain.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Subdomain deleted', description: 'All DNS records for a subdomain were removed.',
    entityType: 'onsite_dns_record',
    payloadSchema: z.object({ subdomain: z.string(), records: z.number() }).passthrough(),
    samplePayload: { subdomain: 'blog', records: 2 },
  },
  {
    id: 'onsite.email_domain.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Email domain enabled', description: 'Email hosting was enabled on a domain.',
    entityType: 'onsite_email_domain',
    payloadSchema: z.object({ domain: z.string(), provider: z.string() }).passthrough(),
    samplePayload: { domain: 'example.com', provider: 'platform' },
  },
  {
    id: 'onsite.email_domain.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Email domain removed', description: 'Email hosting was disabled on a domain.',
    entityType: 'onsite_email_domain',
    payloadSchema: z.object({ domain_id: z.string() }).passthrough(),
    samplePayload: { domain_id: '550e8400-e29b-41d4-a716-446655440000' },
  },
  {
    id: 'onsite.mailbox.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Mailbox created', description: 'A new mailbox, alias, forward or group was created.',
    entityType: 'onsite_email_mailbox',
    payloadSchema: z.object({ address: z.string(), type: z.string() }).passthrough(),
    samplePayload: { address: 'info@example.com', type: 'mailbox' },
  },
  {
    id: 'onsite.mailbox.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'Mailbox deleted', description: 'A mailbox or alias was removed.',
    entityType: 'onsite_email_mailbox',
    payloadSchema: z.object({ address: z.string() }).passthrough(),
    samplePayload: { address: 'info@example.tz' },
  },

  // ── NexusHR ──────────────────────────────────────────────────────────
  {
    id: 'hr.case_opened', kind: 'DOMAIN_EVENT', app: 'nexushr',
    label: 'HR case opened', description: 'HR opened a new case for an employee.',
    entityType: 'hr_case',
    payloadSchema: z.object({ employee_id: z.string(), case_type: z.string(), title: z.string() }).passthrough(),
    samplePayload: { employee_id: '00000000-0000-0000-0000-000000000000', case_type: 'grievance', title: 'Overtime dispute' },
  },
  {
    id: 'hr.case_status_changed', kind: 'DOMAIN_EVENT', app: 'nexushr',
    label: 'HR case status changed', description: 'An HR case moved to a different status.',
    entityType: 'hr_case',
    payloadSchema: z.object({ employee_id: z.string(), status: z.string() }).passthrough(),
    samplePayload: { employee_id: '00000000-0000-0000-0000-000000000000', status: 'resolved' },
  },
  {
    id: 'hr.staff_invited', kind: 'DOMAIN_EVENT', app: 'nexushr',
    label: 'Staff invited', description: 'A person became a real staff account — either hired through the recruitment pipeline, or invited directly by an admin/manager.',
    entityType: 'user',
    // fromCandidateId is only sent on the hire-pipeline call site
    // (inviteHiredPerson()) — a direct POST /invitations never sends it, so
    // it must be optional or every direct invite fails validation.
    payloadSchema: z.object({ email: z.string(), role: z.string(), fromCandidateId: z.string().optional() }).passthrough(),
    samplePayload: { email: 'jane@example.com', role: 'JUNIOR', fromCandidateId: undefined },
  },
  {
    id: 'hr.requisition_approved', kind: 'DOMAIN_EVENT', app: 'nexushr',
    label: 'Staffing requisition approved', description: 'An approver signed off on a headcount requisition.',
    entityType: 'hr_requisition',
    payloadSchema: z.object({ title: z.string() }).passthrough(),
    samplePayload: { title: 'Senior Customs Officer' },
  },

  // ── FinOps ───────────────────────────────────────────────────────────
  {
    id: 'bill.payment_recorded', kind: 'DOMAIN_EVENT', app: 'finops',
    label: 'Bill payment recorded', description: 'A payment was recorded against a supplier bill.',
    entityType: 'bill',
    payloadSchema: z.object({ amount: z.number(), method: z.string().nullable(), supplierId: z.string().nullable() }).passthrough(),
    samplePayload: { amount: 1200000, method: 'BANK_TRANSFER', supplierId: null },
  },

  // ── Tasks ────────────────────────────────────────────────────────────
  {
    id: 'todo.completed', kind: 'DOMAIN_EVENT', app: 'tasks',
    label: 'Task completed', description: 'A task was marked complete.',
    entityType: 'task',
    payloadSchema: z.object({ title: z.string() }).passthrough(),
    samplePayload: { title: 'Follow up with customer on demurrage query' },
  },
  {
    id: 'todo.commented', kind: 'DOMAIN_EVENT', app: 'tasks',
    label: 'Task commented', description: 'Someone commented on a task.',
    entityType: 'task',
    payloadSchema: z.object({ preview: z.string() }).passthrough(),
    samplePayload: { preview: 'Waiting on the customer to confirm the delivery address.' },
  },

  // ── HuduFreight (fleet) ──────────────────────────────────────────────
  {
    id: 'trip.border_crossing_recorded', kind: 'DOMAIN_EVENT', app: 'tracking',
    label: 'Border crossing recorded', description: 'A fleet trip logged a border crossing.',
    entityType: 'trip',
    payloadSchema: z.object({ borderName: z.string(), countryFrom: z.string(), countryTo: z.string() }).passthrough(),
    samplePayload: { borderName: 'Namanga', countryFrom: 'Kenya', countryTo: 'Tanzania' },
  },

  // ── Ondi (identity) ──────────────────────────────────────────────────
  {
    id: 'user.joined', kind: 'DOMAIN_EVENT', app: 'ondi',
    label: 'User joined', description: 'An invited person completed signup and set their password — self-service, not something done to them by staff.',
    entityType: 'user',
    payloadSchema: z.object({ userId: z.string(), name: z.string(), email: z.string(), role: z.string(), method: z.string().optional() }).passthrough(),
    samplePayload: { userId: '00000000-0000-0000-0000-000000000000', name: 'Jane Mwangi', email: 'jane@example.com', role: 'JUNIOR', method: 'direct' },
  },

  // ── Workspace (tenant settings) ──────────────────────────────────────
  {
    id: 'settings.changed', kind: 'DOMAIN_EVENT', app: 'workspace',
    label: 'Workspace settings changed', description: 'An admin changed tenant workspace settings. Only the changed keys are carried, never the values.',
    entityType: 'tenant_settings',
    payloadSchema: z.object({ keys: z.array(z.string()), replaced: z.array(z.string()) }).passthrough(),
    samplePayload: { keys: ['branding', 'notifications'], replaced: [] },
  },

  // ── ClearOS ──────────────────────────────────────────────────────────
  {
    id: 'shipment.transport_task_added', kind: 'DOMAIN_EVENT', app: 'clearos',
    label: 'Transport task added to shipment', description: 'A clearance task matching haulage/transport keywords was added to a shipment — a transport leg needs arranging.',
    entityType: 'shipment',
    payloadSchema: z.object({ taskId: z.string(), title: z.string(), serviceName: z.string().nullable() }).passthrough(),
    samplePayload: { taskId: '00000000-0000-0000-0000-000000000000', title: 'Arrange haulage to Mwanza', serviceName: 'Inland transport' },
  },
  {
    id: 'clearance.workflow_step_entered', kind: 'DOMAIN_EVENT', app: 'clearos',
    label: 'Clearance workflow step entered', description: 'A shipment\'s clearance workflow transitioned to a new step.',
    entityType: 'shipment',
    payloadSchema: z.object({
      stepId: z.string(), stepName: z.string(), role: z.string(), isTerminal: z.boolean(),
      customerId: z.string().nullable(), shipmentRef: z.string().nullable(), blNumber: z.string().nullable(), workflowKind: z.string(),
    }).passthrough(),
    samplePayload: { stepId: 'invoicing', stepName: 'Invoicing', role: 'invoicing', isTerminal: false, customerId: null, shipmentRef: 'CLR-2026-0142', blNumber: null, workflowKind: 'SEA_IMPORT' },
  },

  // ── OneSite / CMS ──────────────────────────────────────────────────
  {
    id: 'cms.approval_requested', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS approval requested', description: 'A writer or editor submitted a page, post, or content entry for review.',
    entityType: 'cms_approval',
    payloadSchema: z.object({ resource_type: z.string(), resource_id: z.string(), assigned_to: z.string(), title: z.string() }).passthrough(),
    samplePayload: { resource_type: 'page', resource_id: '00000000-0000-0000-0000-000000000000', assigned_to: '00000000-0000-0000-0000-000000000000', title: 'About Us' },
  },
  {
    id: 'cms.release_published', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS release published', description: 'A coordinated content release bundle was published live.',
    entityType: 'cms_release',
    payloadSchema: z.object({ release_id: z.string(), items_count: z.number(), name: z.string() }).passthrough(),
    samplePayload: { release_id: '00000000-0000-0000-0000-000000000000', items_count: 5, name: 'Q3 Product Launch' },
  },
  {
    id: 'page.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS page created', description: 'A new CMS page draft was created.',
    entityType: 'cms_page',
    payloadSchema: z.object({ title: z.string(), slug: z.string(), status: z.string() }).passthrough(),
    samplePayload: { title: 'Pricing', slug: 'pricing', status: 'draft' },
  },
  {
    id: 'page.published', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS page published', description: 'A CMS page was published live.',
    entityType: 'cms_page',
    payloadSchema: z.object({ title: z.string(), slug: z.string() }).passthrough(),
    samplePayload: { title: 'Pricing', slug: 'pricing' },
  },
  {
    id: 'page.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS page deleted', description: 'A CMS page was permanently deleted.',
    entityType: 'cms_page',
    payloadSchema: z.object({ title: z.string().nullable().optional(), slug: z.string().nullable().optional() }).passthrough(),
    samplePayload: { title: 'Old Page', slug: 'old-page' },
  },
  {
    id: 'post.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS blog post created', description: 'A new blog post draft was created.',
    entityType: 'cms_post',
    payloadSchema: z.object({ title: z.string(), slug: z.string(), status: z.string() }).passthrough(),
    samplePayload: { title: 'Spring Announcement', slug: 'spring-announcement', status: 'draft' },
  },
  {
    id: 'post.published', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS blog post published', description: 'A blog post was published live.',
    entityType: 'cms_post',
    payloadSchema: z.object({ title: z.string(), slug: z.string() }).passthrough(),
    samplePayload: { title: 'Spring Announcement', slug: 'spring-announcement' },
  },
  {
    id: 'post.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS blog post deleted', description: 'A blog post was permanently deleted.',
    entityType: 'cms_post',
    payloadSchema: z.object({ title: z.string().nullable().optional(), slug: z.string().nullable().optional() }).passthrough(),
    samplePayload: { title: 'Old Post', slug: 'old-post' },
  },
  {
    id: 'entry.created', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS content entry created', description: 'A new content entry was created under a content model.',
    entityType: 'cms_content_entry',
    payloadSchema: z.object({ title: z.string(), slug: z.string(), status: z.string() }).passthrough(),
    samplePayload: { title: 'Press Release 1', slug: 'press-release-1', status: 'draft' },
  },
  {
    id: 'entry.published', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS content entry published', description: 'A structured content entry was published live.',
    entityType: 'cms_content_entry',
    payloadSchema: z.object({ title: z.string(), slug: z.string() }).passthrough(),
    samplePayload: { title: 'Press Release 1', slug: 'press-release-1' },
  },
  {
    id: 'entry.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS content entry deleted', description: 'A structured content entry was permanently deleted.',
    entityType: 'cms_content_entry',
    payloadSchema: z.object({ title: z.string().nullable().optional(), slug: z.string().nullable().optional() }).passthrough(),
    samplePayload: { title: 'Old Entry', slug: 'old-entry' },
  },
  {
    id: 'media.uploaded', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS media uploaded', description: 'A new image or media file was uploaded to the CMS media library.',
    entityType: 'cms_media',
    payloadSchema: z.object({ filename: z.string(), mime_type: z.string() }).passthrough(),
    samplePayload: { filename: 'hero-banner.webp', mime_type: 'image/webp' },
  },
  {
    id: 'media.deleted', kind: 'DOMAIN_EVENT', app: 'onsite',
    label: 'CMS media deleted', description: 'A media file was permanently deleted from the CMS library.',
    entityType: 'cms_media',
    payloadSchema: z.object({ filename: z.string() }).passthrough(),
    samplePayload: { filename: 'old-hero.webp' },
  },
];

export const TRIGGERS_BY_ID = new Map(TRIGGERS.map(t => [t.id, t]));

/** Event-backed triggers only — the set the consistency check validates. */
export const DOMAIN_EVENT_TRIGGER_IDS = TRIGGERS
  .filter(t => t.kind === 'DOMAIN_EVENT')
  .map(t => t.id);
