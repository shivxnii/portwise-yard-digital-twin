import { manager } from "../sensors/sensorManager";
import { tracker } from "./tracker";
import { refStore } from "./reference";
import { modeStore } from "./mode";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const live = (k: string) => manager.getSnapshot().views.find((v) => v.key === k)?.tone === "ok";

/**
 * One tap: sensors-only mode, start the sensors, wait for live readings, set the floor centre as the start point, calibrate (phone still for 2 s, up to 3 tries) and start tracking.
 * `note` receives short plain-language progress / error text. Returns true when tracking is on.
 */
export async function startSensorTracking(note: (s: string) => void): Promise<boolean> {
  note("");
  modeStore.set("imu"); tracker.setMode("sliding");               // sensors only: no camera is started or needed
  if (!manager.isRunning()) await manager.start();                 // first awaited call in the tap, so iOS still shows its motion permission prompt
  for (let i = 0; i < 50 && !live("acc"); i++) await sleep(100);
  if (!live("acc")) { note("No live motion readings. Open the https:// address in Chrome and allow motion sensors for this site (lock icon > Permissions)."); return false; }
  for (let i = 0; i < 15 && !live("ori"); i++) await sleep(100);   // orientation is optional; without it the phone must stay flat
  if (tracker.getSnapshot().status !== "not-calibrated") tracker.recalibrate();
  tracker.setStart({ x: 600, y: 600 }); tracker.setStartHeading(0);
  for (let attempt = 1; attempt <= 3; attempt++) {
    note(`Keep the phone still for 2 seconds… (try ${attempt} of 3)`);
    await refStore.setReference();
    if (tracker.getSnapshot().status === "ready") break;
    if (!/moved/.test(tracker.getSnapshot().msg)) break;
  }
  if (tracker.getSnapshot().status === "ready") { refStore.startTracking(); note(""); return true; }
  note(tracker.getSnapshot().msg); return false;
}
