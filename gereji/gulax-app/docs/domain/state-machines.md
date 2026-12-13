# ANGA PartsOS — Declared State Machines

Source of truth for every state transition in ANGA. Code implements these tables — it does
not invent transitions. Any transition not listed here must throw.

The "Permitted by" column names the PRD **persona** (`docs/domain/glossary.md` §Personas),
not a Gereji user role — per `docs/adr/0001-anga-tenancy-and-money.md` decision 4, personas
map onto fine-grained *permissions* as each module is built, not onto new user-role values.
None of the entities below exist in code yet except where noted; this document is written
ahead of implementation, per the implementation plan's own "Prompt 2."

---

## 1. Stock unit — condition axis

```
NE (new) ──────────────┐
NS (new surplus) ──────┤
                        ├──► IN (inspected/tested) ──► SV (serviceable)
AR (as removed) ───────┤                                  │
                        │                                  ├──► RP (repairable) ──► OH (overhauled) ──► SV
US (unserviceable) ─────┘                                  │
                                                             └──► SCRAP (terminal)
```

| From | To | Trigger | Permitted by |
|---|---|---|---|
| NE / NS | IN | Goods receipt inspection | Warehouse |
| AR | IN | Core/removed-unit intake inspection | Warehouse |
| IN | SV | Inspection passed | Quality |
| IN | US | Inspection failed | Quality |
| IN | RP | Inspection: repairable | Quality |
| RP | OH | Repair order returned to service | Quality |
| OH | SV | Overhaul complete, cert captured | Quality |
| US | RP | Repair estimate approved | Quality |
| US | SCRAP | BER, no repair authorised | Quality |
| RP | SCRAP | BER during repair (M7.15) | Quality |
| SV / OH / IN / RP / AR / US | SCRAP | Any condition may be scrapped with reason | Quality |
| SCRAP | *(none)* | Terminal — no transition out | — |

## 2. Stock unit — availability axis

```
AVAILABLE ──► RESERVED ──► ALLOCATED ──► SOLD (terminal)
    │              │            │
    │              │            └──► AVAILABLE (allocation released)
    │              └──► AVAILABLE (reservation expired/cancelled)
    ├──► ON_LOAN ──► AVAILABLE (returned)
    ├──► IN_REPAIR ──► AVAILABLE (RTS)
    └──► QUARANTINE ──► AVAILABLE (QA release) | SCRAPPED (terminal)
```

| From | To | Trigger | Permitted by |
|---|---|---|---|
| AVAILABLE | RESERVED | RFQ/quote reservation hold | Sales |
| RESERVED | ALLOCATED | Sales order confirmed | Sales |
| RESERVED | AVAILABLE | Hold expiry or cancellation | System |
| ALLOCATED | AVAILABLE | Allocation released (order cancelled) | Sales |
| ALLOCATED | SOLD | Shipment confirmed (M3.3 cert gate applies) | Warehouse |
| AVAILABLE | ON_LOAN | Hire agreement out-hire (M7.8) | Warehouse |
| ON_LOAN | AVAILABLE | Hire agreement return (M7.10) | Warehouse |
| AVAILABLE | IN_REPAIR | Repair order created (M11.1) | Warehouse |
| IN_REPAIR | AVAILABLE | Return-to-service (M11.4) | Quality |
| ANY (except SOLD/SCRAPPED) | QUARANTINE | Incoming inspection fail, shelf-life expiry (M2.7) | Quality / System |
| QUARANTINE | AVAILABLE | QA release, e-signed (M2.5) | Quality |
| QUARANTINE | SCRAPPED | Quarantine disposition: scrap | Quality |
| SOLD / SCRAPPED | *(none)* | Terminal | — |

*Note:* availability is independent of condition/ownership/customs — e.g. a unit can be
`AVAILABLE` + `CONSIGNED` + `BONDED` simultaneously. Ownership and customs-status axes don't
need declared transition tables at Phase-0 depth (no state machine, just PRD-declared value
sets); they get their own tables when M2/M10 are built, if the values turn out to need one.

## 3. AOG case — SLA milestones (M9.2)

Linear, no skipping, but **not strictly sequential in time** — pause reasons can hold the
clock at any milestone.

```
REQUEST_RECEIVED → PART_LOCATED → QUOTE_ISSUED → CUSTOMER_APPROVED → PO_PLACED
  → COLLECTED → IN_FLIGHT → LANDED → CUSTOMS_CLEARED → DELIVERED (terminal)
```

| From | To | Permitted by |
|---|---|---|
| REQUEST_RECEIVED | PART_LOCATED | AOG Officer |
| PART_LOCATED | QUOTE_ISSUED | Sales |
| QUOTE_ISSUED | CUSTOMER_APPROVED | Customer (portal) / AOG Officer on their behalf |
| CUSTOMER_APPROVED | PO_PLACED | AOG Officer |
| PO_PLACED | COLLECTED | Warehouse / Supplier |
| COLLECTED | IN_FLIGHT | AOG Officer |
| IN_FLIGHT | LANDED | AOG Officer |
| LANDED | CUSTOMS_CLEARED | Customs |
| CUSTOMS_CLEARED | DELIVERED | Warehouse |

**Pause reasons** (M9.3), applicable at any milestone, do not change milestone but stop the
SLA clock: `AWAITING_CUSTOMER`, `PUBLIC_HOLIDAY`, `CARRIER_DELAY`, `CUSTOMS_QUERY`. Resumption
returns the clock to running at the same milestone. Elapsed SLA time = wall-clock time minus
the sum of paused intervals. Escalation (M9.4) fires when elapsed exceeds the milestone's
target while un-paused.

## 4. Customs job — regime (M10.1)

Regimes are not strictly sequential — which transitions are legal depends on the regime
chosen at job creation:

| Regime | Typical flow |
|---|---|
| HOME_CONSUMPTION | DECLARED → ASSESSED → DUTY_PAID → RELEASED (terminal) |
| WAREHOUSING | DECLARED → BONDED → (RELEASED \| RE_EXPORTED \| DUTY_PAID → RELEASED) |
| TEMPORARY_IMPORT | DECLARED → BONDED (temporary) → RE_EXPORTED (terminal, within permission window — M10.6) |
| TRANSIT | DECLARED → IN_TRANSIT → EXPORTED (terminal) |
| RE_EXPORT | DECLARED → EXPORTED (terminal) |

| From | To | Permitted by |
|---|---|---|
| DECLARED | ASSESSED / BONDED / IN_TRANSIT | Customs |
| ASSESSED | DUTY_PAID | Finance (payment) then Customs (confirm) |
| DUTY_PAID / BONDED | RELEASED | Customs |
| BONDED (temporary import) | RE_EXPORTED | Customs, before permission-window deadline (M10.6) |
| IN_TRANSIT | EXPORTED | Customs |
| RELEASED / EXPORTED / RE_EXPORTED | *(none)* | Terminal |

Document-checklist completeness (M10.2) gates every regime's first transition out of
`DECLARED`; the checklist content is per-regime configuration data, not hardcoded.

## 5. Hire agreement — shared lifecycle skeleton (M7.7)

One skeleton, four `type` values (`EXCHANGE`, `LOAN`, `RENTAL`, `LEASE`) each with their own
required fields (documented per-type when M7 is built) but the same state names:

```
DRAFT → CONFIRMED → OUT → ON_HIRE → RETURN_PENDING → RETURNED → CLOSED (terminal)
                                                    └──► CONVERTED_TO_SALE (terminal, EXCHANGE only — M7.13)
```

| From | To | Trigger | Permitted by | Applies to |
|---|---|---|---|---|
| DRAFT | CONFIRMED | Contract e-signed, security captured (M7.11) | Sales | all |
| CONFIRMED | OUT | Out-hire condition report + photos (M7.8) | Warehouse | all |
| OUT | ON_HIRE | Delivery/collection confirmed | Warehouse | all |
| ON_HIRE | ON_HIRE | Extension (M7.9) — re-rates, doesn't change state | Sales | all |
| ON_HIRE | RETURN_PENDING | Customer notice / due date reached | System / Sales | all |
| RETURN_PENDING | RETURNED | Return inspection complete (M7.10) | Warehouse | all |
| RETURNED | CLOSED | Damage charges settled, deposit released | Finance | all |
| ON_HIRE | CONVERTED_TO_SALE | Core not returned by T+N (M7.13) | System (automatic) | EXCHANGE only |

*Full per-type field/validation detail (e.g. EXCHANGE's core-due-register linkage, LOAN's
free-under-warranty flag) is deferred to the M7 build session — this table only fixes the
shared state names and transition triggers so later work doesn't drift from it.*
