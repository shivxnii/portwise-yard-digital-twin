# Connecting real crane hardware

This is the path from the simulation to a real yard. The server, fusion and 3D scene do not change: you replace the simulator by real devices that send the messages in [sensor-protocol.md](sensor-protocol.md). **None of this has been tried on hardware yet**; treat the numbers below as a commissioning checklist, not as validated values.

## 1. Run the server without the simulator

```bash
YARD_MODE=live YARD_DATA=/var/lib/yard/events.jsonl YARD_CONFIG=/etc/yard/cranes.json npm start
```

`live` mode loads (or seeds) inventory and only reacts to device messages. For a real yard, load your real inventory with pre-advice: `POST /api/containers` for every expected container (ID, tag, size, category, line). Start with `YARD_SEED=0` so no generated containers appear. Put the server on the yard network and block outside access (there is no authentication yet).

## 2. Yard geometry

Block positions, bay/row pitch and gate location are constants in `shared/src/layout.ts` (`BLOCKS`, `BAY_PITCH`, `ROW_PITCH`, `TIER_PITCH`, `YARD`, `GATE`). Survey your yard, edit those, and the server and the 3D scene follow. The coordinate system is metres, X east, Y north, Z up, origin at the south-west fence corner. All sensors must report in (or be converted to) this frame.

The current model assumes: one RTG per block, gantry along X (bay direction), trolley along Y (across the rows), 20/40 ft boxes with their length along X, slot pitch 6.5 m x 2.9 m x 2.6 m. A yard with other conventions (rows along Y, reach stackers, straddle carriers) needs changes in `layout.ts` and the crane model.

## 3. Per-crane sensors

| Sensor | Where | Gives | Notes |
|---|---|---|---|
| Incremental encoder, gantry | wheel or bogie axle | X travel | slips: that is what UWB corrects |
| Incremental encoder, trolley | trolley drive | Y travel | |
| Hoist encoder or laser/draw-wire | drum or trolley | rope length / spreader height | an **absolute** height sensor is strongly preferred |
| Spreader IMU | on the spreader frame | rope swing, impact on landing | rigid mount, away from the engine |
| UWB tag | top of the spreader, clear view up | absolute X/Y | 3+ anchors surveyed into the yard frame; mount anchors high (masts) |
| Twist-lock + landing switches | spreader | `locked`, `landed` | the events that define pick and place |
| UHF RFID antenna | spreader underside, pointing down | tag of the box under it | read at landing, before the locks close |
| RFID portal | gate | `gate-in` / `gate-out` reads | one per lane |

Name gate readers starting with `gate` (for example `gate-in-1`) and have them send a `heartbeat` every 5 s: the server treats such a device as a gate reader, and the Home page's sensor check judges it by that heartbeat, because a reader is silent between trucks. The reference sketch does both.

One ESP32 per crane is enough to start (see `firmware/esp32/crane_node/`); split into a spreader node and a gantry node if cabling is awkward, using the same `crane` id on both.

## 4. Calibration (`server/config/cranes.json`)

Copy `cranes.example.json` to `cranes.json` (or set `YARD_CONFIG`) and fill in per crane:

* `gantry.mPerTick`, `trolley.mPerTick`, `hoist.mPerTick`: metres of travel per encoder tick. Drive a known distance and divide.
* `gantry.zeroX`, `trolley.zeroY`: yard coordinates of the crane when the counters read zero. Park the crane at a surveyed spot at power-up, or re-zero from a known mark.
* `hoist.ropeZero`: rope length at zero hoist counts; `trolleyZ`: trolley rail height above ground.
* Encoder counts are cumulative signed ticks; the sign convention must match +X east / +Y north / counts increasing as the rope pays out.

The fusion locks encoder position to UWB within a few seconds of the first fixes, so a rough zero is tolerated, but a wrong scale (`mPerTick`) is not: UWB gating will reject the "outliers" and the crane shows as `degraded`.

### IMU orientation

The server expects the IMU already rotated into the yard frame. In `config.h` set `IMU_R` (sensor to yard rotation). Check it with the crane stopped: `az` should read about +9.81 and `ax`, `ay` about 0. Accelerate the gantry toward +X (east): `ax` must go positive. If the spreader tilts when hanging, the IMU measures that too; mount it level or fold a fixed tilt into `IMU_R`.

### Checking the placement

After commissioning, set a test box down on a surveyed slot and compare `pos` in its `placed` event with the tape measurement. A box is assigned to the slot whose centre is nearest, so an error of more than half a slot pitch (about 1.45 m across rows, 3.25 m along bays, 1.3 m in height) lands it in the neighbouring slot. Aim for position error below about 0.3 m and hoist error below 0.1 m, so the margin is large; the confidence value on each `placed` event drops as the measured position moves away from the slot centre. The Devices page shows each device's rate and health, and the raw message inspector shows what actually arrives.

## 5. What to expect to tune

* UWB multipath near steel stacks gives outliers: the filter gates residuals above 1 m and re-syncs after six consistent ones, but poor anchor placement will still hurt. Use the `quality` field if your tag reports it.
* Rope swing: the IMU estimate assumes a hanging load. With a stiff or short rope it is less accurate. Landing detection relies mostly on the landing switch, not on swing.
* Rates and Wi-Fi: about 100 small messages per second per crane over Wi-Fi is fine in simulation; on a real yard use wired Ethernet or a private industrial Wi-Fi/LTE link, and keep the WebSocket auto-reconnect that the sketch has.
* Time: devices without NTP should leave out `ts`; the server then uses arrival time. If you send `ts`, it must be within a few seconds of the server clock or it is replaced.

## 6. Going live checklist

1. Gate reader reports; a known tag creates `gate_in`.
2. Each crane node shows `ok` on the Devices page; the 3D crane follows the real one.
3. Pick up and put down a test box: `picked`/`placed` events appear with sensible `pos`.
4. Force a mistake (put a box down one slot away): `PLACEMENT_MISMATCH` fires.
5. Add authentication and TLS in front of the server before leaving the pilot network.
