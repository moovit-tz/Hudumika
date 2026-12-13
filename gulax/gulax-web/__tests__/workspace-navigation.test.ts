import { describe, expect, it } from "vitest"
import { visibleAreas, workspaceFor, workspaceHref } from "../lib/workspaces"

describe("Gulax navigation", () => {
  it("keeps enabled areas in the same order for the launcher and switcher", () => {
    expect(visibleAreas({}, "owner")).toEqual(["gms", "marketplace", "finance", "insurance", "admin"])
    expect(visibleAreas({ finance: false }, "customer")).toEqual(["gms", "marketplace", "insurance"])
    expect(visibleAreas({}, "mechanic")).not.toContain("finance")
  })

  it("keeps specialist routes and shared stock in their working context", () => {
    expect(workspaceFor("/dashboard/store/finance/market/lender")).toBe("finance")
    expect(workspaceFor("/dashboard/insurance/market/insurer")).toBe("insurance")
    expect(workspaceFor("/dashboard/industries")).toBe("admin")
    expect(workspaceFor("/dashboard/marketplace/123")).toBe("marketplace")
    expect(workspaceFor("/dashboard/hire/rates")).toBe("marketplace")
    expect(workspaceFor("/dashboard/hire/rates", { marketplace: false })).toBe("gms")
    expect(workspaceFor("/dashboard/transfers", {}, "mechanic")).toBe("gms")
  })

  it("opens service at the entry point for the signed-in role", () => {
    expect(workspaceHref("gms", "customer")).toBe("/dashboard/customer-portal")
    expect(workspaceHref("gms", "independent_fundi")).toBe("/dashboard/fundi")
    expect(workspaceHref("gms", "owner")).toBe("/dashboard/gms")
    expect(workspaceHref("finance", "lender")).toBe("/dashboard/store/finance/market/lender")
    expect(workspaceHref("insurance", "insurer")).toBe("/dashboard/insurance/market/insurer")
    expect(workspaceHref("marketplace", "customer")).toBe("/dashboard/marketplace")
  })
})
