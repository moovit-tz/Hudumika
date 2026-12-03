# Landed cost — build workflow and rules

Source: "Landed Cost Feature — Claude Code Desktop Build Workflow" (Viden, 30 Nov 2026). This copy keeps its substance. Where the reviewed workbooks settled one of its open questions, the note says so.

## Purpose

FinOps produces a **landed cost estimate** from a commercial invoice and shipment details. One estimate record then becomes a quotation, a proforma and a final invoice. This replaces the one-off Excel workbooks built chat by chat since July 2026 with one tested engine. Staff use it on FinOps ▸ Landed cost, and the Hudu agent can use it from chat.

**Who uses it**
- **Clearing agent staff** enter the invoice lines, HS codes and shipment mode, apply rate cards, and issue the documents.
- **Importer clients** receive a PDF estimate showing what they will pay to TRA, TPA, the ICD, Swissport, the shipping line and the agent.

**In scope (v1)**
- Sea (FCL 20ft/40ft, LCL) and air (Swissport JNIA, or a courier) imports.
- TRA taxes per HS line, plus port, ICD, airport, shipping line, agency and disbursement charges.
- Rate cards worked back from real provider invoices.
- Estimate → quotation → proforma → final invoice, with disbursements kept apart from the agent's own fees.

**Out of scope (v1):** export cost sheets, and a live TANCIS/TRA connection. Agent staff enter duty rates, which stay "unconfirmed" until checked.

## Rules the code keeps

1. **Formulas, not numbers.** Every charge is a rate × a basis, taken from a rate card item or a tax setting.
2. **A third-party invoice is a rate card, not a line item.** Rates are worked back from it (amount ÷ units ÷ billing FX), then scaled to the new shipment.
3. **Each line carries its basis and source**, e.g. "TPA Tariff Book Jan 2026, Clause 15.1(b)" or "Swissport invoice 1516200".
4. **Confirmed, estimate and placeholder are separate states**, all the way to the PDF.
5. **Recalculate and verify before anything leaves.** The golden tests reproduce the reviewed workbooks to the cent.
6. **Document checks are part of the output**: consignee mismatch, expired proforma, missing certificate of origin, PVoC, freight already on the invoice, payee bank name mismatch, missing Incoterm.

## Calculation

- **CIF per line.** Freight and insurance are shared across lines by each line's share of FOB.
- **TRA per line** (`services/landed-cost/tax.ts`, shared with ClearOS):
  - duty = CIF × duty%
  - excise = (CIF + duty) × excise%
  - RDL = CIF × 2%
  - CPF = FOB × CPF% (or CIF, as a setting). The rate comes from the date: 0.6% before 1 Jul 2026, 1% from then.
  - VAT = 18% × (CIF + duty + excise + RDL [+ CPF, as a setting])
- **Sea charges:**
  - Wharfage: 1.6% of CIF.
  - PIDL: 4.5% of **total customs taxes**. *(Settled by the SENFLOC and HANWEI workbooks: 9,548.75 × 4.5% = 429.69.)*
  - Green Port: USD 50 per 20ft, 100 per 40ft.
  - ICD: Luna 20ft rates of 6 / 90 / 70 / 90 / 150 USD. 40ft is assumed to be 2× until an ICD quote confirms it.
  - Shipping line DO: USD 400 per B/L.
  - Container deposit: refundable, so it counts toward cash upfront but not toward landed cost.
  - TBS inspection: if applicable.
  - 18% VAT on TPA and ICD lines.
- **Air charges (Swissport JNIA):** USD tariff × TZS 2,750 billing rate.
  - 0008 documentation 20/AWB
  - 0035 notification 1/AWB
  - 0036 handling 22/AWB
  - 0045 equipment 0.113/kg
  - 0048 security 0.026/kg
  - 0529 TANCIS 2/AWB
  - 0017 storage 0.206/kg
  - 0012 TAA 0.04/kg, with **no VAT**
  - DG surcharges stay placeholders until Swissport publishes them.

  Chargeable weight is the greater of gross weight and L×W×H/6,000.
- **Courier:** the hub's handling and release fees replace the Swissport lines. A door-to-door courier also replaces the agency lines; switch them off on the estimate.
- **Agent fees:**
  - Agency fee and transport, by mode.
  - Disbursement fee: 5% of the taxes and third-party charges paid on the client's behalf.
  - 18% VAT on agent fees on the invoice. *(The reference workbooks quoted agent fees without VAT; turn VAT off per item to reproduce them.)*
- **Totals:**
  - Landed cost = CIF + TRA + port/airport + ICD + shipping line + TBS + agent.
  - Paid to agent = landed cost − CIF.
  - Cash upfront = landed cost + deposits.
  - Per unit: by FOB share.
  - Uplift on FOB.
  - Duty sensitivity at 0 / 10 / 25% for every unconfirmed line.

## Invoicing

| Line class | On the agent's invoice | VAT by agent |
|---|---|---|
| Goods, freight, insurance | Not invoiced; shown only in the landed cost view | — |
| Statutory taxes (duty, RDL, CPF, import VAT) | Disbursement at cost, with the TANCIS assessment no. | No (out of scope) |
| Third-party charges (TPA, ICD, Swissport, shipping line, TBS) | Disbursement at cost, with the provider invoice no. | No; the provider's own VAT passes through as billed |
| Agent revenue (agency fee, transport, disbursement fee) | The agent's own lines | 18% |
| Deposits | Separate advance, refunded on return | No |

- **Quotation:** agent revenue plus estimated disbursements, valid for 14 days, on the QT-2026-001 terms.
- **Proforma:** asks for an advance covering the disbursements and agent fees, so the agent never pays TRA out of pocket.
- **Final invoice:** needs every duty rate confirmed and every disbursement linked to its actual receipt. It deducts the advance and shows the variance against the estimate on each line.

## Open items

These are built as settings, so the build doesn't wait on them:
1. CPF basis.
2. VAT base with or without CPF (on by default; the workbooks include CPF).
3. Wharfage 0.5% or 1.6%.
4. ~~PIDL 4.5% or 9%~~: 4.5% of customs taxes, effective-dated.
5. Swissport DG surcharges.
6. Swissport handling as a minimum, and storage free days.
7. Which FX rate applies where: billing FX is set per rate card, the estimate FX on the estimate.
8. Door-to-door courier fees.
9. Totals net of VAT for VAT-registered importers: the VAT recoverable figure is shown.

## Risks

- **Confidential supplier pricing (NDA).** Estimates can be marked confidential, which hides them from the SALES role and blocks share links. The reference workbooks are gitignored.
- **A wrong duty rate moves the total by thousands.** The final invoice is blocked while any rate is unconfirmed.
- **Stale rate cards.** A warning shows when a card is over 6 months old, or older than the latest tax rule set.

## Reference workbooks and golden tests

The workbooks are in `docs/landed-cost/reference/` (gitignored). Their numbers are pinned in `apps/api/src/tests/fixtures/landed-cost/*.json`, which `apps/api/src/tests/landed-cost-golden.test.ts` checks:

| Case | Landed cost (USD) |
|---|---|
| Sea 1×20ft | 59,094.56 |
| Air via Swissport | 43,062.76 |
| Air courier | 42,941.24 |
| Sea, no freight | 11,415.89 |
| Air, AUD invoice, 10 HS lines | 7,184.33 (before agency) |
| Sea 2×40ft | 81,577.53 |

There is also a Swissport back-test within TZS 5 of 214,340.50. No DeWALT workbook was found; add it as a fixture when available.
