# Gereji insurance marketplace (brief §6)

Insurance sold through Gereji workspaces, quoted by several insurers, bound and issued by the
insurer, and followed through claims, repair, settlement, cancellation and renewal.

- API: `apps/api/src/routes/gereji-insurance-market.routes.ts`, mounted at
  `/v1/gereji/insurance-market` (workspace) and `/v1/platform/gereji-insurance` (platform verification).
- Schema: migrations `994_gereji_insurance_marketplace.sql` and `995_gereji_ins_claim_policy_snapshot.sql`.
- Tests: `apps/api/src/tests/gereji-insurance-market.test.ts` (9) and
  `apps/api/src/tests/gereji-finance-insurance-journey.test.ts` (3, the combined §7 journey).

## Parties

Each party is its own workspace (tenant). A shared row names the tenants taking part, and row-level
security shows it to exactly those. Every query also filters on the caller's tenant.

| Party | What it does | Sees |
|---|---|---|
| **Insurer** | Verified by the platform; publishes versioned products; authorises distributors; quotes; binds; issues; endorses; decides and pays claims | Requests sent to it, only the documents the customer consented to share with it, its quotes, bindings, claims |
| **Distributor** (dealer, workshop, broker, lender) | Asks for quotes for its customer; records the customer's acceptance; collects premium if authorised; delivers the policy; reports claims; renews | Everything on its own requests, all insurers' quotes on them |
| **Workshop** (may be the distributor or a third workspace) | Links its job card and repair invoice to an authorised claim; records what it was paid | The claim and the policy facts copied onto it (`policy_snapshot`): no premium, commission or identity documents |
| **Platform** (SuperAdmin) | Verifies insurer licences, audited in `staff_audit_log` | Insurer profiles |

The customer acts through the distributor. Acceptance records `customer_confirmed` and the exact quote
version the customer saw. Consent to share data with insurers records its text version.

## Flow

```
product (versioned, published)          distributor authorised (commission %, may collect premium?)
        │                                        │
request ── submit (consent, per-insurer document kinds) ──► share per insurer
        │        insurer: request-info ⇄ distributor: respond │ decline
        │        insurer: quote v1, v2 … (earlier open versions superseded; expiry is lazy)
        ▼
accept quote vN  ──►  binding  accepted ─► bound | declined ─► issued | issuance_failed ─► delivered
                         │   collection tracked separately: unpaid → partial → collected → refund_due → refunded
                         └── endorsements (amendment ± premium, cancellation pro rata) · lapse (credit terms) · renew
claim (issued policy, incident in cover) ─► evidence ─► assess (insurer book: fileClaim) ─► authorise | deny
   ─► workshop job card ─► repair invoice (payer split) ─► insurer pays ─► workshop receives ─► settled ─► closed
                                                                  └─ dispute at any point after a decision
```

- **Source.** A request starts from the storefront (customer only), an existing vehicle record
  (`vehicle_id`: description, registration and year are carried forward), a vehicle sale, or a financing
  application. A financing application carries forward the buyer, vehicle, price as sum insured, currency
  and the funding lender as interested party.
- **One policy per request.** A partial unique index allows one live binding per request. Two concurrent
  acceptances lock the request first; one wins and the other gets 409. Accepting the same quote again
  replays the existing binding. A declined or failed binding does not block accepting another quote.
- **Manual insurers.** Insurers default to `decision_mode = 'manual'`. Staff record every binding
  decision (`recorded_by_hand: true` in the timeline), issuance and claim decision with a note. Nothing is
  decided automatically, and there is no simulated insurer.
- **Issuance and callbacks.** `issue` and `issuance-failed` accept an optional `callback_id`. Each callback
  is stored once per insurer (`gereji_ins_callbacks`), so a replayed callback returns `replayed: true` and
  changes nothing. Concurrent issue calls queue on the binding row. The policy is written to the insurer's
  own book (`createPolicy` → `finance_insurance_policies`, then `active`), keyed by the policy number. A
  retry finds the policy instead of creating a second one.
- **Expiry.** Quotes past `valid_until` are marked expired when the request is read, and accepting one is
  refused. There is no scheduled sweep yet.

## Money

Money is never inferred. The workspace that moved money records it with its bank or mobile-money
reference. Each movement is one append-only `gereji_ins_money` row, keyed by `(recorded_by_tenant,
request_key)` so a replay is a no-op, and it posts once to that workspace's general ledger.

| Movement | Recorded by | Posting |
|---|---|---|
| Premium received (insurer collects) | insurer | Dr cash · Cr 4620 Insurance Premium Income |
| Premium received (distributor collects) | distributor | Dr cash · Cr 2190 Premiums Held for Insurers |
| Remittance sent | distributor | Dr 2190 gross · Cr cash net · Cr 4630 Commission Income |
| Remittance received (`/money/:id/acknowledge`) | insurer | Dr cash net · Dr 5720 Commission Expense · Cr 4620 gross |
| Commission paid (insurer-collected policies) | insurer | Dr 5720 · Cr cash |
| Commission received (`/money/:id/acknowledge`) | distributor | Dr cash · Cr 4630 |
| Refund (from whoever holds the premium) | distributor before remittance, insurer after | Dr 2190 or 4620 · Cr cash |
| Claim paid | insurer | Dr 5730 Insurance Claims Paid · Cr cash; the claim in the insurer's book is `settled` |
| Claim / excess received | workshop | `recordInvoicePayment` against its repair invoice (that posting is the ledger entry) |

Accounts 2190, 4620, 4630, 5720 and 5730 are in the default chart and were backfilled by migration 994.
Cash and bank accounts must be 1001–1099 (`moneyAccount`). A policy in a currency other than the
workspace's reporting currency needs the exchange rate that was used.

**Collection versus cover.** `stage` says whether the customer is covered. `collection_status` says where
the money is. Refunds owed are derived:
- For a declined, failed or expired binding, everything collected less refunds.
- For a cancellation, the approved negative endorsement deltas less refunds.

**Cancellation** refunds the unused share of the risk premium (base plus add-ons, pro rata by day), capped
at the net premium received. Levy and policy fee are not refundable. Commission already retained is not
clawed back automatically; that is a known gap (below).

**Claims payer split.** The excess is `max(approved × excess %, excess minimum)`, never more than the
approval. When the repair invoice arrives:
- insurer share = `min(invoice, approved) − excess`;
- customer share = the excess plus anything invoiced above the approval.

`claimReconciliation()` checks that claimed, approved, excess, invoiced and the two shares agree and that
neither payer overpaid.

**Reports** (`GET /reports?from&to`) are computed from the money rows and the workspace's own journals:
- premium written and remitted (insurer);
- premium sold, commission earned and premium still held (distributor);
- remittance outstanding by distributor;
- refunds owed;
- claims by status;
- a ledger check: every movement has its journal and every journal carries the recorded amount.

`ledger.reconciled` is true only when both hold.

## Combined finance and insurance journey

A request created from a financing application names the lender as interested party. Once the policy is
issued, `POST /bindings/:id/finance-agreement` writes it as the agreement's insurance evidence
(`kind: 'policy'`, `insurance_binding_id`) and adds an `insurance_recorded` event to the financing
timeline, which tells the lender to act. The lender's `confirm-conditions` then proceeds as before.
External cover still goes through `/finance-market/agreements/:id/insurance`.

The journey test also proves the failure case. A first binding fails at issuance and is refunded; the
financing agreement stays `contracted` with no insurance; a second quote is bound and issued, satisfies
the lender, and the purchase is funded and handed over.

## Known gaps (not built)

- No insurer API adapter. `decision_mode = 'api'` exists in the schema, but no integration calls an
  insurer, and none will be faked.
- No scheduled expiry or lapse sweep, and no renewal reminders. Renewal opens 60 days before cover ends
  and is started by the distributor. Reminders belong to the §5 scheduling and notification work.
- Premium is recognised when received (cash basis), not earned over the term. Unearned-premium reserving
  is the insurer's own accounting and is out of scope.
- Commission clawback on cancellation and refunds is not automated.
- Claim payment goes to the workshop in one transfer. Partial interim payments to the workshop are not
  modelled.
- The repair job card is linked, not created. The service-card view (§5, Antigravity) should show
  `gereji_ins_claims.job_card_id`.
- Documents are references (`file_ref`) to Hudumika's document vault; there is no upload pipeline here.
