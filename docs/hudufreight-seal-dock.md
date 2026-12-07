# HuduFreight ⇄ SEAL: docks, gate visits, dispatch and exceptions

Who owns which record and which state change. Built 2026-12-06/07 (migrations 954–959).

## State owners

| State | Record | Owner (only writer) | Read by |
|---|---|---|---|
| Facility, its timezone | `seal_compartments` (`timezone`, mig 954) | SEAL facility profile | both apps |
| Dock doors and their capabilities (direction, reefer power, equipment, blocked) | `seal_locations` of type `dock` (mig 956) | SEAL facility plan (`PATCH /v1/seal/dock/doors/:id`) | dock schedule, exceptions |
| Closures (whole facility or one door) | `seal_dock_closures` | SEAL (`POST /v1/seal/dock/closures`) | dock schedule, exceptions |
| **Plan**: which door, when, how long, for which trip | `warehouse_dock_appointments` + append-only `warehouse_dock_appointment_revisions` | HuduFreight dock service (`services/dock-schedule.service.ts`): book / move / cancel / release / link | SEAL gate visit, timeline |
| **Physical**: arrived at gate, on a door, handling, off the door, left | `seal_appointments` (the gate visit) | SEAL gate events (`services/seal-gate-visit.service.ts`) | dock schedule, dashboard, handover |
| Customs release, goods receipt | SEAL declarations / lots | SEAL | — |
| Revised ETA, with source and observation time | `trips.eta_*` + append-only `trip_eta_updates` | HuduFreight (`POST /v1/tracking/trips/:id/eta`) | exceptions, SEAL visit |
| Stops, attempts, published itineraries, driver links | `trip_stops`, `trip_stop_attempts`, `trip_itinerary_revisions`, `driver_itinerary_links` (mig 957) | HuduFreight dispatch (`services/dispatch.service.ts`) | driver link, preview |
| Exception decisions | `ops_exception_actions` (mig 958, append-only) | HuduFreight exceptions | handover |
| Pick waves, reslot decisions | `seal_pick_waves`, `seal_pick_wave_lines`, `seal_reslot_decisions` (mig 959) | SEAL slotting (`services/seal-slotting.service.ts`) | — |

A booking never implies arrival, occupancy, release or receipt. A gate visit can exist without a booking (walk-in, door assigned later).

## Rules enforced on the server

- One live reservation per door per instant: database exclusion constraint `dock_appt_no_overlap`, half-open `[start, end)` intervals (back-to-back is allowed). Concurrent requests: exactly one wins; the loser gets alternatives.
- One truck physically on a door: unique index on open dock occupancy.
- Moves/cancels/releases name the revision they were based on; a different current revision is a 409. Repeating an applied change is a no-op.
- Release refuses while a truck is still on the door.
- Linking a visit to a booking validates tenant and facility; plate or reference matches are only *suggestions* with stated reasons.
- An obligation (stop) can be delivered once (`uq_trip_stop_one_delivery`); every attempt is kept.
- A reorder is evaluated (read-only) then committed against `plan_version`; the driver sees only explicitly published revisions.
- Exceptions are derived from records each time; approving one calls the normal dock move (rechecks availability and revision).
- Pick waves reuse existing reservations (`seal_lots.qty_allocated`); a fulfillment line is in at most one live wave; release rechecks holds/customs/stock.

## External dependencies (not invented)

- **Driver notification**: the platform SMS service (`SmsService`); it sends only through gateways configured for the tenant. With none configured the send is recorded as failed and can be retried. Delivery is shown only if the provider reports it.
- **Driver acknowledgement**: recorded only when the driver opens the per-revision link and presses the button.
- **Telemetry / temperature**: `vehicle_positions` and `vehicle_sensor_snapshots` (TEMPERATURE with `celsius` or `temperature_c`). No live traffic or routing service: ETAs are labelled estimates (straight line × road factor at a configured speed).
