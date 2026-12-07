import { sql } from 'kysely';
import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { GLService } from './gl.service.js';

const COGS_ACCOUNT = '5010';
const INVENTORY_ASSET_ACCOUNT = '1300';
// HUD-0054: a receipt physically arrives before the supplier's bill does —
// not yet a real Accounts Payable line, but a real clearing liability until
// bill-matching flips it (migration 486; procurement→Inventory wiring itself
// is still a separate, undecided gap — see this file's own note below).
const GRNI_ACCOUNT = '2050';
// One account for both directions of a physical count correction — a
// negative delta (stock missing) debits it, a positive one (stock found)
// credits it, the same convention 5202 Foreign Exchange Gain/(Loss) already
// uses for a single net line covering either sign (migration 486).
const SHRINKAGE_ACCOUNT = '5011';

// Inventory Control's stock ledger — mirrors SealService.recordMovement's
// discipline (ledger insert + projection update, always in the same
// transaction) but deliberately without a hash chain, which is specific to
// SEAL's customs regulatory audit requirement. This is the *only* function
// allowed to write to inventory_stock_levels; the projection must never be
// mutated any other way.
//
// GL wiring (HUD-0054): every movement type that changes value now posts —
// 'issue' (pre-existing, COGS/1300), 'receipt' (1300/GRNI), and 'adjust'/
// 'count_correction' (1300/Shrinkage, direction by qty_delta's sign).
// 'transfer' never posts — it moves location, not value.
// Purchase Orders: wired via migration 517 (item_id on purchase_order_lines)
// + POST /v1/purchase-orders/:id/receive, which calls recordMovement for
// each line that has an item_id. Non-inventory lines (services, freight)
// are tracked for quantity only — no movement is posted for them.

export class UnknownUom extends Error {
  constructor(public uomCode: string) {
    super(`This item has no registered unit of measure "${uomCode}" — add a conversion factor for it first, or enter the quantity in its base unit.`);
    this.name = 'UnknownUom';
  }
}

export class InvalidMovement extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMovement';
  }
}

export interface RecordMovementInput {
  actorId: string | null;
  actorType?: 'user' | 'system' | 'api_client';
  movementType: 'receipt' | 'issue' | 'return' | 'supplier_return' | 'transfer' | 'adjust' | 'count_correction';
  itemId: string;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  enteredQty: number;
  enteredUom: string;
  batchNo?: string | null;
  expiryDate?: string | null;
  reasonCode?: string | null;
  reference?: string | null;
  /** Base-unit cost for a receipt or an unbilled supplier return. */
  unitCost?: number | null;
  /** Optional Finance reporting dimension inherited from the source document. */
  businessLineId?: string | null;
  /** Internal production routing; never accepted by the public stock movement endpoint. */
  productionId?: string;
  workId?: string;
}

export class InventoryService {
  /**
   * The batch to take `qty` of an item from at a location: earliest expiry first, never an
   * expired batch, never one on hold. Returns '' for an item that isn't batch-tracked (and null
   * when nothing eligible has enough), so callers can pass it straight to recordMovement.
   */
  static async pickIssueBatch(trx: Transaction<Database>, tenantId: string, itemId: string, locationId: string, qty: number): Promise<string | null> {
    const item = await trx.selectFrom('inventory_items').select(['is_batch_tracked']).where('tenant_id', '=', tenantId).where('id', '=', itemId).executeTakeFirst();
    if (!item?.is_batch_tracked) return '';
    const today = new Date().toISOString().slice(0, 10);
    const row = await trx.selectFrom('inventory_stock_levels as s').select(['s.batch_no'])
      .where('s.tenant_id', '=', tenantId).where('s.item_id', '=', itemId).where('s.location_id', '=', locationId)
      .where('s.qty_on_hand', '>=', String(qty))
      .where(eb => eb.or([eb('s.expiry_date', 'is', null), eb('s.expiry_date', '>=', today)]))
      .where(eb => eb.not(eb.exists(eb.selectFrom('inventory_batch_holds as h').select('h.id')
        .whereRef('h.item_id', '=', 's.item_id').whereRef('h.batch_no', '=', 's.batch_no').where('h.tenant_id', '=', tenantId).where('h.status', '=', 'active'))))
      .orderBy('s.expiry_date', 'asc').orderBy('s.batch_no', 'asc').executeTakeFirst();
    return row ? row.batch_no : null;
  }

  /** Resolves an entered quantity/UOM to the item's canonical base_uom,
   *  looking up the conversion factor from inventory_item_uoms unless the
   *  entered UOM already IS the base unit (factor 1, no lookup needed). */
  static async toBaseQty(trx: Transaction<Database>, tenantId: string, itemId: string, baseUom: string, enteredQty: number, enteredUom: string): Promise<number> {
    if (enteredUom === baseUom) return enteredQty;
    const conv = await trx.selectFrom('inventory_item_uoms').select('conversion_factor')
      .where('tenant_id', '=', tenantId).where('item_id', '=', itemId).where('uom_code', '=', enteredUom).executeTakeFirst();
    if (!conv) throw new UnknownUom(enteredUom);
    return enteredQty * Number(conv.conversion_factor);
  }

  static async recordMovement(trx: Transaction<Database>, tenantId: string, input: RecordMovementInput) {
    const item = await trx.selectFrom('inventory_items').select(['id', 'base_uom', 'is_batch_tracked', 'avg_cost'])
      .where('tenant_id', '=', tenantId).where('id', '=', input.itemId).forUpdate().executeTakeFirst();
    if (!item) throw new InvalidMovement(`Item not found: ${input.itemId}`);

    const batchNo = (input.batchNo?.trim() || '');
    if (item.is_batch_tracked && !batchNo) {
      throw new InvalidMovement('This item is batch/lot-tracked — a batch number is required.');
    }

    // A batch on hold (a recall, a quality hold) can't be issued from anywhere: not sold, not fitted,
    // not dispensed. It can still be moved (to quarantine, between branches) or sent back to the
    // supplier (migration 964). For an item that isn't batch-tracked, a hold on '' covers all of it.
    if (input.movementType === 'issue') {
      const hold = await trx.selectFrom('inventory_batch_holds').select(['reason'])
        .where('tenant_id', '=', tenantId).where('item_id', '=', input.itemId).where('batch_no', '=', batchNo).where('status', '=', 'active').executeTakeFirst();
      if (hold) throw new InvalidMovement(`${batchNo ? `Batch ${batchNo}` : 'This item'} is on hold and can't be issued: ${hold.reason}`);
    }

    const baseQty = await InventoryService.toBaseQty(trx, tenantId, input.itemId, item.base_uom, input.enteredQty, input.enteredUom);

    let qtyDelta: number;
    let fromLocationId: string | null = null;
    let toLocationId: string | null = null;

    switch (input.movementType) {
      case 'receipt':
        if (!input.toLocationId) throw new InvalidMovement('A receipt requires a destination location.');
        qtyDelta = baseQty;
        toLocationId = input.toLocationId;
        break;
      case 'issue':
      case 'supplier_return':
        if (!input.fromLocationId) throw new InvalidMovement('An issue requires a source location.');
        qtyDelta = -baseQty;
        fromLocationId = input.fromLocationId;
        break;
      case 'return':
        if (!input.toLocationId) throw new InvalidMovement('A sales return requires a destination location.');
        qtyDelta = baseQty;
        toLocationId = input.toLocationId;
        break;
      case 'transfer':
        if (!input.fromLocationId || !input.toLocationId) throw new InvalidMovement('A transfer requires both a source and destination location.');
        if (input.fromLocationId === input.toLocationId) throw new InvalidMovement('A transfer must move stock to a different location.');
        qtyDelta = baseQty;
        fromLocationId = input.fromLocationId;
        toLocationId = input.toLocationId;
        break;
      case 'adjust':
      case 'count_correction':
        if (!input.toLocationId) throw new InvalidMovement('An adjustment requires the location being corrected.');
        qtyDelta = baseQty; // signed — caller passes a positive or negative enteredQty directly
        toLocationId = input.toLocationId;
        break;
      default:
        throw new InvalidMovement(`Unknown movement type: ${input.movementType}`);
    }

    // Receipts add their actual value to the weighted average. Supplier returns
    // remove original receipt value, while issues and corrections use the current average.
    let unitCost: number | null = null;
    let totalCost: number | null = null;
    let newAvgCost: number | null = null;
    if (input.movementType === 'supplier_return' || (input.movementType === 'receipt' && input.unitCost != null && input.unitCost >= 0)) {
      if (input.unitCost == null || input.unitCost < 0) throw new InvalidMovement('A supplier return requires its original stock cost.');
      unitCost = input.unitCost;
      const onHandRow = await trx.selectFrom('inventory_stock_levels')
        .select(({ fn }) => fn.coalesce(fn.sum<string>('qty_on_hand'), sql.lit('0')).as('total'))
        .where('tenant_id', '=', tenantId).where('item_id', '=', input.itemId).executeTakeFirst();
      const currentQty = Number(onHandRow?.total ?? 0);
      const currentAvg = Number(item.avg_cost);
      totalCost = Math.round(baseQty * unitCost * 100) / 100;
      const newTotalQty = currentQty + qtyDelta;
      if (input.movementType === 'supplier_return') {
        const remainingValue = currentQty * currentAvg - totalCost;
        if (remainingValue < -0.01 || (newTotalQty <= 0 && Math.abs(remainingValue) > 0.01)) {
          throw new InvalidMovement('The original return value cannot be reconciled with the remaining inventory value.');
        }
        newAvgCost = newTotalQty > 0 ? Math.max(0, remainingValue) / newTotalQty : 0;
      } else {
        newAvgCost = newTotalQty > 0 ? (currentQty * currentAvg + baseQty * unitCost) / newTotalQty : unitCost;
      }
      newAvgCost = Math.round(newAvgCost * 10000) / 10000;
    } else if (input.movementType === 'issue' || input.movementType === 'return') {
      totalCost = Math.round(baseQty * Number(item.avg_cost) * 100) / 100;
    } else if (input.movementType === 'adjust' || input.movementType === 'count_correction') {
      // Magnitude only — qty_delta (already stored on the movement row) is
      // what carries the sign/direction for the GL branch below.
      totalCost = Math.round(Math.abs(qtyDelta) * Number(item.avg_cost) * 100) / 100;
    }

    const movement = await trx.insertInto('inventory_movements').values({
      tenant_id: tenantId,
      unit_cost: unitCost,
      total_cost: totalCost,
      actor_id: input.actorId,
      actor_type: input.actorType ?? 'user',
      movement_type: input.movementType,
      item_id: input.itemId,
      from_location_id: fromLocationId,
      to_location_id: toLocationId,
      qty_delta: String(qtyDelta),
      entered_qty: String(input.enteredQty),
      entered_uom: input.enteredUom,
      batch_no: batchNo,
      expiry_date: input.expiryDate ? new Date(input.expiryDate) : null,
      reason_code: input.reasonCode ?? null,
      reference: input.reference ?? null,
    }).returningAll().executeTakeFirstOrThrow();

    async function applyDelta(locationId: string, delta: number) {
      const location = await trx.selectFrom('inventory_locations').select('id').where('tenant_id', '=', tenantId).where('id', '=', locationId).executeTakeFirst();
      if (!location) throw new InvalidMovement('Location not found in this workspace.');
      const current = await trx.selectFrom('inventory_stock_levels').select('qty_on_hand')
        .where('tenant_id', '=', tenantId).where('item_id', '=', input.itemId).where('location_id', '=', locationId).where('batch_no', '=', batchNo).forUpdate().executeTakeFirst();
      const reserved = await trx.selectFrom('finance_stock_allocations').select(eb => eb.fn.sum<number>(sql<number>`quantity - dispatched_quantity`).as('qty'))
        .where('tenant_id', '=', tenantId).where('item_id', '=', input.itemId).where('location_id', '=', locationId).where('batch', '=', batchNo).where('released', '=', false).executeTakeFirst();
      if (delta < 0 && Number(current?.qty_on_hand ?? 0) + delta - Number(reserved?.qty ?? 0) < -0.000001) throw new InvalidMovement('Insufficient unreserved stock for this movement.');
      await trx.insertInto('inventory_stock_levels').values({
        tenant_id: tenantId, item_id: input.itemId, location_id: locationId, batch_no: batchNo,
        expiry_date: input.expiryDate ? new Date(input.expiryDate) : null,
        qty_on_hand: String(delta),
      }).onConflict(oc => oc.columns(['item_id', 'location_id', 'batch_no']).doUpdateSet({
        qty_on_hand: sql`inventory_stock_levels.qty_on_hand + ${delta}`,
        expiry_date: sql`COALESCE(excluded.expiry_date, inventory_stock_levels.expiry_date)`,
        updated_at: new Date(),
      })).execute();
    }

    if (input.movementType === 'transfer') {
      await applyDelta(fromLocationId!, -baseQty);
      await applyDelta(toLocationId!, baseQty);
    } else if (toLocationId) {
      await applyDelta(toLocationId, qtyDelta);
    } else if (fromLocationId) {
      await applyDelta(fromLocationId, qtyDelta);
    }

    if (newAvgCost != null) {
      await trx.updateTable('inventory_items').set({ avg_cost: newAvgCost, updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', input.itemId).execute();
    }

    // GL posting — one line shape per movement type, all sharing the same
    // idempotency non-issue as cost-posting.service.ts's demurrage posting:
    // each movement posts exactly once, at creation, never re-run.
    // inventory_movements.id is a BIGSERIAL, not a UUID — journal_entries.
    // source_id is UUID-typed, so the movement's own id can't be passed
    // there directly (confirmed live: posting failed with "invalid input
    // syntax for type uuid"). No idempotency check currently needs to look
    // this posting back up by source_id (unlike demurrage/payroll), so it's
    // left unset rather than forcing a mismatched type in.
    if (totalCost != null && totalCost > 0) {
      const entryDate = new Date().toISOString().slice(0, 10);
      const common = { entryDate, reference: String(movement.id), sourceModule: 'EXPENSE' as const, createdBy: input.actorId ?? undefined };
      const dimensions = { ...(input.businessLineId ? { business_line_id: input.businessLineId } : {}), ...(input.productionId ? { production_id: input.productionId } : {}), ...(input.workId ? { work_id: input.workId } : {}) };

      if (input.movementType === 'issue') {
        // COGS at the average cost as it stood the moment stock left.
        await GLService.post(tenantId, {
          ...common,
          description: `COGS: issue of ${baseQty} ${item.base_uom}`,
          lines: [
            { accountCode: input.productionId ? '1310' : COGS_ACCOUNT, debit: totalCost, credit: 0, description: input.productionId ? 'Production material consumed' : 'Cost of goods sold', dimensions },
            { accountCode: INVENTORY_ASSET_ACCOUNT, debit: 0, credit: totalCost, description: 'Inventory reduced', dimensions },
          ],
        }, trx);
      } else if (input.movementType === 'supplier_return') {
        await GLService.post(tenantId, {
          ...common,
          description: `Supplier return: ${baseQty} ${item.base_uom}`,
          lines: [
            { accountCode: GRNI_ACCOUNT, debit: totalCost, credit: 0, description: 'Unbilled receipt reversed', dimensions },
            { accountCode: INVENTORY_ASSET_ACCOUNT, debit: 0, credit: totalCost, description: 'Inventory returned to supplier', dimensions },
          ],
        }, trx);
      } else if (input.movementType === 'return') {
        // A customer return restores the original asset and reverses COGS. It
        // is not a supplier receipt, so GRNI must never be touched here.
        await GLService.post(tenantId, {
          ...common,
          description: `Sales return: ${baseQty} ${item.base_uom}`,
          lines: [
            { accountCode: INVENTORY_ASSET_ACCOUNT, debit: totalCost, credit: 0, description: 'Inventory returned', dimensions },
            { accountCode: COGS_ACCOUNT, debit: 0, credit: totalCost, description: 'Cost of goods sold reversed', dimensions },
          ],
        }, trx);
      } else if (input.movementType === 'receipt') {
        // Not yet an Accounts Payable line — the supplier's bill hasn't
        // necessarily arrived yet (procurement→Inventory wiring is a
        // separate, still-open gap; see this file's own header note) — so
        // the credit is the GRNI clearing liability, not 2000 directly.
        await GLService.post(tenantId, {
          ...common,
          description: `Goods received: ${baseQty} ${item.base_uom} @ ${unitCost}`,
          lines: [
            { accountCode: INVENTORY_ASSET_ACCOUNT, debit: totalCost, credit: 0, description: 'Inventory received', dimensions },
            { accountCode: input.productionId ? '1310' : GRNI_ACCOUNT, debit: 0, credit: totalCost, description: input.productionId ? 'Production completed' : 'Goods received, not yet invoiced', dimensions },
          ],
        }, trx);
      } else if (input.movementType === 'adjust' || input.movementType === 'count_correction') {
        // qtyDelta < 0: stock is physically missing — an expense, debited.
        // qtyDelta > 0: stock is physically found — a recovery, credited
        // against the same account (mirrors 5202's single net-line
        // convention for a gain/loss pair).
        const shrinkage = qtyDelta < 0;
        const verb = input.movementType === 'count_correction' ? 'count correction' : 'adjustment';
        await GLService.post(tenantId, {
          ...common,
          description: `Inventory ${verb}: ${shrinkage ? 'shortage' : 'overage'} of ${Math.abs(qtyDelta)} ${item.base_uom}`,
          lines: shrinkage
            ? [
                { accountCode: SHRINKAGE_ACCOUNT, debit: totalCost, credit: 0, description: 'Inventory shrinkage', dimensions },
                { accountCode: INVENTORY_ASSET_ACCOUNT, debit: 0, credit: totalCost, description: 'Inventory reduced', dimensions },
              ]
            : [
                { accountCode: INVENTORY_ASSET_ACCOUNT, debit: totalCost, credit: 0, description: 'Inventory increased', dimensions },
                { accountCode: SHRINKAGE_ACCOUNT, debit: 0, credit: totalCost, description: 'Inventory found (shrinkage recovery)', dimensions },
              ],
        }, trx);
      }
    }

    return movement;
  }
}
