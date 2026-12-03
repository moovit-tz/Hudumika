# FinOps ▸ Landed cost — operator guide

How clearing staff turn a commercial invoice into a landed cost estimate, then into the quotation, the proforma and the final invoice. You can work on the page or ask Hudu, the agent, in chat. Both use the same engine and rate cards and create the same records.

The method and the rules behind every figure are in [landed-cost/workflow.md](landed-cost/workflow.md).

## On the page (FinOps ▸ Landed cost)

1. **New estimate** opens a 4-step page.
   1. **Client and shipment**: the customer, the consignee and TIN, the mode (full container, shared container, air via Swissport, or air courier), the Incoterm and the declaration date. The date decides the tax rules: CPF is 0.6% before 1 Jul 2026 and 1% from then. Fill in "What the documents say" so the checks can spot a consignee or payee mismatch.
   2. **Invoice lines**: one line per HS code. Leave Duty % blank to use the tariff rate. A rate counts as an **estimate** until you tick "confirmed against TANCIS". Tick "certificate of origin" only if you hold one; 0% duty depends on it.
   3. **Freight and cargo**: freight (an amount, per kg or per container), insurance, containers or weight, dangerous goods, the TBS penalty, and switches for transport, the 5% disbursement fee and the TBS inspection.
   4. **Results**: the breakdown by section, with each line's basis, source and status (confirmed, estimate or no rate yet). It also shows the document checks, cost per unit, and the total at 0/10/25% duty for unconfirmed lines. Save it.
2. On the estimate page:
   - **Create quotation**: disbursements at cost without your VAT, your fees with 18% VAT, valid 14 days. It appears in FinOps ▸ Quotations.
   - **Create proforma**: asks for an advance covering disbursements, fees with VAT and refundable deposits. Record the advance when it arrives.
   - **What was actually paid**: enter each TRA and provider amount with its TANCIS or invoice number.
   - **Create final invoice**: a Draft in FinOps ▸ Invoices, with disbursements at the actual amounts. It is blocked until every duty rate is confirmed and every disbursement has a receipt. The notes show the difference from the estimate and the advance to deduct.
   - **Issue and send**: emails the chosen document as a PDF. Sending a quotation moves it to pending. Sending an invoice issues it and posts it to the ledger.
   - **Revise**: makes a new version. The old version stays, marked superseded.
   - **PDF** and **Excel**: the Excel file has live formulas, so you can try a different rate in a copy.
3. **Rate cards**: every charge's rate, by provider (TPA, ICD, shipping line, Swissport, courier, TBS and your own fees).
   - **Update rates** saves a new version. Estimates already made keep the rates they used.
   - **Work rates out from an invoice**: enter one provider invoice's lines, weight and billing rate. You get per-unit rates and the gap against that invoice. Use this rather than copying an invoice's totals.
4. From ClearOS's landed cost calculator, **Bill this in FinOps** opens a new estimate filled in from the calculator.

## In chat (Hudu)

Ask in plain words, for example:

- "Landed cost for GMTL: 12 ABB drives by air, HS 8504.40.90, USD 23,476 FOB, about 550 kg, freight USD 7 a kilo."
- "Confirm duty 10% on 8504.40.90 for LC-2026-0003 and revise it."
- "Make the quotation for LC-2026-0003." / "Now the proforma."
- "Send the quotation to procurement@client.example."

What Hudu does:

- It asks for anything essential that's missing: client, mode, invoice lines with HS codes, freight or Incoterm, weight or containers.
- It never invents a duty rate. Rates stay unconfirmed, and it gives you the total at 0/10/25%.
- It lists the document checks, and keeps confirmed figures apart from estimates.
- It creates **drafts**. Quotations, proformas and invoices need a manager's go-ahead if you aren't one. **Issuing and sending always waits for a person to approve**, whoever asks.
- Every estimate it creates shows "By Hudu" in the list.

## Defaults worth checking

- **Agent fees carry 18% VAT by default**, following the workflow document. The reference workbooks quoted fees without VAT. If you quote that way, untick VAT on those items in Rate cards.
- **ICD 40ft rates are assumed to be twice the 20ft rate** until an ICD quote confirms them.
- **Swissport handling and storage rates come from one invoice.** Handling may be a minimum and storage assumes 7 days. Dangerous-goods surcharges have no rate yet.
- **The exchange rate is the live market rate unless you enter one.** Use the TRA rate on assessment day for the final figures.
