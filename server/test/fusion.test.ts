import { describe, expect, it } from "vitest";
import { G } from "@shared";
import { CraneEstimator, defaultCalibration } from "../src/engine/fusion/estimator";
import { gauss, rng } from "../src/engine/clock";

const cal = defaultCalibration("RTG-A");
const ticks = (x: number, y: number, z: number, slipX = 0) => ({
  gantry: Math.round((x - slipX - cal.gantry.zeroX) / cal.gantry.mPerTick),
  trolley: Math.round((y - cal.trolley.zeroY) / cal.trolley.mPerTick),
  hoist: Math.round((cal.trolleyZ - z - cal.hoist.ropeZero) / cal.hoist.mPerTick),
});

describe("CraneEstimator", () => {
  it("UWB removes encoder drift, and the fused position beats raw UWB", () => {
    const est = new CraneEstimator("RTG-A"); const r = rng(1);
    const trueX = 50, trueY = 40, z = 6;
    const slip = 0.25; // encoder reads 25 cm short
    let errUwb = 0, errFused = 0, n = 0;
    for (let k = 0; k < 600; k++) {
      const t = 1_000_000 + k * 100;
      est.onEncoder(ticks(trueX, trueY, z, slip), t);
      est.onHoist({ z: z + gauss(r) * 0.015 }, t);
      const ux = trueX + gauss(r) * 0.1, uy = trueY + gauss(r) * 0.1;
      est.onUwb({ x: ux, y: uy, quality: 0.9 }, t);
      est.sample(t);
      if (k > 300) { const p = est.pose(t); errFused += Math.hypot(p.x - trueX, p.y - trueY) ** 2; errUwb += Math.hypot(ux - trueX, uy - trueY) ** 2; n++; }
    }
    const rmsF = Math.sqrt(errFused / n), rmsU = Math.sqrt(errUwb / n);
    expect(rmsF).toBeLessThan(0.04);
    expect(rmsF).toBeLessThan(rmsU * 0.5);
  });

  it("gates multipath outliers but follows a real, persistent shift", () => {
    const est = new CraneEstimator("RTG-A");
    const t0 = 2_000_000;
    est.onEncoder(ticks(60, 30, 6), t0); est.onUwb({ x: 60, y: 30 }, t0);
    for (let k = 1; k < 60; k++) { const t = t0 + k * 100; est.onEncoder(ticks(60, 30, 6), t); est.onUwb({ x: 60 + (k % 10 === 0 ? 3 : 0), y: 30 }, t); }
    expect(Math.abs(est.pose(t0 + 6000).x - 60)).toBeLessThan(0.05);
    expect(est.stats.uwbRejected).toBeGreaterThan(3);
    // encoders suddenly wrong by 2 m (lost counts): six consistent UWB fixes -> re-sync
    for (let k = 60; k < 80; k++) { const t = t0 + k * 100; est.onEncoder(ticks(58, 30, 6), t); est.onUwb({ x: 60, y: 30 }, t); }
    expect(est.stats.uwbResync).toBeGreaterThanOrEqual(1);
    expect(Math.abs(est.pose(t0 + 8000).x - 60)).toBeLessThan(0.2);
  });

  it("falls back to UWB alone when encoders stop, and reports degraded health", () => {
    const est = new CraneEstimator("RTG-A");
    const t0 = 3_000_000;
    est.onEncoder(ticks(70, 30, 6), t0);
    for (let k = 0; k < 40; k++) { const t = t0 + k * 100; est.onUwb({ x: 70, y: 30 }, t); est.onHoist({ z: 6 }, t); est.onImu({ ax: 0, ay: 0, az: G }, t); }
    const t = t0 + 6000;
    est.onUwb({ x: 70.5, y: 30 }, t); est.onUwb({ x: 70.5, y: 30 }, t + 50);
    expect(est.health(t + 100)).toBe("degraded");
    expect(Math.abs(est.pose(t + 100).x - 70.5)).toBeLessThan(0.5);
  });

  it("swing offset from the spreader accelerometer: o = -a_h * L / g", () => {
    const est = new CraneEstimator("RTG-A");
    const t0 = 4_000_000, z = 7.5, L = cal.trolleyZ - z;
    est.onEncoder(ticks(60, 30, z), t0); est.onHoist({ z }, t0);
    const a = -0.4; // bob accelerating towards -x => displaced +x
    for (let k = 0; k < 40; k++) { const t = t0 + k * 40; est.onHoist({ z }, t); est.onImu({ ax: a, ay: 0, az: G }, t); }
    expect(est.swingX).toBeCloseTo((0.4 * L) / G, 1);
    est.setLanded(true);
    expect(est.swingX).toBe(0);
  });
});
