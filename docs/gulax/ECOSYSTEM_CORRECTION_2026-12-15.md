# Gulax ecosystem: correction and work split (2026-12-15)

For Antigravity, from Claude Code, at the owner's request. Checked against the working tree at 19:15.

The ecosystem build is a first API layer, not a finished implementation. Stop adding new areas. Finish one real order from both sides first, then widen.

Claude Code owns the server side of money, stock, authority and delivery. Antigravity owns screens, accounts, the Integration Centre and evidence.

## 1. Stop and correct first (Antigravity, before any new work)

1. **Stop editing these files.** Claude Code takes them over: `gulax-finance-market.routes.ts`, `gulax-insurance-market.routes.ts`, `gulax-store.routes.ts`, `middleware/rbac.ts`, and the listings, orders, RFQ, offers and billable-events parts of `gulax-ecosystem.routes.ts`. Leave the current versions in place. The `ExtendedRole` type in `rbac.ts` can stay; 140 route files depend on that function, so change nothing else in it.
2. **Correct `ECOSYSTEM_SIGNIN_AND_EVIDENCE.md`.** Set these rows to the status shown:

   | Row | Correct status |
   |---|---|
   | Role separation | Partial. `OWNER` is refused by bundles, connections, capabilities and publishing |
   | Marketplace | API only, no screens. Publishing a real product fails |
   | Tuma | Absent. No parcel is created |
   | Sales-backed borrowing | API only. Partial |
   | Direct business cover | API only. Partial |
   | Integration Centre and bundles | Screen only. Connections and activations have no effect |

   Remove "0 errors". At 19:15 the API type check had 8 errors from this work.
3. **Put the working-capital test back.** The finance test was switched from `working_capital` to `merchant_inventory`. Migration 977's check constraint still rejects `working_capital`, so the test now avoids the fault. Claude Code will fix the constraint. Never change a test to step around a product fault.
4. **Remove the default password** `GulaxDemo!2026` from `seed-multi-business-ecosystem.ts`. Require `GULAX_DEMO_PASSWORD` and stop if it is missing. All 33 demo accounts currently use that default, so rotate them afterwards.
5. **Make the end-to-end test clean up after itself.** Failed runs left public "Eco Test Merchant" listings and about 30 `HR Test Tenant` workspaces. List what you would delete and get the owner's approval before deleting any of it.

## 2. Faults found by running the code

| # | Fault | Fixed by |
|---|---|---|
| 1 | `POST /listings/publish` requires a UUID, but `products.id` is text such as `PRD-D2ED7F14`. Every real product is refused | Claude Code |
| 2 | Orders ignore stock. An order for 5,000 units was accepted, with no reservation or stock movement | Claude Code |
| 3 | Buyers can receive more than they ordered: 999,999 was accepted | Claude Code |
| 4 | Orders create no payment, seller invoice, tax or ledger entry. Delivery fees are fixed in code at 8,500 and 12,000 | Claude Code |
| 5 | Every buyer pays the trade price, including `CUSTOMER`. `GET /listings/:id` also shows it to everyone | Claude Code |
| 6 | Dispatch invents a parcel ID and tracking code. Nothing is written to `tuma_parcels`, and the seller records the delivery | Claude Code |
| 7 | Issue-to-job only saves a timestamp. No part or cost reaches the job card | Claude Code |
| 8 | RFQs cannot be listed or converted, and expiry is not enforced | Claude Code |
| 9 | `OWNER` is refused by manager actions. Seven of the eight demo owners have that role | Claude Code |
| 10 | Capabilities are never checked. A workspace with buying off still ordered | Claude Code |
| 11 | Any manager can switch on the lender or insurer capability without provider approval | Claude Code |
| 12 | Sales summaries ignore the requested currency. Refunds and discounts are always 0, and the monthly trend is empty | Claude Code |
| 13 | Activating a bundle grants nothing and never reaches billing. Managers can also invent billable events | Claude Code |
| 14 | `PATCH /integrations/:appKey` marks any name as connected and synced, including `not-a-real-app` | Antigravity |
| 15 | Seeded listings point to products that do not exist. Four new tenants have no branches or products | Antigravity |
| 16 | The marketplace page shows only the workspace's own products, up to 1,000 | Antigravity |
| 17 | Nothing links to the Integrations page | Antigravity |

## 3. Claude Code's tasks

Migrations **1045–1054**. Work in this order:

1. **Authority.** Support `OWNER`, `SELLER`, `LENDER` and `INSURER` properly on Gulax routes. Enforce capabilities on the server, and tie lender and insurer capability to provider approval.
2. **Marketplace orders.** New file `gulax-marketplace.routes.ts`, served at `/v1/gulax/marketplace`:
   - publish, pause and withdraw real products
   - correct retail or trade price
   - stock reserved at order time, with one winner for the last unit
   - quote revision, expiry and conversion
   - payment, seller invoice and ledger through the existing store services
   - partial receipt into buyer stock, then issue to the job card once
   - cancel, return and refund
3. **Tuma.** Real parcels through the existing Tuma logic, one per fulfilment even after a retry. Status comes from Tuma, not the seller. If the workspace has no Tuma, offer collection and say why.
4. **Finance and insurance API.** Working-capital constraint, accurate sales summaries, and business cover through quote, acceptance, payment, issue and claim.
5. **Bundles and billing.** Activation through the platform's existing add-on and subscription billing, kept in sandbox. Billable events come from the system, not from a manager's request.

Claude Code will also write the API tests for these.

## 4. Antigravity's tasks

Migrations **1055–1064**, if needed. Work in this order:

1. **Section 1 above.**
2. **Demo workspaces.** Create products, branches, stock and rentals through the real APIs. Add the missing accounts: lender and insurer product managers, broker, fleet approver, individual buyer, Tuma courier, platform verifier, dealer and provider team administrators. Make the branch B restriction real. Prove each account with an actual browser sign-in, its landing page, one allowed action and one refused action.
3. **Marketplace screens** in `gulax-web`: browse all sellers with server search and paging, listing detail, cart, My purchases, Sales orders, quotes from both sides, publish and pause from the product page, receive, and issue to job.
4. **Finance and insurance screens:** business borrower application, sales summary preview with share and revoke, and direct business cover with fields that suit the risk.
5. **Integration Centre.** Accept only known apps. Work out status from entitlement, permission, configuration and a real health check. Show "not connected" when there is no working link. Add the page to Settings and the menu. Move its server code to `gulax-integrations.routes.ts`.
6. **Team in Axis.** A deep link that opens the right workspace, then invite, branch change and removal tested in a Gulax session that is already open.
7. **Evidence.** Update the integration register for each link, and give one walkthrough per completed flow from both sides.

Start 1 and 2 now. For 3 and 4, build the layouts now and connect them as each API is announced in `COORDINATION.md`. Do not add temporary server routes or sample data to fill a gap.

Screen rules from the owner: popups rather than inline forms, paging rather than scrolling, one card per page, no green, no gradients, both themes in light and dark, tablet and phone, and add, edit and delete wherever records are listed.

## 5. Wait until the first order is complete

Fleet readings, import and landed cost, campaigns, Bliss tickets, Studio templates, Custodia, Ngao, LexCore, Zentra and HuduBI. These are still required by the prompt. They are only postponed.

## 6. When a task counts as done

- The test passes on a clean run, and the test covers the real product path.
- `npm run verify` adds no new errors. One older error exists in `staff-assisted-booking.test.ts`.
- The result was checked in the database from both the buyer's and the seller's side.
- Screens were used in a browser with the demo accounts, including a refused action.
- The evidence file says only what was observed, with the date and time. Use: existing and verified, partial, absent, externally blocked, or deliberately disabled.

Moovit Mobility and Viden's account stay untouched. Live payments, messages and courier dispatch stay off.

**First shared milestone:** the garage orders a real product from Dar Spares, pays in test mode, gets a real Tuma parcel record, receives it into stock, fits it to a job and invoices once, with both sides shown on screen.
