# ANGA PartsOS — Product Requirements Document

**Product:** ANGA PartsOS — Aviation Spare Parts Sales, Rental & Consignment Platform
**Owner:** Aleka Holdings Limited / ANGA (working name)
**Market:** Tanzania & East Africa (EAC), expanding to COMESA corridors
**Version:** 1.0 (Draft for build)
**Date:** July 2026
**Status:** Ready for Claude Code implementation

---

## 1. Why this system exists

The ANGA business plan has three revenue lines that all run on the same physical and regulatory base:

| Business line | Deck name | What it really is | Software it demands |
|---|---|---|---|
| Line 1 | The rush-parts service | AOG expedite: source → buy/borrow → fly in → clear customs → deliver, billed as fee + freight markup | AOG case desk with SLA clock, RFQ/quote engine, customs job tracking |
| Line 2 | The everyday-parts shop | Distributor of consumables/expendables from own bonded stock | Inventory + quote-to-cash + traceability + POS/webshop |
| Line 3 | The big-makers' store | OEM consignment + rotable exchange/loan/rental pool | Consignment accounting, serialized rotable tracking, core control, rental billing |

Line 3 is the profit prize, and it is also **the line that cannot exist without software**. An OEM will not consign $2m of rotables to a Dar es Salaam warehouse on the strength of a spreadsheet. They require serialized, auditable, real-time stock visibility with certificate control. **The software is not overhead here — it is the qualifying credential for the highest-margin business line.**

Equally, the deck's own competitive moat argument ("approved store + fast clearing licence + proof parts are genuine + airline trust") maps directly onto four software capabilities: **WMS, customs integration, certificate/traceability vault, and customer portal**. PartsOS is the moat, rendered in code.

### 1.1 The one-sentence product definition

> A multi-tenant, bonded-warehouse-aware aviation parts platform that lets ANGA **sell**, **rent/exchange/loan**, and **hold on consignment** serialized and batch-tracked aircraft parts, with full airworthiness traceability and East African customs clearance built into the same transaction flow.

---

## 2. Competitive landscape — what the key players do

Research current as of July 2026. This is the "don't reinvent, don't blindly copy" reference.

### 2.1 Aviation aftermarket ERPs (the direct functional benchmark)

| Vendor | Positioning | What to learn from them | Why not just buy it |
|---|---|---|---|
| **Pentagon 2000SQL** (Pentagon 2000 Software) | 40+ years, described as a de-facto standard for aerospace/defence materials management; ~1,000+ clients; newer web layer "Pentagon UpStream" with AI RFQ-to-quote | Depth of quality-control and regulatory-forms modules; exchange/core logic | Licence + implementation cost, US-centric, no EAC customs, no TRA/TZS/mobile-money |
| **Quantum Control** (Component Control, a CAMP Systems company) | ~2,000 clients; the incumbent for MRO + parts distribution; next-gen platform CAMP Aviate; bundles StockMarket.aero listing service | Module architecture (CRM → quote → repair → sales → shipping → invoicing) and traceability form generation | Legacy UX, heavy implementation, priced for US/EU distributors |
| **AvSight** | Cloud, built on Salesforce, 75+ clients incl. Willis Lease, KP Aviation, TrueAero | Modern cloud UX; CRM-native; extensibility model | Salesforce licence stack; over-configured for a 5-user startup |
| **ERP.Aero** | Cloud, 4–8 week implementation, direct API integrations to ILS, PartsBase, Locatory; consolidates inbound RFQs into one queue and auto-quotes from pricing rules | **The single best pattern to copy: unified inbound RFQ queue + rules-based auto-quote** | Subscription cost in USD, no local compliance |
| **CorePilot** | Cloud-native aftermarket ERP, ~$250/user/month, integrates ILS, PartsBase, Locatory, SkySelect, AeroXchange, Salesforce; SOC-2 | Integration breadth as a checklist | Per-user pricing punishes a growing team |
| **Smart145** | Founded 2018, month-to-month no contract; covers inventory, RFQ/quote, **exchange management, consignment tracking**, financials | Proof that exchange + consignment can be delivered in a lightweight product | Still US-shaped |
| **Ramco Aviation / TRAX / AMOS (Swiss-AS) / IFS Maintenix / Ultramain / Rusada** | Airline & big-MRO M&E suites | Component/serial data model, TSN/CSN/TSO tracking, airworthiness directive logic | Wrong product category — these manage *aircraft*, ANGA manages *stock* |
| **Veryon, Corridor, EBis, CAFAM, AvPro, LogisticsMRO, Power Aero Suites, VistaSuite (Ambry Hill)** | Mid-market MRO/GA | RFQ automation patterns (Ambry Hill holds patents in this area) | Category adjacency |

### 2.2 Marketplaces / listing networks (integration targets, not competitors)

| Platform | Role | ANGA action |
|---|---|---|
| **ILS (Inventory Locator Service)** — CAMP company, "ILSmart" | One of the two largest global locator services, 40+ years | Phase 3 listing sync (sell) + sourcing (buy) |
| **PartsBase** — "PBLocator", 90m+ parts, 30+ years | The other of the top two | Phase 3 |
| **Locatory.com** (Avia Solutions Group) | #3 locator; adds shipping/logistics + 24/7 AOG support + "Amber AI" RFQ scanning; suppliers in 150+ countries; strong EMEA/Africa reach | **Phase 1 sourcing partner** — closest fit for the AOG desk |
| **AeroXchange** | Airline-driven order automation network | Phase 3, once airline customers demand it |
| **ePlane (ePlaneAI)** | AI-first, free for suppliers, growing outside US, transactional not just RFQ | Phase 2 — cheapest entry to global demand |
| **StockMarket.aero** | Listing service bundled with Quantum Control | Ignore unless we adopt Quantum |
| **Rotabull** | Middleware: syncs one inventory file out to ILS, PartsBase, AeroXchange, ePlane and pulls RFQs back in; tiered subscription | **Strategic shortcut** — buy Rotabull instead of building 5 marketplace adapters; PartsOS just needs one clean outbound inventory feed + inbound RFQ webhook |

**Design consequence:** PartsOS must expose (a) a **canonical inventory export** in a marketplace-friendly shape and (b) a **generic inbound RFQ ingestion endpoint**. Then any of ILS / PartsBase / Locatory / Rotabull can be plugged in without touching core code.

### 2.3 Rental / equipment-hire software (the "renting" half of the brief)

| Vendor | Learn from |
|---|---|
| **Wynne Systems RentalMan** | Enterprise rental ERP: fleet acquisition → depreciation → **rate management** → contract admin → cycle billing → disposal; handles meter-based charges, fuel surcharges, environmental fees, **tiered rates that change with duration** |
| **Texada** (merged with InTempo) | Heavy-equipment rental: utilisation analytics, fleet readiness, automated recurring billing for long-term contracts, AI-assisted inspections, mobile field workflows |
| **Point of Rental** | Broad-market rental, tiered products, strong counter/POS workflow |
| **MCS-rm** | UK/EMEA rental lifecycle quote→invoice; asset utilisation & cost minimisation focus |
| **EZRentOut, Booqable, Rentman, Quipli, HireHop, Alert EasyPro** | SMB rental UX: online booking, availability calendar, deposits, damage waivers — the right complexity level for ANGA's GSE/tooling rental |

**Design consequence:** ANGA's "renting" is actually **three different contract shapes** and generic rental software handles only the third:

1. **Exchange** (aviation-specific) — customer gets a serviceable unit, returns their unserviceable "core" within N days; billed as exchange fee + actual repair cost of the core, with a BER (beyond economic repair) ceiling and a **core-not-returned → converts to outright sale** rule.
2. **Loan / short-term lease of a rotable** — daily or monthly rate, minimum period, return-in-same-condition, damage assessment, security deposit or bank guarantee.
3. **Straight equipment rental** — GSE, tooling, engine stands, test sets, jacks: daily/weekly/monthly rate card, availability calendar, delivery/collection, damage waiver. This is where RentalMan/Texada patterns apply directly.

### 2.4 Aviation-specific rental/pool operators (the business model reference)

Honeywell runs 25,000+ line-replaceable units available for **loan under warranty, rental once warranty expires**. Avtrade dispatches "sale, loan or exchange" 24/7 with guaranteed traceability and OEM/approved-workshop release certification. Skylink offers outright / exchange / short-term lease across 250,000+ line items. STS Component Solutions and similar players take airline rotable stock **on consignment and build loan/exchange pools on the consignor's behalf** — precisely ANGA's Line 3.

**Design consequence:** consignment and rental are not separate products. A single consigned unit must be able to be *sold*, *exchanged*, or *loaned*, with the settlement split flowing back to the consignor differently in each case. The data model must make ownership orthogonal to transaction type.

### 2.5 What nobody in that list has

- EAC Customs Management Act workflow, TANCIS declarations, bonded-warehouse regimes, RCTG bond guarantees
- TRA VAT/EFD-VFD fiscal receipting and TZS/USD dual-currency invoicing
- Mobile money settlement (M-Pesa, Tigo Pesa, Airtel Money, Selcom) and Digicash
- Duty-suspension handling for airworthiness-certified parts (the EAC analogue of the UK/EU "airworthiness scheme", where duty relief is conditional on holding a valid authorised release certificate)
- WhatsApp-first AOG communication, which is how East African aviation ops actually runs

**This is the wedge.** PartsOS should be roughly 70% of Smart145's functional depth plus 100% of the East African compliance layer that none of them will ever build.

---

## 3. Goals and non-goals

### 3.1 Goals (v1 = 12 months)

| # | Goal | Measure |
|---|---|---|
| G1 | Run the AOG desk end-to-end in one system | 100% of AOG cases have a case record; median request→quote ≤ 30 min |
| G2 | Make bonded stock auditable to OEM/consignor standard | Any unit's location, condition, ownership, customs status and certificate chain retrievable in ≤ 3 clicks; monthly consignor statement generated automatically |
| G3 | Support all five transaction types on one inventory | Sale, exchange, loan, rental, consignment-sale all transactable without spreadsheets |
| G4 | Zero certificate-less shipments | 0 outbound shipments of certified parts without a linked, valid release document |
| G5 | Customs clearance visible inside the parts transaction | Every import line links to a declaration + bond/exemption reference; clearance status on the customer portal |
| G6 | Cash discipline | Automated cycle billing for rentals/loans; core-return ageing report; DSO tracked |
| G7 | Customer self-service | Airlines can raise an RFQ, see quote, track AOG case, download certs and invoices without phoning |

### 3.2 Explicit non-goals for v1

- Not an M&E / CAMO system (no aircraft maintenance programme, AD/SB compliance tracking, or flight logs) — integrate with the customer's AMOS/TRAX instead
- Not a Part 145 repair-station shop-floor system (no work orders, labour tickets, or task cards). Repairs are *outsourced*: PartsOS tracks the repair order to the vendor, not the work inside it
- Not a full general ledger. PartsOS owns AR/subledger and pushes journals to accounting (QuickBooks/Odoo/Zoho/Sage)
- Not a freight forwarding TMS. It consumes rates and tracking; it does not do carrier tendering
- No custom-built marketplace adapters in v1 (use Rotabull or a single manual export)

---

## 4. Personas

| Persona | Role | Primary screens | Success looks like |
|---|---|---|---|
| **Amina — AOG Desk Officer** (24/7 shift) | Takes the emergency call, sources the part, gets it moving | AOG case board, sourcing panel, quick-quote | Quote out in under 30 min at 03:00 without waking anyone |
| **Joseph — Sales / Account Manager** | Owns airline relationships, quotes stock sales & rentals | RFQ queue, quote builder, customer 360 | Auto-quote suggestion accepted with 2 edits |
| **Neema — Storekeeper / Warehouse** | Receive, inspect, bin, pick, pack, ship | Mobile receiving & inspection, pick list, bin scan | Never touches a keyboard; scans everything |
| **Baraka — Quality / Airworthiness Officer** | Owns certificate integrity, quarantine, supplier approval | Cert vault, quarantine queue, supplier AVL | No shipment leaves without a valid tag |
| **Grace — Customs & Compliance Officer** | Declarations, bonds, exemptions, warehouse returns | Customs job board, bond ledger, warehouse register | Bonded register reconciles to TRA on demand |
| **Rehema — Finance** | Invoices, cycle billing, consignor settlement, collections | Billing runs, AR ageing, consignment statements | Monthly consignor statements generated, not assembled |
| **David — Airline Customer** (portal) | Needs a part now; needs papers for the audit | Portal: RFQ, quote approval, AOG tracker, cert download | Self-serves at 02:00 |
| **OEM/Consignor — Partner** (portal) | Owns stock sitting in ANGA's warehouse | Consignor portal: stock, movements, ageing, settlement | Trusts ANGA enough to double the consignment |
| **Viden — Executive** | Capital allocation across the three lines | Dashboards: margin by line, utilisation, AOG SLA, stock ageing | Sees which of the three businesses is actually earning |

---

## 5. Domain model & glossary

### 5.1 Core concepts

**Part Master** — the catalogue definition of a part number. Attributes: PN, manufacturer/CAGE code, description, ATA chapter, UOM, alternates & supersessions, NHA (next higher assembly), serialised?, rotable?, shelf-life controlled?, hazmat class (incl. the "never touch" list — oxygen generators, explosive devices), HS/HTS code, ITAR/export-control flag, default lead time.

**Stock Unit** — a physical thing on a shelf. Serialised units are 1:1 with a serial number; batch/lot units carry quantity. Every stock unit simultaneously carries **four independent statuses**, and conflating them is the single most common design mistake:

| Axis | Values |
|---|---|
| **Condition** | NE (new), NS (new surplus), OH (overhauled), SV (serviceable), IN (inspected/tested), RP (repairable), AR (as removed), US (unserviceable), SCRAP |
| **Ownership** | OWNED, CONSIGNED (consignor owns), CUSTOMER_OWNED (in for repair/return), POOL (shared pool asset), LOANED_IN |
| **Customs status** | BONDED, DUTY_PAID, TEMPORARY_IMPORT, IN_TRANSIT, EXPORTED, DUTY_SUSPENDED_AIRWORTHINESS |
| **Availability** | AVAILABLE, RESERVED, ALLOCATED, ON_LOAN, IN_REPAIR, QUARANTINE, SOLD, SCRAPPED |

**Certificate** — an authorised release document attached to a stock unit: FAA 8130-3, EASA Form 1, UK CAA Form 1, TCCA Form One, CASA Form 1, ANAC F-100-01, or a Certificate of Conformance. Plus **ATA Spec 106** material certification / trace forms, teardown reports, and non-incident / non-government / non-military-use statements for used material. ATA Spec 2000 Chapter 16 defines the electronic exchange format for authorised release certificates and is recognised by FAA/EASA/TCCA as an acceptable electronic method — PartsOS stores certificates in a Ch.16-compatible structure so that e-certs are a configuration change, not a rewrite.

**Trace chain** — proof of custody from a regulated source (OEM, OEM-approved repair agency, or certificated airline) through every subsequent owner to ANGA. Airlines' material certification requirements (e.g. British Airways X890-style) demand trace to the OEM or a certificated operator, plus non-incident statements for used parts. PartsOS models this as a linked list of ownership events with documents attached at each hop.

**Rotable** — a repairable serialised unit with life data: TSN/CSN (time/cycles since new), TSO/CSO (since overhaul), last shop visit, next due, warranty window.

**Core** — the unserviceable unit a customer owes back after an exchange.

**Consignment agreement** — terms under which a consignor's stock sits in ANGA's warehouse: revenue split or fixed handling fee, minimum sale price, ageing/return rules, insurance, reporting cadence.

**AOG case** — the SLA-governed container for an aircraft-on-ground event.

**Customs job** — the declaration/clearance workstream attached to an inbound or outbound movement.

### 5.2 The five transaction types (this is the heart of the product)

| Type | Ownership moves? | Core owed? | Billing shape | Return? |
|---|---|---|---|---|
| **Outright sale** | Yes, permanently | No | One-time price | No |
| **Exchange** | Yes (unit out), core in | **Yes** — core due in N days | Exchange fee + assessed repair cost of core, capped at BER ceiling; core-not-returned converts to outright sale at list | Core only |
| **Loan** | No | No | Daily/monthly rate, minimum period, often free under warranty (Honeywell pattern) | Same unit |
| **Rental / short lease** | No | No | Rate card with duration tiers, cycle-billed, deposit/bank guarantee, damage waiver | Same unit, condition-assessed |
| **Consignment sale** | Consignor → customer | Depends | Customer pays ANGA; ANGA settles consignor net of split | No |

**Critical invariant:** transaction type is orthogonal to ownership. A *consigned* rotable can be *loaned*. An *owned* expendable can only be *sold*. The engine must enforce a policy matrix, not hardcode paths.

---

## 6. Functional requirements

Modules are numbered M1–M14. Each requirement is tagged **[P1]** (v1 must-have, Phase 1–2), **[P2]** (Phase 3), **[P3]** (Phase 4+).

### M1 — Part Master & Catalogue

- **M1.1 [P1]** CRUD part master with PN normalisation (strip dashes/spaces for search, preserve display form)
- **M1.2 [P1]** Alternates, supersessions, and interchangeability (one-way vs two-way) — searching a superseded PN must surface the replacement
- **M1.3 [P1]** ATA chapter classification (ATA 100 chapter/section/subject) for browsing and reporting
- **M1.4 [P1]** Flags: serialised, rotable, shelf-life, hazmat/DG class, export-controlled, **prohibited** (oxygen generators, explosives — hard block on quoting and shipping)
- **M1.5 [P1]** HS code + duty/VAT treatment + airworthiness duty-suspension eligibility
- **M1.6 [P2]** Fleet applicability: link PN → aircraft type (ATR 42/72, DHC-8, B737NG, A320, CRJ, Cessna Caravan, PC-12) so stocking recommendations can be driven by the actual East African fleet mix
- **M1.7 [P2]** Bulk import from supplier catalogues (CSV/XLSX) with a mapping UI and dry-run diff
- **M1.8 [P3]** Illustrated Parts Catalogue document attachment / lookup

**Acceptance:** searching "AN960-10" returns the same result as "an960 10"; a superseded PN shows a supersession banner; a prohibited part cannot be added to a quote.

### M2 — Inventory & Warehouse (WMS)

- **M2.1 [P1]** Multi-location, multi-warehouse, bin-level (zone/rack/shelf/bin), with **bonded vs duty-paid zones physically separated** in the model
- **M2.2 [P1]** Serialised units tracked 1:1; batch/lot units with quantity, lot number, and shelf-life expiry
- **M2.3 [P1]** The four-axis status model (§5.1) with a legal state-transition machine; every transition writes an immutable audit event with user, timestamp, reason
- **M2.4 [P1]** Goods receipt → **incoming inspection** (dimensional/visual, documentation check, quantity) → accept / quarantine / reject → putaway
- **M2.5 [P1]** Quarantine queue owned by Quality; nothing leaves quarantine without QA sign-off (e-signature)
- **M2.6 [P1]** Pick / pack / ship with barcode or QR scan at every touch; ATA 300 packaging category recorded; ISPM-15 compliant wood packaging flag
- **M2.7 [P1]** Shelf-life & cure-date monitoring with 90/60/30-day alerts; auto-move to QUARANTINE on expiry
- **M2.8 [P1]** Cycle counting with variance approval workflow; full physical stocktake mode
- **M2.9 [P1]** Stock transfers between locations with in-transit state
- **M2.10 [P2]** Bonded warehouse register that reconciles to the customs declaration ledger (entry, dwell time, exit) — the "warehouse keeper to produce goods deposited" obligation under the Customs (Management and Tariff) Act
- **M2.11 [P2]** Min/max/reorder point per PN per location, with a suggested replenishment run
- **M2.12 [P2]** Slow-moving / obsolescence report and consignor ageing-return trigger
- **M2.13 [P3]** RFID or QR label printing (Spec 2000 Ch.9 AIDC-compatible bar code data)

**Acceptance:** a unit cannot go AVAILABLE from QUARANTINE without a QA user; expired shelf-life units disappear from availability automatically overnight; bonded register export ties to declarations with zero unmatched lines.

### M3 — Certificate & Traceability Vault

- **M3.1 [P1]** Upload/attach certificate documents to a stock unit with type, issuing authority, form number, issue date, tag date, expiry (if any), issuing organisation approval reference
- **M3.2 [P1]** Certificate types: FAA 8130-3, EASA Form 1, UK CAA Form 1, TCCA Form One, CASA Form 1, ANAC F-100-01, CofC, ATA 106 material cert, teardown report, non-incident statement
- **M3.3 [P1]** **Hard gate:** a shipment of a certified part cannot be confirmed unless a valid certificate of an accepted type is linked. Override requires Quality role + written reason + permanent audit entry
- **M3.4 [P1]** Trace chain: ordered list of ownership hops from regulated source → ANGA, each with supporting document; visual chain view
- **M3.5 [P1]** Auto-generate ANGA's own outbound **ATA 106 material certification form** as PDF, populated from the unit record and countersigned electronically
- **M3.6 [P2]** OCR-assisted certificate ingestion: extract PN, SN, form number, date, issuing org from a scanned 8130-3/Form 1 and pre-fill the record for human confirmation
- **M3.7 [P2]** Certificate validity rules engine (e.g. dual-release FAA/EASA detection; PMA vs OEM part flagging; used-part statements required)
- **M3.8 [P3]** ATA Spec 2000 Chapter 16 electronic authorised release certificate export/import

**Acceptance:** attempting to ship a certified unit without a cert produces a blocking error naming the missing document; the generated ATA 106 PDF passes a customer's document audit.

### M4 — Customers, Suppliers & Approved Vendor List

- **M4.1 [P1]** Customer records with credit limit, payment terms, currency, tax profile (VAT/TIN), delivery addresses, contacts, 24/7 escalation contacts
- **M4.2 [P1]** Customer **fleet registry** (registration, type, MSN, base) — drives applicability and stocking
- **M4.3 [P1]** Supplier records with approval status, scope, expiry, certifications on file (AS9120, ISO 9001, ASA-100 / FAA AC 00-56 accreditation), performance history
- **M4.4 [P1]** **Approved Vendor List gate:** a purchase order to an unapproved or expired supplier is blocked pending Quality override
- **M4.5 [P2]** Supplier scorecard: on-time delivery, documentation accuracy, quality escapes, TAT for repair vendors
- **M4.6 [P2]** Customer contract terms: pricing agreements, SLA tiers, priority levels, standing rental rates

### M5 — RFQ, Quoting & Sourcing

- **M5.1 [P1]** Unified inbound RFQ queue from **all channels**: portal, email parsing, WhatsApp, phone (manual entry), marketplace webhook — one board, one SLA clock (the ERP.Aero pattern)
- **M5.2 [P1]** Multi-line RFQ; per-line: PN, qty, condition acceptable, required date, aircraft reg, AOG flag
- **M5.3 [P1]** **Availability check** across own stock → consigned stock → repairable pool → forecast repair returns → external sourcing
- **M5.4 [P1]** Quote builder with cost build-up: part cost + freight + duty/VAT + clearance fee + handling + margin; margin visible to internal users only
- **M5.5 [P1]** Multi-currency quoting (USD/TZS/EUR) with FX rate snapshot at quote time and configurable FX buffer
- **M5.6 [P1]** Quote versioning, validity window, expiry, PDF generation, email/WhatsApp send, customer accept/decline in portal
- **M5.7 [P2]** **Rules-based auto-quote:** if PN is in stock and customer has a price agreement, generate a draft quote automatically within N minutes of RFQ receipt (the differentiator every modern competitor now claims)
- **M5.8 [P2]** Outbound sourcing RFQ to suppliers/marketplaces; response capture and side-by-side comparison
- **M5.9 [P2]** Price history and reference pricing per PN; last-sold, last-bought, average margin
- **M5.10 [P3]** Marketplace listing sync (inventory out, RFQs in) via Rotabull or direct ILS/PartsBase/Locatory APIs

**Acceptance:** an AOG RFQ arriving by WhatsApp appears on the same board as one from the portal within 60 seconds; auto-quote covers ≥50% of in-stock consumable RFQs.

### M6 — Sales Orders, Fulfilment & Shipping

- **M6.1 [P1]** Quote → sales order conversion with credit check (blocked if over limit, releasable by Finance)
- **M6.2 [P1]** Allocation & reservation of specific stock units; back-order handling
- **M6.3 [P1]** Pick list → pack → **document pack assembly** (invoice, packing list, certificate(s), ATA 106, DG declaration if applicable) → dispatch
- **M6.4 [P1]** Shipment record: carrier, AWB/tracking, incoterm, declared value, dimensions/weight, DG paperwork
- **M6.5 [P1]** Proof of delivery capture (signature/photo)
- **M6.6 [P2]** Dangerous goods workflow: IATA DGR classification, shipper's declaration generation, packaging instruction, hard block on prohibited items
- **M6.7 [P2]** Freight rate lookup and margin on freight (a real ANGA revenue line)
- **M6.8 [P2]** Returns / RMA with reason codes and restocking rules

### M7 — Rental, Exchange & Loan Engine — (the "renting" core)

This module is the highest-complexity, highest-differentiation part of the build. Nothing generic exists for it in East Africa.

**7A — Rate cards & pricing**
- **M7.1 [P1]** Rate card per PN or per part class: daily / weekly / monthly rates, **duration-tier pricing** (rate drops at 7/30/90 days), minimum rental period, minimum charge
- **M7.2 [P1]** Charge components: base rate, delivery/collection, damage waiver, insurance, late-return penalty, cleaning/inspection fee, extension rate
- **M7.3 [P2]** Customer-specific negotiated rates and standing agreements

**7B — Availability & booking**
- **M7.4 [P1]** Availability calendar per serialised unit: booked, on hire, in transit, in repair, blocked for maintenance
- **M7.5 [P1]** Reservation with hold expiry; conflict prevention (no double-booking a serial)
- **M7.6 [P2]** Forecast availability including units due back from repair (TAT-based)

**7C — Contract lifecycle**
- **M7.7 [P1]** Agreement types: EXCHANGE, LOAN, RENTAL, LEASE. Each with its own required fields and state machine
- **M7.8 [P1]** Out-hire: condition report + photos at dispatch, meter/hours reading if applicable, e-signed contract
- **M7.9 [P1]** Extensions, early return, swap-out
- **M7.10 [P1]** Return: inspection, condition assessment vs out-hire report, damage charge raising, restocking
- **M7.11 [P1]** Security: deposit, bank guarantee, or credit hold; released on clean return

**7D — Core control (exchange-specific)**
- **M7.12 [P1]** Core due register: core PN/SN expected, due date, days outstanding, value at risk
- **M7.13 [P1]** Escalation ladder: reminders at T-7, T-0, T+7; automatic conversion to **outright sale at list price** at T+N per contract
- **M7.14 [P1]** Core receipt → inspection → repair routing → return to serviceable pool
- **M7.15 [P1]** BER handling: if repair estimate exceeds the agreed ceiling, trigger customer decision (pay excess / convert to sale / scrap)

**7E — Billing**
- **M7.16 [P1]** Automated **cycle billing** run (daily/weekly/monthly) generating invoices for all active hires, with proration, part-period rules, and stop-billing on return date
- **M7.17 [P1]** Free-loan-under-warranty logic (bill $0 but track utilisation) — the Honeywell model
- **M7.18 [P2]** Revenue recognition split: rental revenue vs damage vs freight vs waiver
- **M7.19 [P2]** Utilisation analytics per unit: days on hire / days owned, revenue per unit, payback vs acquisition cost

**Acceptance:** a 45-day rental spanning three months produces three correct prorated invoices without manual intervention; an unreturned core auto-converts to a sales invoice on day N+1; no serial can be on two active contracts at once.

### M8 — Consignment & Pool Management — (Line 3 enabler)

- **M8.1 [P1]** Consignment agreement record: consignor, effective/expiry dates, commercial model (revenue share % / fixed handling fee / storage fee), minimum sale price, currency, settlement cadence, ageing-return period, insurance responsibility
- **M8.2 [P1]** Consigned stock is fully segregated in the model: never counted as ANGA inventory value, never available for ANGA's own use without a conversion event
- **M8.3 [P1]** Any transaction on a consigned unit generates a **consignor liability line** at the moment of the event
- **M8.4 [P1]** **Consignor portal:** live stock list, movements, ageing, transactions, downloadable statements
- **M8.5 [P1]** Automated monthly consignor statement + settlement file (units sold/hired, gross, ANGA share, net due, storage fees)
- **M8.6 [P2]** Consignment replenishment recommendations back to the consignor based on demand data — the "you should stock these five PNs here" report that wins the next consignment
- **M8.7 [P2]** Pool management: multiple operators drawing from a shared pool, pool depth by PN, per-participant draw/return balance, exchange-fee settlement across participants
- **M8.8 [P2]** Ageing/return workflow: units past the agreed period flagged for return or price renegotiation
- **M8.9 [P3]** Consignor API for direct system-to-system stock visibility (what an OEM will eventually demand)

**Acceptance:** an OEM auditor can log into the consignor portal and reconcile every unit to a physical location and every movement to a document, unaided.

### M9 — AOG Desk & SLA Engine — (Line 1 enabler)

- **M9.1 [P1]** AOG case record: aircraft reg/type, operator, station, PN required, criticality, opened-at, target resolution, assigned officer
- **M9.2 [P1]** **SLA clock** with defined milestones: request received → part located → quote issued → customer approved → PO placed → collected → in-flight → landed → **customs cleared** → delivered. Each with target and actual timestamps
- **M9.3 [P1]** Clock **pause reasons** (awaiting customer approval, public holiday, carrier delay) with resumption — otherwise the SLA metric is meaningless
- **M9.4 [P1]** Escalation: automatic notification to supervisor/management when a milestone is breached
- **M9.5 [P1]** Case timeline with every action, message and document in one thread
- **M9.6 [P1]** 24/7 shift handover view: open cases, next actions, who's on
- **M9.7 [P1]** **WhatsApp / SMS integration** for customer updates and internal alerts (Africa's Talking, Twilio, or WhatsApp Business API) — status changes push automatically
- **M9.8 [P2]** Customer-facing AOG tracker in the portal (the "your part is at the airport, clearing now" screen)
- **M9.9 [P2]** AOG performance analytics: median time-to-quote, time-to-delivery by station, breach rate, revenue per case
- **M9.10 [P2]** Post-case review record: what was the delay, what would we stock next time — feeds M8.6 and M2.11

**Acceptance:** median request-to-quote under 30 minutes; every breach has an escalation record; the customer never has to phone to ask "where is it".

### M10 — Customs, Bonded Warehouse & Compliance — (the moat)

- **M10.1 [P1]** **Customs job** entity linked to inbound/outbound shipments: regime (home consumption / warehousing / temporary import / transit / re-export), declaration reference, entry date, assessed duties/VAT, bond reference, release date
- **M10.2 [P1]** Document checklist per regime with completeness gate
- **M10.3 [P1]** Bond ledger: bond value, utilised, available, expiry — with alerts before exhaustion
- **M10.4 [P1]** Duty/VAT calculator by HS code with **airworthiness duty-suspension** treatment where a valid authorised release certificate is held (mirroring the EU/UK airworthiness-scheme principle: relief conditional on the certificate)
- **M10.5 [P1]** Bonded warehouse register: goods warehoused, dwell time, removals, re-exports — the statutory account the warehouse keeper must be able to produce
- **M10.6 [P2]** Temporary import handling for rental/loan units going out and coming back — **this is critical**: a rotable loaned to a Kenyan operator and returned must not attract full duty twice
- **M10.7 [P2]** TANCIS / TRA data exchange (declaration lodgement or at minimum structured export/import of declaration data)
- **M10.8 [P2]** Exemption certificate management (airline duty exemptions, project exemptions)
- **M10.9 [P2]** Clearance milestone feed into the AOG SLA clock (M9.2) and the customer portal
- **M10.10 [P3]** EAC single-declaration / regional bond guarantee (RCTG) and cargo-tracking integration for onward movement to Uganda, Rwanda, Burundi, DRC

**Note on architecture:** if SEAL (the customs-controlled warehouse management system already specified in-house) is built or building, **M2.10, M10.1–M10.5 should be delegated to SEAL via API rather than rebuilt.** PartsOS owns the commercial transaction; SEAL owns the customs-controlled physical inventory. Define the boundary before writing code — see Implementation Plan §2.3.

### M11 — Repair Order Management (outsourced MRO)

- **M11.1 [P1]** Repair order to an approved MRO vendor: unit, scope (repair/overhaul/test/mod), quoted TAT, cost ceiling, warranty status
- **M11.2 [P1]** TAT tracking with alerts on overrun; the unit stays visible as IN_REPAIR in inventory with an expected return date
- **M11.3 [P1]** Vendor quote approval workflow when actual scope exceeds ceiling
- **M11.4 [P1]** Return-to-service: certificate capture, condition update to SV/OH, TSO/CSO reset, cost capitalisation into unit value
- **M11.5 [P2]** **Warranty capture at RTS:** record warranty terms against the serial so that a removal inside the window is auto-flagged for a claim before any out-of-warranty cost is incurred
- **M11.6 [P2]** Repair cost history per PN feeding exchange-fee pricing

### M12 — Finance & Billing

- **M12.1 [P1]** Invoices, credit notes, proforma invoices; multi-currency with FX gain/loss
- **M12.2 [P1]** **TRA fiscal receipting** (EFD/VFD integration) for TZS domestic sales
- **M12.3 [P1]** Payment capture: bank transfer, card, **mobile money (M-Pesa, Tigo Pesa, Airtel Money, Selcom)**, and Digicash
- **M12.4 [P1]** AR ageing, statements, dunning
- **M12.5 [P1]** Automated cycle billing engine shared with M7.16
- **M12.6 [P1]** Consignor settlement run (M8.5)
- **M12.7 [P2]** Accounting integration: journal export/push to QuickBooks / Odoo / Zoho Books / Sage
- **M12.8 [P2]** Landed cost engine: allocate freight, duty, clearance and handling across receipt lines to get true unit cost
- **M12.9 [P2]** Margin analysis by line of business, customer, PN, transaction type

### M13 — Portals

- **M13.1 [P1] Customer portal:** RFQ submission, quote view/accept, order & shipment tracking, AOG case tracker, certificate & invoice download, active rentals with return dates
- **M13.2 [P1] Consignor portal:** stock, movements, ageing, statements (M8.4)
- **M13.3 [P2] Supplier portal:** inbound RFQ response, PO acknowledgement, ASN, repair order status
- **M13.4 [P2]** Public catalogue / webshop for consumables with self-service checkout and mobile-money payment

### M14 — Platform, Admin & Analytics

- **M14.1 [P1]** Multi-tenant architecture with row-level isolation (ANGA is tenant one; the platform can later be sold to other EAC distributors — a genuine second business)
- **M14.2 [P1]** RBAC: roles per persona (§4) with granular permissions; Quality and Finance overrides logged
- **M14.3 [P1]** Immutable audit log on every business-significant event; nothing hard-deletes
- **M14.4 [P1]** E-signature capture for QA release, contract acceptance, condition reports
- **M14.5 [P1]** Notification engine: email, SMS, WhatsApp, in-app, with per-user preferences
- **M14.6 [P1]** Document generation service (PDF): quotes, invoices, ATA 106, contracts, packing lists, statements
- **M14.7 [P2]** Executive dashboards: revenue & margin by line (rush/shop/consignment), AOG SLA, fleet utilisation, stock ageing, core exposure, bond utilisation
- **M14.8 [P2]** Full-text + fuzzy search across parts, orders, cases, documents
- **M14.9 [P2]** Offline-tolerant mobile warehouse app (bandwidth reality in Dar es Salaam)
- **M14.10 [P3]** Open API + webhooks for OEM and airline system-to-system integration

---

## 7. Non-functional requirements

| Area | Requirement |
|---|---|
| **Availability** | 99.5% for the AOG desk and customer portal. A parts platform that is down during an AOG is worse than no platform |
| **Performance** | Availability check across all stock ≤ 2s; quote PDF generation ≤ 5s; portal first paint ≤ 3s on 3G |
| **Offline tolerance** | Warehouse mobile app queues scans offline and syncs; AOG case notes never lost on connection drop |
| **Data residency** | Prefer a region with acceptable latency to East Africa; document the position for OEM due-diligence questionnaires |
| **Security** | TLS everywhere, encryption at rest, MFA for privileged roles, secrets in a manager, least-privilege DB roles. OEMs will send a security questionnaire before consigning — build for SOC-2 readiness even before certifying |
| **Auditability** | Append-only event log; certificate documents write-once with content hash |
| **Backup/DR** | Point-in-time recovery ≤ 24h RPO, ≤ 4h RTO; quarterly restore drill |
| **Localisation** | English + Swahili UI strings; TZS/USD/EUR/KES; East Africa Time; Tanzanian date/number formats |
| **Accessibility** | WCAG 2.1 AA on portals |
| **Observability** | Structured logs, error tracking, uptime monitoring, SLA-breach alerting |

---

## 8. Integrations (v1 shortlist)

| Integration | Purpose | Phase |
|---|---|---|
| WhatsApp Business API / Africa's Talking / Twilio | AOG comms, alerts | 1 |
| Email ingestion (IMAP/webhook parsing) | RFQ capture | 1 |
| S3-compatible object storage | Certificate & document vault | 1 |
| Mobile money aggregator (Selcom / Flutterwave / Pesapal) + Digicash | Payments | 1 |
| TRA EFD/VFD | Fiscal receipts | 1–2 |
| Accounting (QuickBooks / Odoo / Zoho) | GL journals | 2 |
| SEAL (in-house WMS) | Bonded warehouse & customs control | 2 |
| Rotabull (or direct ILS / PartsBase / Locatory) | Marketplace listing + inbound RFQ | 3 |
| Carrier APIs (DHL, Emirates SkyCargo, Kenya Airways Cargo, Ethiopian Cargo) | Tracking, rates | 3 |
| TANCIS / TRA customs | Declarations | 3 |
| Customer M&E systems (AMOS, TRAX) | Demand signals, order automation | 4 |

---

## 9. Success metrics

| Metric | Baseline | Target (12 months) |
|---|---|---|
| Median AOG request → quote | manual, hours | ≤ 30 min |
| AOG request → delivered (Dar) | days | ≤ 24h for sourced-in-region, ≤ 72h ex-Europe |
| Quotes auto-generated without human edit | 0% | ≥ 40% of in-stock consumable lines |
| Certificate-less shipments | unknown | 0 |
| Consignor statement production time | n/a | automated, ≤ 1 business day after month-end |
| Rotable utilisation (days on hire / days owned) | n/a | ≥ 45% by month 12 |
| Core return within contract period | n/a | ≥ 85% |
| Stock accuracy (cycle count variance) | n/a | ≥ 98% |
| DSO | unknown | ≤ 45 days |

---

## 10. Phasing (mapped to the ANGA capital plan)

| Phase | Business step | Software scope | Duration |
|---|---|---|---|
| **P0 — Foundation** | pre-launch | Platform skeleton, auth, RBAC, tenancy, part master, customer/supplier, audit, document service | 4 weeks |
| **P1 — AOG Desk** | Deck Step 1 ($150k, rush-parts) | M9 AOG cases + SLA, M5 RFQ/quote, M4, M6 basic shipping, M10 customs job (manual), M12 invoicing, M13.1 customer portal, WhatsApp | 8 weeks |
| **P2 — The Shop** | Deck Step 2 ($230k, warehouse) | M2 full WMS, M3 certificate vault, M1 catalogue depth, M6 full fulfilment, M11 repair orders, M12 landed cost, mobile scanning | 10 weeks |
| **P3 — Rental & Consignment** | Deck Step 3 ($120k, big-makers' store) | M7 rental/exchange/loan engine, M8 consignment + consignor portal, cycle billing, core control, utilisation analytics | 12 weeks |
| **P4 — Scale** | growth | Marketplace sync, TANCIS, pool management, auto-quote ML, open API, multi-tenant SaaS packaging | ongoing |

The deck budgets **$15,000 for "computers, phones and software" in Step 1** and **$20,000 for a "stock-tracking system" in Step 3** — $35,000 total. Building PartsOS with Claude Code as the primary engineering resource is what makes that budget realistic; licensing Pentagon 2000 or CorePilot at $250/user/month plus implementation would consume it before Step 2 opens. Budget the saved capital into the certificate vault and customs integration, which no vendor will sell you.

---

## 11. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scope explosion — trying to build Pentagon 2000 | Never ships | Hard phase gates; P1 must be in production before P2 starts. Nothing tagged [P3] gets built in year one |
| Certificate/traceability model too shallow | OEMs refuse consignment; the whole Line 3 thesis fails | Design M3 to full depth in P2 even though revenue is in P3 |
| Customs logic duplicated between PartsOS and SEAL | Two sources of truth, reconciliation hell | Decide the boundary in week 1 (Impl. Plan §2.3) |
| Rental billing edge cases (proration, extensions, part-periods) | Revenue leakage, customer disputes | Property-based tests over the billing engine; a golden-case test suite from real scenarios |
| Regulatory change (TCAA approvals, EAC customs) | Rework | Keep regime rules in configuration/data, never hardcoded |
| Single-developer bus factor | Project stalls | Everything in git, CLAUDE.md as living documentation, ADRs for every non-obvious decision |
| Building the platform before validating the AOG business | Capital burnt on unused software | P1 is deliberately thin — it should be usable by three people in week 12 |

---

## 12. Open decisions (resolve before build)

1. **SEAL boundary** — does SEAL own bonded inventory and PartsOS calls it, or does PartsOS own everything and SEAL is retired for this use case?
2. **Rotabull vs direct marketplace APIs** — subscription cost vs five adapters of engineering.
3. **Accounting system of record** — which GL, and does PartsOS post journals or export files?
4. **Multi-tenant from day one?** Recommended yes (cheap now, expensive to retrofit) — it turns PartsOS into a sellable product for other EAC distributors, which is arguably a fourth business line.
5. **Hosting** — cloud region, and the answer ANGA gives to an OEM's data-residency question.
6. **TCAA/regulatory posture** — what approvals does the storage facility need, and what does the software have to evidence?

---

*Figures referenced from the ANGA investor deck are illustrative and for discussion only, per that document.*
