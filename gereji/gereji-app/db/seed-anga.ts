import { db } from "@/lib/db"
import { companies, angaParts, angaPartAlternates, angaCustomers, angaAircraft, angaSuppliers, angaSupplierCertifications, angaRfqs, angaRfqItems, angaQuotes, angaQuoteItems, angaAogCases, angaAogMilestoneEvents, angaAogPauseEvents, users, angaLocations, angaStockUnits, angaGoodsReceipts, angaGoodsReceiptLines, angaCertificates, angaTraceChainLinks } from "@/db/schema"
import { and, eq, count } from "drizzle-orm"
import { normalizePN } from "@/lib/anga/pn-normalize"
import { generateNumber } from "@/lib/utils"
import { computeQuoteLine, computeQuoteTotals } from "@/lib/anga/quote-costing"

const MILESTONE_SEED_ORDER = [
  "REQUEST_RECEIVED", "PART_LOCATED", "QUOTE_ISSUED", "CUSTOMER_APPROVED", "PO_PLACED",
  "COLLECTED", "IN_FLIGHT", "LANDED", "CUSTOMS_CLEARED", "DELIVERED",
]

// Representative slice of PRD §2.4's 200-part reference set — enough to prove
// search/normalisation/supersession, not the full aircraft-parts catalogue.
const SAMPLE_PARTS = [
  { pn: "AN960-10",      description: "Flat washer, 10mm",                     manufacturer: "Generic",   ataChapter: "20", uom: "EA",  serialised: false, rotable: false },
  { pn: "AN960-1016",    description: "Flat washer, 10mm, thick",              manufacturer: "Generic",   ataChapter: "20", uom: "EA",  serialised: false, rotable: false },
  { pn: "MS21042-08",    description: "Self-locking nut, 8-32",                manufacturer: "Generic",   ataChapter: "20", uom: "EA",  serialised: false, rotable: false },
  { pn: "BACB30LN3K10",  description: "Bolt, hex head, close tolerance",       manufacturer: "Boeing",    ataChapter: "20", uom: "EA",  serialised: false, rotable: false },
  { pn: "5006272-1",     description: "Brake pad, main gear",                  manufacturer: "Honeywell", ataChapter: "32", uom: "SET", serialised: true,  rotable: false },
  { pn: "2586233-1",     description: "Hydraulic actuator, nose gear steering",manufacturer: "Parker",    ataChapter: "32", uom: "EA",  serialised: true,  rotable: true, certificateRequired: true },
  { pn: "622-9700-001",  description: "VHF Comm transceiver",                  manufacturer: "Collins",   ataChapter: "23", uom: "EA",  serialised: true,  rotable: true, certificateRequired: true },
  { pn: "965-0976-001",  description: "Fuel quantity indicator",               manufacturer: "Honeywell", ataChapter: "28", uom: "EA",  serialised: true,  rotable: true  },
  { pn: "3212930-0301",  description: "Starter-generator",                     manufacturer: "Safran",    ataChapter: "80", uom: "EA",  serialised: true,  rotable: true, certificateRequired: true },
  { pn: "ABS0AF2N",      description: "Rivet, universal head",                 manufacturer: "Generic",   ataChapter: "51", uom: "EA",  serialised: false, rotable: false },
  { pn: "MS20470AD4-6",  description: "Solid rivet, 1/8in",                    manufacturer: "Generic",   ataChapter: "51", uom: "EA",  serialised: false, rotable: false },
  { pn: "S1730-25",      description: "Tyre, main gear, ATR 42/72",            manufacturer: "Michelin",  ataChapter: "32", uom: "EA",  serialised: false, rotable: false, shelfLifeControlled: true },
  { pn: "1560768",       description: "O-ring seal kit, hydraulic",            manufacturer: "Parker",    ataChapter: "29", uom: "KIT", serialised: false, rotable: false, shelfLifeControlled: true },
  { pn: "23079-002",     description: "Emergency locator transmitter",         manufacturer: "Artex",     ataChapter: "25", uom: "EA",  serialised: true,  rotable: false },
  { pn: "OXY-GEN-01",    description: "Chemical oxygen generator",             manufacturer: "Generic",   ataChapter: "35", uom: "EA",  serialised: false, rotable: false, prohibited: true },
  { pn: "MS20001B",      description: "Wheel assembly, nose gear",             manufacturer: "Safran",    ataChapter: "32", uom: "EA",  serialised: true,  rotable: true  },
  { pn: "23100017-1",    description: "Weather radar antenna",                 manufacturer: "Collins",   ataChapter: "34", uom: "EA",  serialised: true,  rotable: true, exportControlled: true },
] as const

async function main() {
  console.log("Seeding ANGA catalogue…")

  const [company] = await db.select().from(companies).limit(1)
  if (!company) {
    console.error("No company found — run db/seed.ts first, or create a company via signup.")
    process.exit(1)
  }

  const inserted: Record<string, string> = {}
  for (const p of SAMPLE_PARTS) {
    const [row] = await db.insert(angaParts).values({
      companyId:    company.id,
      pn:           p.pn,
      pnNormalized: normalizePN(p.pn),
      description:  p.description,
      manufacturer: p.manufacturer,
      ataChapter:   p.ataChapter,
      uom:          p.uom,
      serialised:   p.serialised,
      rotable:      p.rotable,
      shelfLifeControlled: "shelfLifeControlled" in p ? p.shelfLifeControlled : false,
      prohibited:          "prohibited" in p ? p.prohibited : false,
      exportControlled:    "exportControlled" in p ? p.exportControlled : false,
      certificateRequired: "certificateRequired" in p ? p.certificateRequired : false,
    }).returning()
    inserted[p.pn] = row.id
  }

  // One supersession example: AN960-10 has a thicker two-way alternate.
  await db.insert(angaPartAlternates).values({
    companyId:       company.id,
    partId:          inserted["AN960-10"],
    alternatePartId: inserted["AN960-1016"],
    relation:        "alternate_two_way",
  })

  console.log(`✓ Seeded ${SAMPLE_PARTS.length} ANGA parts for "${company.name}"`)

  // ─── Parties (M4) ───────────────────────────────────────────────────────────

  const [precisionAir] = await db.insert(angaCustomers).values({
    companyId: company.id,
    name: "Precision Air",
    email: "ops@precisionair.example",
    phone: "+255 754 000 111",
    address: "Julius Nyerere International Airport, Dar es Salaam",
    currency: "USD",
    paymentTermsDays: 30,
    taxId: "TZ-VAT-100200300",
    escalationContactName: "Amina Juma",
    escalationContactPhone: "+255 754 000 112",
    escalationContactEmail: "aog@precisionair.example",
  }).returning()

  const [auricAir] = await db.insert(angaCustomers).values({
    companyId: company.id,
    name: "Auric Air",
    email: "maintenance@auricair.example",
    currency: "USD",
    paymentTermsDays: 14,
  }).returning()

  await db.insert(angaAircraft).values([
    { companyId: company.id, customerId: precisionAir.id, registration: "5H-PWF", aircraftType: "ATR 72-600", msn: "1234", base: "DAR" },
    { companyId: company.id, customerId: precisionAir.id, registration: "5H-PWG", aircraftType: "ATR 42-600", msn: "1235", base: "DAR" },
    { companyId: company.id, customerId: auricAir.id,     registration: "5H-AUC", aircraftType: "Cessna Caravan", msn: "5678", base: "JRO" },
  ])

  const [approvedSupplier] = await db.insert(angaSuppliers).values({
    companyId: company.id,
    name: "AeroParts Distribution Ltd",
    contactEmail: "sales@aeroparts.example",
    approvalStatus: "approved",
    approvalScope: "Rotables, consumables, hardware",
    approvalExpiry: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
  }).returning()

  await db.insert(angaSuppliers).values([
    {
      companyId: company.id,
      name: "Legacy Surplus Co",
      contactEmail: "info@legacysurplus.example",
      approvalStatus: "expired",
      approvalScope: "Hardware",
      approvalExpiry: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30),
    },
    {
      companyId: company.id,
      name: "New Vendor Applicants Inc",
      contactEmail: "hello@newvendor.example",
      approvalStatus: "pending",
    },
  ])

  await db.insert(angaSupplierCertifications).values([
    { companyId: company.id, supplierId: approvedSupplier.id, type: "AS9120", reference: "AS9120-2024-0091", expiry: new Date(Date.now() + 1000 * 60 * 60 * 24 * 300) },
    { companyId: company.id, supplierId: approvedSupplier.id, type: "ISO_9001", reference: "ISO9001-8842" },
  ])

  console.log("✓ Seeded 2 ANGA customers (with fleet) and 3 ANGA suppliers (with certifications)")

  // ─── RFQ intake (M5.1–M5.3) ─────────────────────────────────────────────────

  const rfqSeeds = [
    {
      customerId: precisionAir.id,
      source: "phone",
      status: "new",
      aircraftReg: "5H-PWF",
      aogFlag: true,
      requiredBy: new Date(Date.now() + 1000 * 60 * 60 * 6),
      notes: "AOG — brake pad worn below limit on inspection",
      items: [{ pnFreeText: "5006272-1", quantity: 1, conditionAcceptable: "SV,OH" }],
    },
    {
      customerId: auricAir.id,
      source: "portal",
      status: "sourcing",
      aircraftReg: "5H-AUC",
      aogFlag: false,
      requiredBy: new Date(Date.now() + 1000 * 60 * 60 * 24 * 5),
      notes: "Routine consumables restock",
      items: [
        { pnFreeText: "AN960-10", quantity: 50, conditionAcceptable: "NE" },
        { pnFreeText: "MS20470AD4-6", quantity: 200, conditionAcceptable: "NE" },
      ],
    },
    {
      customerId: precisionAir.id,
      source: "email",
      status: "quoted",
      aircraftReg: "5H-PWG",
      aogFlag: false,
      requiredBy: null,
      notes: null,
      items: [{ pnFreeText: "S1730-25", quantity: 2, conditionAcceptable: "NE,NS" }],
    },
    {
      customerId: null,
      source: "marketplace",
      status: "cancelled",
      aircraftReg: null,
      aogFlag: false,
      requiredBy: null,
      notes: "Duplicate of an existing RFQ",
      items: [],
    },
  ]

  const insertedRfqs: (typeof angaRfqs.$inferSelect)[] = []
  for (const seed of rfqSeeds) {
    const [{ total }] = await db.select({ total: count() }).from(angaRfqs).where(eq(angaRfqs.companyId, company.id))
    const [rfq] = await db.insert(angaRfqs).values({
      companyId:   company.id,
      number:      generateNumber("RFQ", total),
      customerId:  seed.customerId,
      source:      seed.source,
      status:      seed.status,
      aircraftReg: seed.aircraftReg,
      requiredBy:  seed.requiredBy,
      aogFlag:     seed.aogFlag,
      notes:       seed.notes,
    }).returning()
    insertedRfqs.push(rfq)

    if (seed.items.length > 0) {
      await db.insert(angaRfqItems).values(seed.items.map(it => ({ ...it, companyId: company.id, rfqId: rfq.id })))
    }
  }

  console.log(`✓ Seeded ${rfqSeeds.length} ANGA RFQs`)

  // ─── Quote engine (M5.4–M5.6) ───────────────────────────────────────────────

  const quotedRfq = insertedRfqs[2] // the "quoted"-status S1730-25/Precision Air RFQ above

  async function nextQuoteNumber() {
    const [{ total }] = await db.select({ total: count() }).from(angaQuotes).where(eq(angaQuotes.companyId, company.id))
    return generateNumber("AQT", total)
  }

  // Quote 1: TZS (company base currency), issued, linked to the quoted RFQ.
  const line1 = computeQuoteLine({ partCostMinor: 320000000, freightMinor: 15000000, dutyVatMinor: 51200000, clearanceFeeMinor: 8000000, handlingMinor: 4000000, marginPercent: 18 })
  const totals1 = computeQuoteTotals([line1])
  const [quote1] = await db.insert(angaQuotes).values({
    companyId: company.id,
    number: await nextQuoteNumber(),
    rfqId: quotedRfq.id,
    customerId: precisionAir.id,
    status: "issued",
    currency: "TZS",
    validUntil: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30),
    subtotalMinor: totals1.subtotalMinor,
    marginTotalMinor: totals1.marginTotalMinor,
    totalMinor: totals1.totalMinor,
    notes: "Main gear tyres, 2x S1730-25",
  }).returning()
  await db.insert(angaQuoteItems).values({
    companyId: company.id, quoteId: quote1.id, pnFreeText: "S1730-25", description: "Tyre, main gear, ATR 42/72", quantity: 2,
    partCostMinor: 320000000,
    freightMinor: 15000000, dutyVatMinor: 51200000, clearanceFeeMinor: 8000000, handlingMinor: 4000000,
    marginPercent: 18, lineCostMinor: line1.lineCostMinor, marginMinor: line1.marginMinor, sellPriceMinor: line1.sellPriceMinor,
  })

  // Quote 2: USD (foreign currency vs. TZS base) with an FX snapshot, still a draft.
  const line2 = computeQuoteLine({ partCostMinor: 850000, freightMinor: 45000, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 5000, marginPercent: 22 })
  const totals2 = computeQuoteTotals([line2])
  const [quote2] = await db.insert(angaQuotes).values({
    companyId: company.id,
    number: await nextQuoteNumber(),
    customerId: auricAir.id,
    status: "draft",
    currency: "USD",
    fxRate: 2600,
    fxBufferPercent: 2.5,
    validUntil: new Date(Date.now() + 1000 * 60 * 60 * 24 * 14),
    subtotalMinor: totals2.subtotalMinor,
    marginTotalMinor: totals2.marginTotalMinor,
    totalMinor: totals2.totalMinor,
    notes: "Starter-generator, exchange-eligible unit",
  }).returning()
  await db.insert(angaQuoteItems).values({
    companyId: company.id, quoteId: quote2.id, pnFreeText: "3212930-0301", description: "Starter-generator", quantity: 1,
    partCostMinor: 850000, freightMinor: 45000, dutyVatMinor: 0, clearanceFeeMinor: 0, handlingMinor: 5000,
    marginPercent: 22, lineCostMinor: line2.lineCostMinor, marginMinor: line2.marginMinor, sellPriceMinor: line2.sellPriceMinor,
  })

  // Quote 3 → Quote 4: versioning demo. v1 superseded, v2 is the live draft.
  const line3 = computeQuoteLine({ partCostMinor: 120000000, freightMinor: 6000000, dutyVatMinor: 19200000, clearanceFeeMinor: 3000000, handlingMinor: 1500000, marginPercent: 15 })
  const totals3 = computeQuoteTotals([line3])
  const [quote3v1] = await db.insert(angaQuotes).values({
    companyId: company.id,
    number: await nextQuoteNumber(),
    customerId: precisionAir.id,
    version: 1,
    status: "superseded",
    currency: "TZS",
    subtotalMinor: totals3.subtotalMinor,
    marginTotalMinor: totals3.marginTotalMinor,
    totalMinor: totals3.totalMinor,
    notes: "Brake pad exchange — v1, superseded after freight re-quote",
  }).returning()
  await db.insert(angaQuoteItems).values({
    companyId: company.id, quoteId: quote3v1.id, pnFreeText: "5006272-1", description: "Brake pad, main gear", quantity: 1,
    partCostMinor: 120000000, freightMinor: 6000000, dutyVatMinor: 19200000, clearanceFeeMinor: 3000000, handlingMinor: 1500000,
    marginPercent: 15, lineCostMinor: line3.lineCostMinor, marginMinor: line3.marginMinor, sellPriceMinor: line3.sellPriceMinor,
  })

  const line3v2 = computeQuoteLine({ partCostMinor: 120000000, freightMinor: 9000000, dutyVatMinor: 19200000, clearanceFeeMinor: 3000000, handlingMinor: 1500000, marginPercent: 15 })
  const totals3v2 = computeQuoteTotals([line3v2])
  const [quote3v2] = await db.insert(angaQuotes).values({
    companyId: company.id,
    number: await nextQuoteNumber(),
    customerId: precisionAir.id,
    version: 2,
    previousVersionId: quote3v1.id,
    status: "draft",
    currency: "TZS",
    subtotalMinor: totals3v2.subtotalMinor,
    marginTotalMinor: totals3v2.marginTotalMinor,
    totalMinor: totals3v2.totalMinor,
    notes: "Brake pad exchange — v2, freight re-quoted higher",
  }).returning()
  await db.insert(angaQuoteItems).values({
    companyId: company.id, quoteId: quote3v2.id, pnFreeText: "5006272-1", description: "Brake pad, main gear", quantity: 1,
    partCostMinor: 120000000, freightMinor: 9000000, dutyVatMinor: 19200000, clearanceFeeMinor: 3000000, handlingMinor: 1500000,
    marginPercent: 15, lineCostMinor: line3v2.lineCostMinor, marginMinor: line3v2.marginMinor, sellPriceMinor: line3v2.sellPriceMinor,
  })

  console.log("✓ Seeded 4 ANGA quotes (1 issued, 1 draft multi-currency, 1 superseded+new-version pair)")

  // ─── AOG case & SLA engine (M9) ─────────────────────────────────────────────

  const [officer] = await db.select().from(users).where(eq(users.companyId, company.id)).limit(1)
  const H = 1000 * 60 * 60
  const now = Date.now()

  // Case 1: on-time, mid-flow, no pauses.
  const [case1] = await db.insert(angaAogCases).values({
    companyId: company.id,
    customerId: precisionAir.id,
    aircraftReg: "5H-PWF",
    aircraftType: "ATR 72-600",
    operator: "Precision Air",
    station: "DAR",
    pnRequired: "5006272-1",
    criticality: "critical",
    assignedOfficerId: officer?.id ?? null,
    currentMilestone: "PO_PLACED",
    openedAt: new Date(now - 4 * H),
    targetResolutionAt: new Date(now + 20 * H),
    notes: "Brake pad worn below limit — PO placed with AeroParts Distribution",
  }).returning()
  for (const [i, m] of ["REQUEST_RECEIVED", "PART_LOCATED", "QUOTE_ISSUED", "CUSTOMER_APPROVED", "PO_PLACED"].entries()) {
    await db.insert(angaAogMilestoneEvents).values({ companyId: company.id, caseId: case1.id, milestone: m, reachedAt: new Date(now - (4 - i) * H) })
  }

  // Case 2: breached, with an active pause (awaiting customer approval).
  const [case2] = await db.insert(angaAogCases).values({
    companyId: company.id,
    customerId: auricAir.id,
    aircraftReg: "5H-AUC",
    aircraftType: "Cessna Caravan",
    operator: "Auric Air",
    station: "JRO",
    pnRequired: "622-9700-001",
    criticality: "critical",
    assignedOfficerId: officer?.id ?? null,
    currentMilestone: "QUOTE_ISSUED",
    openedAt: new Date(now - 30 * H),
    targetResolutionAt: new Date(now - 20 * H), // 10h target — breached even after the 10h pause below is excluded
    notes: "VHF comm transceiver failure — customer slow to approve quote",
  }).returning()
  for (const [i, m] of ["REQUEST_RECEIVED", "PART_LOCATED", "QUOTE_ISSUED"].entries()) {
    await db.insert(angaAogMilestoneEvents).values({ companyId: company.id, caseId: case2.id, milestone: m, reachedAt: new Date(now - (30 - i * 2) * H) })
  }
  await db.insert(angaAogPauseEvents).values({
    companyId: company.id, caseId: case2.id, reason: "AWAITING_CUSTOMER", pausedAt: new Date(now - 10 * H), resumedAt: null,
  })

  // Case 3: delivered within target (closed, on time).
  const [case3] = await db.insert(angaAogCases).values({
    companyId: company.id,
    customerId: precisionAir.id,
    aircraftReg: "5H-PWG",
    aircraftType: "ATR 42-600",
    operator: "Precision Air",
    station: "DAR",
    pnRequired: "23079-002",
    criticality: "high",
    assignedOfficerId: officer?.id ?? null,
    currentMilestone: "DELIVERED",
    openedAt: new Date(now - 48 * H),
    targetResolutionAt: new Date(now - 24 * H),
    notes: "ELT replacement — resolved same day",
  }).returning()
  for (const [i, m] of MILESTONE_SEED_ORDER.entries()) {
    await db.insert(angaAogMilestoneEvents).values({ companyId: company.id, caseId: case3.id, milestone: m, reachedAt: new Date(now - (48 - i * 2.5) * H) })
  }

  // Case 4: delivered, but late (breached and closed).
  const [case4] = await db.insert(angaAogCases).values({
    companyId: company.id,
    customerId: auricAir.id,
    aircraftReg: "5H-AUC",
    aircraftType: "Cessna Caravan",
    operator: "Auric Air",
    station: "JRO",
    pnRequired: "965-0976-001",
    criticality: "medium",
    assignedOfficerId: officer?.id ?? null,
    currentMilestone: "DELIVERED",
    openedAt: new Date(now - 96 * H),
    targetResolutionAt: new Date(now - 72 * H),
    notes: "Fuel quantity indicator — customs clearance delay pushed this past target",
  }).returning()
  for (const [i, m] of MILESTONE_SEED_ORDER.entries()) {
    await db.insert(angaAogMilestoneEvents).values({ companyId: company.id, caseId: case4.id, milestone: m, reachedAt: new Date(now - (96 - i * 9) * H) })
  }
  await db.insert(angaAogPauseEvents).values({
    companyId: company.id, caseId: case4.id, reason: "CUSTOMS_QUERY", pausedAt: new Date(now - 60 * H), resumedAt: new Date(now - 50 * H),
  })

  console.log("✓ Seeded 4 ANGA AOG cases (1 on-time, 1 breached+paused, 1 delivered on-time, 1 delivered late)")

  // ─── Inventory core (M2.1–M2.3) ─────────────────────────────────────────────

  const [locBondedA1] = await db.insert(angaLocations).values({
    companyId: company.id, warehouse: "Dar Main", zone: "A", rack: "1", bin: "01", customsZone: "BONDED",
  }).returning()
  const [locBondedA2] = await db.insert(angaLocations).values({
    companyId: company.id, warehouse: "Dar Main", zone: "A", rack: "1", bin: "02", customsZone: "BONDED",
  }).returning()
  const [locDutyB1] = await db.insert(angaLocations).values({
    companyId: company.id, warehouse: "Dar Main", zone: "B", rack: "1", bin: "01", customsZone: "DUTY_PAID",
  }).returning()
  const [locQuarantine] = await db.insert(angaLocations).values({
    companyId: company.id, warehouse: "Dar Main", zone: "QC", rack: "HOLD", bin: "01", customsZone: "DUTY_PAID",
  }).returning()
  await db.insert(angaLocations).values({
    companyId: company.id, warehouse: "JRO Satellite", zone: "A", rack: "1", bin: "01", customsZone: "DUTY_PAID",
  })

  await db.insert(angaStockUnits).values([
    {
      companyId: company.id, partId: inserted["3212930-0301"], serial: "SG-0001", quantity: 1,
      locationId: locDutyB1.id, condition: "SV", ownership: "OWNED", customsStatus: "DUTY_PAID", availability: "AVAILABLE",
      tsnHours: 4200.5, csnCycles: 3100, tsoHours: 620.0, csoCycles: 410, lastShopVisitAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 200),
    },
    {
      companyId: company.id, partId: inserted["2586233-1"], serial: "HA-1042", quantity: 1,
      locationId: locBondedA1.id, condition: "RP", ownership: "OWNED", customsStatus: "BONDED", availability: "IN_REPAIR",
      tsnHours: 8100.0, csnCycles: 6200, tsoHours: 1500.0, csoCycles: 900,
    },
    {
      companyId: company.id, partId: inserted["5006272-1"], serial: "BP-2201", quantity: 1,
      locationId: locBondedA2.id, condition: "SV", ownership: "CONSIGNED", customsStatus: "BONDED", availability: "AVAILABLE",
    },
    {
      companyId: company.id, partId: inserted["S1730-25"], lotNumber: "LOT-2026-07", quantity: 6,
      locationId: locDutyB1.id, condition: "NE", ownership: "OWNED", customsStatus: "DUTY_PAID", availability: "AVAILABLE",
      shelfLifeExpiry: new Date(Date.now() + 1000 * 60 * 60 * 24 * 540),
    },
    {
      companyId: company.id, partId: inserted["1560768"], lotNumber: "LOT-ORING-9", quantity: 20,
      locationId: locQuarantine.id, condition: "NE", ownership: "OWNED", customsStatus: "DUTY_PAID", availability: "QUARANTINE",
      shelfLifeExpiry: new Date(Date.now() + 1000 * 60 * 60 * 24 * 90),
    },
    {
      companyId: company.id, partId: inserted["23100017-1"], serial: "WRA-5", quantity: 1,
      locationId: null, condition: "SCRAP", ownership: "OWNED", customsStatus: "EXPORTED", availability: "SCRAPPED",
      notes: "Beyond economic repair — disposed",
    },
    {
      companyId: company.id, partId: inserted["AN960-10"], lotNumber: "LOT-WASHER-1", quantity: 500,
      locationId: locDutyB1.id, condition: "NE", ownership: "OWNED", customsStatus: "DUTY_PAID", availability: "AVAILABLE",
    },
    {
      companyId: company.id, partId: inserted["23079-002"], serial: "ELT-77", quantity: 1,
      locationId: locBondedA1.id, condition: "IN", ownership: "OWNED", customsStatus: "BONDED", availability: "QUARANTINE",
      notes: "Awaiting QA disposition after incoming inspection",
    },
  ])

  console.log("✓ Seeded 5 ANGA locations and 8 ANGA stock units")

  // ─── Receiving, inspection, quarantine (M2.4–M2.5) ──────────────────────────

  // Receipt 1: fully accepted and put away.
  const [receipt1] = await db.insert(angaGoodsReceipts).values({
    companyId: company.id, supplierId: approvedSupplier.id, poReference: "PO-2026-0142",
    receivedByUserId: officer?.id ?? null, notes: "Hardware restock",
  }).returning()
  const [su1] = await db.insert(angaStockUnits).values({
    companyId: company.id, partId: inserted["MS20470AD4-6"], lotNumber: "LOT-RIVET-1", quantity: 1000,
    condition: "SV", availability: "AVAILABLE", locationId: locDutyB1.id,
  }).returning()
  await db.insert(angaGoodsReceiptLines).values({
    companyId: company.id, receiptId: receipt1.id, stockUnitId: su1.id,
    inspectionOutcome: "accepted", inspectedByUserId: officer?.id ?? null, inspectedAt: new Date(now - 48 * H),
    inspectionNotes: "Dimensional check passed", putawayLocationId: locDutyB1.id, putawayAt: new Date(now - 47 * H),
  })

  // Receipt 2: a line inspected and held in quarantine (undecided).
  const [receipt2] = await db.insert(angaGoodsReceipts).values({
    companyId: company.id, supplierId: approvedSupplier.id, poReference: "PO-2026-0143",
    receivedByUserId: officer?.id ?? null, notes: "Core return — pending disposition",
  }).returning()
  const [su2] = await db.insert(angaStockUnits).values({
    companyId: company.id, partId: inserted["BACB30LN3K10"], lotNumber: "LOT-BOLT-CORE-1", quantity: 200,
    condition: "IN", availability: "QUARANTINE", locationId: locQuarantine.id,
  }).returning()
  await db.insert(angaGoodsReceiptLines).values({
    companyId: company.id, receiptId: receipt2.id, stockUnitId: su2.id,
    inspectionOutcome: "quarantined", inspectedByUserId: officer?.id ?? null, inspectedAt: new Date(now - 12 * H),
    inspectionNotes: "Documentation incomplete — awaiting supplier certificate",
  })

  // Receipt 3: freshly received, both lines still pending inspection.
  const [receipt3] = await db.insert(angaGoodsReceipts).values({
    companyId: company.id, supplierId: approvedSupplier.id, poReference: "PO-2026-0144",
    receivedByUserId: officer?.id ?? null, notes: "Weekly consumables delivery",
  }).returning()
  const [su3a] = await db.insert(angaStockUnits).values({
    companyId: company.id, partId: inserted["ABS0AF2N"], lotNumber: "LOT-RIVET-2", quantity: 300,
    condition: "NE", availability: "QUARANTINE", locationId: locQuarantine.id,
  }).returning()
  const [su3b] = await db.insert(angaStockUnits).values({
    companyId: company.id, partId: inserted["MS21042-08"], lotNumber: "LOT-NUT-1", quantity: 150,
    condition: "NE", availability: "QUARANTINE", locationId: locQuarantine.id,
  }).returning()
  await db.insert(angaGoodsReceiptLines).values([
    { companyId: company.id, receiptId: receipt3.id, stockUnitId: su3a.id, inspectionOutcome: "pending" },
    { companyId: company.id, receiptId: receipt3.id, stockUnitId: su3b.id, inspectionOutcome: "pending" },
  ])

  console.log("✓ Seeded 3 ANGA goods receipts (1 accepted+put away, 1 quarantined, 1 pending inspection)")

  // ─── Certificate & traceability vault (M3) ──────────────────────────────────

  // The Starter-generator unit (SG-0001, seeded in the Inventory core section above as
  // part of a bulk insert with no captured row reference) gets a valid certificate + a
  // 2-hop trace chain. Looked up by serial rather than reusing a variable name, since
  // `su1`/`su2`/etc. below already refer to the (unrelated) goods-receipt units.
  const [starterGenUnit] = await db.select().from(angaStockUnits)
    .where(and(eq(angaStockUnits.companyId, company.id), eq(angaStockUnits.serial, "SG-0001"))).limit(1)
  await db.insert(angaCertificates).values({
    companyId: company.id, stockUnitId: starterGenUnit.id, type: "FAA_8130_3",
    issuingAuthority: "FAA", issuingOrgApprovalRef: "FAA-CRS-XY2R788Y", formNumber: "8130-3-2026-04471",
    issueDate: new Date(now - 200 * H), expiryDate: null, documentUrl: null,
  })
  await db.insert(angaTraceChainLinks).values([
    { companyId: company.id, stockUnitId: starterGenUnit.id, sequence: 0, fromParty: "OEM: Safran", toParty: "AeroParts Distribution Ltd", hopType: "OEM_RELEASE", occurredAt: new Date(now - 400 * H) },
    { companyId: company.id, stockUnitId: starterGenUnit.id, sequence: 1, fromParty: "AeroParts Distribution Ltd", toParty: "Gereji Intelligence", hopType: "TRANSFER", occurredAt: new Date(now - 200 * H) },
  ])

  // A dedicated unit for live-testing the M3.3 shipment gate: certificate-required part,
  // ALLOCATED (one step from SOLD), with only an EXPIRED certificate on file.
  const [suGateTest] = await db.insert(angaStockUnits).values({
    companyId: company.id, partId: inserted["622-9700-001"], serial: "VHF-9001", quantity: 1,
    condition: "SV", ownership: "OWNED", customsStatus: "DUTY_PAID", availability: "ALLOCATED",
    locationId: locDutyB1.id,
  }).returning()
  await db.insert(angaCertificates).values({
    companyId: company.id, stockUnitId: suGateTest.id, type: "EASA_FORM_1",
    issuingAuthority: "EASA", formNumber: "F1-2024-8821",
    issueDate: new Date(now - 800 * H), expiryDate: new Date(now - 100 * H), // expired
  })

  console.log("✓ Seeded certificates + trace chain (incl. a gate-test unit with only an expired certificate)")
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
