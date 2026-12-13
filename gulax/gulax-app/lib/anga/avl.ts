/**
 * Approved Vendor List gate — see docs/prd/ANGA-PartsOS-PRD.md M4.4.
 * Pure, no I/O. Not yet called from a route (purchase orders are Phase 1/M6);
 * written and tested now per the implementation plan's Sprint-0.4 DoD.
 * Override-by-Quality-role is deferred — see docs/adr/0001-anga-tenancy-and-money.md
 * decision 4.
 */
export class SupplierNotApprovedError extends Error {
  constructor(reason: string) {
    super(`Supplier is not on the Approved Vendor List: ${reason}`)
    this.name = "SupplierNotApprovedError"
  }
}

export type SupplierApproval = {
  approvalStatus: string
  approvalExpiry: Date | null
}

export function assertSupplierApproved(supplier: SupplierApproval, now: Date = new Date()): void {
  if (supplier.approvalStatus !== "approved") {
    throw new SupplierNotApprovedError(`status is "${supplier.approvalStatus}"`)
  }
  if (supplier.approvalExpiry && supplier.approvalExpiry.getTime() < now.getTime()) {
    throw new SupplierNotApprovedError(`approval expired on ${supplier.approvalExpiry.toISOString()}`)
  }
}
