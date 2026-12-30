# Sensor protocol

Every device speaks the same JSON messages. Send one object or an array, over either:

* WebSocket `ws://<server>:8787/ingest` (lowest latency, recommended for crane nodes), or
* `POST /api/ingest` (`application/json`; the response says how many were accepted or rejected).

Invalid messages are rejected with the reason (visible on the **Devices** page). The built-in simulator uses exactly these messages.

Common fields: `type` (required), `dev` (device id, required), `crane` (e.g. `"RTG-A"`; required for crane messages unless the device was registered), `ts` (ms since epoch, optional), `seq`, `v: 1`. If `ts` is missing or far from the server clock, the server stamps arrival time, so a board without NTP still works.

Coordinates: metres, X east, Y north, Z up, origin at the south-west fence corner. Block, slot and crane geometry are in `shared/src/layout.ts`.

| type | fields | notes |
|---|---|---|
| `encoder` | `gantry`, `trolley`, `hoist` | **cumulative signed ticks** since power-on. Converted with the crane's calibration (`mPerTick`, zero position). |
| `imu` | `ax ay az gx gy gz` | spreader IMU, already rotated to the yard frame. m/s², gravity included on `az`; gyro in rad/s. Used for rope swing and for detecting impacts. |
| `uwb` | `entity` (`crane`/`truck`), `id`, `x`, `y`, `z?`, `quality?` | absolute position of the tag. Crane tag sits on the spreader; a truck tag on the tractor. |
| `hoist` | `z`, `loadKg?` | absolute height of the spreader **underside** above ground (laser / draw-wire). Optional load cell. |
| `spreader` | `locked`, `landed`, `sizeFt?` | twist-lock state and landing-pad switches. Send on every change and about 2 Hz. |
| `rfid` | `reader`, `location` (`gate-in`/`gate-out`/`spreader`), `tag`, `rssi?`, `truckId?` | `tag` is the EPC (hex). |
| `heartbeat` | `fw?`, `battery?`, `rssi?` | registers the device and drives its health state. |

Suggested rates: encoders 20 Hz, IMU 50 Hz, UWB 10 Hz, hoist 10 Hz, spreader on change + 2 Hz, heartbeat 1 Hz. The server tolerates dropouts, out-of-range UWB samples (gated), and missing sensors (it degrades: e.g. without UWB the estimate drifts and the device shows `degraded`).

## Gate flow

1. The container is known in advance (pre-advice): `POST /api/containers` with size, category, line, tag/ID. The simulator does this itself.
2. A truck reaches the gate; the reader sends `{"type":"rfid","dev":"gate-in-1","reader":"gate-in-1","location":"gate-in","tag":"E280..."}`. An unknown tag raises `UNKNOWN_TAG`; a repeat raises `DUPLICATE_GATE_IN`.
3. The server records `gate_in`, plans a slot, and creates a crane job. The crane picks the box off the truck (twist-locks close with the spreader on the truck deck height), carries it, and places it. These produce the `picked` and `placed` events with the sensed position and a confidence.
4. Exit: a `gate-out` read for a box that inventory says is on a truck closes the cycle. A box that is not on a truck raises `GATE_OUT_NOT_LOADED`.

`POST /api/gate/scan {"tag":"...","location":"gate-in"}` does the same for gate software that is not an ESP32.

## Pick and place detection

* **Pick**: `locked` goes false→true. The box is identified from the last spreader `rfid` read (recent) and from geometry (which stored box is under the spreader). Both agree: confidence 0.99. Only RFID: 0.9. If they disagree, geometry wins (0.75) and the pick event's note says so. No RFID at all: geometry only, confidence about 0.5-0.9 depending on how well the pose matches. The `picked` event states how it was identified (`identified by rfid+geometry`).
* **Place**: `locked` goes true→false. The fused spreader position is snapped to a slot (bay, row, tier) or to the truck under it. The `placed` event carries `pos` and `confidence`; notes such as "released without landing-pad contact" lower trust.
* If the sensed slot is invalid (occupied, unsupported, out of bounds) the nearest valid slot is used and a `PLACEMENT_NOTE` alert is raised. If a box is set down outside any slot it is recorded as `ground`, for an operator to resolve with `POST /api/containers/:id/correct`.
* If it was planned for a different slot than the sensors saw, `PLACEMENT_MISMATCH` is raised and the sensed slot becomes the inventory location. `WRONG_CRANE`, `UNPLANNED_MOVE` (a move nobody requested) and `JOB_MISMATCH` (job wanted a slot, sensors saw a truck or the reverse) exist too.
* Alert codes at the gate: `UNKNOWN_TAG`, `DUPLICATE_GATE_IN`, `GATE_OUT_NOT_LOADED`, `YARD_FULL`.

## Device health

A device is `ok` while messages arrive, `degraded` after 2.5 s of silence and `offline` after 8 s. A crane's state is `degraded` when any of encoder, UWB, hoist or IMU data is stale, and `offline` after 5 s without any message. With no UWB the estimate keeps working on encoders but slowly drifts.
