# Fix notes — "position does not change when the device moves"

## Why it did not move
1. **Default movement type was "walking".** In that mode the marker only jumps when a *step* is detected, so moving or sliding the phone by hand never changed X/Y. Default is now free movement (acceleration integration); walking is still selectable.
2. **The accelerometer source was often the wrong one.** On Android Chrome the Generic Sensor `Accelerometer` (gravity included) and DeviceMotion both start and the first one to deliver won. With gravity included the tracker had to remove gravity with a continuous 0.65 s high-pass filter, which also removed most of every real movement (simulated 25 cm slide read 3.4 cm). Now `LinearAccelerationSensor` / gravity-removed data replaces a gravity-included source, and the tracker learns the resting reading at calibration and re-learns it only while the phone is still (no more continuous high-pass).
3. **Stop detection.** The velocity "leak" made the speed not return to zero after a move, and the stop detector could not tell the speed peak (acceleration ~0) from a real stop. It now uses braking-before-stop logic and a threshold that follows the phone's measured noise.
4. **Walking step detector** used |a|, which is rectified when gravity is removed (6 s of walking counted 4 steps). It now uses signed vertical acceleration (12 of 12 in the simulation).
5. **Physical limit (not a bug):** accelerometer-only position drifts after 1–2 s and cannot see slow or constant-speed motion. A move slower than about 1.5 s per 25 cm, or a long walk, is not trackable that way.

## New: ARCore tracking (the real visual-inertial option)
`src/ar/pose.ts`, `src/ar/xr.ts`, `src/components/ArPanel.tsx`, mode **"ARCore Tracking"**.
OpenVINS, VINS-Fusion and ORB-SLAM3 are native C++/ROS programs that need a calibrated camera-IMU rig with hardware timestamps. They cannot run inside a phone web page. ARCore is Google's production visual-inertial odometry and Chrome on Android exposes its 6-DoF pose through WebXR. The app reads that pose and maps it to the floor (start point + start heading), with Zero here / Stop AR buttons and a live overlay on the camera view.

Requirements: Chrome on an ARCore-supported Android phone ("Google Play Services for AR"), HTTPS, and a tap. Point the rear camera at a textured area 30–60 cm away; a camera pressed on a plain floor cannot be tracked (the app shows "tracking lost" and holds the last position).

## Tests (run from `frontend/`: `npm run test:sim`)
Real `sensorManager` + `tracker` with a virtual clock and browser APIs shimmed; synthetic sensor streams.
| Case | True | Before | After |
|---|---|---|---|
| 25 cm slide in 0.6 s, gravity-included sensor | 250 mm | 34 mm | 243 mm |
| 25 cm slide in 0.6 s, linear accel | 250 mm | 210 mm | 234 mm |
| 25 cm slide in 1.5 s | 250 mm | 259 mm | 221 mm |
| 60 cm hand move in 2 s | 600 mm | 382 mm | 474 mm |
| Walking, 12 steps | 12 | 4 | 12 |
| Stationary 10 s | 0 | 0 | 0 |
AR: pose maths (heading, forward/right, start-heading alignment), fake WebXR session end-to-end (start, track, zero, lost/recovered, stop), and IMU input ignored while AR is running.

**Not tested here:** a real phone, real ARCore, real sensor noise. The simulated slow slide (25 cm in 3 s) still reads wrong; use ARCore for that.


---

## Update 2 — tracking without the camera

**Why it only worked with the camera:** the first tab ("Start here") was a camera-first guide, its "Phone sliding on floor" button switched the app to *camera* mode, and an old saved Camera/Hybrid choice survived reloads. The sensors-only path was hidden behind a calibration that also refused to start unless the phone was flat and an orientation sensor was live.

**Changes**
- The app now opens on **Live position (no camera)**. The big button **Start tracking (no camera)** starts the sensors, calibrates (2 s still, with up to 3 automatic retries) and turns tracking on. No camera object is created. Camera and ARCore are optional extras (camera panels are collapsed; the camera guide tab says so). Saved mode key bumped so the sensors-only default always applies.
- **The phone no longer has to be flat.** Acceleration is rotated into the horizontal plane with the orientation sensor (gravity-aligned), so holding it flat, tilted or upright all work; heading comes from the orientation sensor the same way. Without any orientation sensor it still works if the phone stays flat.
- **The marker/arrow can no longer leave the map.** The displayed position is held at the floor edge ("at the floor edge" is shown). The internal estimate keeps integrating past the edge so a hard push followed by braking does not send the marker back the other way. AR positions are clamped the same way.
- Velocity leak removed (it made speed not return to zero after a move); stop detection uses braking-before-stop and a 3-D, noise-adaptive stillness test.

**Simulated results** (`npm run test:sim`): flat 25 cm slide 250 mm; tilted 45° 245 mm; upright 80° 248 mm; tilted+rolled+compass turned, 40 cm diagonal (281, 281); 60 cm hand move 556 mm; walking 12/12 steps; stationary 10 s drift ≤ 3 mm; 1.2 m push held on the map; the start-button sequence works flat, tilted, with no orientation sensor, and retries after a shaky calibration.

**Honest limits (accelerometer only, no camera):** accurate for quick, smooth moves of up to roughly 0.5 m in 1–2 s. It drifts afterwards and cannot see slow or constant-speed motion. A slow move (25 cm in 3 s) still reads wrong, and may point the wrong way. Z (height) is not available without a camera/ARCore. For long or slow movement only ARCore (camera) or markers can be accurate. Not tested on a real phone.


---

## Update 3 — much better sensors-only accuracy (stroke-based estimator)

The earlier version integrated acceleration live and tried to stop drift with a stop detector. Its errors came from (a) the start of a push being lost until motion was detected, (b) velocity not returning exactly to zero after a move, (c) slow moves being invisible, and (d) tiny jitter drifting the marker.

New in `tracking/tracker.ts`:
- **Strokes.** A stroke is a movement between two stillnesses. The start is detected from a short-window mean (slow, gentle moves are caught) and the samples just before detection are replayed, so the beginning of the push counts.
- **Retrospective zero-velocity correction.** The marker follows the live integration during the move. When the phone is still again, the whole stroke is recomputed from its stored samples with velocity forced to zero at both ends (leftover end velocity removed linearly). The marker then snaps to the refined end point. Movements under 15 mm are treated as noise, so the marker stays exactly put when the phone is still.
- **Per-phone distance scale.** Press *Zero here*, slide a known distance along a ruler, enter it and press *Fix distance scale* (saved in the browser). This removes a constant gain error of the phone's accelerometer.

Simulated results (`npm run test:sim`, true value in brackets):
| Case | Before this update | Now |
|---|---|---|
| 25 cm in 0.6 s | 234 mm | 251 mm |
| 25 cm in 1.5 s | 203 mm | 259 mm |
| 25 cm in 3 s | wrong direction (-291) | 271 mm |
| 60 cm hand move in 2 s | 556 mm | 599 mm |
| 10 cm / 5 cm moves | n/a | 99 mm / 47 mm |
| Poor phone (noise 0.08, bias 0.12, 50 Hz), 25 cm / 40 cm | n/a | 252 mm / 403 mm |
| Square path, 20 cm sides, back to start | n/a | 0, 0 mm |
| Out-and-back 30 cm without a pause | n/a | 0, 0 mm |
| Zig-zag (+200, +200) | n/a | (201, 214) |
| Stationary 10 s | 0 | 0 (exactly) |
| Phone reads 20 % low, after fitting the scale | n/a | 303 mm for 300 mm |

**These numbers come from synthetic data with idealised smooth human motion.** Real phones add sensor lag, uneven sampling, hand tremor and slower bias drift. Expect worse; use the scale fit and send me a recording if it is still off.

**Limits that remain:** error is bounded per stroke, not eliminated: a long continuous movement without pauses, or many strokes, still accumulates error (a few percent per stroke). Constant-speed motion with no acceleration cannot be seen. No height (Z). No absolute position: everything is relative to the start point you declare.


---

## Update 4 — register 4 corner points with acceleration values, one origin edge for all measurements, direction fixes

What you asked for (your notes: *"Register 4-edge points, with acc. values / mark boundary areas. Use 1 edge for all measurements."*, and *"rotation is fine but direction-wise mapping is not good"*).

### 1. Boundary area (panel "Boundary area: 4 corner points + one origin edge")
- Put the phone on corner 1, keep it still, press **Register corner**. Move to corner 2, 3, 4 (go round in order) and register each. Every corner is stored with the position AND the acceleration values at that moment (x, y, z, magnitude, which sensor source, peak and length of the push that brought the phone there).
- Area, perimeter and side lengths are shown. Optional **Close loop**: walk back to corner 1; the gap (drift) is spread over the corners in proportion to the distance walked (compass rule).
- Choose **one corner as the origin**. The edge from it to the next corner (orange) is the single reference for every measurement. **Mark M here** stores a measurement point and reports it as: distance **along the origin edge**, distance **from the edge**, distance from the origin, distance to the nearest side, inside/outside. M points are joined by a dotted line, as in your sketch. Changing the origin corner re-expresses all M points.
- Drawn on the phone (own boundary map in the room frame, not clamped to the floor), on the floor plan, in the 3D view and on the laptop monitor (new "Boundary area and measurements" block). Saved in the browser (`imu-tracker.area.v1`).
- Code: `tracking/area.ts` (geometry + store), `components/AreaPanel.tsx`, `components/AreaMap.tsx`.

### 2. Direction ("rotation is right, direction is wrong")
The heading arrow is correct (it comes from the orientation sensor) but the push direction comes from the accelerometer, whose axes can differ between phones/browsers. Three fixes:
- **Automatic sign check.** Some phone/browser combinations report acceleration with the opposite sign (gravity reads -9.8 flat, face up). Detected at calibration and corrected (only possible when the source includes gravity).
- **Direction check panel.** Shows the last push (length, the direction it was drawn, the direction the phone faced). Lay the phone flat, push straight **forward**, press **Learn forward**; push straight to the **right**, press **Learn right**. The phone learns rotated, swapped, inverted or mirrored accelerometer axes and keeps it (`imu-tracker.axis.v1`). **Clear** removes it.
- **Gravity-included phones were less accurate than they should have been.** Jitter of the orientation sensor leaked into the acceleration as fake motion (a simulated 25-30 % shortfall and direction wobble). The tilt used to remove gravity is now smoothed and averaged over the still window. This is a real accuracy improvement for phones without a gravity-free sensor.

### Tests (`npm run test:sim`, new file `tests/dirtest.mts`, 45 checks)
Geometry (area, point-in-polygon, room frame for every origin, compass rule); a normal phone in 5 directions (all within 12 deg); an inverted-sign phone with no linear sensor (auto-corrected); phones with axes turned 90 deg, 180 deg, and mirrored + turned 30 deg (wrong before, correct in 6 directions after the two pushes, saved); a walked 800 x 600 mm rectangle (corners within 60 mm, area 0.480 m2, sides 803 x 606 mm, loop closure, M point against the origin edge, outside flagged, origin change, undo).

### Honest limits
- All of this is validated on **simulated** phones. I have not run it on your phone. If direction is still wrong after the two calibration pushes, open the Sensor diagnostics tab, export the raw CSV/JSON while you push forward then right (say the real distances), and send it.
- Position is still accelerometer-only dead reckoning: error grows with every stroke and there is no height. Corner positions are only as good as the walks between them; use Close loop to see how much drift your phone accumulates over the perimeter.
- Corners are registered by walking, so measurements are in the phone's own frame; they are relative to the origin edge, not absolute room coordinates.


---

## Update 5 — marker no longer wanders while the phone is turned (from your screen recording)

What the recording showed (frames read one by one): the heading changed (277° → 24° → 180° → 252° → 13°) with only small real movement, and during each turn the marker ran away steadily (up to ~25 cm, once into the floor edge, e.g. Y falling 306 → 110 mm at constant speed) and then, when the phone was still, jumped back to the right place. The end point was right because every stop is recomputed with zero speed; the path between was wrong.

Cause: while the phone is turned, the orientation sensor reports the tilt late, so part of gravity is read as sideways acceleration. That fake acceleration was integrated into speed, and speed was never allowed to fade.

Fixes in `tracking/tracker.ts`:
- **Rotation gate.** While the phone turns faster than 15 deg/s (gyroscope, or the orientation sensor's own rate when there is no gyroscope) and for 0.3 s afterwards, acceleration is ignored: the marker stays put and any speed dies out. Turning alone no longer starts a "move".
- **Speed with no push behind it fades** (after 0.35 s without acceleration), so a leftover speed can no longer run away. The end of each move is still recomputed exactly.
- Quicker stop detection after a move (about 0.4 s instead of up to 1 s), and a tilt that is smoothed only while the phone is not turning.

Tests (new `tests/rottest.mts`, in `npm run test:sim`): turning in place with hand wobble and a 120 ms late orientation sensor, with and without a gravity-free sensor. Before: marker wandered up to 5 m (gravity-included phone) / 68 mm (linear sensor). After: 0 mm. A push shown live stays within ~10 mm of the true path (simulated), and push, turn the phone about, push again ends at the right place with the turn not moving the marker.

Honest limits: tested on simulated phones that reproduce what the recording shows, not on your phone. While you turn the phone quickly, a push at the same time is not counted (move, then turn, or turn, then move). Real hand movement and real sensors will be less clean than the simulation.


---

## Update 6 — simpler, clearer interface

The phone page was a long stack of panels. It is now a short three-step flow, and everything else is folded away.

**Phone (`pages/Simple.tsx`)**
- A step bar (Start → Corners → Measure) shows where you are. Only the current step is open; finished steps collapse to one line (tap Edit to reopen).
- One big live map (boundary, origin edge in orange, M points joined by a dotted line, the phone with its heading) and two big numbers: how far along the edge and how far from it (or left/right and up/down before the corners exist). A Still / Moving badge shows whether the phone is ready for a tap.
- Step 1: one **Start** button (it does the whole setup, `tracking/quickstart.ts`). Step 2: one **Mark corner N** button with 4 progress dots. Step 3: pick the corner to measure from, then **Mark point M1, M2…** with plain result cards (cm along, cm from the edge, inside or outside). Buttons say "Hold still…" and stay disabled until the phone is still.
- "The marker moves the wrong way?" is a two-tap guided fix (push forward, tap; push right, tap).
- "Advanced tools" at the bottom opens the previous full page (camera, ARCore, modes, scale fit, diagnostics, all old panels) unchanged (`pages/Advanced.tsx`, loaded only when opened).

**Laptop monitor (`pages/Dashboard.tsx`)**: the 3D floor and the live map with big numbers come first; camera, sensor and telemetry tables are in a fold ("More details").

Checked in headless Chrome at phone size with simulated sensor events: Start, four corners (area 0.48 m², 80 × 60 cm), two measurements (30.5 / 80.1 cm, outside flagged), the Advanced fold, and the laptop view receiving the phone's data. No console errors.


---

## Update 7 — carrying the phone moves the marker again; every feature appears once

**Bug you reported:** "it rotates on its axis only; when I take the phone from one position to another it does not follow."
Cause: Update 5's rotation gate ignored acceleration whenever the phone turned faster than 90 deg/s. A normal hand carry turns the phone about that fast (and more), so the gate swallowed the carry and only the heading changed.

**Fix (`tracking/tracker.ts`):** the gate now triggers only on an extreme flick (above 300 deg/s, held 0.1 s). What keeps a pure spin from moving the marker is no longer the gate but the gravity tracking added in Update 6/7 (gravity is carried by the gyroscope, so a turn does not leak into sideways acceleration), plus the fade of speed that has no push behind it.

Tests (`tests/rottest.mts`): new carry scenarios, 50 cm carried while the phone yaws 40 / 90 / 150 degrees with hand wobble, for a gravity-free and a gravity-included sensor. Marker ends within 10-110 mm of the truth along the way (worst case: 150-degree twist, gravity-included). Spinning in place, slow turn, and push-turn-push still keep the marker still / correct. Simulated phones only, not your real phone.

**Interface (`pages/Simple.tsx`):** removed the repeated panels.
- One card, "do this now", with its single big button: Start, Mark corner N, Save spot Mn. Finished steps no longer pile up as extra cards.
- A short legend under the map (you, orange line = where every measurement starts, saved spots) and plain labels: "Along orange line" / "Away from it".
- Results (area size, saved spots, tidy corners) appear once, below the map.
- "Advanced tools" now holds only things that are not on the main screen: **Sensor check** and **Camera (optional)**. The old copies of Quick start, Direction, Area, ARCore, Live 3D and Guided panels are deleted. (The laptop monitor shows the 3D floor.)


---

## Update 8 — buttons always work, app-style screen, choose how to track, mark by hand

**Why "Save spot M1" did nothing:** the mark buttons were disabled unless the phone counted as perfectly "still". A real hand never is, so they stayed greyed out. They are now always enabled. If you tap while the phone is moving the point is still saved.

**New screen (`pages/Simple.tsx`)** — looks and works like an app:
- Top bar: name, tracking method, laptop-sync light. Map and the two big numbers in the middle. A **fixed bottom bar** with the one button you need next (Start / Mark corner N here / Save spot Mn here) and three small ones: **By hand**, **Undo**, **Settings**. Nothing important is at the bottom of a long page any more.
- First screen asks **How do you want to track?** (Motion sensors, Camera + sensors, Orientation only). After starting it asks **Mark the corners of your area?** Yes opens Settings on the corner section; No just tracks.
- **Settings** (one sheet, each thing once): area corners (mark with phone, place by tapping the map, which corner the orange line starts at, tidy, undo), tracking method (switching restarts tracking, corners stay), direction fix, sensor check, clear.
- **By hand:** tap the map to place the next corner or spot yourself (stored as "placed by hand").
- **Orientation only:** the heading arrow follows the phone; you tap the map to say where you stand (`tracker.placeAt`) and mark from there. **Camera + sensors:** starts hybrid mode and the camera; the floor-corner set-up is in Settings > Open camera set-up.
- The phone dot, corners and spots go to the laptop monitor the same way as before (`sync/phoneLink.ts`).
- Safeguards: a corner on top of another corner, or a spot while the corners are in one place, now shows a message instead of failing silently.

**Tested:** `tests/ui_e2e.py` clicks through Start, the corner question, Settings, corners from the phone and by hand, spots from the dock and by hand, Settings and Sensor check, with a perfectly still and a shaky simulated hand, and in Orientation mode: all pass, no page errors. Simulated sensors only, not your phone.


---

## Update 9 — laptop monitor redesigned (dashboard layout)

The laptop page (`pages/Dashboard.tsx`) now follows the dashboard layout you sent, with real data only.
- **Left sidebar:** Dashboard, Live Map, Camera, Sensor Data, Area (every item opens a working page) and a connection card (phone connected / waiting, device, tracking method).
- **Top bar:** Live light, session id, clock, fullscreen.
- **Four cards:** Live position (X/Y in metres), Tracking status (Moving / Still / Orientation / Waiting, with a speed graph), Floor area (m² and number of corner points), Last update (how long ago, number of updates received).
- **Live map** with a 2D / 3D switch, compass (real heading), legend; **Sensor overview** (accelerometer, gyroscope, magnetometer values with small live graphs); **Quick actions** (Reconnect, Export session as JSON, Fullscreen, Clear graphs).
- **Bottom row:** Camera feed (View full screen), Tracking stats (speed now, average speed, total distance, active time, with graph), Recent activity (phone connected, tracking started, movement / still, corners and spots saved).
- Graphs, distance, speed and the activity list are built on the laptop from the states the phone sends. Nothing is invented: if the phone has no compass or camera the card says so.
- The old long "More details" tables moved to the Sensor Data, Camera, Area and Live Map pages.
- New shared icons (`components/Ico.tsx`), `dashLink.reconnect()`.

Not copied from the mockup because the app has no such data: furniture in the 3D room (the model is the real 4-tile floor), "Analytics" and "Settings" menu items.

Tested with `tests/ui_dashboard.py`: phone and laptop open together in headless Chrome, phone starts, marks 4 corners and 2 spots, laptop shows connection, area 0.48 m², spots, activity, all pages open, no console errors. Simulated sensors only.


---

## Update 10 — carrying the phone with sensors only, on a real wrist

**Report:** with the camera on the dot follows the phone; with sensors only it just turns on the spot.

I cannot see your phone, so I made the test harder until it failed the way a real hand does, then fixed what failed.

**What was wrong (found with the new tests)**
- A real wrist turns the phone at 100-600 deg/s while carrying it. Two "ignore movement while turning" switches (the gyroscope one at 300 deg/s and one driven by the orientation sensor) kept switching the movement off during a carry, so only the heading changed. Both are gone: the gyroscope one now only acts above 720 deg/s, the orientation one no longer exists.
- The direction of the push was worked out with the orientation sensor, which reports the turn about 50-100 ms late. During a fast turn the push was pointed the wrong way (worst case 400-800 mm off in the simulated wild-wrist carry). The phone's attitude is now followed by the gyroscope, with no delay, and only gently pulled back to the orientation sensor while the phone turns slowly (`tracking/tracker.ts`: `M`, `fuseAtt`, `turnMat`).
- A phone with no gyroscope, or one whose gyroscope disagrees with the orientation sensor (wrong sign or unit), is detected and the orientation sensor alone is used. Before this a phone with a gravity-included accelerometer and no gyroscope could run away by metres.

**Tests (`tests/rottest.mts`, 25 checks, all pass):** spin in place, slow turn, push-turn-push, gentle / normal / twisting carries, new: wrist carries (phone tilted 50 deg, 200 deg and 360 deg turns at up to ~600 deg/s, 80 ms late orientation sensor; ends within 1-4 cm for a linear sensor, within 4-10 cm with gravity in the sensor), and phones with missing / reversed / wrong-unit gyroscope.

**Known limit:** a phone with a faulty gyroscope AND gravity in its accelerometer can still go wrong during its first fast turn (the fault is noticed after about 0.3 s). A phone with gravity in the accelerometer and no usable gyroscope pauses movement above 100 deg/s of turning.

**New: Movement check** (Settings > Check movement and sensors, top card): a live bar showing the push strength against the limit, the accelerometer source, gyroscope, turning speed, tilt, last push, a one-line verdict, and **Copy report**. If the dot still does not follow on your phone, push the phone once, tap Copy report and send it; it shows exactly what the phone delivers.

## Update 11 — tracking tested in a loop with random carries, homepage, premium dashboard

**Tracking (sensors only).** I wrote `tests/fuzz.mts`: it makes hundreds of random carries (different distance, speed, direction, turn, wrist wobble, tilt, sensor rate 30-100 Hz, sensor lag, noise, dropped samples, with / without gyroscope, gravity-removed or gravity-included accelerometer) and checks where the marker ends. First result: only 53% ended near the true place. Bugs found and fixed:
- **A slow carry was treated as "stopped" half-way.** In the middle of a carry the push passes through zero; noise in one sample looked like "braking", which shortened the stop timer, so the move was cut at full speed and the marker jumped back to the start. Braking now needs the smoothed push, above the noise, and stays set until a clear forward push.
- **Heading of a tilted phone.** The start direction used the camera axis as soon as it looked longer than the top edge, so a phone held at 50 deg and slightly rolled had its direction read 10-20 deg off. The top edge is used until the phone is clearly upright. This alone moved the sensor-accelerometer pass rate from 88% to 99%.
- **Gravity-included accelerometers could slowly run away while the phone sat still** (a small tilt error looked like a steady push). The gyroscope is now integrated with the trapezoid rule, and when the gyroscope is quiet and the push stays tiny for a while, gravity is re-anchored on the measured direction (only then; real pushes are not absorbed).

**Result (`N=1000`, simulated, not a real phone):** phones whose accelerometer has gravity removed (most phones): **99%** end within max(10 cm, 12% of the path). All kinds together: **89%**. Weakest: gravity-included accelerometer at 30 Hz with strong wobble and two carries less than 1.5 s apart (errors up to about 1.3 m). Movement slower than about 0.4 m/s average (push below about 0.3 m/s^2) cannot be told from sensor noise. `npm run test:sim` now includes the fuzz test with gates (all >= 80%, gravity-removed >= 95%).

**New homepage** (`pages/Home.tsx`, opens on the laptop): hero, three steps, features, the phone address with a copy button, live "phone connected" strip, button to the dashboard. The phone still opens the tracker app. Links: `#home`, `#dashboard`, `#phone`.

**Dashboard restyled** (plum background, cream sidebar and stat cards, serif headings): Live Position, Tracking Status, Floor Area, Data Received (signal bars), Live 2D/3D map with zoom and reset, Camera Feed, Sensor Overview with graphs, **Movement Analytics** (real speed over time, Last 1 / 5 / 10 min, hover for values, own Analytics page with peak, average, distance, active time), Recent Activity, Quick Actions (Reconnect, Export Data, Reset View, Fullscreen). Only real data is shown; speed ignores the end-of-move snap of the marker.

Tests: `tests/ui_dashboard.py` now also checks homepage -> dashboard -> homepage; `ui_e2e.py` and all simulations pass.

## Update 12: Settings (dark/light) + "dot does not follow the phone" fix
- **Why the dot stayed at 0.60 / 0.60:** the phone was in *Orientation only* mode. That mode deliberately ignores movement (only the heading updates; you tap the map to place the dot), and the choice was remembered, so every later "Start" used it again. Fix: Orientation is never remembered any more (default is Motion sensors); on the phone the map banner now says "Orientation mode: the dot stays where you tap" with a **Follow my movement** button; the laptop dashboard shows an orange note on the map when the phone is in this mode. Tested: in Orientation a 0.5 m push leaves the dot at 0.60 m; after "Follow my movement" the same push moves it to 1.10 m.
- **Floor area 0.00 m²:** the 4th corner is refused when the four corners would be almost in a line (area under 0.04 m²), with a plain message.
- **Settings** (gear button on the homepage and the dashboard, plus a quick sun/moon toggle): Theme Dark / Light / Auto, Units (m / cm), default Map view (3D / 2D), Graph range (5 / 10 / 30 min), Compact layout, Reduce motion, Restore defaults. Saved in the browser (`imu-tracker.settings.v1`); applies at once. New files: `src/settings.ts`, `src/components/SettingsPanel.tsx`; light theme is the `html[data-theme="light"]` block at the end of `styles.css`. The map panels stay dark in the light theme on purpose (their drawings are made for a dark background). The phone app is not themed.
- New test: `tests/ui_settings.py` (theme persistence, orientation warning, Follow my movement, units, restore defaults).
- Tracker maths unchanged: simulations still 89 % (all) / 99 % (linear sensor).

## Update 13: phone app redesigned as a guided, one-step-at-a-time flow
- **Why:** the old phone screen hid the main job (marking corners) inside Settings, offered three equal tracking methods at the start (one of them, Orientation, made the dot look "stuck"), and used unclear words ("By hand", "Left/Right, Forward/Back", "Orange line").
- **Start screen:** one headline, three plain steps and one big **Start tracking** button (motion sensors only). Camera and "Direction only" are under "Other ways to track". No pop-up questions.
- **Tracking screen:** a progress strip (Start ✓ → Corners 0/4 → Spots n), a card that says exactly what to do now ("Mark corner 2 of 4" / "Save spot M3"), the map, the live numbers (sideways/forward before the corners are saved, then "along the line / away from the line" in cm), and one big button at the bottom: **Mark corner N here** → **Save spot MN here**. Below it: **Tap map** (place a point by tapping), **Undo**, **More**.
- **More** (one sheet, nothing duplicated): measuring line start corner + tidy corners, tracking method, theme (Dark / Light / Auto, same setting as the laptop), "The dot moves the wrong way" fix, movement/sensor check, clear all.
- Fixed a layout jump: the card text no longer changes height between steps, so a tap on the map no longer lands on the wrong spot after a step changes.
- "Orientation only" is now called **Direction only** everywhere (phone and dashboard).
- Phone now shares the plum look and the light/dark theme of the laptop pages. Tracker maths unchanged.
- Tests updated: `tests/ui_e2e.py`, `ui_dashboard.py`, `ui_settings.py` (all pass on the simulated phone).
