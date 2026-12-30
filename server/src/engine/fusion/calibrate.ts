import type { Calibration } from "./estimator";

/** A reference point: the encoder counts read while the spreader hung at a surveyed spot, and where that spot really is. */
export interface RefPoint {
  counts: { gantry: number; trolley: number; hoist: number };
  /** True position in the yard frame (m): x east, y north, z = height of the spreader underside above ground. */
  truth: { x: number; y: number; z: number };
}

export interface SolveResult { calibration: Calibration; warnings: string[]; solved: { gantry: "scale+zero" | "zero" | "kept"; trolley: "scale+zero" | "zero" | "kept"; hoist: "scale+zero" | "zero" | "kept" } }

const MIN_COUNTS = 100; // two points closer than this give a meaningless scale
const MIN_MOVE_M = 3;   // and so do two points that are almost at the same place

type Axis = "gantry" | "trolley" | "hoist";

/**
 * Work out the calibration from reference points.
 *  - One point: keeps the current metres-per-count and fixes the zero (use when the encoder resolution is known).
 *  - Two points: also solves metres-per-count for every axis the crane moved enough between the points.
 * Each axis is solved on its own, so you can move only the gantry between points and still fix gantry scale.
 */
export function solveCalibration(base: Calibration, p1: RefPoint, p2?: RefPoint): SolveResult {
  const warnings: string[] = [];
  const cal: Calibration = JSON.parse(JSON.stringify(base));
  const solved: SolveResult["solved"] = { gantry: "kept", trolley: "kept", hoist: "kept" };

  const axis = (name: Axis, c1: number, c2: number | undefined, t1: number, t2: number | undefined, label: string) => {
    // position = zero + counts * m   (hoist: z = trolleyZ - ropeZero - counts * m, handled by the caller through sign)
    let m = name === "gantry" ? cal.gantry.mPerTick : name === "trolley" ? cal.trolley.mPerTick : cal.hoist.mPerTick;
    let how: "scale+zero" | "zero" = "zero";
    if (p2 && c2 !== undefined && t2 !== undefined) {
      const dc = c2 - c1, dt = t2 - t1;
      if (Math.abs(dc) >= MIN_COUNTS && Math.abs(dt) >= MIN_MOVE_M * (name === "hoist" ? 0.5 : 1)) {
        m = dt / dc; how = "scale+zero";
      } else {
        warnings.push(`${label}: the two points are too close (${Math.abs(dc)} counts, ${Math.abs(dt).toFixed(1)} m apart); only the zero was fixed. Move the ${label} at least ${MIN_MOVE_M * (name === "hoist" ? 0.5 : 1)} m between the points to also fix the scale.`);
      }
    }
    return { m, how, zero: t1 - c1 * m };
  };

  const g = axis("gantry", p1.counts.gantry, p2?.counts.gantry, p1.truth.x, p2?.truth.x, "gantry");
  cal.gantry.mPerTick = g.m; cal.gantry.zeroX = g.zero; solved.gantry = g.how;

  const t = axis("trolley", p1.counts.trolley, p2?.counts.trolley, p1.truth.y, p2?.truth.y, "trolley");
  cal.trolley.mPerTick = t.m; cal.trolley.zeroY = t.zero; solved.trolley = t.how;

  // hoist: spreader z = trolleyZ - (ropeZero + counts * m). Solve in terms of "rope length" r = trolleyZ - z.
  const r1 = cal.trolleyZ - p1.truth.z, r2 = p2 ? cal.trolleyZ - p2.truth.z : undefined;
  const h = axis("hoist", p1.counts.hoist, p2?.counts.hoist, r1, r2, "hoist");
  cal.hoist.mPerTick = h.m; cal.hoist.ropeZero = h.zero; solved.hoist = h.how;

  for (const [name, m] of [["gantry", cal.gantry.mPerTick], ["trolley", cal.trolley.mPerTick], ["hoist", cal.hoist.mPerTick]] as const) {
    if (!Number.isFinite(m) || m === 0) warnings.push(`${name}: the solved metres-per-count is ${m}, which cannot be right.`);
    else if (Math.abs(m) > 0.5) warnings.push(`${name}: ${Math.abs(m).toFixed(3)} m per count is very large. Check the counts and the measured positions.`);
    else if (m < 0) warnings.push(`${name}: negative scale (${m.toFixed(5)} m per count). That is fine if the encoder counts down while the crane moves in the positive direction; otherwise swap the A/B wires.`);
  }
  return { calibration: cal, warnings, solved };
}
