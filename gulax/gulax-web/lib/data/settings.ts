import "server-only"
import { cache } from "react"
import { hudumika } from "@/lib/hudumika/client"

/** Gulax workspace settings (Hudumika /v1/gulax/settings, migration 945). */
export type GulaxSettings = {
  /** yard and wash are read-only here: each is on while its paid add-on is (/api/yard-addon). */
  modules: { marketplace: boolean; insurance: boolean; finance: boolean; anga: boolean; yard: boolean; wash: boolean }
  prefs: {
    invoicePrefix: string; quotePrefix: string; jobCardPrefix: string; invoiceDueDays: number
    invoiceFooter: string; quoteFooter: string; mileageUnit: "km" | "mi" | "miles"; defaultFuelType: string
    timezone: string; dateFormat: string; locale: "en" | "sw" | "fr"
    notifyNewJob: boolean; notifyJobComplete: boolean; notifyInvoicePaid: boolean; notifyLowStock: boolean
    showTaxOnInvoice: boolean; requireMileageOnCheckin: boolean; allowWalkinBooking: boolean; autoGenerateJobNumber: boolean
    storeShipping: "free" | "flat" | "pickup"; storeShippingRate: number; storeReturnPolicy: string; storeTerms: string
    /** GMS ▸ Live CCTV wall: cameras per page ("auto" fits the screen) and whether the event-log strip shows. */
    cctvPerPage?: "auto" | "1" | "2" | "4" | "6" | "9"; cctvShowLogs?: boolean
  }
  branding: { theme?: "classic" | "atmosphere"; headingFont?: "geist" | "mattone" | "glf-cikutra" | "peace-sans"; accent: string; cardRadius: number; density: "comfortable" | "compact" }
  /** The workspace's default sales tax (the rate estimates and invoices use); null if none is set. */
  sales_tax?: { code: string; rate: number } | null
}

export const getSettings = cache(() => hudumika.get<GulaxSettings>("/v1/gulax/settings"))

export const updateSettings = (patch: Partial<{ modules: Partial<GulaxSettings["modules"]>; prefs: Partial<GulaxSettings["prefs"]>; branding: Partial<GulaxSettings["branding"]> }>) =>
  hudumika.patch<GulaxSettings>("/v1/gulax/settings", patch)

/** The settings page still speaks the standalone app's flat "meta" shape. */
export function toMeta(s: GulaxSettings) {
  return {
    ...s.prefs,
    cctvPerPage: s.prefs.cctvPerPage ?? "auto",
    cctvShowLogs: s.prefs.cctvShowLogs ?? true,
    enableMarketplace: s.modules.marketplace, enableInsurance: s.modules.insurance,
    enableFinance: s.modules.finance, enableAnga: s.modules.anga,
    defaultRole: "mechanic", faviconUrl: "",
  }
}
