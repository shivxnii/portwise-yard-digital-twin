import { describe, expect, it } from "vitest";
import { slotString, cellsOf } from "@shared";
import { createRuntime } from "../src/runtime";

/** Whole-yard run against the virtual hardware: sensors in, inventory out, compared with the simulator's ground truth. */
describe("end-to-end simulation", () => {
  const rt = createRuntime({ dataFile: null, seedCount: 700 });
  const e = rt.engine, sim = rt.sim;
  sim.setControls({ trafficInS: 35, trafficOutS: 45 });

  it("runs 90 minutes of traffic with exact placement, valid stacks and complete histories", () => {
    sim.runFor(90 * 60);
    expect(sim.stats.moves).toBeGreaterThan(40);
    expect(e.inv.validate()).toEqual([]);

    let checked = 0, wrong: string[] = [];
    for (const [id, truth] of sim.truth) {
      const c = e.inv.containers.get(id)!;
      if (c.location.kind !== "slot") continue; // may have been moved on since
      checked++;
      if (slotString(c.location) !== slotString(truth)) wrong.push(`${id}: inventory ${slotString(c.location)} truth ${slotString(truth)}`);
    }
    expect(checked).toBeGreaterThan(30);
    expect(wrong).toEqual([]);

    const bad = e.alerts.filter((a) => a.severity === "critical");
    expect(bad.map((a) => `${a.code}: ${a.message}`)).toEqual([]);

    // every container that arrived during the run has register -> gate_in -> assigned -> picked -> placed in order
    const live = [...e.inv.containers.values()].filter((c) => c.arrivedAt && c.arrivedAt > Date.now() + 1000);
    expect(live.length).toBeGreaterThan(10);
    for (const c of live) {
      if (c.status === "in_yard") {
        const t = e.historyOf(c.id).map((x) => x.type).filter((x) => x !== "alert");
        expect(t.slice(0, 5)).toEqual(["registered", "gate_in", "assigned", "picked", "placed"]);
      }
    }
    // placements were confident
    const placed = [...e.inv.history.values()].flat().filter((x) => x.type === "placed" && x.ts > Date.now()).map((x) => x.confidence!);
    expect(placed.length).toBeGreaterThan(30);
    const mean = placed.reduce((a, b) => a + b, 0) / placed.length;
    expect(mean).toBeGreaterThan(0.9);
    expect(Math.min(...placed)).toBeGreaterThan(0.6);
  });

  it("jobs: nothing stuck, gate-outs really leave through the exit reader", () => {
    const jobs = [...e.jobs.values()];
    expect(jobs.filter((j) => j.status === "failed")).toEqual([]);
    expect(jobs.filter((j) => j.status === "done").length).toBeGreaterThan(40);
    const departed = [...e.inv.containers.values()].filter((c) => c.status === "departed" && c.updatedAt > Date.now());
    expect(departed.length).toBeGreaterThan(5);
    for (const c of departed) expect(e.historyOf(c.id).at(-1)!.type).toBe("gate_out");
  });

  it("a deliberate wrong placement is detected: actual location wins, alert raised", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 600 });
    const e = rt.engine, sim = rt.sim;
    sim.setControls({ trafficInS: 0, trafficOutS: 0, misplaceNext: 1 });
    const id = sim.spawnArrival({ category: "import", sizeFt: 20 })!;
    for (let k = 0; k < 40 && e.inv.containers.get(id)!.status !== "in_yard"; k++) sim.runFor(60);
    const c = e.inv.containers.get(id)!;
    expect(c.location.kind).toBe("slot");
    const truth = sim.truth.get(id)!;
    expect(slotString(c.location as never)).toBe(slotString(truth));
    const job = [...e.jobs.values()].find((j) => j.containerId === id)!;
    expect(job.status).toBe("done");
    expect(slotString(job.to as never)).not.toBe(slotString(truth));
    expect(e.alerts.some((a) => a.code === "PLACEMENT_MISMATCH" && a.containerId === id)).toBe(true);
    expect(e.inv.validate()).toEqual([]);
  });

  it("survives RFID misses and cross-reads (geometry fallback)", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 600 });
    const e = rt.engine, sim = rt.sim;
    sim.setControls({ trafficInS: 60, trafficOutS: 45, faults: { rfidMissProb: 0.5, rfidCrossReadProb: 0.4 } });
    const before = sim.stats.moves;
    sim.runFor(3000);
    expect(sim.stats.moves).toBeGreaterThan(before + 5);
    expect(e.inv.validate()).toEqual([]);
    expect(e.alerts.some((a) => a.code === "RFID_CROSS_READ")).toBe(true);
    expect(e.alerts.filter((a) => a.code === "PICK_UNIDENTIFIED")).toEqual([]);
  });

  it("a relocation across blocks runs as two crane legs via a yard truck", () => {
    const rt = createRuntime({ dataFile: null, seedCount: 600 });
    const e = rt.engine, sim = rt.sim;
    sim.setControls({ trafficInS: 0, trafficOutS: 0 });
    const c = [...e.inv.containers.values()].find((x) => x.location.kind === "slot" && x.category === "import" && x.location.block === "A" && e.inv.blockersOf(x).length === 0 && !x.planned)!;
    let dest: { block: string; bay: number; row: number; tier: number } | undefined;
    for (let tier = 1; tier <= 4 && !dest; tier++) for (let row = 1; row <= 6 && !dest; row++) for (let i = 0; i + (c.sizeFt === 40 ? 2 : 1) <= 16 && !dest; i++) {
      const addr = { block: "B", bay: c.sizeFt === 20 ? 2 * i + 1 : 2 * i + 2, row, tier };
      if (e.inv.canPlace(c.sizeFt, addr).ok) dest = addr;
    }
    expect(dest).toBeTruthy();
    const r = e.requestRelocate(c.id, dest);
    expect(r.ok ? "ok" : r.error).toBe("ok");
    if (!r.ok) return;
    const legs = r.jobs.filter((j) => j.type === "relocate");
    expect(legs.length).toBe(2);
    for (let k = 0; k < 60 && legs.some((j) => j.status !== "done"); k++) sim.runFor(60);
    expect(legs.map((j) => j.status)).toEqual(["done", "done"]);
    const now = e.inv.containers.get(c.id)!;
    expect(now.location.kind === "slot" && now.location.block).toBe("B");
    expect(slotString(now.location as never)).toBe(slotString(sim.truth.get(c.id)!));
    expect(e.inv.validate()).toEqual([]);
    void cellsOf;
  });
});
