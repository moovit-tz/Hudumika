# ANGA PartsOS — Domain Glossary

Extracted from `docs/prd/ANGA-PartsOS-PRD.md` §5. **Use these terms exactly** — no synonyms
("aircraft" not "vehicle", "PN" not "SKU", "core" not "trade-in", etc.) — in code, comments,
UI copy, and commit messages touching ANGA.

## Core concepts

**Part Master** — the catalogue definition of a part number. Attributes: PN, manufacturer/CAGE
code, description, ATA chapter, UOM, alternates & supersessions, NHA (next higher assembly),
serialised?, rotable?, shelf-life controlled?, hazmat class (incl. the "never touch" list —
oxygen generators, explosive devices), HS/HTS code, ITAR/export-control flag, default lead time.

**Stock Unit** — a physical thing on a shelf. Serialised units are 1:1 with a serial number;
batch/lot units carry quantity. Every stock unit simultaneously carries **four independent
statuses**, and conflating them is the single most common design mistake:

| Axis | Values |
|---|---|
| **Condition** | NE (new), NS (new surplus), OH (overhauled), SV (serviceable), IN (inspected/tested), RP (repairable), AR (as removed), US (unserviceable), SCRAP |
| **Ownership** | OWNED, CONSIGNED (consignor owns), CUSTOMER_OWNED (in for repair/return), POOL (shared pool asset), LOANED_IN |
| **Customs status** | BONDED, DUTY_PAID, TEMPORARY_IMPORT, IN_TRANSIT, EXPORTED, DUTY_SUSPENDED_AIRWORTHINESS |
| **Availability** | AVAILABLE, RESERVED, ALLOCATED, ON_LOAN, IN_REPAIR, QUARANTINE, SOLD, SCRAPPED |

**Certificate** — an authorised release document attached to a stock unit: FAA 8130-3, EASA
Form 1, UK CAA Form 1, TCCA Form One, CASA Form 1, ANAC F-100-01, or a Certificate of
Conformance. Plus ATA Spec 106 material certification / trace forms, teardown reports, and
non-incident / non-government / non-military-use statements for used material. ATA Spec 2000
Chapter 16 defines the electronic exchange format for authorised release certificates.

**Trace chain** — proof of custody from a regulated source (OEM, OEM-approved repair agency,
or certificated airline) through every subsequent owner to ANGA. Modeled as a linked list of
ownership events with documents attached at each hop.

**Rotable** — a repairable serialised unit with life data: TSN/CSN (time/cycles since new),
TSO/CSO (since overhaul), last shop visit, next due, warranty window.

**Core** — the unserviceable unit a customer owes back after an exchange.

**Consignment agreement** — terms under which a consignor's stock sits in ANGA's warehouse:
revenue split or fixed handling fee, minimum sale price, ageing/return rules, insurance,
reporting cadence.

**AOG case** — Aircraft-On-Ground. The SLA-governed container for an AOG event.

**Customs job** — the declaration/clearance workstream attached to an inbound or outbound
movement.

**AVL** — Approved Vendor List. A supplier not on it (or expired) cannot receive a PO without
a Quality override.

**BER** — Beyond Economic Repair. A repair estimate exceeding an agreed ceiling, triggering a
customer decision (pay excess / convert to sale / scrap).

**TAT** — Turn-Around Time, for a repair order.

## The five transaction types (the heart of the product)

| Type | Ownership moves? | Core owed? | Billing shape | Return? |
|---|---|---|---|---|
| **Outright sale** | Yes, permanently | No | One-time price | No |
| **Exchange** | Yes (unit out), core in | **Yes** — core due in N days | Exchange fee + assessed repair cost of core, capped at BER ceiling; core-not-returned converts to outright sale at list | Core only |
| **Loan** | No | No | Daily/monthly rate, minimum period, often free under warranty (Honeywell pattern) | Same unit |
| **Rental / short lease** | No | No | Rate card with duration tiers, cycle-billed, deposit/bank guarantee, damage waiver | Same unit, condition-assessed |
| **Consignment sale** | Consignor → customer | Depends | Customer pays ANGA; ANGA settles consignor net of split | No |

**Critical invariant:** transaction type is orthogonal to ownership. A *consigned* rotable can
be *loaned*. An *owned* expendable can only be *sold*. The engine must enforce a policy
matrix, not hardcode paths.

## Personas (PRD §4)

| Persona | Role | Owns |
|---|---|---|
| AOG Desk Officer | 24/7 shift | AOG case board, sourcing, quick-quote |
| Sales / Account Manager | Airline relationships | RFQ queue, quote builder |
| Storekeeper / Warehouse | Physical stock | Receiving, inspection, pick/pack/ship |
| Quality / Airworthiness Officer | Certificate integrity | Cert vault, quarantine, AVL |
| Customs & Compliance Officer | Declarations | Customs job board, bond ledger |
| Finance | Cash | Billing runs, AR, consignor settlement |
| Airline Customer (portal) | Buyer | RFQ, quote approval, AOG tracker |
| OEM/Consignor (portal) | Stock owner | Consignor portal |
| Executive | Capital allocation | Cross-line dashboards |
