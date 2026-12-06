import { describe, it, expect } from "vitest"
import { assertSupplierApproved, SupplierNotApprovedError } from "@/lib/anga/avl"

describe("assertSupplierApproved", () => {
  it("passes for an approved, non-expired supplier", () => {
    expect(() => assertSupplierApproved({ approvalStatus: "approved", approvalExpiry: null })).not.toThrow()
  })

  it("passes for an approved supplier whose expiry is in the future", () => {
    const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30)
    expect(() => assertSupplierApproved({ approvalStatus: "approved", approvalExpiry: future })).not.toThrow()
  })

  it("throws for a pending supplier", () => {
    expect(() => assertSupplierApproved({ approvalStatus: "pending", approvalExpiry: null })).toThrow(SupplierNotApprovedError)
  })

  it("throws for a rejected supplier", () => {
    expect(() => assertSupplierApproved({ approvalStatus: "rejected", approvalExpiry: null })).toThrow(SupplierNotApprovedError)
  })

  it("throws for an approved supplier whose expiry has passed", () => {
    const past = new Date(Date.now() - 1000 * 60 * 60 * 24)
    expect(() => assertSupplierApproved({ approvalStatus: "approved", approvalExpiry: past })).toThrow(SupplierNotApprovedError)
  })

  it("throws for a supplier explicitly marked expired", () => {
    expect(() => assertSupplierApproved({ approvalStatus: "expired", approvalExpiry: null })).toThrow(SupplierNotApprovedError)
  })
})
