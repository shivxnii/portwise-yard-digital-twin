import { slotCenter, type Container } from "@shared";
import { rng } from "./clock";
import { makeContainer, resetSerial } from "./factory";
import { planSlot } from "./planner";
import type { YardEngine } from "./yard";

/**
 * Fills the yard with `count` containers that arrived over the last `days` days, each with a full, consistent
 * history (registered -> gate in -> assigned -> picked -> placed), plus a few that already left.
 */
export function seedYard(eng: YardEngine, count = 1000, seed = 42, days = 6): void {
  const r = rng(seed);
  resetSerial(100000 + seed * 137);
  const now = eng.clock.now();
  const t0 = now - days * 86400_000;
  const span = days * 86400_000 - 20 * 60_000;
  const departing = new Set<number>();
  const wantLeave = Math.min(36, Math.floor(count * 0.25)); // small yards must not loop forever looking for 36 distinct indices
  while (departing.size < wantLeave) departing.add(Math.floor(r() * count * 0.5));
  const toLeave: Container[] = [];
  for (let k = 0; k < count; k++) {
    const t = Math.round(t0 + (span * k) / count + r() * 60_000);
    const c = makeContainer(r, { now: t, plannedOutInMs: (12 + r() * 24 * 9) * 3600_000 });
    eng.preAdvise({ ...c, updatedAt: t }, t);
    eng.record({ ts: t + 4 * 60_000, type: "gate_in", containerId: c.id, to: { kind: "truck", truckId: `T-${200 + (k % 90)}` }, truckId: `T-${200 + (k % 90)}`, readerId: "GATE-IN-1" });
    const cur = eng.inv.containers.get(c.id)!;
    const slot = planSlot(eng.inv, cur);
    if (!slot) break;
    const crane = `RTG-${slot.block}`;
    eng.record({ ts: t + 5 * 60_000, type: "assigned", containerId: c.id, to: { kind: "slot", ...slot } });
    eng.record({ ts: t + 8 * 60_000, type: "picked", containerId: c.id, from: cur.location, to: { kind: "crane", craneId: crane }, craneId: crane, confidence: 0.97, note: "identified by rfid+geometry" });
    const p = slotCenter(slot, c.sizeFt);
    eng.record({ ts: t + 10 * 60_000, type: "placed", containerId: c.id, from: { kind: "crane", craneId: crane }, to: { kind: "slot", ...slot }, craneId: crane, pos: { x: p.x, y: p.y, z: p.z + 1.3 }, confidence: 0.9 + r() * 0.09 });
    if (departing.has(k)) toLeave.push(cur);
  }
  // A handful have already been shipped out, so search shows "departed" with a complete lifecycle.
  for (const c of toLeave) {
    const loc = eng.inv.containers.get(c.id)!.location;
    if (loc.kind !== "slot" || eng.inv.blockersOf(eng.inv.containers.get(c.id)!).length) continue;
    const t = Math.round(eng.inv.containers.get(c.id)!.updatedAt + (2 + r() * 40) * 3600_000);
    if (t > now - 30 * 60_000) continue;
    const crane = `RTG-${loc.block}`;
    eng.record({ ts: t, type: "picked", containerId: c.id, from: loc, to: { kind: "crane", craneId: crane }, craneId: crane, confidence: 0.96 });
    eng.record({ ts: t + 3 * 60_000, type: "placed", containerId: c.id, from: { kind: "crane", craneId: crane }, to: { kind: "truck", truckId: "T-190" }, craneId: crane, confidence: 0.94 });
    eng.record({ ts: t + 9 * 60_000, type: "gate_out", containerId: c.id, from: { kind: "truck", truckId: "T-190" }, readerId: "GATE-OUT-1" });
  }
}
