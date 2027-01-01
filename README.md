# Portwise Yard

Real-time container yard management with a 3D digital twin. It follows every container from the RFID entry gate, through the crane that lifts it, to the slot where it is set down (and any later relocation), and shows all of it live in a browser.

It started as the Portwise seaport 3D app. Ships, sea traffic and the logistics district are gone; what is left is the Portwise look and tooling, rebuilt around a container yard.

**Status.** The whole workflow runs and is tested **in simulation**: the built-in "virtual hardware" produces the same raw sensor messages real ESP32 nodes would send. Nothing here has run on physical sensors yet. The ESP32 sketches in `firmware/` are reference code that has not been compiled or flashed. See [what is and isn't verified](#what-is-verified).

## Run it 

Needs Node 22+.

```bash
npm install        # installs the root tool and, through postinstall, server and web dependencies
npm run dev        # server on :8787 and web on http://localhost:8080
```

Open http://localhost:8080. A 1,000-container yard is generated on first start and the simulator begins moving trucks and cranes. Production style, one process: `npm start` (builds the web app, serves everything on :8787).

Try this:

1. Type an ID, RFID tag or slot (`A-05-03-2`) in the search box. The camera flies to it, the box glows, boxes stacked on top turn amber, and the left panel shows location, details and its full movement history.
2. **Home** (the first page) is the landing page: a live top-down yard map (real stack heights, crane and truck positions), a movement ticker, live numbers, a container search, and a Sensor status section with a *Check status* button for each sensor type (RFID gate readers, ESP32 nodes, rotary encoders, UWB, IMU, hoist/load, twist-locks) and a *Check all sensors* button. A check lists every unit with its device, message rate, age of the last message and last reading. **Overview** shows KPIs, block fill and live activity. **Yard** gives a bay plan (top view and row cross-section) per block. **Cranes** has live telemetry and a follow camera. **Devices** has the connected sensor nodes, a raw message inspector and the hardware hookup steps. **Settings** (gear icon) has display options (day/night, colour-by, graphics quality, block labels, trucks on/off), simulation and fault controls, alert pop-ups, CSV downloads of the inventory and movement history, and the ingest endpoints to copy. Display and alert choices are remembered in the browser. Press `H` to hide the side panels for a clear view of the yard, `Esc` to bring them back.
3. In the bottom bar: pause, 1-16x speed, truck traffic on/off, send one truck to the gate, colour by line / type / dwell time, day/night.
4. **Release to truck** on a container creates the crane jobs (including moving boxes that are on top of it first). **Relocate** moves it elsewhere.

## Real data by default, demo on request

`npm run dev` and `npm start` begin with an empty yard and show only what your own devices send. The made-up 1,000-container yard and its simulator now run only with `npm run dev:demo` / `npm run start:demo` (the steps above that mention the simulator apply there). The two keep separate logs: `server/data/live.jsonl` and `server/data/demo.jsonl`.

## Run everything

Needs Node 22+. On Windows double-click `run.bat`. Otherwise:

```bash
npm install     # once
npm run dev     # yard, both phone trackers and the dashboard
```

Open http://localhost:8080 on the computer. `npm start` runs the same thing on http://localhost:8787.

## Track your phone

Open the **Phone** tab on the computer that runs the server, with the phone on the same Wi-Fi or hotspot. Scan the code and accept the certificate warning (Advanced, then Proceed). Allow port 8443 through the firewall.

| View | Uses | Good for | Phone address |
|---|---|---|---|
| Indoor (motion sensors) | accelerometer, gyroscope, optional camera | a room or floor, small movements; drifts over time | `https://<computer>:8443/tracker/` |
| Outdoor (GPS map) | GPS | walking outside, a few metres accuracy; map tiles need internet | `https://<computer>:8443/` |

The indoor tracker lives in `tracker/` (its notes are in `tracker/docs/`; setup steps there describe the old standalone app). After editing it, run `npm run build:tracker`. Positions and camera frames stay in memory and are shown only on the server computer. Indoor positions are on the tracker's own floor map, not on the yard model.

For mobile data, run `cloudflared tunnel --url https://localhost:8443 --no-tls-verify` and start the server with `PHONE_PUBLIC_URL` set to the address it prints.

## The yard

Six blocks (A-F), each 16 bays x 6 rows x 4 tiers, served by one rubber-tyred gantry crane (RTG) per block. 20 ft and 40 ft boxes share the grid: a 40 ft box covers two 20 ft bays. Slot addresses look like `A-05-03-2` (block, bay, row, tier). Bay numbers are odd for 20 ft boxes and even for 40 ft boxes, as in ISO practice. Container IDs are real ISO 6346 numbers with check digits. Blocks: A, B import; C, D export; E empty; F reefer. Gate at the south end, spine road to the north.

## How it works

```
 ESP32 crane nodes ──┐  encoders, IMU, UWB, hoist, twist-lock, RFID
 RFID gate readers ──┤  JSON over WebSocket /ingest or POST /api/ingest
 built-in simulator ─┘  (same messages, produced by a physical crane model)
          │
   ┌──────▼───────────────────────── server/ (Node + TypeScript) ─┐
   │ validate → fusion (encoder + UWB + IMU + hoist → spreader pose)
   │          → tracker (twist-lock edges = pick / place, identify box)
   │          → placement (snap pose to slot / truck, compare with plan)
   │          → inventory (event-sourced, JSONL) → planner → jobs
   └──────┬───────────────────────────────────────────────────────┘
          │ REST /api/*      WebSocket /ws (10 Hz poses, container diffs)
   ┌──────▼───────────── web-portwise/ (React + three.js) ────────┐
   │ instanced container meshes, RTG + truck models, search, pages
   └───────────────────────────────────────────────────────────────┘
```

* **Placement is detected from sensors, not assumed from the plan.** A twist-lock closing while the spreader sits on a box is a *pick*; opening while carrying is a *place*. The spreader pose at that moment is snapped to the nearest valid slot (or truck). If that differs from the planned slot, a `PLACEMENT_MISMATCH` alert is raised and the sensed slot wins.
* **Identification** uses the spreader RFID read plus geometry (which box is under the spreader). If they disagree, geometry wins and the pick event records it.
* **Sensor fusion**: encoders give smooth motion, UWB corrects drift slowly (outliers gated), the spreader IMU gives rope swing, an absolute hoist sensor gives height. In simulation the estimate stays within about 5 cm of truth.
* **Inventory** is an append-only event log (`server/data/events.jsonl`). Every state is a fold of events, so history is complete and audit-friendly.
* **Planner** picks slots by category, expected departure (don't bury boxes leaving soon), low tiers, proximity to the gate, 40 ft alignment and block balance. Retrieving a buried box creates rehandle jobs for everything on top.

**Real sensors instead of the simulator:** `npm run dev:live` starts an empty yard with no simulator. Open **Connect** (`/connect`) for the three steps: go live (ingest address and a sensor readiness matrix), check the mapping (encoder, UWB and fused positions side by side, also drawn in the 3D yard) and calibrate (one or two reference points). See [going live](docs/going-live.md).

**Made for non-technical users too.** The app says "Practice mode" instead of "simulation", names things in plain words (Crane A, not esp32-rtg-a), shows a coloured sentence on Overview that says whether everything is running normally, explains terms like TEU or UWB with a dotted-underline tap-to-read note, hides raw numbers behind "technical readings" toggles, and opens with a five-step welcome tour on the first visit (reopen it with the **?** button in the top bar).

Docs: [going live](docs/going-live.md) · [architecture](docs/architecture.md) · [sensor protocol](docs/sensor-protocol.md) · [hardware integration and calibration](docs/hardware-integration.md) · [HTTP API](docs/api.md).

## Test without hardware, then with a fake board

```bash
npm test                      # 45 server tests + 3 web tests
npm run typecheck
```

To run a separate process that behaves like one ESP32 crane node (physical crane model plus raw sensor stream over WebSocket) against a server that has no simulator of its own:

```bash
cd server
YARD_MODE=live YARD_DATA=/tmp/live.jsonl YARD_SEED=400 PORT=8788 npx tsx src/index.ts
npx tsx src/tools/mockEsp32.ts --api http://localhost:8788 --crane RTG-A    # ~2 min, real time
```

It picks a container, creates a relocate job, drives the crane, and finally asks the server where the box is. In the last run the server identified the box by RFID + geometry, detected the pick and the place purely from the stream, and reported the intended slot with 96 % confidence and no alerts.

## What is verified

* Backend: 45 automated tests (including the sensor-status report and the mapping and calibration solver), including a 90-minute simulated yard where every container's inventory slot equals the simulator's ground truth, RFID misses and cross-reads, UWB outliers, injected misplacement, and cross-block relocation.
* The web app: type-checks, builds, and was checked in headless Chrome (software rendering) for the overview, container search with highlight, yard bay plan, crane follow and devices pages. No console errors.
* The mock ESP32 process end to end over WebSocket (above).

Not verified: anything on real hardware (encoder counts, IMU mounting, UWB accuracy, RFID read behaviour), multi-day soak runs, GPU performance on weak devices, phones/tablets layout, or a yard that differs from the generated layout. There is **no authentication** on the API or the device socket; keep it on a private network or behind a proxy before connecting real devices.

## Layout

```
shared/          types, yard geometry, ISO 6346, sensor message types (used by server and web)
server/          API, fusion, tracker, inventory, planner, simulator, mock ESP32
  config/        cranes.example.json (sensor calibration)
web-portwise/    React + three.js digital twin
firmware/esp32/  reference sketches: crane node, gate reader
docs/
```

Config via environment: `PORT` (8787), `YARD_MODE` (`sim` | `live`), `SIM_SPEED` (4), `YARD_DATA` (event log path), `YARD_SEED` (generated containers, 1000), `YARD_CONFIG` (calibration file).

MIT licensed (see LICENSE).
