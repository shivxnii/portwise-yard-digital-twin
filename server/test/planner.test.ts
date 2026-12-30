import { describe, expect, it } from "vitest";
import { cellsOf, slotString } from "@shared";
import { YardEngine } from "../src/engine/yard";
import { seedYard } from "../src/engine/seed";
import { makeContainer } from "../src/engine/factory";
import { rng } from "../src/engine/clock";
import { planRetrieval, planSlot } from "../src/engine/planner";

function seeded(n = 600) { const e = new YardEngine(); seedYard(e, n, 5); return e; }

describe("seed + inventory", () => {
  it("builds a consistent yard with full histories", () => {
    const e = seeded();
    expect(e.inv.validate()).toEqual([]);
    expect(e.inv.containers.size).toBe(600);
    for (const c of e.inv.containers.values()) {
      const types = e.historyOf(c.id).map((x) => x.type);
      expect(types.slice(0, 5)).toEqual(["registered", "gate_in", "assigned", "picked", "placed"]);
      if (c.status === "departed") expect(types.at(-1)).toBe("gate_out");
    }
  });
  it("replaying the event log rebuilds identical state", () => {
    const e = seeded(300);
    const events = [...e.inv.history.values()].flat().sort((a, b) => a.id - b.id);
    const e2 = new YardEngine(); e2.load(events);
    expect(e2.inv.containers.size).toBe(e.inv.containers.size);
    for (const [id, c] of e.inv.containers) expect(e2.inv.containers.get(id)!.location).toEqual(c.location);
    expect(e2.inv.validate()).toEqual([]);
  });
  it("search finds by id, tag, partial id", () => {
    const e = seeded(100);
    const c = [...e.inv.containers.values()][17];
    expect(e.inv.search(c.id)[0].id).toBe(c.id);
    expect(e.inv.search(c.tag.toLowerCase())[0].id).toBe(c.id);
    expect(e.inv.search(c.id.slice(2, 9)).some((x) => x.id === c.id)).toBe(true);
    expect(e.inv.search("")).toEqual([]);
  });
});

describe("planner", () => {
  it("matches category to block and respects stacking rules", () => {
    const e = seeded(400);
    const r = rng(9);
    for (let k = 0; k < 60; k++) {
      const c = makeContainer(r, { now: Date.now(), category: (["import", "export", "empty", "reefer"] as const)[k % 4] });
      e.preAdvise(c);
      const slot = planSlot(e.inv, c)!;
      expect(slot).toBeTruthy();
      expect(e.inv.canPlace(c.sizeFt, slot).ok).toBe(true);
      const want = { import: ["A", "B"], export: ["C", "D"], empty: ["E"], reefer: ["F"] }[c.category];
      expect(want).toContain(slot.block);
      e.record({ type: "placed", containerId: c.id, to: { kind: "slot", ...slot } });
    }
    expect(e.inv.validate()).toEqual([]);
  });
  it("retrieval of a buried box rehandles exactly what is on top, never into its own stack", () => {
    const e = seeded(700);
    const buried = [...e.inv.containers.values()].find((c) => c.location.kind === "slot" && e.inv.blockersOf(c).length >= 2)!;
    expect(buried).toBeTruthy();
    const blockers = e.inv.blockersOf(buried);
    const plan = planRetrieval(e.inv, buried);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.rehandles.map((x) => x.container.id)).toEqual(blockers.map((x) => x.id));
    const own = new Set(cellsOf(buried.location as never, buried.sizeFt).map((c) => `${c.block}:${c.i}:${c.r}`));
    const dests = new Set<string>();
    for (const rh of plan.rehandles) {
      for (const c of cellsOf(rh.to, rh.container.sizeFt)) { expect(own.has(`${c.block}:${c.i}:${c.r}`)).toBe(false); }
      const k = slotString(rh.to); expect(dests.has(k)).toBe(false); dests.add(k);
    }
    const r = e.requestRetrieve(buried.id);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.jobs.length).toBe(blockers.length + 1); expect(r.jobs.at(-1)!.type).toBe("gate_out"); expect(r.jobs.at(-1)!.dependsOn!.length).toBe(blockers.length); }
  });
});
