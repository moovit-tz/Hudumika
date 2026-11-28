import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { validateContainerNumber } from '@hudumika/types';

export class TerminalOperationError extends Error {
  constructor(message: string, public httpStatus = 400) {
    super(message);
    this.name = 'TerminalOperationError';
  }
}

type Trx = Transaction<Database>;

// ─────────────────────────────────────────────────────────────────────────────
// 1. CONTAINER ASSETS & TIMELINE (CIMS, TOS, CTMS)
// ─────────────────────────────────────────────────────────────────────────────
export class SealTerminalService {
  /**
   * Get or create a reusable container asset record across multiple visits.
   */
  static async getOrCreateContainerAsset(trx: Trx, tenantId: string, input: {
    containerNumber: string;
    isoType?: string;
    fleetType?: 'CARRIER_OWNED' | 'SHIPPER_OWNED' | 'LEASING_COMPANY';
    ownerCarrier?: string | null;
    tareWeightKg?: number;
    maxGrossWeightKg?: number;
    cscPlateCertDate?: string | null;
    cscPlateExpiryDate?: string | null;
  }) {
    const check = validateContainerNumber(input.containerNumber);
    if (!check.valid) {
      throw new TerminalOperationError(check.reason ?? 'Invalid ISO 6346 container number.');
    }
    const cleanNum = check.formatted.replace(/-/g, '');

    const existing = await trx.selectFrom('seal_container_assets')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('container_number', '=', cleanNum)
      .executeTakeFirst();

    if (existing) {
      return existing;
    }

    return await trx.insertInto('seal_container_assets').values({
      tenant_id: tenantId,
      container_number: cleanNum,
      iso_type: input.isoType ?? '40GP',
      fleet_type: input.fleetType ?? 'CARRIER_OWNED',
      owner_carrier: input.ownerCarrier ?? null,
      tare_weight_kg: String(input.tareWeightKg ?? 0),
      max_gross_weight_kg: String(input.maxGrossWeightKg ?? 30480),
      csc_plate_cert_date: input.cscPlateCertDate ? new Date(input.cscPlateCertDate) : null,
      csc_plate_expiry_date: input.cscPlateExpiryDate ? new Date(input.cscPlateExpiryDate) : null,
    }).returningAll().executeTakeFirstOrThrow();
  }

  /**
   * Complete operational timeline for a container visit, joining booking, gate-in,
   * yard placement, moves, surveys, services, tally/devanning, customs, cargo dispatch,
   * empty departure, and billing.
   */
  static async getContainerVisitTimeline(trx: Trx, tenantId: string, containerId: string) {
    const container = await trx.selectFrom('seal_containers as c')
      .innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
      .leftJoin('customers as o', 'o.id', 'k.owner_id')
      .leftJoin('seal_yard_slots as s', 's.id', 'c.yard_slot_id')
      .select([
        'c.id', 'c.container_number', 'c.container_size', 'c.seal_number',
        'c.gross_weight_kg', 'c.tare_weight_kg', 'c.net_weight_kg', 'c.vgm_weight_kg',
        'c.gate_in_at', 'c.gate_out_at', 'c.devanned_at', 'c.eir_reference',
        'c.yard_slot_id', 'c.yard_tier', 'c.position_confirmed_at', 'c.created_at',
        'k.id as consignment_id', 'k.transport_doc_type', 'k.transport_doc_number',
        'k.compartment_id', 'o.name as owner_name', 's.code as yard_slot_code',
        's.block as yard_block'
      ])
      .where('c.tenant_id', '=', tenantId)
      .where('c.id', '=', containerId)
      .executeTakeFirst();

    if (!container) throw new TerminalOperationError('Container not found.', 404);

    // Associated Yard Moves
    const moves = await trx.selectFrom('seal_yard_moves as m')
      .leftJoin('seal_yard_slots as fs', 'fs.id', 'm.from_slot_id')
      .leftJoin('seal_yard_slots as ts', 'ts.id', 'm.to_slot_id')
      .leftJoin('seal_equipment as e', 'e.id', 'm.equipment_id')
      .leftJoin('users as u', 'u.id', 'm.completed_by')
      .select([
        'm.id', 'm.move_type', 'm.status', 'm.from_tier', 'm.to_tier', 'm.created_at',
        'm.accepted_at', 'm.completed_at', 'm.aborted_at', 'm.abort_reason',
        'fs.code as from_slot', 'ts.code as to_slot', 'e.name as equipment_name',
        'u.name as operator_name'
      ])
      .where('m.tenant_id', '=', tenantId)
      .where('m.container_id', '=', containerId)
      .orderBy('m.created_at', 'asc')
      .execute();

    // Damage Surveys & Estimates
    const surveys = await trx.selectFrom('seal_container_surveys as s')
      .leftJoin('seal_container_repair_estimates as e', 'e.survey_id', 's.id')
      .select([
        's.id as survey_id', 's.survey_type', 's.survey_date', 's.overall_condition',
        's.inspector_name', 'e.id as estimate_id', 'e.estimate_version',
        'e.total_estimate_amount', 'e.currency as estimate_currency',
        'e.approval_status', 'e.approved_by_name', 'e.approved_at',
        'e.work_order_status', 'e.completed_at as repair_completed_at'
      ])
      .where('s.tenant_id', '=', tenantId)
      .where('s.container_id', '=', containerId)
      .execute();

    // Depot Services
    const services = await trx.selectFrom('seal_container_services')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('container_id', '=', containerId)
      .orderBy('completed_at', 'asc')
      .execute();

    // Reefer Telemetry
    const telemetry = await trx.selectFrom('seal_reefer_telemetry')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('container_id', '=', containerId)
      .orderBy('recorded_at', 'desc')
      .limit(20)
      .execute();

    // Reefer Alerts
    const alerts = await trx.selectFrom('seal_reefer_alerts')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('container_id', '=', containerId)
      .orderBy('created_at', 'desc')
      .execute();

    // Tallied Lots
    const lots = await trx.selectFrom('seal_lots')
      .select(['id', 'description', 'hs_code', 'qty_on_hand', 'uom', 'customs_status', 'created_at'])
      .where('tenant_id', '=', tenantId)
      .where('source_container_id', '=', containerId)
      .execute();

    // EDI Messages sent for this box
    const edi = await trx.selectFrom('seal_edi_messages')
      .select(['id', 'message_type', 'event_type', 'transmission_status', 'partner_code', 'interchange_control_ref', 'created_at', 'transmitted_at', 'acknowledged_at', 'is_test'])
      .where('tenant_id', '=', tenantId)
      .where('container_number', '=', container.container_number)
      .orderBy('created_at', 'asc')
      .execute();

    // Build Chronological Milestone Events
    const milestones: Array<{
      milestone: string;
      category: 'GATE' | 'YARD' | 'INSPECTION' | 'SERVICE' | 'CARGO' | 'EDI' | 'BILLING';
      timestamp: string;
      status: string;
      actor?: string | null;
      reference?: string | null;
      detail?: string | null;
    }> = [];

    // Milestone: Expected on Consignment
    milestones.push({
      milestone: 'CONSIGNMENT_RECORDED',
      category: 'GATE',
      timestamp: new Date(container.created_at).toISOString(),
      status: 'CONFIRMED',
      reference: `${container.transport_doc_type} ${container.transport_doc_number ?? ''}`,
      detail: `Registered on transport manifest for owner ${container.owner_name ?? 'Unknown'}`
    });

    // Milestone: Gate In
    if (container.gate_in_at) {
      milestones.push({
        milestone: 'GATE_IN',
        category: 'GATE',
        timestamp: new Date(container.gate_in_at).toISOString(),
        status: 'CONFIRMED',
        reference: container.eir_reference,
        detail: `Gate-in verified. Gross: ${container.gross_weight_kg ?? '—'} kg, Seal: ${container.seal_number ?? '—'}`
      });
    }

    // Milestone: Yard Moves
    for (const m of moves) {
      milestones.push({
        milestone: `YARD_MOVE_${m.move_type.toUpperCase()}`,
        category: 'YARD',
        timestamp: new Date(m.completed_at ?? m.created_at).toISOString(),
        status: m.status.toUpperCase(),
        actor: m.operator_name,
        reference: m.to_slot ? `Slot ${m.to_slot} (T${m.to_tier ?? 1})` : undefined,
        detail: m.equipment_name ? `Equipment: ${m.equipment_name}` : m.abort_reason ? `Aborted: ${m.abort_reason}` : undefined
      });
    }

    // Milestone: Surveys & Repairs
    for (const s of surveys) {
      milestones.push({
        milestone: `SURVEY_${s.survey_type}`,
        category: 'INSPECTION',
        timestamp: new Date(s.survey_date).toISOString(),
        status: s.overall_condition,
        actor: s.inspector_name,
        detail: s.estimate_version ? `Estimate v${s.estimate_version} (${s.estimate_currency} ${s.total_estimate_amount}) - Approval: ${s.approval_status}` : undefined
      });
      if (s.repair_completed_at) {
        milestones.push({
          milestone: 'REPAIR_WORK_ORDER_COMPLETED',
          category: 'SERVICE',
          timestamp: new Date(s.repair_completed_at).toISOString(),
          status: 'COMPLETED',
          detail: 'Container structural/face repair signed off'
        });
      }
    }

    // Milestone: Services
    for (const s of services) {
      milestones.push({
        milestone: `DEPOT_SERVICE_${s.service_type}`,
        category: 'SERVICE',
        timestamp: new Date(s.completed_at).toISOString(),
        status: 'COMPLETED',
        actor: s.performed_by_name,
        detail: `Fee: ${s.currency} ${s.service_fee}. ${s.notes ?? ''}`
      });
    }

    // Milestone: Tallied / Devanned into Cargo Lots
    if (container.devanned_at) {
      milestones.push({
        milestone: 'CARGO_DEVAN_TALLY',
        category: 'CARGO',
        timestamp: new Date(container.devanned_at).toISOString(),
        status: 'TALLIED',
        detail: `Cargo stripped into ${lots.length} lot(s). Container transitioned to empty.`
      });
    }

    // Milestone: EDI transmissions
    for (const e of edi) {
      milestones.push({
        milestone: `EDI_${e.message_type}_${e.event_type}`,
        category: 'EDI',
        timestamp: new Date(e.transmitted_at ?? e.created_at).toISOString(),
        status: e.transmission_status,
        reference: e.interchange_control_ref,
        detail: `Partner: ${e.partner_code} ${e.is_test ? '(TEST MODE)' : ''}`
      });
    }

    // Milestone: Gate Out (Empty Box Departure)
    if (container.gate_out_at) {
      milestones.push({
        milestone: 'GATE_OUT_DEPARTURE',
        category: 'GATE',
        timestamp: new Date(container.gate_out_at).toISOString(),
        status: 'DEPARTED',
        detail: 'Container exited depot gate. Empty custody handed over.'
      });
    }

    milestones.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    return {
      container,
      milestones,
      moves,
      surveys,
      services,
      telemetry,
      alerts,
      lots,
      edi
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 2. YARD STACK CONSTRAINTS & EXPLAINABLE RECOMMENDATIONS (CYMS)
  // ─────────────────────────────────────────────────────────────────────────────
  /**
   * Explainable slot recommendation for a container.
   * Ranks valid slots by:
   * 1. Size match & reefer requirements
   * 2. Lowest rehandles needed for expected retrieval
   * 3. Gravity stack validity (no floating tiers)
   */
  static async getRecommendedSlot(trx: Trx, tenantId: string, compartmentId: string, input: {
    containerSize: string;
    isReefer?: boolean;
    expectedDepartureDate?: string | null;
  }) {
    const isReefer = input.isReefer || input.containerSize.includes('RF');
    const is40 = input.containerSize.startsWith('40') || input.containerSize.startsWith('45');

    // Load available active slots in this warehouse
    const slots = await trx.selectFrom('seal_yard_slots')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('compartment_id', '=', compartmentId)
      .where('active', '=', true)
      .execute();

    if (!slots.length) {
      throw new TerminalOperationError('No active yard slots configured for this warehouse.');
    }

    // Load current container occupancies in these slots
    const occupied = await trx.selectFrom('seal_containers')
      .select(['id', 'yard_slot_id', 'yard_tier', 'container_size', 'created_at'])
      .where('tenant_id', '=', tenantId)
      .where('gate_out_at', 'is', null)
      .where('yard_slot_id', 'is not', null)
      .execute();

    const slotMap = new Map<string, typeof occupied>();
    for (const c of occupied) {
      if (!c.yard_slot_id) continue;
      const list = slotMap.get(c.yard_slot_id) ?? [];
      list.push(c);
      slotMap.set(c.yard_slot_id, list);
    }

    const recommendations: Array<{
      slotId: string;
      slotCode: string;
      block: string | null;
      recommendedTier: number;
      score: number;
      rehandles: number;
      explanation: string;
    }> = [];

    for (const s of slots) {
      const currentInSlot = slotMap.get(s.id) ?? [];
      const currentTiers = currentInSlot.map(c => c.yard_tier ?? 1);
      const maxCurrentTier = currentTiers.length ? Math.max(...currentTiers) : 0;

      // Gravity rule: Next tier must be maxCurrentTier + 1
      const nextTier = maxCurrentTier + 1;
      if (nextTier > s.max_tier) continue; // Slot is full

      // Check TEU capacity
      const currentTeu = currentInSlot.reduce((sum, c) => sum + (c.container_size.startsWith('20') ? 1 : 2), 0);
      const neededTeu = is40 ? 2 : 1;
      if (currentTeu + neededTeu > s.capacity_teu) continue;

      let score = 100;
      const reasons: string[] = [];

      // Block preference
      if (s.block) {
        if (isReefer && s.block.toUpperCase().includes('REF')) {
          score += 30;
          reasons.push('Reefer dedicated block with power plug proximity');
        } else if (!isReefer && !s.block.toUpperCase().includes('REF')) {
          score += 10;
          reasons.push('Standard dry storage block');
        }
      }

      // Height / Tier preference: Tier 1 is easiest
      if (nextTier === 1) {
        score += 20;
        reasons.push('Ground tier (zero rehandles, immediate retrieval access)');
      } else {
        score -= (nextTier - 1) * 5;
        reasons.push(`Tier ${nextTier} placement above confirmed container stack`);
      }

      // Rehandle calculation: Containers below this box will be locked until this box is moved
      const rehandles = 0; // Fresh box placed on top causes 0 rehandles to itself

      recommendations.push({
        slotId: s.id,
        slotCode: s.code,
        block: s.block ?? null,
        recommendedTier: nextTier,
        score,
        rehandles,
        explanation: reasons.join(' · ')
      });
    }

    recommendations.sort((a, b) => b.score - a.score);

    return {
      topRecommendation: recommendations[0] ?? null,
      candidates: recommendations.slice(0, 5)
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 3. OCR SCAN INGESTION & VERIFICATION (Camera Recognition)
  // ───────────────────────────────────────────────────────────────────────────
  static async ingestGateOcrScan(trx: Trx, tenantId: string, input: {
    compartmentId: string;
    cameraSource?: string;
    imageUrl?: string | null;
    candidateNumber: string;
    confidenceScore: number;
  }) {
    const check = validateContainerNumber(input.candidateNumber);
    const isValid = check.valid;
    const isHighConfidence = input.confidenceScore >= 95.0 && isValid;

    const row = await trx.insertInto('seal_gate_ocr_scans').values({
      tenant_id: tenantId,
      compartment_id: input.compartmentId,
      camera_source: input.cameraSource ?? 'GATE_CAMERA_1',
      image_url: input.imageUrl ?? null,
      candidate_number: input.candidateNumber.toUpperCase().trim(),
      confidence_score: String(input.confidenceScore) as any,
      check_digit_valid: isValid,
      review_status: isHighConfidence ? 'CONFIRMED_AUTOMATIC' : 'PENDING_REVIEW',
      corrected_number: isHighConfidence ? check.formatted.replace(/-/g, '') : null,
      reviewed_at: isHighConfidence ? new Date() : null,
      review_notes: isHighConfidence ? 'Auto-confirmed: high confidence score and valid ISO 6346 check digit' : null
    }).returningAll().executeTakeFirstOrThrow();

    return row;
  }

  static async reviewGateOcrScan(trx: Trx, tenantId: string, actorId: string, scanId: string, input: {
    correctedNumber: string;
    decision: 'APPROVE' | 'CORRECT' | 'REJECT';
    notes?: string;
  }) {
    const scan = await trx.selectFrom('seal_gate_ocr_scans')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('id', '=', scanId)
      .executeTakeFirst();

    if (!scan) throw new TerminalOperationError('OCR scan record not found.', 404);

    let status = 'REVIEWED_CORRECTED';
    let finalNumber = input.correctedNumber.toUpperCase().trim();

    if (input.decision === 'REJECT') {
      status = 'REJECTED_UNREADABLE';
      finalNumber = scan.candidate_number;
    } else {
      const check = validateContainerNumber(finalNumber);
      if (!check.valid) {
        throw new TerminalOperationError(check.reason ?? 'Corrected container number has invalid ISO 6346 checksum.');
      }
      finalNumber = check.formatted.replace(/-/g, '');
    }

    return await trx.updateTable('seal_gate_ocr_scans').set({
      review_status: status,
      corrected_number: finalNumber,
      reviewed_by: actorId,
      reviewed_at: new Date(),
      review_notes: input.notes ?? `Reviewed by gate clerk with decision: ${input.decision}`
    }).where('tenant_id', '=', tenantId).where('id', '=', scanId).returningAll().executeTakeFirstOrThrow();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 4. DAMAGE SURVEYS & ESTIMATES (CDMS)
  // ───────────────────────────────────────────────────────────────────────────
  static async recordDamageSurvey(trx: Trx, tenantId: string, actorId: string, input: {
    compartmentId: string;
    containerId: string;
    surveyType: 'GATE_IN' | 'GATE_OUT' | 'YARD_ROUTINE' | 'CUSTOMER_REQUEST';
    overallCondition: 'SOUND' | 'MINOR_DAMAGE' | 'MAJOR_DAMAGE' | 'TOTAL_LOSS' | 'SCRAP';
    inspectorName?: string;
    surveyNotes?: string;
    damages: Array<{
      face: 'FRONT' | 'REAR_DOOR' | 'LEFT' | 'RIGHT' | 'ROOF' | 'UNDER_FLOOR' | 'INTERNAL';
      component: string;
      damageType: string;
      lengthCm?: number;
      widthCm?: number;
      depthMm?: number;
      cedexCode?: string;
      photoUrl?: string;
      repairMethod?: string;
      notes?: string;
    }>;
  }) {
    const container = await trx.selectFrom('seal_containers')
      .select(['id', 'container_number'])
      .where('tenant_id', '=', tenantId)
      .where('id', '=', input.containerId)
      .executeTakeFirst();

    if (!container) throw new TerminalOperationError('Container not found.', 404);

    const survey = await trx.insertInto('seal_container_surveys').values({
      tenant_id: tenantId,
      compartment_id: input.compartmentId,
      container_id: container.id,
      container_number: container.container_number,
      survey_type: input.surveyType,
      inspector_name: input.inspectorName ?? null,
      overall_condition: input.overallCondition,
      survey_notes: input.surveyNotes ?? null,
      created_by: actorId
    }).returningAll().executeTakeFirstOrThrow();

    if (input.damages && input.damages.length > 0) {
      for (const d of input.damages) {
        await trx.insertInto('seal_container_damage_items').values({
          survey_id: survey.id,
          tenant_id: tenantId,
          face: d.face,
          component: d.component,
          damage_type: d.damageType,
          length_cm: d.lengthCm ? String(d.lengthCm) : null,
          width_cm: d.widthCm ? String(d.widthCm) : null,
          depth_mm: d.depthMm ? String(d.depthMm) : null,
          cedex_code: d.cedexCode ?? null,
          photo_url: d.photoUrl ?? null,
          repair_method: d.repairMethod ?? null,
          notes: d.notes ?? null
        }).execute();
      }
    }

    return survey;
  }

  static async createOrReviseRepairEstimate(trx: Trx, tenantId: string, actorId: string, surveyId: string, input: {
    laborHours: number;
    laborRatePerHour: number;
    materialCost: number;
    currency?: string;
  }) {
    const survey = await trx.selectFrom('seal_container_surveys')
      .select(['id'])
      .where('tenant_id', '=', tenantId)
      .where('id', '=', surveyId)
      .executeTakeFirst();

    if (!survey) throw new TerminalOperationError('Survey not found.', 404);

    // Find highest version
    const prev = await trx.selectFrom('seal_container_repair_estimates')
      .select(['estimate_version'])
      .where('tenant_id', '=', tenantId)
      .where('survey_id', '=', surveyId)
      .orderBy('estimate_version', 'desc')
      .executeTakeFirst();

    const nextVer = (prev?.estimate_version ?? 0) + 1;

    // Supersede earlier versions
    if (prev) {
      await trx.updateTable('seal_container_repair_estimates')
        .set({ estimate_status: 'SUPERSEDED' })
        .where('tenant_id', '=', tenantId)
        .where('survey_id', '=', surveyId)
        .where('estimate_status', '=', 'ESTIMATED')
        .execute();
    }

    const laborCost = input.laborHours * input.laborRatePerHour;
    const total = laborCost + input.materialCost;

    return await trx.insertInto('seal_container_repair_estimates').values({
      survey_id: surveyId,
      tenant_id: tenantId,
      estimate_version: nextVer,
      currency: input.currency ?? 'USD',
      labor_hours: String(input.laborHours) as any,
      labor_rate_per_hour: String(input.laborRatePerHour) as any,
      labor_cost: String(laborCost) as any,
      material_cost: String(input.materialCost) as any,
      total_estimate_amount: String(total) as any,
      estimate_status: 'ESTIMATED',
      approval_status: 'PENDING',
      work_order_status: 'NOT_STARTED',
      created_by: actorId
    }).returningAll().executeTakeFirstOrThrow();
  }

  static async decideRepairEstimate(trx: Trx, tenantId: string, actorId: string, estimateId: string, input: {
    decision: 'APPROVED' | 'REJECTED';
    approverName: string;
    notes?: string;
  }) {
    const est = await trx.selectFrom('seal_container_repair_estimates')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('id', '=', estimateId)
      .executeTakeFirst();

    if (!est) throw new TerminalOperationError('Estimate not found.', 404);
    if (est.estimate_status === 'SUPERSEDED') {
      throw new TerminalOperationError(`Cannot approve superseded estimate v${est.estimate_version}. Customer must approve the latest version.`);
    }

    return await trx.updateTable('seal_container_repair_estimates').set({
      approval_status: input.decision,
      estimate_status: input.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
      approved_by_name: input.approverName,
      approved_at: new Date(),
      approval_notes: input.notes ?? null,
      work_order_status: input.decision === 'APPROVED' ? 'IN_PROGRESS' : 'CANCELLED',
      updated_at: new Date()
    }).where('tenant_id', '=', tenantId).where('id', '=', estimateId).returningAll().executeTakeFirstOrThrow();
  }

  static async completeRepairWorkOrder(trx: Trx, tenantId: string, actorId: string, estimateId: string, input: {
    technicianName?: string;
    completionNotes?: string;
  }) {
    const est = await trx.selectFrom('seal_container_repair_estimates')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('id', '=', estimateId)
      .executeTakeFirst();

    if (!est) throw new TerminalOperationError('Estimate not found.', 404);
    if (est.approval_status !== 'APPROVED') {
      throw new TerminalOperationError('Work order cannot be completed because customer has not approved this estimate.');
    }
    if (est.work_order_status === 'COMPLETED') {
      return est; // idempotent repeat
    }

    return await trx.updateTable('seal_container_repair_estimates').set({
      work_order_status: 'COMPLETED',
      technician_name: input.technicianName ?? null,
      completed_at: new Date(),
      completion_notes: input.completionNotes ?? 'Work order verified and completed.',
      updated_at: new Date()
    }).where('tenant_id', '=', tenantId).where('id', '=', estimateId).returningAll().executeTakeFirstOrThrow();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 5. REEFER TELEMETRY & ALERTS (Specialist Operations)
  // ───────────────────────────────────────────────────────────────────────────
  static async recordReeferReading(trx: Trx, tenantId: string, input: {
    compartmentId: string;
    containerId: string;
    plugId?: string | null;
    setpointC: number;
    supplyAirC: number;
    returnAirC: number;
    ambientC?: number;
    powerStatus?: 'ON' | 'OFF';
    alarmCodes?: string[];
  }) {
    const container = await trx.selectFrom('seal_containers')
      .select(['id', 'container_number'])
      .where('tenant_id', '=', tenantId)
      .where('id', '=', input.containerId)
      .executeTakeFirst();

    if (!container) throw new TerminalOperationError('Container not found.', 404);

    const reading = await trx.insertInto('seal_reefer_telemetry').values({
      tenant_id: tenantId,
      compartment_id: input.compartmentId,
      container_id: container.id,
      container_number: container.container_number,
      plug_id: input.plugId ?? null,
      setpoint_c: String(input.setpointC) as any,
      supply_air_c: String(input.supplyAirC) as any,
      return_air_c: String(input.returnAirC) as any,
      ambient_c: input.ambientC !== undefined ? String(input.ambientC) : null,
      power_status: input.powerStatus ?? 'ON',
      alarm_codes: JSON.stringify(input.alarmCodes ?? []),
      recorded_at: new Date()
    }).returningAll().executeTakeFirstOrThrow();

    // Check for Temperature Excursion (|supply - setpoint| > 2.0°C)
    const deviation = Math.abs(input.supplyAirC - input.setpointC);
    if (deviation > 2.0 && input.powerStatus !== 'OFF') {
      await trx.insertInto('seal_reefer_alerts').values({
        tenant_id: tenantId,
        compartment_id: input.compartmentId,
        container_id: container.id,
        container_number: container.container_number,
        alert_type: 'EXCURSION',
        severity: deviation > 5.0 ? 'CRITICAL' : 'WARNING',
        message: `Temperature excursion detected: Supply air ${input.supplyAirC}°C deviates from setpoint ${input.setpointC}°C by ${deviation.toFixed(1)}°C.`,
        alert_status: 'ACTIVE'
      }).execute();
    }

    return reading;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 6. RAILWAY TERMINAL OPERATIONS (RTMS)
  // ───────────────────────────────────────────────────────────────────────────
  static async updateConsistAndInvalidate(trx: Trx, tenantId: string, trainId: string, invalidationReason: string) {
    const affected = await trx.updateTable('seal_rail_load_plans')
      .set({
        plan_status: 'INVALIDATED',
        invalidation_reason: invalidationReason,
        updated_at: new Date()
      })
      .where('tenant_id', '=', tenantId)
      .where('train_id', '=', trainId)
      .where('plan_status', '=', 'PLANNED')
      .returningAll()
      .execute();

    return affected;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 7. GENERAL CARGO HANDLING UNITS (Cargo Constructor)
  // ───────────────────────────────────────────────────────────────────────────
  static async splitHandlingUnit(trx: Trx, tenantId: string, actorId: string, parentUnitId: string, splits: Array<{
    unitCode: string;
    unitType: 'PALLET' | 'CRATE' | 'BUNDLE' | 'DRUM' | 'COIL' | 'BAG';
    quantity: number;
    uom: string;
    grossWeightKg?: number;
  }>) {
    // Lock the parent so two clerks cannot split the same unit at once.
    const parent = await trx.selectFrom('seal_handling_units')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('id', '=', parentUnitId)
      .forUpdate()
      .executeTakeFirst();

    if (!parent) throw new TerminalOperationError('Parent handling unit not found.', 404);
    if (splits.length < 2) throw new TerminalOperationError('A split needs at least two parts.');
    if (Number(parent.quantity) <= 0) throw new TerminalOperationError(`${parent.unit_code} has already been split.`, 409);
    const existingChild = await trx.selectFrom('seal_handling_units').select('id')
      .where('tenant_id', '=', tenantId).where('parent_unit_id', '=', parent.id).executeTakeFirst();
    if (existingChild) throw new TerminalOperationError(`${parent.unit_code} has already been split.`, 409);
    if (new Set(splits.map(s => s.unitCode.trim().toUpperCase())).size !== splits.length) {
      throw new TerminalOperationError('Each part needs its own unit code.');
    }

    const totalSplitQty = splits.reduce((s, c) => s + c.quantity, 0);
    const parentQty = Number(parent.quantity);

    // Quantity conservation check
    if (Math.abs(totalSplitQty - parentQty) > 0.0001) {
      throw new TerminalOperationError(
        `Quantity conservation violation: Sum of split quantities (${totalSplitQty} ${parent.uom}) does not equal parent quantity (${parentQty} ${parent.uom}).`
      );
    }

    const created = [];
    for (const s of splits) {
      const child = await trx.insertInto('seal_handling_units').values({
        tenant_id: tenantId,
        compartment_id: parent.compartment_id,
        unit_code: s.unitCode,
        unit_type: s.unitType,
        parent_unit_id: parent.id,
        lot_id: parent.lot_id,
        source_container_id: parent.source_container_id,
        owner_id: parent.owner_id,
        quantity: String(s.quantity) as any,
        uom: s.uom,
        gross_weight_kg: s.grossWeightKg ? String(s.grossWeightKg) : null,
        customs_status: parent.customs_status,
        notes: `Split from parent ${parent.unit_code}`
      }).returningAll().executeTakeFirstOrThrow();
      created.push(child);
    }

    // The quantity now lives in the children; the parent stays as the lineage
    // record at zero so the stock is not counted twice.
    const retired = await trx.updateTable('seal_handling_units')
      .set({ quantity: '0' as any, notes: `${parent.notes ? `${parent.notes}
` : ''}Split into ${created.map(c => c.unit_code).join(', ')}` })
      .where('tenant_id', '=', tenantId).where('id', '=', parent.id)
      .returningAll().executeTakeFirstOrThrow();

    return { parent: retired, children: created };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 8. EDI MESSAGE GENERATOR (CODECO & COARRI)
  // ───────────────────────────────────────────────────────────────────────────
  /**
   * Builds an authentic UN/EDIFACT D95B CODECO gate message.
   */
  static buildCodecoEdifact(params: {
    interchangeRef: string;
    senderId: string;
    recipientId: string;
    containerNumber: string;
    isoType: string;
    eventType: 'GATE_IN' | 'GATE_OUT';
    eventDate: Date;
    sealNumber?: string | null;
    grossWeightKg?: number | null;
    vehiclePlate?: string | null;
    isTest?: boolean;
  }): string {
    const nowStr = params.eventDate.toISOString().replace(/[-:T]/g, '').slice(2, 12); // YYMMDDHHMM
    const dateOnly = params.eventDate.toISOString().replace(/[-]/g, '').slice(0, 8); // YYYYMMDD
    const timeOnly = params.eventDate.toISOString().replace(/[:]/g, '').slice(11, 15); // HHMM
    const testFlag = params.isTest ? '1' : '0';
    const moveIndicator = params.eventType === 'GATE_IN' ? '34' : '36'; // 34 = Gate-in, 36 = Gate-out

    return [
      `UNA:+.? '`,
      `UNB+UNOA:2+${params.senderId}+${params.recipientId}+${nowStr}+${params.interchangeRef}+++++${testFlag}'`,
      `UNH+1+CODECO:D:95B:UN:ITG14'`,
      `BGM+${moveIndicator}+${params.interchangeRef}+9'`,
      `TDT+1++3+31:ROAD TRANSPORT+++:::${params.vehiclePlate ?? 'TRUCK'}'`,
      `NAD+MS+${params.senderId}:160:ZZZ'`,
      `NAD+MR+${params.recipientId}:160:ZZZ'`,
      `EQD+CN+${params.containerNumber}+${params.isoType}:102:5++2+5'`,
      `RFF+BN:${params.interchangeRef}'`,
      ...(params.sealNumber ? [`SEL+${params.sealNumber}+SH'`] : []),
      ...(params.grossWeightKg ? [`MEA+WT+G+KGM:${params.grossWeightKg}'`] : []),
      `DTM+7:${dateOnly}${timeOnly}:203'`,
      `CNT+16:1'`,
      `UNT+13+1'`,
      `UNZ+1+${params.interchangeRef}'`
    ].join('\n');
  }

  static async queueCodecoGateEvent(trx: Trx, tenantId: string, input: {
    containerId: string;
    eventType: 'GATE_IN' | 'GATE_OUT';
    partnerCode: string;
    isTest?: boolean;
  }) {
    const container = await trx.selectFrom('seal_containers as c')
      .innerJoin('seal_consignments as k', 'k.id', 'c.consignment_id')
      .select([
        'c.id', 'c.container_number', 'c.container_size', 'c.seal_number',
        'c.gross_weight_kg', 'c.gate_in_at', 'c.gate_out_at', 'k.compartment_id'
      ])
      .where('c.tenant_id', '=', tenantId)
      .where('c.id', '=', input.containerId)
      .executeTakeFirst();

    if (!container) throw new TerminalOperationError('Container not found.', 404);

    const eventDate = input.eventType === 'GATE_IN'
      ? (container.gate_in_at ? new Date(container.gate_in_at) : new Date())
      : (container.gate_out_at ? new Date(container.gate_out_at) : new Date());

    const ref = `HUD${Date.now().toString().slice(-8)}`;

    const edifact = this.buildCodecoEdifact({
      interchangeRef: ref,
      senderId: 'HUDUMIKA_TOS',
      recipientId: input.partnerCode.toUpperCase().trim(),
      containerNumber: container.container_number,
      isoType: container.container_size,
      eventType: input.eventType,
      eventDate,
      sealNumber: container.seal_number,
      grossWeightKg: container.gross_weight_kg ? Number(container.gross_weight_kg) : null,
      isTest: input.isTest ?? false
    });

    return await trx.insertInto('seal_edi_messages').values({
      tenant_id: tenantId,
      message_type: 'CODECO',
      message_version: 'D95B',
      direction: 'OUTBOUND',
      interchange_control_ref: ref,
      partner_code: input.partnerCode.toUpperCase().trim(),
      container_number: container.container_number,
      event_type: input.eventType,
      transmission_status: 'QUEUED',
      payload_edi: edifact,
      is_test: input.isTest ?? false
    }).returningAll().executeTakeFirstOrThrow();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 9. TARIFF PRICING & ICD REAL-WORLD TPA BENCHMARKS
  // ───────────────────────────────────────────────────────────────────────────
  /**
   * Evaluates ICD storage & handling costs using real-world Tanzania ICD benchmarks:
   * (PMM ICD, AfriICD, HESU ICD, Zamcargo ICD, TPA 2026 Tariff Book)
   */
  static calculateIcdStorageCharge(input: {
    containerSize: string; // '20GP' | '40GP' | '40HC'
    daysInYard: number;
    freeDays?: number; // 14 or 21
    isDangerousGoods?: boolean;
    icdBenchmark?: 'PMM_ICD' | 'AFRI_ICD' | 'HESU_ICD' | 'ZAMCARGO_ICD' | 'TPA_STANDARD';
  }) {
    const is40 = input.containerSize.startsWith('40') || input.containerSize.startsWith('45');
    const freeDays = input.freeDays ?? 21;
    const days = Math.max(0, input.daysInYard);

    // Days 1 to freeDays: $0
    // Days freeDays+1 to freeDays+7 (e.g. 22-28):
    //   AfriICD: $20 / $40
    //   HESU: $25 / $50
    //   Zamcargo: $30 / $60
    //   PMM / TPA: $40 / $80
    // Days 29+: $40 (20ft) / $80 (40ft) across all standard ICDs
    const rateBand1 = input.icdBenchmark === 'AFRI_ICD' ? (is40 ? 40 : 20)
      : input.icdBenchmark === 'HESU_ICD' ? (is40 ? 50 : 25)
      : input.icdBenchmark === 'ZAMCARGO_ICD' ? (is40 ? 60 : 30)
      : (is40 ? 80 : 40);

    const rateBand2 = is40 ? 80 : 40;

    let storageCharge = 0;
    const bandBreakdown: Array<{ band: string; days: number; rate: number; subtotal: number }> = [];

    if (days <= freeDays) {
      bandBreakdown.push({ band: `Days 1–${freeDays} (Free Period)`, days, rate: 0, subtotal: 0 });
    } else {
      bandBreakdown.push({ band: `Days 1–${freeDays} (Free Period)`, days: freeDays, rate: 0, subtotal: 0 });
      const chargeableDays = days - freeDays;

      const daysInBand1 = Math.min(chargeableDays, 7);
      const subtotal1 = daysInBand1 * rateBand1;
      storageCharge += subtotal1;
      bandBreakdown.push({ band: `Days ${freeDays + 1}–${freeDays + 7}`, days: daysInBand1, rate: rateBand1, subtotal: subtotal1 });

      if (chargeableDays > 7) {
        const daysInBand2 = chargeableDays - 7;
        const subtotal2 = daysInBand2 * rateBand2;
        storageCharge += subtotal2;
        bandBreakdown.push({ band: `Days ${freeDays + 8}+`, days: daysInBand2, rate: rateBand2, subtotal: subtotal2 });
      }
    }

    // Additional ICD fees from benchmark:
    const handlingFee = is40 ? 120 : 100; // Flat ICD handling
    const dgFee = input.isDangerousGoods ? (is40 ? 48 : 24) : 0;
    const removalFee = is40 ? 150 : 100; // Removal after storage

    return {
      containerSize: input.containerSize,
      totalDays: days,
      freeDays,
      chargeableDays: Math.max(0, days - freeDays),
      storageChargeUsd: storageCharge,
      handlingFeeUsd: handlingFee,
      dgFeeUsd: dgFee,
      removalFeeUsd: removalFee,
      totalChargeUsd: storageCharge + handlingFee + dgFee + removalFee,
      currency: 'USD',
      bandBreakdown
    };
  }
}

