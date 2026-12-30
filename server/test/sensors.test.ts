import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/runtime";

describe("sensor status report", () => {
  it("lists every expected sensor and marks unseen ones offline", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 40, mode: "live" });
    const eng = rt.engine;
    let r = eng.sensorReport();
    // 6 cranes x (heartbeat, encoder, imu, uwb, hoist, spreader) + 2 gate readers
    expect(r.sensors).toHaveLength(6 * 6 + 2);
    expect(r.sensors.every((s) => !s.seen && s.health === "offline")).toBe(true);

    eng.ingestMsg({ v: 1, dev: "esp32-a", crane: "RTG-A", type: "encoder", gantry: 10, trolley: 20, hoist: 30 }, "http");
    r = eng.sensorReport();
    const enc = r.sensors.find((s) => s.key === "RTG-A:encoder")!;
    expect(enc.seen).toBe(true);
    expect(enc.dev).toBe("esp32-a");
    expect(enc.health).toBe("ok");
    expect(enc.last).toMatchObject({ gantry: 10, trolley: 20, hoist: 30 });
    expect(r.sensors.find((s) => s.key === "RTG-A:imu")!.seen).toBe(false);
    expect(r.sensors.find((s) => s.key === "RTG-B:encoder")!.seen).toBe(false);
  });

  it("a sensor that stops reporting goes degraded, then offline", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 40, mode: "live" });
    const eng = rt.engine;
    eng.ingestMsg({ v: 1, dev: "esp32-a", crane: "RTG-A", type: "hoist", z: 3, loadKg: 0 }, "http");
    const t0 = eng.clock.now();
    const state = () => eng.sensorReport().sensors.find((s) => s.key === "RTG-A:hoist")!.health;
    expect(state()).toBe("ok");
    eng.clock.set(t0 + 5000); expect(state()).toBe("degraded");
    eng.clock.set(t0 + 20000); expect(state()).toBe("offline");
  });

  it("weak UWB quality is flagged and gate readers are judged by their heartbeat", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 40, mode: "live" });
    const eng = rt.engine;
    eng.ingestMsg({ v: 1, dev: "esp32-a", crane: "RTG-A", type: "uwb", entity: "crane", id: "RTG-A", x: 50, y: 40, quality: 0.2 }, "http");
    const u = eng.sensorReport().sensors.find((s) => s.key === "RTG-A:uwb")!;
    expect(u.health).toBe("degraded");
    expect(u.note).toMatch(/weak/);
    // gate reader: heartbeat only so far, no scans: still alive
    eng.ingestMsg({ v: 1, dev: "gate-in-1", type: "heartbeat", fw: "1.0" }, "http");
    const g = eng.sensorReport().sensors.find((s) => s.kind === "rfid" && s.dev === "gate-in-1")!;
    expect(g.seen).toBe(true);
    expect(g.health).toBe("ok");
    expect(g.total).toBe(0);
  });

  it("the simulator keeps all 38 sensors healthy, gate readers included", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 60, mode: "sim" });
    rt.sim.runFor(40);
    const r = rt.engine.sensorReport();
    const bad = r.sensors.filter((s) => s.health !== "ok").map((s) => `${s.key}:${s.health}`);
    expect(bad).toEqual([]);
    expect(r.sensors.filter((s) => s.kind === "rfid").map((s) => s.dev).sort()).toEqual(["gate-in-1", "gate-out-1"]);
  });

  it("a gate reader that reports every 5 s is not shown as slow, but a silent one is", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 0, mode: "live" });
    const eng = rt.engine;
    eng.ingestMsg({ v: 1, dev: "gate-in-1", type: "heartbeat", fw: "1.0" }, "http");
    const t0 = eng.clock.now();
    const health = () => { eng.tick(); return eng.devices.get("gate-in-1")!.health; };
    eng.clock.set(t0 + 1500); eng.tick();
    eng.clock.set(t0 + 6000); expect(health()).toBe("ok");
    eng.clock.set(t0 + 20000); expect(health()).toBe("degraded");
    eng.clock.set(t0 + 40000); expect(health()).toBe("offline");
  });
});
