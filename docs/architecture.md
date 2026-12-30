# Architecture notes

## Packages

* `shared/` pure TypeScript, no dependencies: domain types, yard geometry and slot maths (`layout.ts`), ISO 6346 (`iso6346.ts`), sensor message types. Both the server and the web app import it (`@shared`), so a slot address means the same thing everywhere.
* `server/` Node + Express + `ws`, run with `tsx`. No database: an append-only JSONL event log.
* `web-portwise/` React 19, three.js via react-three-fiber, Tailwind + the original Portwise design system.

## Server data flow

1. **Ingest** (`api/http.ts`, `api/ws.ts`) validates with zod (`engine/validate.ts`) and hands messages to `YardEngine.ingest`.
2. **Fusion** (`engine/fusion/estimator.ts`) one estimator per crane. Encoders are integrated into a smooth position; UWB corrects a slow bias (complementary filter with outlier gating and re-sync); the spreader IMU gives rope swing from `-a·L/g`; Z comes from the hoist sensor.
3. **Tracker** (`engine/fusion/tracker.ts`) turns `locked`/`landed` edges plus the fused pose into pick and place observations, identifying the box by RFID and geometry.
4. **Placement** (`engine/yard.ts`) snaps the pose to a slot or truck, validates it against the inventory (no overlap, supported, in bounds), and records `picked` / `placed` events. Sensors decide; jobs only pre-plan.
5. **Inventory** (`engine/inventory.ts`) folds events into containers, a cell grid and reservations. `blockersOf` is transitive, so a box under a 40 ft box counts everything above both halves.
6. **Planner** (`engine/planner.ts`) scores slots (category, departure order, tier, distance to gate, 40 ft alignment, block balance) and plans rehandles. Jobs reserve both source and destination columns so two plans never collide.
7. **Broadcast** (`api/ws.ts`) pushes diffs to browsers.

The **simulator** (`engine/sim/`) is a separate "virtual hardware" layer: a crane physics model (acceleration limits, pendulum swing, wheel slip, landing floor) with noisy sensors, trucks that drive lanes, and a traffic generator. It only calls the same ingest function that real devices reach. `tools/mockEsp32.ts` goes one step further and runs the same crane model in its own process over a real WebSocket.

## Web app

* `yard/store.ts` an external store fed by the WebSocket. Container changes also notify listeners with the changed ids; crane and truck poses live in a mutable `live` object read every frame, so 10 Hz data does not cause React renders.
* `three/Containers.tsx` all yard boxes are two instanced meshes (20 ft and 40 ft); only changed instances are rewritten.
* `three/Vehicles.tsx` RTG and truck models. Poses are extrapolated with the reported velocity and smoothed, so 10 Hz updates look continuous. Rope swing is visible as slanted ropes because ropes run to the *measured* spreader position.
* `three/YardScene.tsx` atmosphere (day/night), selection beacon, camera rig with fly-to and crane follow.
* Pages: Overview, Container (`/container/:id`), Yard (`/yard/:block`), Cranes, Devices.

## Known limits

* Single server process, no authentication, no persistence other than the event log (no snapshots: start-up replays the whole log).
* One crane per block; cranes do not hand over between blocks (a cross-block relocation is two legs through a yard truck).
* Container size classes are 20/40 ft. 45 ft and double 20 ft lifts are not modelled.
* The yard layout is code (`shared/src/layout.ts`), not a runtime configuration.
