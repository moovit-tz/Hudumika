# Gulax progress review, 10 December 2026

Compared the local working tree at HEAD `5717e2fd` with the [9 December review](GULAX_CURRENT_STATE_REVIEW_2026-12-09.md) and the supplied master implementation prompt. Several sessions share this checkout, so the changes below have no individual author attribution.

## Workspace industries

Port 3003 had no listener while ports 3000 and 3001 were serving. Restarting the domain API restored database readiness. The signed-in Moovit Mobility owner page rendered all 13 industry cards in Edge. No workspace configuration was submitted. The page now distinguishes loading, failure and success, provides Retry, and hides setup controls until data arrives. The web proxy reports an upstream connection failure as HTTP 503.

Two setup details still need amendment. The API supplies a cars default for an empty workspace, so Cars can display both Default and Enable. Custom industry records are returned by the API, but the card grid iterates only over the built-in list. Test creating, selecting and disabling a custom industry after reload. The destination list also labels every returned active destination Verified even though its response includes an independent verification flag.

## Changes against the prompt

| Area | Current evidence | Remaining acceptance work |
|---|---|---|
| Industries, Service and Hire | API suite passes journeys covering motorcycle/Bajaj fitment, conflicting commitments for a serialized marine unit, AC booking through digital service card, engine replacement and aviation quarantine. | Prove shared availability across the actual shop, hire and workshop entry points, including invoice and deposit reconciliation. |
| Identity and privacy | Database-backed tests cover fleet revocation, same-tenant reminder/profile access and passport trust, dispute and transfer rules. Owner sign-in worked in the browser. | Exercise organization switching and revoked membership in real Ondi sessions. Run the fundi, customer, insurer and lender browser journeys. |
| Parts and FinOps | Targeted platform tests pass for cross-tenant destination rejection, verified payment posting and trade-price enforcement. | The reject branch runs before the verified-state guard. A subsequent rejection can mark an already-posted order rejected without reversing its payment. Require an explicit reversal workflow and regression coverage. |
| Reminders | Domain routes call the Hudumika dispatch endpoint and record outcomes. The platform test covers the SMS allowance fallback. | Demonstrate sandbox delivery, callback and retry. Evaluation currently counts generated reminder records in sent_count, including records without confirmed delivery. |
| Mobile | PKCE, device storage, UI and offline queue code exist. Six tests pass. | The client posts meter readings to /service-plans/readings with reading. The API expects /service-plans/assets/:assetId/readings and reading_value. The queue uses one device-wide key, leaving account switching unresolved. The package points at expo-router/entry without declaring expo-router. Verify a clean device boot, two-account isolation and a reading round trip. |
| Cover and Capital | Policy/insurer and finance workflows have source changes. Insurer listing now derives from workspace data. | Separate insurer and lender acceptance, reversal, renewal, disbursement evidence and settlement remain unverified in this pass. |
| Deployment and certification | The Contabo definition now targets the split API and active web app. The earlier legacy-target finding has moved forward. | Staging image startup, restore drill, load measurements and the full XAPP-01 through XAPP-14 evidence set remain open. The 62.10 score in the readiness manifest records category estimates. The prompt requires reproducible criterion-level pass evidence. |

## Verification

Gulax typecheck passed across contracts, API, web and mobile. Fresh test runs passed 33 domain API tests, 249 web tests, 6 mobile tests and 3 targeted Hudumika passport/store tests, with zero reported skips. These 291 checks cover different test levels. Only Industries received a signed-in browser check in this pass. The source changes and local tests support continued staging evaluation. Production certification remains open.
