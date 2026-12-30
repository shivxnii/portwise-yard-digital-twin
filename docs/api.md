# HTTP and WebSocket API

Base URL `http://<server>:8787`. JSON everywhere. Errors are `{ "error": "..." }` with a 4xx status.

## Read

| | |
|---|---|
| `GET /api/health` | liveness, mode (`sim`/`live`), yard time, counts |
| `GET /api/yard` | block layout, bays/rows/tiers, mode, simulator status |
| `GET /api/containers?status=&block=&limit=` | list (`status` is `expected`, `at_gate`, `on_truck`, `in_yard`, `on_crane`, `departed`) |
| `GET /api/containers/search?q=` | by ISO ID (spaces/dashes/case ignored), RFID tag or slot |
| `GET /api/containers/:id` | container (id or RFID tag), its open jobs and the ids stacked on top of it |
| `GET /api/containers/:id/history` | every event, oldest first: registration, gate-in, slot assignment, picks and places with sensed position and confidence, gate-out, corrections |
| `GET /api/blocks/:id` | occupied cells (`i` bay index, `r` row, `t` tier, all 0-based) and block stats |
| `GET /api/cranes`, `/api/trucks`, `/api/devices` | live state |
| `GET /api/jobs?status=`, `/api/alerts`, `/api/events?limit=`, `/api/stats` | |
| `GET /api/ingest/log?type=&dev=` | last 100 raw sensor messages (accepted and rejected) |
| `GET /api/sensors` | status of all 38 expected sensors (6 cranes x heartbeat, encoder, imu, uwb, hoist, spreader, plus the gate readers): `health` ok / degraded / offline, `seen`, age, msg rate, last reading. Thresholds: ok up to 2.5x the normal reporting interval, degraded up to 6x, then offline; a sensor that never reported shows `seen: false` |
| `GET /api/mapping` | per crane: raw encoder counts, encoder-only position, UWB-only position and signal, hoist height, the correction (bias) the fusion applies, the fused position, the slot under it, message ages, accepted/rejected UWB counts, the active calibration and a `quality` of `good`, `check`, `bad` or `unknown` |
| `GET /api/export/containers.csv` | every container with RFID tag, size, type, line, location and dates (opens in Excel) |
| `GET /api/export/events.csv` | the full movement history of all containers, with sensed position and confidence |

## Write

| | |
|---|---|
| `POST /api/containers` | pre-advice: `{ id?, tag?, sizeFt, category, line, weightKg?, cargo?, plannedOutAt? }` |
| `POST /api/gate/scan` | `{ tag, location: "gate-in" \| "gate-out", reader?, truckId? }` |
| `POST /api/jobs` | `{ type: "relocate", containerId, to? }` or `{ type: "gate_out", containerId }`. Buried boxes create rehandle jobs first. 409 with the reason if the box or its blockers are busy. |
| `POST /api/jobs/:id/cancel` | only queued jobs |
| `POST /api/containers/:id/correct` | `{ slot: "A-05-03-2", note? }` manual location correction (recorded as an event) |
| `POST /api/ingest` | sensor messages, one or an array (see sensor-protocol.md) |
| `POST /api/mapping/:craneId/solve` | `{ p1: { counts: {gantry,trolley,hoist}, truth: {x,y,z} }, p2? }` returns the calibration those reference points imply, plus warnings. Changes nothing. 404 for an unknown crane |
| `POST /api/mapping/:craneId/calibration` | `{ calibration, save? }` applies a calibration to the running server; with `save: true` it also merges it into `cranes.json`. Requires the header `x-yard-ui: 1` (403 without it). Validates scale (non-zero, under 1 m/tick) and trolley height (3 to 60 m) |
| `POST /api/sim`, `/api/sim/arrival` | simulator controls (speed, traffic, fault injection), spawn a truck |

## WebSocket

* `ws://host:8787/ingest` devices send sensor JSON (object or array per frame). Rejections are answered with `{ ok:false, error }`.
* `ws://host:8787/ws` the web UI feed. First frame `snapshot` (containers, jobs, alerts, cranes, trucks, KPIs, devices); then `containers` (changed records, batched 10 Hz), `events`, `job`, `alert`, `poses` (cranes and trucks, 10 Hz), `status` (KPIs and device health, 1 Hz).

Container locations are `{kind:"slot",block,bay,row,tier}`, `{kind:"truck",truckId}`, `{kind:"crane",craneId}`, `{kind:"gate"}`, `{kind:"ground",x,y}`, `{kind:"expected"}` or `{kind:"out"}`.
