import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AddressInfo } from "node:net";
import { createRuntime } from "../src/runtime";
import { buildApi } from "../src/api/http";
import { defaultCalibration } from "../src/engine/fusion/estimator";
import { solveCalibration } from "../src/engine/fusion/calibrate";

describe("calibration solver", () => {
  const base = defaultCalibration("RTG-A");
  // a made-up crane: gantry 0.02 m/count, zero at x=50; trolley 0.004 m/count, zero at y=20; rope 0.006 m/count, rope 5 m at zero
  const truth = { g: { m: 0.02, zero: 50 }, t: { m: 0.004, zero: 20 }, h: { m: 0.006, zero: 5 } };
  const point = (g: number, t: number, h: number) => ({
    counts: { gantry: g, trolley: t, hoist: h },
    truth: { x: truth.g.zero + g * truth.g.m, y: truth.t.zero + t * truth.t.m, z: base.trolleyZ - (truth.h.zero + h * truth.h.m) },
  });

  it("two points recover scale and zero on every axis", () => {
    const r = solveCalibration(base, point(0, 0, 0), point(2000, 3000, 1000));
    expect(r.warnings).toEqual([]);
    expect(r.calibration.gantry.mPerTick).toBeCloseTo(0.02, 9);
    expect(r.calibration.gantry.zeroX).toBeCloseTo(50, 9);
    expect(r.calibration.trolley.mPerTick).toBeCloseTo(0.004, 9);
    expect(r.calibration.trolley.zeroY).toBeCloseTo(20, 9);
    expect(r.calibration.hoist.mPerTick).toBeCloseTo(0.006, 9);
    expect(r.calibration.hoist.ropeZero).toBeCloseTo(5, 9);
    expect(r.solved).toEqual({ gantry: "scale+zero", trolley: "scale+zero", hoist: "scale+zero" });
  });

  it("one point keeps the scale and fixes only the zero", () => {
    const p = { counts: { gantry: 400, trolley: -100, hoist: 200 }, truth: { x: 100, y: 40, z: 8 } };
    const r = solveCalibration(base, p);
    expect(r.calibration.gantry.mPerTick).toBe(base.gantry.mPerTick);
    expect(r.calibration.gantry.zeroX + 400 * base.gantry.mPerTick).toBeCloseTo(100, 9);
    expect(r.calibration.trolley.zeroY + -100 * base.trolley.mPerTick).toBeCloseTo(40, 9);
    expect(base.trolleyZ - (r.calibration.hoist.ropeZero + 200 * base.hoist.mPerTick)).toBeCloseTo(8, 9);
    expect(r.solved.gantry).toBe("zero");
  });

  it("warns and keeps the scale of an axis that barely moved between the points", () => {
    const r = solveCalibration(base, point(0, 0, 0), point(2000, 10, 1000));
    expect(r.solved.trolley).toBe("zero");
    expect(r.warnings.some((w) => w.startsWith("trolley"))).toBe(true);
    expect(r.calibration.trolley.mPerTick).toBe(base.trolley.mPerTick);
    expect(r.solved.gantry).toBe("scale+zero");
  });

  it("flags a reversed encoder", () => {
    const r = solveCalibration(base, { counts: { gantry: 0, trolley: 0, hoist: 0 }, truth: { x: 50, y: 20, z: 5 } }, { counts: { gantry: -2000, trolley: 0, hoist: 0 }, truth: { x: 90, y: 20, z: 5 } });
    expect(r.calibration.gantry.mPerTick).toBeCloseTo(-0.02, 9);
    expect(r.warnings.some((w) => /negative scale/.test(w))).toBe(true);
  });
});

describe("mapping API", () => {
  let server: http.Server, base = "", rt: ReturnType<typeof createRuntime>, cfg = "";
  beforeAll(async () => {
    cfg = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "yard-cal-")), "cranes.json");
    process.env.YARD_CONFIG = cfg;
    rt = createRuntime({ dataFile: null, seedCount: 40, mode: "live" });
    server = http.createServer(buildApi(rt));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); delete process.env.YARD_CONFIG; });
  const j = async (p: string, init?: RequestInit & { ui?: boolean }) => {
    const r = await fetch(base + p, { ...init, headers: { "content-type": "application/json", ...(init?.ui ? { "x-yard-ui": "1" } : {}) } });
    return { status: r.status, body: (await r.json()) as any };
  };

  it("reports sensors that agree as good and shows the raw counts", async () => {
    const cal = rt.engine.calibrationOf("RTG-A")!;
    const send = (n: number) => {
      // the crane stands at gantry count 1000 / trolley count 400; UWB says exactly where the encoders say
      const x = cal.gantry.zeroX + 1000 * cal.gantry.mPerTick, y = cal.trolley.zeroY + 400 * cal.trolley.mPerTick;
      rt.engine.ingestMsg({ v: 1, dev: "esp32-a", crane: "RTG-A", type: "encoder", gantry: 1000, trolley: 400, hoist: 500 }, "http");
      rt.engine.ingestMsg({ v: 1, dev: "esp32-a", crane: "RTG-A", type: "uwb", entity: "crane", id: "RTG-A", x, y, quality: 0.9 }, "http");
      void n;
    };
    for (let i = 0; i < 5; i++) send(i);
    const r = await j("/api/mapping");
    const a = r.body.cranes.find((c: any) => c.craneId === "RTG-A");
    expect(a.raw).toEqual({ gantry: 1000, trolley: 400, hoist: 500 });
    expect(a.quality).toBe("good");
    expect(Math.hypot(a.encoder.x - a.uwb.x, a.encoder.y - a.uwb.y)).toBeLessThan(1e-9);
    expect(r.body.cranes.find((c: any) => c.craneId === "RTG-B").quality).toBe("unknown");
  });

  it("calls a wrong zero 'bad' because the filter has to hide it", async () => {
    const cal = rt.engine.calibrationOf("RTG-C")!;
    for (let i = 0; i < 5; i++) {
      rt.engine.ingestMsg({ v: 1, dev: "esp32-c", crane: "RTG-C", type: "encoder", gantry: 0, trolley: 0, hoist: 0 }, "http");
      rt.engine.ingestMsg({ v: 1, dev: "esp32-c", crane: "RTG-C", type: "uwb", entity: "crane", id: "RTG-C", x: cal.gantry.zeroX + 3, y: cal.trolley.zeroY + 2, quality: 0.9 }, "http");
    }
    const c = (await j("/api/mapping")).body.cranes.find((x: any) => x.craneId === "RTG-C");
    expect(c.quality).toBe("bad");
    expect(c.bias.x).toBeCloseTo(3, 1);
  });

  it("solve then apply: the new zero removes the bias, and save writes cranes.json", async () => {
    const cal = rt.engine.calibrationOf("RTG-C")!;
    const p1 = { counts: { gantry: 0, trolley: 0, hoist: 0 }, truth: { x: cal.gantry.zeroX + 3, y: cal.trolley.zeroY + 2, z: cal.trolleyZ - cal.hoist.ropeZero } };
    const s = await j("/api/mapping/RTG-C/solve", { method: "POST", body: JSON.stringify({ p1 }) });
    expect(s.status).toBe(200);
    expect(s.body.calibration.gantry.zeroX).toBeCloseTo(cal.gantry.zeroX + 3, 9);

    const denied = await j("/api/mapping/RTG-C/calibration", { method: "POST", body: JSON.stringify({ calibration: s.body.calibration, save: true }) });
    expect(denied.status).toBe(403);
    expect(fs.existsSync(cfg)).toBe(false);

    const a = await j("/api/mapping/RTG-C/calibration", { method: "POST", ui: true, body: JSON.stringify({ calibration: s.body.calibration, save: true }) });
    expect(a.status).toBe(200);
    expect(a.body.saved).toBe(cfg);
    expect(JSON.parse(fs.readFileSync(cfg, "utf8"))["RTG-C"].gantry.zeroX).toBeCloseTo(cal.gantry.zeroX + 3, 9);

    for (let i = 0; i < 5; i++) {
      rt.engine.ingestMsg({ v: 1, dev: "esp32-c", crane: "RTG-C", type: "encoder", gantry: 0, trolley: 0, hoist: 0 }, "http");
      rt.engine.ingestMsg({ v: 1, dev: "esp32-c", crane: "RTG-C", type: "uwb", entity: "crane", id: "RTG-C", x: cal.gantry.zeroX + 3, y: cal.trolley.zeroY + 2, quality: 0.9 }, "http");
    }
    const c = (await j("/api/mapping")).body.cranes.find((x: any) => x.craneId === "RTG-C");
    expect(c.quality).toBe("good");
    expect(Math.abs(c.bias.x)).toBeLessThan(0.05);
  });

  it("rejects nonsense calibrations and unknown cranes", async () => {
    const bad = await j("/api/mapping/RTG-A/calibration", { method: "POST", ui: true, body: JSON.stringify({ calibration: { gantry: { mPerTick: 0, zeroX: 1 }, trolley: { mPerTick: 0.01, zeroY: 1 }, hoist: { mPerTick: 0.01, ropeZero: 1 }, trolleyZ: 17.5 } }) });
    expect(bad.status).toBe(400);
    const none = await j("/api/mapping/RTG-Z/solve", { method: "POST", body: JSON.stringify({ p1: { counts: { gantry: 0, trolley: 0, hoist: 0 }, truth: { x: 1, y: 1, z: 1 } } }) });
    expect(none.status).toBe(404);
  });
});
