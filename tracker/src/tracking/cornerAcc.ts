import { manager } from "../sensors/sensorManager";
import { tracker } from "./tracker";
import type { CornerAcc } from "./area";

/** The accelerometer values stored with a corner when it is registered. */
export function readCornerAcc(): CornerAcc {
  const a = manager.getSnapshot().views.find((v) => v.key === "acc"), ls = tracker.getSnapshot().lastStroke, [x, y, z] = a?.v ?? [null, null, null];
  return { x, y, z, mag: x === null || y === null || z === null ? null : Math.hypot(x, y, z), source: a ? `${a.src || "accelerometer"}${a.kind ? " (" + a.kind + ")" : ""}` : "none", peak: ls ? ls.peak : null, push: ls ? ls.lenMm : null, scale: tracker.getSnapshot().scale };
}
