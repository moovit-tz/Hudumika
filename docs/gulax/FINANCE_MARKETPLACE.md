# Vehicle financing marketplace (brief §7)

Owner: Claude Code (see [COORDINATION.md](COORDINATION.md)). Code: `apps/api/src/routes/gereji-finance-market.routes.ts`,
`apps/api/src/lib/loan-schedule.ts` (one schedule for offers and the ledger), `payoffLoan` in
`apps/api/src/services/industry-domains.service.ts`. Migrations 990 (marketplace), 991 (weekly frequency, balloon),
992 (early payoff), 993 (the lender of record may move only an application's status). Tests:
`apps/api/src/tests/gereji-finance-market.test.ts`, `loan-schedule.test.ts`. Screens in `gereji/gereji-web`.

## Who is who

Every party is its own Hudumika workspace (tenant) and keeps its own books:

| Party | Workspace | What it owns |
|---|---|---|
| Dealer / seller | dealer tenant | the vehicle, the sale invoice, the customer relationship, handover |
| Lender | lender tenant | its products, its credit decision, the loan in **its own** FinOps lending ledger (migration 961: Dr 1140 Loans Receivable on payout, repayments to 1140/4610) |
| Customer | dealer's customer record; optionally their own workspace | consent, documents, acceptance of one offer |
| Broker / referrer | own tenant | the referral and its commission claim |
| Platform (SuperAdmin) | — | provider verification only |

Shared records follow the cross-tenant pattern of migration 649: each row names the tenants that
take part, and row-level security shows it to exactly those tenants. Routes still filter
explicitly by the caller's tenant. `dbPlatform` is used only for provider verification (SuperAdmin,
written to `staff_audit_log`) and for resolving a dealer's workspace slug to its id when a lender
authorises it (read of `tenants.id, name` only).

The application belongs to the dealer. The lender of record on an agreement may change only its
**status** (funded, reopened after a failed payout, closed when paid off): a policy plus a guard trigger
(migration 993) refuse anything else.

## Records

- **Providers** (`gereji_finance_providers`): a lender workspace's public profile. Visible to all
  once the platform has verified it and the lender has published it.
- **Dealer authorisations** (`gereji_finance_dealer_auths`): which dealers may originate for a
  lender, with an authority limit. Visible to that lender and that dealer.
- **Products** (`gereji_finance_products`): published lending terms — amount and term ranges,
  rate and method, fees, frequency, minimum deposit, balloon, eligible asset classes, whether
  insurance or a guarantor is required. Versioned; a published version is never edited.
- **Applications** (`gereji_finance_applications`): one purchase: the vehicle, the seller, cash
  price, deposit, requested amount and term, and the customer's consent (text version, time,
  which lenders, which documents). Owned by the originating dealer.
- **Shares** (`gereji_finance_application_shares`): the application sent to one lender under that
  consent. The only way a lender sees an application. Lender-side status: received → in review →
  information requested → conditionally approved / declined; the dealer can withdraw.
- **Offers** (`gereji_finance_offers`): a lender's terms for one share, versioned. *Indicative*
  terms are labelled as such; only an *approved* offer can be accepted. Each shows cash price,
  deposit, amount financed, term, rate and method, fees, frequency, instalment, balloon and total
  repayment, computed by the same schedule code the ledger uses. Expiry is enforced.
- **Agreements** (`gereji_finance_agreements`): the accepted offer version. **At most one live
  agreement per application** (unique index), so a purchase can't be funded twice. Stages are
  separate and every view shows them separately: contracted → conditions met (deposit evidence,
  insurance evidence) → disbursed (the lender's loan is created and paid out in the lender's
  ledger) → dealer receipt (the dealer records the money against the sale invoice) → handed over
  → repaying → paid off → collateral released (with evidence).
- **Events** (`gereji_finance_events`): append-only timeline with the next party who must act.

## Money

The lender's ledger is the only ledger for the loan: payout, repayments, reversals, overpayment
credits and payoff all go through the shared lending service (`services/industry-domains.service.ts`).
The dealer's side is its own sale invoice, paid by the lender's payout. No money moves without the
lender recording it; there is no payment provider integration yet, so a payout is recorded by the
lender with its bank reference (an honest manual step, labelled as such).

## Not here

Insurance (§6) is a separate marketplace; an agreement's insurance condition is met by a policy
from it or by evidence of eligible external cover.
