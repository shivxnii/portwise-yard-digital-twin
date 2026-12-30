# Going live: from the simulator to real sensors

## What the simulator values are

They are **not random numbers**. The built-in simulator is a physics model of each crane (acceleration limits, pendulum swing of the load, wheel slip, a landing floor) and the sensors read that model with realistic noise: encoder counts, UWB position with outliers and dropouts, IMU swing, hoist height. It feeds the same ingest path that real hardware uses, so the twin cannot tell the difference. Moving to real sensors means stopping the simulator and sending the same messages from your ESP32 nodes.

## 1. Start the server in live mode

```bash
npm run dev:live        # development: server on :8787 (no simulator, empty yard) and web on :8080
npm run start:live      # one process: builds the web app and serves it on :8787
```

Live mode (`--live` or `YARD_MODE=live`) does not start the simulator and starts with an **empty yard**. Containers appear when the gate reader sees them. For a demo yard in live mode set `YARD_SEED=400`.

The header badge changes from "Practice" to "Real equipment".

## 2. Connect each device

Every ESP32 sends JSON frames to `ws://<server-ip>:8787/ingest`. Use the computer's **LAN IP address**, not `localhost`: the ESP32 is a different machine. The Connect page shows the exact address to copy. Message formats: [sensor protocol](sensor-protocol.md). Wiring and firmware: [hardware integration](hardware-integration.md).

Naming rules the server relies on:

* crane nodes: any unique `dev` id, and every message carries `"crane": "RTG-A"` ... `"RTG-F"` (see the sketches in `firmware/esp32/`);
* gate readers must have a device name starting with `gate` (for example `gate-in`, `gate-out`) or send RFID messages, and should send a `heartbeat` every 5 s so the status page can tell "quiet" from "dead";
* each crane node should send `heartbeat` (5 s), `encoder` (2 s), and `imu`, `uwb`, `hoist`, `spreader` (1 s or faster).

## 3. Open the Connect page (`/connect`)

The page is written for non-technical readers: plain words, a "?" or dotted underline explains each technical term, and the raw numbers are hidden behind "Show the numbers (for engineers)".

**Tab 1, Connect.** A matrix of 6 cranes x 6 message types and the gate readers. Every cell turns green once messages arrive. Thresholds: ok up to 2.5x the expected interval (minimum 2.5 s), degraded up to 6x (minimum 8 s), then offline. A UWB signal below 0.4 shows as weak.

**Tab 2, Check position.** Pick a crane and see three positions for its spreader:

| Marker | Meaning |
|---|---|
| blue | where the encoder counts alone put it |
| yellow | where UWB alone puts it |
| red crosshair | the fused position that the 3D twin draws |

"Show the markers in the 3D view" draws blue and yellow balls in the yard scene. The crane model should sit on top of both. Quality:

| Chip | Encoder vs UWB gap | Meaning |
|---|---|---|
| Position looks right | under 0.3 m | trust the twin |
| Slightly off | 0.3 to 1 m | probably a small zero or scale error |
| Position is wrong | over 1 m | encoder zero or scale is wrong, or the UWB anchors are mis-surveyed |
| Waiting for data | | encoder or UWB not reporting in the last 3 s |

Enter an **expected slot** (for example `C-31-02-1`) after parking the spreader over a known slot. The page tells you how far the twin's position is from that slot's centre.

**Tab 3, Fix position.** Position = `zero + counts x metres-per-tick`.

1. Move the spreader to a spot whose position you know (measured from a fence corner or a surveyed mark) and keep it still.
2. Press *Record the readings now*, then type the real X, Y and height. "Fill" can take X and Y from a slot address.
3. For a correct **scale**, repeat at a second spot at least 3 m away along each axis (1.5 m for the hoist). **One point only fixes the zero** and keeps the current scale.
4. *Work out the correction* shows old and new values with warnings (zero or negative scale, points too close together). *Try it now* applies it live without saving; the crane should then read "Position looks right" on tab 2. *Apply and keep after restart* writes it into `cranes.json`.

The calibration file is `server/config/cranes.json` or the path in `YARD_CONFIG`. Changing it from the page needs the header `x-yard-ui: 1` (the page sends it). There is no login, see below.

## 4. What to expect with real hardware

* Encoder drift and slip: the fusion corrects it slowly using UWB; a persistent gap is a calibration problem, not noise.
* A noisy UWB shows as a falling accepted/rejected ratio on the Check mapping tab. Fix anchor geometry before tuning anything else.
* If the twin shows a crane at the wrong end of its block, the encoder sign is probably reversed: use a negative `mPerTick`.

## Limits

Everything here was tested in simulation and with unit tests. It has not run against physical sensors. There is **no authentication** on the API, the calibration endpoint or the device socket. Keep the server on a private network, or put it behind a reverse proxy with a login, before connecting real equipment.

## API

`GET /api/mapping`, `POST /api/mapping/:craneId/solve`, `POST /api/mapping/:craneId/calibration`: see [the HTTP API](api.md).
