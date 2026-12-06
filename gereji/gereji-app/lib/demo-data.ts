import type {
  invoices,
  parts,
  insurancePolicies,
  insuranceClaims,
  angaParts,
  angaCustomers,
  angaSuppliers,
  angaSupplierCertifications,
  angaRfqs,
  angaRfqItems,
  angaQuotes,
  angaQuoteItems,
  angaAogCases,
  angaAogMilestoneEvents,
  angaAogPauseEvents,
  angaLocations,
  angaStockUnits,
  angaGoodsReceipts,
  angaGoodsReceiptLines,
} from "@/db/schema"

const now = () => new Date()
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000)
const daysFromNow = (d: number) => new Date(Date.now() + d * 86_400_000)
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000)
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000)

const CID = "demo-company"

export type DemoInvoice = typeof invoices.$inferSelect
export type DemoPart = typeof parts.$inferSelect
export type DemoInsurancePolicy = typeof insurancePolicies.$inferSelect
export type DemoInsuranceClaim = typeof insuranceClaims.$inferSelect

export function getDemoInvoices(): DemoInvoice[] {
  return [
    {
      id: "demo-inv-1",
      number: "INV-2026-0412",
      companyId: CID,
      jobCardId: "demo-jc-1",
      status: "paid",
      subtotal: 1700000,
      taxAmount: 306000,
      total: 2006000,
      dueDate: daysAgo(3),
      paidAt: daysAgo(4),
      notes: "Toyota Prado 150 brake overhaul & 60k transmission flush",
      createdAt: daysAgo(10),
      updatedAt: daysAgo(4),
    },
    {
      id: "demo-inv-2",
      number: "INV-2026-0415",
      companyId: CID,
      jobCardId: "demo-jc-2",
      status: "sent",
      subtotal: 3630000,
      taxAmount: 653400,
      total: 4283400,
      dueDate: daysFromNow(14),
      paidAt: null,
      notes: "Mercedes Actros WABCO compressor & Bosch NOx sensor",
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    },
    {
      id: "demo-inv-3",
      number: "INV-2026-0409",
      companyId: CID,
      jobCardId: "demo-jc-3",
      status: "paid",
      subtotal: 750000,
      taxAmount: 135000,
      total: 885000,
      dueDate: daysAgo(12),
      paidAt: daysAgo(14),
      notes: "Ford Ranger Wildtrak SKF hub bearing & 4-wheel alignment",
      createdAt: daysAgo(18),
      updatedAt: daysAgo(14),
    },
    {
      id: "demo-inv-4",
      number: "INV-2026-0404",
      companyId: CID,
      jobCardId: "demo-jc-4",
      status: "overdue",
      subtotal: 1270000,
      taxAmount: 228600,
      total: 1498600,
      dueDate: daysAgo(5),
      paidAt: null,
      notes: "Isuzu NQR EGR valve & intake decarbonisation",
      createdAt: daysAgo(22),
      updatedAt: daysAgo(5),
    },
  ]
}

export function getDemoParts(): DemoPart[] {
  return [
    {
      id: "demo-part-1",
      companyId: CID,
      sku: "TOY-43512-60191",
      name: "Front Brake Disc Rotor Set (Prado 150)",
      description: "Ventilated OEM front brake rotors",
      category: "Brakes",
      brand: "Toyota Genuine",
      quantity: 8,
      minStock: 4,
      buyPrice: 245000,
      sellPrice: 340000,
      unit: "set",
      createdAt: daysAgo(40),
      updatedAt: daysAgo(2),
    },
    {
      id: "demo-part-2",
      companyId: CID,
      sku: "BSH-0281007512",
      name: "Downstream NOx Sensor 24V (Actros MP4)",
      description: "Euro 5/6 exhaust NOx sensor",
      category: "Emissions",
      brand: "Bosch",
      quantity: 2,
      minStock: 3,
      buyPrice: 980000,
      sellPrice: 1300000,
      unit: "piece",
      createdAt: daysAgo(35),
      updatedAt: daysAgo(1),
    },
    {
      id: "demo-part-3",
      companyId: CID,
      sku: "SKF-VKBA-7584",
      name: "Front Hub & Wheel Bearing Assembly",
      description: "Sealed hub unit with ABS tone ring",
      category: "Suspension",
      brand: "SKF",
      quantity: 6,
      minStock: 4,
      buyPrice: 365000,
      sellPrice: 510000,
      unit: "piece",
      createdAt: daysAgo(28),
      updatedAt: daysAgo(3),
    },
    {
      id: "demo-part-4",
      companyId: CID,
      sku: "TOY-08886-02305",
      name: "ATF WS Automatic Transmission Fluid (4L)",
      description: "Genuine synthetic world-standard ATF",
      category: "Fluids",
      brand: "Toyota Genuine",
      quantity: 3,
      minStock: 6,
      buyPrice: 82000,
      sellPrice: 115000,
      unit: "can",
      createdAt: daysAgo(20),
      updatedAt: daysAgo(1),
    },
    {
      id: "demo-part-5",
      companyId: CID,
      sku: "CAS-5W30-EDGE-5L",
      name: "Castrol EDGE 5W-30 Full Synthetic (5L)",
      description: "Titanium FST engine oil",
      category: "Fluids",
      brand: "Castrol",
      quantity: 24,
      minStock: 10,
      buyPrice: 112000,
      sellPrice: 155000,
      unit: "can",
      createdAt: daysAgo(15),
      updatedAt: daysAgo(1),
    },
  ]
}

export function getDemoInsuranceData() {
  const demoVehicles = [
    { id: "dv-1", plate: "T 482 DQX", make: "Toyota", model: "Land Cruiser Prado" },
    { id: "dv-2", plate: "T 915 EAK", make: "Mercedes-Benz", model: "Actros 2645" },
    { id: "dv-3", plate: "T 204 DZL", make: "Ford", model: "Ranger Wildtrak" },
  ]
  const demoCustomers = [
    { id: "dc-1", name: "Kilimanjaro Logistics Ltd" },
    { id: "dc-2", name: "Tanga Cement Haulage Co." },
    { id: "dc-3", name: "Amani Safari Expeditions" },
  ]
  const policies: { policy: DemoInsurancePolicy; vehicle: any; customer: any }[] = [
    {
      policy: {
        id: "demo-pol-1",
        companyId: CID,
        vehicleId: "dv-1",
        customerId: "dc-1",
        policyNo: "JUB-MOT-2026-88412",
        insurer: "Jubilee Allianz Insurance TZ",
        coverType: "comprehensive",
        sumInsured: 135000000,
        premium: 4725000,
        startDate: daysAgo(280),
        expiryDate: daysFromNow(18),
        status: "active",
        addons: "[]",
        notes: "Corporate fleet comprehensive cover",
        meta: null,
        createdAt: daysAgo(280),
        updatedAt: daysAgo(5),
      },
      vehicle: demoVehicles[0],
      customer: demoCustomers[0],
    },
    {
      policy: {
        id: "demo-pol-2",
        companyId: CID,
        vehicleId: "dv-2",
        customerId: "dc-2",
        policyNo: "BRIT-COM-2026-44109",
        insurer: "Britam Insurance Tanzania",
        coverType: "comprehensive",
        sumInsured: 240000000,
        premium: 9600000,
        startDate: daysAgo(180),
        expiryDate: daysFromNow(185),
        status: "active",
        addons: "[]",
        notes: "Heavy commercial prime mover",
        meta: null,
        createdAt: daysAgo(180),
        updatedAt: daysAgo(12),
      },
      vehicle: demoVehicles[1],
      customer: demoCustomers[1],
    },
    {
      policy: {
        id: "demo-pol-3",
        companyId: CID,
        vehicleId: "dv-3",
        customerId: "dc-3",
        policyNo: "STRAT-MOT-2026-19204",
        insurer: "Strategis Insurance TZ",
        coverType: "tpft",
        sumInsured: 112000000,
        premium: 4144000,
        startDate: daysAgo(220),
        expiryDate: daysFromNow(145),
        status: "active",
        addons: "[]",
        notes: "Safari fleet cover",
        meta: null,
        createdAt: daysAgo(220),
        updatedAt: daysAgo(9),
      },
      vehicle: demoVehicles[2],
      customer: demoCustomers[2],
    },
  ]

  const claims: { claim: DemoInsuranceClaim; policy: DemoInsurancePolicy; vehicle: any; customer: any }[] = [
    {
      claim: {
        id: "demo-clm-1",
        companyId: CID,
        claimNo: "CLM-2026-0318",
        policyId: "demo-pol-3",
        vehicleId: "dv-3",
        customerId: "dc-3",
        jobCardId: null,
        incidentDate: daysAgo(11),
        incidentType: "accident",
        description: "Front bumper, grille & radar sensor impact on Arusha–Tarangire stretch",
        estimatedCost: 6450000,
        approvedAmount: 5900000,
        status: "approved",
        inspectedAt: daysAgo(8),
        settledAt: null,
        adjustorName: "M. Komba (TIRA Assessor)",
        notes: null,
        createdAt: daysAgo(10),
        updatedAt: daysAgo(3),
      },
      policy: policies[2].policy,
      vehicle: demoVehicles[2],
      customer: demoCustomers[2],
    },
    {
      claim: {
        id: "demo-clm-2",
        companyId: CID,
        claimNo: "CLM-2026-0322",
        policyId: "demo-pol-1",
        vehicleId: "dv-1",
        customerId: "dc-1",
        jobCardId: null,
        incidentDate: daysAgo(4),
        incidentType: "accident",
        description: "Windscreen stone-chip crack across driver line of sight",
        estimatedCost: 1850000,
        approvedAmount: null,
        status: "inspecting",
        inspectedAt: null,
        settledAt: null,
        adjustorName: "R. Mwambene",
        notes: null,
        createdAt: daysAgo(3),
        updatedAt: daysAgo(1),
      },
      policy: policies[0].policy,
      vehicle: demoVehicles[0],
      customer: demoCustomers[0],
    },
    {
      claim: {
        id: "demo-clm-3",
        companyId: CID,
        claimNo: "CLM-2026-0301",
        policyId: "demo-pol-2",
        vehicleId: "dv-2",
        customerId: "dc-2",
        jobCardId: null,
        incidentDate: daysAgo(40),
        incidentType: "accident",
        description: "Cab mirror assembly & side fairing repair",
        estimatedCost: 3100000,
        approvedAmount: 2950000,
        status: "settled",
        inspectedAt: daysAgo(35),
        settledAt: daysAgo(20),
        adjustorName: "J. Lyimo",
        notes: null,
        createdAt: daysAgo(38),
        updatedAt: daysAgo(20),
      },
      policy: policies[1].policy,
      vehicle: demoVehicles[1],
      customer: demoCustomers[1],
    },
  ]

  return { policies, claims }
}

// ─── ANGA PartsOS Demo Data ──────────────────────────────────────────────────

export function getDemoAngaParts(): (typeof angaParts.$inferSelect)[] {
  return [
    {
      id: "demo-ap-1", companyId: CID, pn: "3041781-01", pnNormalized: "304178101",
      description: "PT6A-114A Fuel Control Unit (FCU) Assembly", manufacturer: "Pratt & Whitney Canada",
      cageCode: "35001", ataChapter: "73-20", uom: "EA", serialised: true, rotable: true,
      shelfLifeControlled: false, hazmatClass: null, exportControlled: true, prohibited: false,
      hsCode: "8409.10", dutySuspensionEligible: true, certificateRequired: true, leadTimeDays: 5,
      createdAt: daysAgo(30), updatedAt: daysAgo(2),
    },
    {
      id: "demo-ap-2", companyId: CID, pn: "D23192000-4", pnNormalized: "D231920004",
      description: "ATR 72 Main Landing Gear Hydraulic Actuator", manufacturer: "Safran Landing Systems",
      cageCode: "F0123", ataChapter: "32-30", uom: "EA", serialised: true, rotable: true,
      shelfLifeControlled: false, hazmatClass: null, exportControlled: false, prohibited: false,
      hsCode: "8807.20", dutySuspensionEligible: true, certificateRequired: true, leadTimeDays: 7,
      createdAt: daysAgo(25), updatedAt: daysAgo(3),
    },
    {
      id: "demo-ap-3", companyId: CID, pn: "3289562-5", pnNormalized: "32895625",
      description: "A220 Air Cycle Machine (ACM) Pack Valve", manufacturer: "Liebherr Aerospace",
      cageCode: "D4410", ataChapter: "21-50", uom: "EA", serialised: true, rotable: true,
      shelfLifeControlled: false, hazmatClass: null, exportControlled: true, prohibited: false,
      hsCode: "8481.80", dutySuspensionEligible: true, certificateRequired: true, leadTimeDays: 4,
      createdAt: daysAgo(18), updatedAt: daysAgo(1),
    },
    {
      id: "demo-ap-4", companyId: CID, pn: "MS28775-214", pnNormalized: "MS28775214",
      description: "Hydraulic System Viton O-Ring Pack (25 pcs)", manufacturer: "Parker Hannifin",
      cageCode: "02697", ataChapter: "29-10", uom: "PK", serialised: false, rotable: false,
      shelfLifeControlled: true, hazmatClass: null, exportControlled: false, prohibited: false,
      hsCode: "4016.93", dutySuspensionEligible: false, certificateRequired: true, leadTimeDays: 2,
      createdAt: daysAgo(12), updatedAt: daysAgo(1),
    },
  ]
}

export function getDemoAngaCustomers(): (typeof angaCustomers.$inferSelect)[] {
  return [
    {
      id: "demo-ac-1", companyId: CID, name: "Air Tanzania Company Ltd",
      email: "aog.procurement@airtanzania.co.tz", phone: "+255 22 211 0245", address: "ATC House, Ohio St, Dar es Salaam",
      currency: "USD", creditLimitMinor: 25000000, paymentTermsDays: 30, taxId: "100-112-409",
      escalationContactName: "Eng. P. Mwakyusa", escalationContactPhone: "+255 754 210 990",
      escalationContactEmail: "mcc@airtanzania.co.tz", notes: "24/7 AOG retainer",
      createdAt: daysAgo(60), updatedAt: daysAgo(2),
    },
    {
      id: "demo-ac-2", companyId: CID, name: "Precision Air Services Plc",
      email: "spares@precisionairtz.com", phone: "+255 22 286 0701", address: "Diamond Plaza, Dar es Salaam",
      currency: "USD", creditLimitMinor: 15000000, paymentTermsDays: 30, taxId: "100-441-882",
      escalationContactName: "H. Msuya", escalationContactPhone: "+255 784 311 402",
      escalationContactEmail: "techops@precisionairtz.com", notes: "ATR 42/72 fleet operator",
      createdAt: daysAgo(50), updatedAt: daysAgo(4),
    },
    {
      id: "demo-ac-3", companyId: CID, name: "Coastal Aviation Tanzania",
      email: "engineering@coastal.co.tz", phone: "+255 22 211 7959", address: "Terminal 1, JNIA, Dar es Salaam",
      currency: "USD", creditLimitMinor: 8500000, paymentTermsDays: 15, taxId: "102-881-203",
      escalationContactName: "J. Ndyetabula", escalationContactPhone: "+255 754 881 020",
      escalationContactEmail: "aog@coastal.co.tz", notes: "Cessna Caravan & PC-12 fleet",
      createdAt: daysAgo(40), updatedAt: daysAgo(3),
    },
  ]
}

export function getDemoAngaSuppliers(): {
  suppliers: (typeof angaSuppliers.$inferSelect)[]
  certifications: (typeof angaSupplierCertifications.$inferSelect)[]
} {
  return {
    suppliers: [
      {
        id: "demo-as-1", companyId: CID, name: "AAR Corp — EMEA Distribution",
        contactEmail: "aog.emea@aarcorp.com", contactPhone: "+44 20 8759 8800",
        approvalStatus: "approved", approvalScope: "Rotables, Avionics & Airframe (FAA/EASA)",
        approvalExpiry: daysFromNow(240), notes: "Tier-1 distributor",
        createdAt: daysAgo(90), updatedAt: daysAgo(5),
      },
      {
        id: "demo-as-2", companyId: CID, name: "Satair Airbus Services (Dubai Hub)",
        contactEmail: "dxb.desk@satair.com", contactPhone: "+971 4 299 4410",
        approvalStatus: "approved", approvalScope: "Airbus OEM & Expendables",
        approvalExpiry: daysFromNow(310), notes: "Same-day DXB→DAR cargo",
        createdAt: daysAgo(80), updatedAt: daysAgo(6),
      },
      {
        id: "demo-as-3", companyId: CID, name: "Nairobi Aero Components Ltd",
        contactEmail: "sales@nairobiaero.co.ke", contactPhone: "+254 20 600 4192",
        approvalStatus: "pending", approvalScope: "Cessna Caravan & Regional Consumables",
        approvalExpiry: null, notes: "QA audit scheduled",
        createdAt: daysAgo(14), updatedAt: daysAgo(2),
      },
    ],
    certifications: [
      { id: "demo-sc-1", companyId: CID, supplierId: "demo-as-1", type: "ASA-100", reference: "ASA-100-UK-4418", expiry: daysFromNow(240), createdAt: daysAgo(90) },
      { id: "demo-sc-2", companyId: CID, supplierId: "demo-as-2", type: "EASA Part-145", reference: "EASA.145.0882", expiry: daysFromNow(310), createdAt: daysAgo(80) },
    ],
  }
}

export function getDemoAngaLocations(): (typeof angaLocations.$inferSelect)[] {
  return [
    { id: "demo-loc-1", companyId: CID, warehouse: "JNIA Bonded Vault", zone: "A-ROTABLE", rack: "R01", shelf: "S2", bin: "B04", customsZone: "BONDED", isActive: true, createdAt: daysAgo(60), updatedAt: daysAgo(5) },
    { id: "demo-loc-2", companyId: CID, warehouse: "JNIA Bonded Vault", zone: "B-AOG", rack: "R02", shelf: "S1", bin: "B01", customsZone: "BONDED", isActive: true, createdAt: daysAgo(60), updatedAt: daysAgo(5) },
    { id: "demo-loc-3", companyId: CID, warehouse: "Dar Main Hangar", zone: "C-EXPEND", rack: "R04", shelf: "S3", bin: "B12", customsZone: "DUTY_PAID", isActive: true, createdAt: daysAgo(45), updatedAt: daysAgo(3) },
    { id: "demo-loc-4", companyId: CID, warehouse: "Kigamboni Free Zone", zone: "FZ-TOOLING", rack: "T01", shelf: "S1", bin: "B03", customsZone: "FREE_ZONE", isActive: true, createdAt: daysAgo(30), updatedAt: daysAgo(2) },
  ]
}

export function getDemoAngaStockUnits(): (typeof angaStockUnits.$inferSelect)[] {
  return [
    {
      id: "demo-su-1", companyId: CID, partId: "demo-ap-1", serial: "SN-PWC-88412", lotNumber: null,
      quantity: 1, shelfLifeExpiry: null, locationId: "demo-loc-1", condition: "SV", ownership: "OWNED",
      customsStatus: "BONDED", availability: "AVAILABLE", tsnHours: 4120, csnCycles: 2890, tsoHours: 0, csoCycles: 0,
      lastShopVisitAt: daysAgo(45), warrantyExpiresAt: daysFromNow(320), notes: "FAA 8130-3 dual release on file",
      createdAt: daysAgo(10), updatedAt: daysAgo(1),
    },
    {
      id: "demo-su-2", companyId: CID, partId: "demo-ap-2", serial: "SN-SAF-44109", lotNumber: null,
      quantity: 1, shelfLifeExpiry: null, locationId: "demo-loc-2", condition: "OH", ownership: "OWNED",
      customsStatus: "BONDED", availability: "ALLOCATED", tsnHours: 8910, csnCycles: 6120, tsoHours: 0, csoCycles: 0,
      lastShopVisitAt: daysAgo(20), warrantyExpiresAt: daysFromNow(345), notes: "Allocated to Precision Air 5H-PWG",
      createdAt: daysAgo(6), updatedAt: daysAgo(1),
    },
    {
      id: "demo-su-3", companyId: CID, partId: "demo-ap-4", serial: null, lotNumber: "LOT-PKR-2611",
      quantity: 25, shelfLifeExpiry: daysFromNow(540), locationId: "demo-loc-3", condition: "NE", ownership: "OWNED",
      customsStatus: "DUTY_PAID", availability: "QUARANTINE", tsnHours: null, csnCycles: null, tsoHours: null, csoCycles: null,
      lastShopVisitAt: null, warrantyExpiresAt: null, notes: "Awaiting receiving QA inspection",
      createdAt: daysAgo(1), updatedAt: daysAgo(1),
    },
  ]
}

export function getDemoAngaRfqs(): {
  rfqs: (typeof angaRfqs.$inferSelect)[]
  items: (typeof angaRfqItems.$inferSelect)[]
} {
  return {
    rfqs: [
      { id: "demo-rfq-1", companyId: CID, number: "RFQ-2026-1041", customerId: "demo-ac-1", source: "aog_desk", status: "quoted", aircraftReg: "5H-TCF", requiredBy: hoursFromNow(12), aogFlag: true, notes: "A220 Pack Valve urgent HTDA", createdAt: hoursAgo(10), updatedAt: hoursAgo(8) },
      { id: "demo-rfq-2", companyId: CID, number: "RFQ-2026-1042", customerId: "demo-ac-2", source: "email", status: "new", aircraftReg: "5H-PWG", requiredBy: daysFromNow(3), aogFlag: false, notes: "ATR 72 actuator quote", createdAt: hoursAgo(4), updatedAt: hoursAgo(4) },
      { id: "demo-rfq-3", companyId: CID, number: "RFQ-2026-1039", customerId: "demo-ac-3", source: "aog_desk", status: "won", aircraftReg: "5H-FLM", requiredBy: daysAgo(1), aogFlag: true, notes: "PT6A FCU replacement", createdAt: daysAgo(2), updatedAt: daysAgo(1) },
    ],
    items: [
      { id: "demo-ri-1", companyId: CID, rfqId: "demo-rfq-1", partId: "demo-ap-3", pnFreeText: "3289562-5", quantity: 1, conditionAcceptable: "OH,SV,NE", createdAt: hoursAgo(10) },
      { id: "demo-ri-2", companyId: CID, rfqId: "demo-rfq-2", partId: "demo-ap-2", pnFreeText: "D23192000-4", quantity: 1, conditionAcceptable: "OH,SV", createdAt: hoursAgo(4) },
      { id: "demo-ri-3", companyId: CID, rfqId: "demo-rfq-3", partId: "demo-ap-1", pnFreeText: "3041781-01", quantity: 1, conditionAcceptable: "SV,OH", createdAt: daysAgo(2) },
    ],
  }
}

export function getDemoAngaQuotes(): {
  quotes: (typeof angaQuotes.$inferSelect)[]
  items: (typeof angaQuoteItems.$inferSelect)[]
} {
  return {
    quotes: [
      {
        id: "demo-qt-1", companyId: CID, number: "QT-2026-0612", rfqId: "demo-rfq-1", customerId: "demo-ac-1",
        version: 2, previousVersionId: null, status: "sent", currency: "USD", fxRate: 1, fxBufferPercent: 0,
        validUntil: daysFromNow(7), subtotalMinor: 1485000, marginTotalMinor: 267300, totalMinor: 1752300,
        notes: "Includes DXB→DAR airfreight & TRA clearance", createdAt: hoursAgo(8), updatedAt: hoursAgo(7),
      },
      {
        id: "demo-qt-2", companyId: CID, number: "QT-2026-0609", rfqId: "demo-rfq-3", customerId: "demo-ac-3",
        version: 1, previousVersionId: null, status: "accepted", currency: "USD", fxRate: 1, fxBufferPercent: 0,
        validUntil: daysFromNow(5), subtotalMinor: 892000, marginTotalMinor: 160560, totalMinor: 1052560,
        notes: "Approved by Coastal Aviation Engineering", createdAt: daysAgo(2), updatedAt: daysAgo(1),
      },
    ],
    items: [
      {
        id: "demo-qi-1", companyId: CID, quoteId: "demo-qt-1", partId: "demo-ap-3", pnFreeText: "3289562-5",
        description: "A220 Air Cycle Machine Pack Valve (OH / EASA Form 1)", quantity: 1,
        partCostMinor: 1240000, freightMinor: 115000, dutyVatMinor: 65000, clearanceFeeMinor: 40000, handlingMinor: 25000,
        marginPercent: 18, lineCostMinor: 1485000, marginMinor: 267300, sellPriceMinor: 1752300, createdAt: hoursAgo(8),
      },
      {
        id: "demo-qi-2", companyId: CID, quoteId: "demo-qt-2", partId: "demo-ap-1", pnFreeText: "3041781-01",
        description: "PT6A-114A Fuel Control Unit (SV / FAA 8130-3)", quantity: 1,
        partCostMinor: 760000, freightMinor: 68000, dutyVatMinor: 32000, clearanceFeeMinor: 22000, handlingMinor: 10000,
        marginPercent: 18, lineCostMinor: 892000, marginMinor: 160560, sellPriceMinor: 1052560, createdAt: daysAgo(2),
      },
    ],
  }
}

export function getDemoAngaAog(): {
  cases: (typeof angaAogCases.$inferSelect)[]
  milestoneEvents: (typeof angaAogMilestoneEvents.$inferSelect)[]
  pauseEvents: (typeof angaAogPauseEvents.$inferSelect)[]
} {
  return {
    cases: [
      {
        id: "demo-aog-1", companyId: CID, rfqId: "demo-rfq-1", customerId: "demo-ac-1",
        aircraftReg: "5H-TCF", aircraftType: "Airbus A220-300", operator: "Air Tanzania", station: "HTDA",
        pnRequired: "3289562-5", criticality: "critical", assignedOfficerId: null,
        currentMilestone: "IN_FLIGHT", openedAt: hoursAgo(11), targetResolutionAt: hoursFromNow(7),
        notes: "On EK725 DXB→DAR AWB 176-88419201", createdAt: hoursAgo(11), updatedAt: hoursAgo(2),
      },
      {
        id: "demo-aog-2", companyId: CID, rfqId: "demo-rfq-2", customerId: "demo-ac-2",
        aircraftReg: "5H-PWG", aircraftType: "ATR 72-500", operator: "Precision Air", station: "HTKJ",
        pnRequired: "D23192000-4", criticality: "high", assignedOfficerId: null,
        currentMilestone: "CUSTOMS_CLEARED", openedAt: hoursAgo(18), targetResolutionAt: hoursFromNow(6),
        notes: "Cleared TRA JNIA — courier en route to Kilimanjaro", createdAt: hoursAgo(18), updatedAt: hoursAgo(1),
      },
      {
        id: "demo-aog-3", companyId: CID, rfqId: "demo-rfq-3", customerId: "demo-ac-3",
        aircraftReg: "5H-FLM", aircraftType: "Cessna 208B", operator: "Coastal Aviation", station: "HTZA",
        pnRequired: "3041781-01", criticality: "critical", assignedOfficerId: null,
        currentMilestone: "PART_LOCATED", openedAt: hoursAgo(26), targetResolutionAt: hoursAgo(2),
        notes: "Awaiting final operator PO signature", createdAt: hoursAgo(26), updatedAt: hoursAgo(4),
      },
    ],
    milestoneEvents: [
      { id: "demo-me-1", companyId: CID, caseId: "demo-aog-1", milestone: "REQUEST_RECEIVED", reachedAt: hoursAgo(11), createdAt: hoursAgo(11) },
      { id: "demo-me-2", companyId: CID, caseId: "demo-aog-1", milestone: "IN_FLIGHT", reachedAt: hoursAgo(3), createdAt: hoursAgo(3) },
      { id: "demo-me-3", companyId: CID, caseId: "demo-aog-2", milestone: "CUSTOMS_CLEARED", reachedAt: hoursAgo(1), createdAt: hoursAgo(1) },
    ],
    pauseEvents: [
      { id: "demo-pe-1", companyId: CID, caseId: "demo-aog-2", reason: "CUSTOMS_QUERY", pausedAt: hoursAgo(9), resumedAt: hoursAgo(7), createdAt: hoursAgo(9) },
    ],
  }
}

export function getDemoAngaReceiving(): {
  receipts: (typeof angaGoodsReceipts.$inferSelect)[]
  lines: (typeof angaGoodsReceiptLines.$inferSelect)[]
} {
  return {
    receipts: [
      { id: "demo-gr-1", companyId: CID, supplierId: "demo-as-1", poReference: "PO-ANGA-2026-308", receivedAt: daysAgo(1), receivedByUserId: null, notes: "DHL Express AWB 4419200192", createdAt: daysAgo(1), updatedAt: daysAgo(1) },
      { id: "demo-gr-2", companyId: CID, supplierId: "demo-as-2", poReference: "PO-ANGA-2026-311", receivedAt: daysAgo(3), receivedByUserId: null, notes: "Emirates SkyCargo DXB→DAR", createdAt: daysAgo(3), updatedAt: daysAgo(2) },
    ],
    lines: [
      { id: "demo-grl-1", companyId: CID, receiptId: "demo-gr-1", stockUnitId: "demo-su-1", inspectionOutcome: "accepted", inspectedByUserId: null, inspectedAt: hoursAgo(14), inspectionNotes: "FAA 8130-3 verified", putawayLocationId: "demo-loc-1", putawayAt: hoursAgo(13), createdAt: daysAgo(1), updatedAt: hoursAgo(13) },
      { id: "demo-grl-2", companyId: CID, receiptId: "demo-gr-1", stockUnitId: "demo-su-3", inspectionOutcome: "pending", inspectedByUserId: null, inspectedAt: null, inspectionNotes: null, putawayLocationId: null, putawayAt: null, createdAt: daysAgo(1), updatedAt: daysAgo(1) },
      { id: "demo-grl-3", companyId: CID, receiptId: "demo-gr-2", stockUnitId: "demo-su-2", inspectionOutcome: "accepted", inspectedByUserId: null, inspectedAt: daysAgo(2), inspectionNotes: "EASA Form 1 verified", putawayLocationId: "demo-loc-2", putawayAt: daysAgo(2), createdAt: daysAgo(3), updatedAt: daysAgo(2) },
    ],
  }
}

export const DEMO_STORE_STATS = {
  totalOrders: 38,
  totalRevenue: 46850000,
  monthOrders: 14,
  monthRevenue: 18420000,
  totalProducts: 64,
  pendingOrders: 4,
  recentOrders: [
    { id: "demo-ord-1", orderNumber: "ORD-2026-0184", customerName: "Kilimanjaro Logistics Ltd", total: 2450000, status: "processing", createdAt: daysAgo(1).toISOString() },
    { id: "demo-ord-2", orderNumber: "ORD-2026-0183", customerName: "Amani Safari Expeditions", total: 1380000, status: "shipped", createdAt: daysAgo(2).toISOString() },
    { id: "demo-ord-3", orderNumber: "ORD-2026-0181", customerName: "Mwanza Fleet Motors", total: 4120000, status: "delivered", createdAt: daysAgo(4).toISOString() },
  ],
}

export const DEMO_GMS_STATS = {
  activeJobs: 5,
  completedToday: 3,
  pendingJobs: 2,
  overdueJobs: 1,
  vehiclesInBay: 4,
  lowPartsCount: 2,
  totalCustomers: 18,
  totalVehicles: 26,
}

export function getDemoAnalytics(nowDate = now()) {
  const months: string[] = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1)
    months.push(`${String(d.getMonth() + 1).padStart(2, "0")}`)
  }
  const totals = [14200000, 16850000, 15900000, 19400000, 21100000, 24650000]
  return {
    monthlyRevenue: months.map((month, i) => ({ month, total: totals[i] })),
    revThis: 24650000,
    revLast: 21100000,
    jobsThis: 28,
    jobsLast: 23,
    statusCounts: { pending: 3, in_progress: 6, awaiting_parts: 2, completed: 9, invoiced: 8 },
  }
}
