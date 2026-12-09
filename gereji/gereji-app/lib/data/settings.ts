import "server-only"
import { cache } from "react"
import { hudumika } from "@/lib/hudumika/client"

/** Gereji workspace settings (Hudumika /v1/gereji/settings, migration 945). */
export type GerejiSettings = {
  modules: { marketplace: boolean; insurance: boolean; finance: boolean; anga: boolean }
  prefs: {
    invoicePrefix: string; quotePrefix: string; jobCardPrefix: string; invoiceDueDays: number
    invoiceFooter: string; quoteFooter: string; mileageUnit: "km" | "mi" | "miles"; defaultFuelType: string
    timezone: string; dateFormat: string; locale: "en" | "sw" | "fr"
    notifyNewJob: boolean; notifyJobComplete: boolean; notifyInvoicePaid: boolean; notifyLowStock: boolean
    showTaxOnInvoice: boolean; requireMileageOnCheckin: boolean; allowWalkinBooking: boolean; autoGenerateJobNumber: boolean
    storeShipping: "free" | "flat" | "pickup"; storeShippingRate: number; storeReturnPolicy: string; storeTerms: string
  }
  branding: { theme?: "classic" | "atmosphere"; headingFont?: "geist" | "mattone" | "glf-cikutra" | "peace-sans"; accent: string; cardRadius: number; density: "comfortable" | "compact" }
  /** The workspace's default sales tax (the rate estimates and invoices use); null if none is set. */
  sales_tax?: { code: string; rate: number } | null
}

export const getSettings = cache(() => hudumika.get<GerejiSettings>("/v1/gereji/settings"))

export const updateSettings = (patch: Partial<{ modules: Partial<GerejiSettings["modules"]>; prefs: Partial<GerejiSettings["prefs"]>; branding: Partial<GerejiSettings["branding"]> }>) =>
  hudumika.patch<GerejiSettings>("/v1/gereji/settings", patch)

/** The settings page still speaks the standalone app's flat "meta" shape. */
export function toMeta(s: GerejiSettings) {
  return {
    ...s.prefs,
    enableMarketplace: s.modules.marketplace, enableInsurance: s.modules.insurance,
    enableFinance: s.modules.finance, enableAnga: s.modules.anga,
    defaultRole: "mechanic", faviconUrl: "",
  }
}
