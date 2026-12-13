import { errorResponse } from "@/lib/hudumika/client"
import { getSettings, updateSettings, toMeta, type GerejiSettings } from "@/lib/data/settings"

/** Defaults shown before Hudumika answers (and the type the settings page is written against). */
export const DEFAULT_META = {
  invoicePrefix: "INV", quotePrefix: "QT", jobCardPrefix: "JC", invoiceDueDays: 30,
  invoiceFooter: "Thank you for your business. Payment due within the agreed terms.",
  quoteFooter: "This quote is valid for 30 days from the date of issue.",
  mileageUnit: "km" as "km" | "mi" | "miles", defaultFuelType: "Petrol", timezone: "Africa/Dar_es_Salaam", dateFormat: "DD/MM/YYYY",
  locale: "en" as "en" | "sw" | "fr", defaultRole: "mechanic",
  notifyNewJob: true, notifyJobComplete: true, notifyInvoicePaid: true, notifyLowStock: true,
  showTaxOnInvoice: true, requireMileageOnCheckin: true, allowWalkinBooking: true, autoGenerateJobNumber: true,
  faviconUrl: "",
  enableMarketplace: true, enableInsurance: true, enableFinance: true, enableAnga: true,
  storeShipping: "free" as "free" | "flat" | "pickup", storeShippingRate: 0, storeReturnPolicy: "", storeTerms: "",
  cctvPerPage: "auto" as NonNullable<GerejiSettings["prefs"]["cctvPerPage"]>, cctvShowLogs: true,
}

export type CompanyMeta = typeof DEFAULT_META

export async function GET() {
  try {
    const s = await getSettings()
    return Response.json({ meta: toMeta(s), modules: s.modules, branding: s.branding })
  } catch (e) {
    return errorResponse(e)
  }
}

const bool = (v: unknown) => v === true || v === "true"

/** The settings page posts one section's form fields as strings; Hudumika validates and stores them. */
export async function POST(req: Request) {
  const { section, ...d } = await req.json() as Record<string, string>
  type Patch = Parameters<typeof updateSettings>[0]
  let patch: Patch
  switch (section) {
    case "finance":
      patch = { prefs: { quotePrefix: d.quotePrefix, jobCardPrefix: d.jobCardPrefix, invoiceDueDays: Number(d.invoiceDueDays), invoiceFooter: d.invoiceFooter, quoteFooter: d.quoteFooter, showTaxOnInvoice: bool(d.showTaxOnInvoice) } }
      break
    case "localization":
      patch = { prefs: { timezone: d.timezone, dateFormat: d.dateFormat, mileageUnit: d.mileageUnit as GerejiSettings["prefs"]["mileageUnit"], ...(d.locale ? { locale: d.locale as GerejiSettings["prefs"]["locale"] } : {}) } }
      break
    case "vehicles":
      patch = { prefs: { defaultFuelType: d.defaultFuelType, mileageUnit: d.mileageUnit as GerejiSettings["prefs"]["mileageUnit"], requireMileageOnCheckin: bool(d.requireMileageOnCheckin), allowWalkinBooking: bool(d.allowWalkinBooking), autoGenerateJobNumber: bool(d.autoGenerateJobNumber) } }
      break
    case "notifications":
      patch = { prefs: { notifyNewJob: bool(d.notifyNewJob), notifyJobComplete: bool(d.notifyJobComplete), notifyInvoicePaid: bool(d.notifyInvoicePaid), notifyLowStock: bool(d.notifyLowStock) } }
      break
    case "modules":
      patch = {
        modules: { marketplace: bool(d.enableMarketplace), insurance: bool(d.enableInsurance), finance: bool(d.enableFinance), anga: bool(d.enableAnga) },
        prefs: {
          ...(d.storeShipping ? { storeShipping: d.storeShipping as GerejiSettings["prefs"]["storeShipping"] } : {}),
          storeShippingRate: Number(d.storeShippingRate) || 0,
          ...(d.storeReturnPolicy !== undefined ? { storeReturnPolicy: d.storeReturnPolicy } : {}),
          ...(d.storeTerms !== undefined ? { storeTerms: d.storeTerms } : {}),
        },
      }
      break
    case "cctv":
      patch = {
        prefs: {
          ...(d.cctvPerPage ? { cctvPerPage: d.cctvPerPage as NonNullable<GerejiSettings["prefs"]["cctvPerPage"]> } : {}),
          ...(d.cctvShowLogs !== undefined ? { cctvShowLogs: bool(d.cctvShowLogs) } : {}),
        },
      }
      break
    case "branding":
      patch = {
        branding: {
          theme: d.theme as GerejiSettings["branding"]["theme"],
          ...(d.headingFont ? { headingFont: d.headingFont as GerejiSettings["branding"]["headingFont"] } : {}),
          accent: d.accent,
          cardRadius: Number(d.cardRadius),
          density: d.density as GerejiSettings["branding"]["density"],
        },
      }
      break
    case "team":
      return Response.json({ error: "Roles are assigned in Hudumika ▸ Workspace ▸ People, so access stays the same in every Hudumika app." }, { status: 409 })
    default:
      return Response.json({ error: "These details are managed in your Hudumika workspace settings." }, { status: 409 })
  }
  try {
    const saved = await updateSettings(patch)
    return Response.json({ ok: true, meta: toMeta(saved), branding: saved.branding })
  } catch (e) {
    return errorResponse(e)
  }
}
