import { tracker } from "./tracker";
import { modeStore } from "./mode";
import { camera } from "../camera/cameraManager";
import { getDisplay } from "./fusion";
import { startSensorTracking } from "./quickstart";
import type { Pt } from "./grid";
import type { CornerAcc } from "./area";

/** The three ways to track, in plain words. */
export type Way = "motion" | "camera" | "orient";
export const WAYS: { id: Way; title: string; sub: string; icon: string }[] = [
  { id: "motion", title: "Motion sensors", sub: "Accelerometer + gyroscope. No camera. Best for most people.", icon: "motion" },
  { id: "camera", title: "Camera + sensors", sub: "Uses the camera and floor tiles to correct drift.", icon: "camera" },
  { id: "orient", title: "Direction only", sub: "Only the direction updates. The dot does not follow your movement; you tap the map to place it.", icon: "orient" },
];
const KEY = "imu-tracker.way.v1";
/** Orientation-only is never remembered: it does not follow movement, so a stale choice must not make later sessions look "stuck". */
export const loadWay = (): Way => { try { const w = localStorage.getItem(KEY); if (w === "motion" || w === "camera") return w; } catch { /* ignore */ } return "motion"; };

/** Start tracking in the chosen way. Returns true when it is running. */
export async function startWay(way: Way, note: (s: string) => void): Promise<boolean> {
  const ok = await startSensorTracking(note);
  if (!ok) return false;
  try { if (way !== "orient") localStorage.setItem(KEY, way); } catch { /* ignore */ }
  if (way === "camera") { modeStore.set("hybrid"); void camera.start(); }
  else if (way === "orient") { tracker.pause(); }          // no acceleration is integrated: the heading keeps updating, you place the dot by hand
  return true;
}

/** Where the phone is right now, in the way the active mode measures it (floor mm). */
export function currentPos(): Pt | null {
  const d = getDisplay(), imu = modeStore.getSnapshot() === "imu";
  return imu ? tracker.where() ?? d.pos : d.pos ?? tracker.where();
}

/** Acceleration values stored with a corner that is placed by hand (nothing was measured). */
export const handAcc = (): CornerAcc => ({ x: null, y: null, z: null, mag: null, source: "placed by hand", peak: null, push: null, scale: tracker.getSnapshot().scale });
