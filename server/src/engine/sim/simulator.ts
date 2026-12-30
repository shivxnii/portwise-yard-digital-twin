import {
  BLOCK_BY_ID, BOX, CRANE, GATE, SPINE_X, blockOfCrane, craneLimits, laneY, slotCenter, slotString, slotTopZ, snapToSlot, truckTopZ, cellsOf, cellKey, colKey,
  type Job, type SlotAddr, type Vec2, type Vec3,
} from "@shared";
import { rng } from "../clock";
import { makeContainer } from "../factory";
import { planSlot } from "../planner";
import type { YardEngine } from "../yard";
import { CraneOperator, buildSteps } from "./operator";
import { TruckAgent, type TruckMode } from "./truck";
import { VirtualCrane, defaultFaults, type SimFaults } from "./virtualCrane";

export const SUBSTEP_MS = 50;

interface Task { truckId: string; mode: TruckMode; jobs: string[]; leg: number; stage: "hold" | "to-lane" | "at-lane" | "leaving" | "exiting" | "done"; containerTag?: string; containerId?: string }

export interface SimControls {
  running: boolean; speed: number; trafficInS: number; trafficOutS: number; faults: SimFaults; misplaceNext: number;
}

/**
 * Drives the whole yard with virtual hardware: trucks arriving at the gate, six RTGs executing jobs. Everything it
 * "knows" about the yard reaches the engine as sensor messages, exactly like real devices would send them.
 */
export class Simulator {
  readonly vcs = new Map<string, VirtualCrane>();
  private ops = new Map<string, CraneOperator>();
  readonly trucks = new Map<string, TruckAgent>();
  private tasks = new Map<string, Task>();
  private laneOwner = new Map<string, string>();
  private seenJobs = new Set<string>();
  /** Ground truth: the slot each box was physically set down in (for accuracy checks). */
  readonly truth = new Map<string, SlotAddr>();
  readonly controls: SimControls;
  private rnd: () => number;
  private budgetMs = 0;
  private stepNo = 0;
  private nextIn: number; private nextOut: number;
  stats = { arrivals: 0, departures: 0, moves: 0 };

  constructor(public readonly engine: YardEngine, seed = 7, init: Partial<SimControls> = {}) {
    this.rnd = rng(seed);
    this.controls = { running: true, speed: 4, trafficInS: 70, trafficOutS: 100, faults: defaultFaults(), misplaceNext: 0, ...init };
    engine.clock.speed = this.controls.speed;
    const now = engine.clock.now();
    this.nextIn = now + 5000; this.nextOut = now + 30_000;
    for (const [id] of engine.cranes) this.vcs.set(id, new VirtualCrane(id, rng(seed + id.charCodeAt(4) * 13), this.controls.faults));
  }

  setControls(p: Omit<Partial<SimControls>, "faults"> & { faults?: Partial<SimFaults> }): void {
    if (p.faults) Object.assign(this.controls.faults, p.faults);
    if (p.running !== undefined) this.controls.running = p.running;
    if (p.speed !== undefined) { this.controls.speed = Math.max(0.25, Math.min(16, p.speed)); this.engine.clock.speed = this.controls.speed; }
    if (p.trafficInS !== undefined) this.controls.trafficInS = p.trafficInS;
    if (p.trafficOutS !== undefined) this.controls.trafficOutS = p.trafficOutS;
    if (p.misplaceNext !== undefined) this.controls.misplaceNext = p.misplaceNext;
  }

  /** Advance by a slice of real time; runs as many 50 ms physics steps as the speed multiplier asks for. */
  private lastGateHb = -1e9;

  advance(realMs: number): void {
    if (!this.controls.running) return;
    this.budgetMs += realMs * this.controls.speed;
    let n = 0;
    while (this.budgetMs >= SUBSTEP_MS && n < 400) { this.budgetMs -= SUBSTEP_MS; n++; this.substep(); }
    if (n >= 400) this.budgetMs = 0;
  }

  /** Run `seconds` of yard time as fast as possible (tests, headless runs). */
  runFor(seconds: number): void { for (let i = 0; i < (seconds * 1000) / SUBSTEP_MS; i++) this.substep(); }

  // ------------------------------------------------------------------
  private substep(): void {
    const eng = this.engine, dt = SUBSTEP_MS / 1000;
    eng.clock.set(eng.clock.now() + SUBSTEP_MS);
    const now = eng.clock.now();
    this.stepNo++;
    this.traffic(now);
    if (now - this.lastGateHb >= 5000) { this.lastGateHb = now; for (const dev of ["gate-in-1", "gate-out-1"]) eng.ingestMsg({ v: 1, dev, ts: now, type: "heartbeat", fw: "sim-gate-0.1", rssi: -50 }, "sim"); }
    this.syncTasks();
    for (const tk of this.trucks.values()) { tk.step(dt); tk.emit(now, this.rnd, (m) => eng.ingestMsg(m, "sim")); }
    this.driveTasks();
    for (const [id, vc] of this.vcs) {
      const op = this.ops.get(id);
      if (!op) this.tryStart(id, vc);
      const op2 = this.ops.get(id);
      vc.active = !!op2;
      if (op2) { op2.update(dt); if (op2.finished) this.ops.delete(id); }
      vc.step(dt);
      vc.emit(now, (m) => eng.ingestMsg(m, "sim"));
    }
    if (this.stepNo % 2 === 0) eng.tick();
    if (this.stepNo % 400 === 0) this.prune();
  }

  private prune(): void {
    const jobs = this.engine.jobs;
    if (jobs.size > 500) {
      const done = [...jobs.values()].filter((j) => j.status === "done" || j.status === "cancelled" || j.status === "failed").sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
      for (const j of done.slice(0, jobs.size - 400)) { jobs.delete(j.id); this.seenJobs.delete(j.id); }
    }
  }

  // ---------------- traffic ----------------
  private traffic(now: number): void {
    const c = this.controls, eng = this.engine;
    if (c.trafficInS > 0 && now >= this.nextIn) {
      this.nextIn = now + c.trafficInS * 1000 * (0.6 + this.rnd() * 0.8);
      if (this.waiting("inbound") < 5) this.spawnArrival();
    }
    if (c.trafficOutS > 0 && now >= this.nextOut) {
      this.nextOut = now + c.trafficOutS * 1000 * (0.6 + this.rnd() * 0.8);
      if (this.waiting("outbound") >= 4) return;
      const busy = new Set([...eng.jobs.values()].filter((j) => j.status === "queued" || j.status === "active").map((j) => j.containerId));
      const pool = [...eng.inv.containers.values()].filter((x) => x.location.kind === "slot" && !busy.has(x.id));
      if (pool.length) {
        // prefer boxes that are cheap to get out (few boxes on top), like a real yard planner would be asked to
        const sample = Array.from({ length: 12 }, () => pool[Math.floor(this.rnd() * pool.length)]);
        sample.sort((a, b) => eng.inv.blockersOf(a).length - eng.inv.blockersOf(b).length);
        const pick = this.rnd() < 0.75 ? sample[0] : sample[sample.length - 1];
        const r = eng.requestRetrieve(pick.id);
        if (r.ok) this.stats.departures++;
      }
    }
  }

  /** Trucks queued at the gate side waiting for their lane (traffic backs off when the yard is saturated). */
  private waiting(mode: TruckMode): number {
    let n = 0;
    for (const t of this.tasks.values()) if (t.mode === mode && t.stage === "hold") n++;
    return n;
  }

  /** A truck with a pre-advised container arrives at the gate and the reader scans the tag. */
  spawnArrival(opts: { category?: "import" | "export" | "empty" | "reefer"; sizeFt?: 20 | 40 } = {}): string | null {
    const eng = this.engine, now = eng.clock.now();
    const c = makeContainer(this.rnd, { now, plannedOutInMs: (6 + this.rnd() * 140) * 3600_000, ...opts });
    eng.preAdvise(c);
    const truckId = eng.newTruckId();
    const tk = new TruckAgent(truckId, { x: GATE.x, y: GATE.y - 12 }, "inbound");
    tk.carrying = c.id;
    this.trucks.set(truckId, tk);
    tk.goTo([{ x: GATE.x, y: GATE.y + 2 }]);
    this.tasks.set(truckId, { truckId, mode: "inbound", jobs: [], leg: 0, stage: "hold", containerTag: c.tag, containerId: c.id });
    this.stats.arrivals++;
    return c.id;
  }

  // ---------------- truck tasks ----------------
  /** Notice new jobs that involve a truck and attach them to a task. */
  private syncTasks(): void {
    for (const j of this.engine.jobs.values()) {
      if (this.seenJobs.has(j.id)) continue;
      this.seenJobs.add(j.id);
      if (!j.truckId) continue;
      let t = this.tasks.get(j.truckId);
      if (!t) {
        const mode: TruckMode = j.type === "gate_out" ? "outbound" : "shuttle";
        const start: Vec2 = mode === "outbound" ? { x: GATE.x, y: GATE.y - 8 } : { x: SPINE_X, y: 10 };
        const tk = new TruckAgent(j.truckId, start, mode);
        this.trucks.set(j.truckId, tk);
        t = { truckId: j.truckId, mode, jobs: [], leg: 0, stage: "hold" };
        this.tasks.set(j.truckId, t);
      }
      t.jobs.push(j.id);
    }
  }

  private legBlock(t: Task, leg: number): { block: string; x: number } | null {
    const j = this.engine.jobs.get(t.jobs[leg]);
    if (!j) return null;
    const loc = j.from.kind === "slot" ? j.from : j.to.kind === "slot" ? j.to : null;
    if (!loc) return null;
    const c = this.engine.inv.containers.get(j.containerId)!;
    const b = BLOCK_BY_ID[loc.block];
    const cx = slotCenter(loc, c.sizeFt).x;
    const lim = craneLimits(b);
    return { block: loc.block, x: Math.max(lim.x[0] + 8, Math.min(lim.x[1] - 8, cx)) };
  }

  private driveTasks(): void {
    const idx = { inbound: 0, outbound: 0, shuttle: 0 };
    for (const t of this.tasks.values()) {
      if (t.stage === "hold" && t.jobs.length) {
        const k = idx[t.mode]++;
        const tk = this.trucks.get(t.truckId);
        if (tk && tk.arrived) {
          const spot = this.holdSpot(t.mode, k);
          if (Math.hypot(tk.x - spot.x, tk.y - spot.y) > 0.5) tk.goTo([{ x: tk.x, y: tk.y }, { x: spot.x, y: tk.y > spot.y ? tk.y : tk.y }, spot]);
        }
      }
      const tk = this.trucks.get(t.truckId);
      if (!tk) { t.stage = "done"; continue; }
      const eng = this.engine;
      switch (t.stage) {
        case "hold": {
          if (t.mode === "inbound" && t.jobs.length === 0) {
            if (tk.arrived && tk.y >= GATE.y + 1.9 && t.containerTag) {
              // gate reader sees the tag
              eng.ingestMsg({ v: 1, dev: "gate-in-1", ts: eng.clock.now(), type: "rfid", reader: "GATE-IN-1", location: "gate-in", tag: t.containerTag, truckId: t.truckId, rssi: -48 }, "sim");
              if (!t.jobs.length) {
                // syncTasks has not seen the new job yet; look it up directly
                for (const j of eng.jobs.values()) if (j.containerId === t.containerId && j.truckId === t.truckId) { if (!this.seenJobs.has(j.id)) { this.seenJobs.add(j.id); t.jobs.push(j.id); } }
              }
              if (!t.jobs.length) { tk.goTo([{ x: GATE.x, y: GATE.y - 20 }]); t.stage = "exiting"; }
            }
            break;
          }
          const lb = this.legBlock(t, t.leg);
          const job = eng.jobs.get(t.jobs[t.leg]);
          if (!lb || !job) break;
          const depsDone = (job.dependsOn ?? []).every((d) => eng.jobs.get(d)?.status === "done");
          if (!depsDone || this.laneOwner.has(lb.block)) break;
          if (job.status === "cancelled" || job.status === "failed") { t.stage = "leaving"; break; }
          this.laneOwner.set(lb.block, t.truckId);
          tk.laneBlock = null; tk.arrived = false;
          tk.goTo(this.route(tk, { x: lb.x, y: laneY(BLOCK_BY_ID[lb.block]) }));
          t.stage = "to-lane";
          break;
        }
        case "to-lane":
          if (tk.arrived) { const lb = this.legBlock(t, t.leg); tk.laneBlock = lb?.block ?? null; t.stage = "at-lane"; }
          break;
        case "at-lane": {
          const job = this.engine.jobs.get(t.jobs[t.leg]);
          if (!job) break;
          if (job.status === "done" || job.status === "failed" || job.status === "cancelled") {
            const lb = this.legBlock(t, t.leg);
            if (lb && this.laneOwner.get(lb.block) === t.truckId) this.laneOwner.delete(lb.block);
            tk.laneBlock = null;
            if (t.mode === "shuttle" && t.leg + 1 < t.jobs.length && job.status === "done") { t.leg++; t.stage = "hold"; }
            else if (t.mode === "outbound" && job.status === "done") { tk.goTo(this.route(tk, { x: GATE.x, y: GATE.y + 2 })); t.stage = "exiting"; }
            else { tk.goTo(this.route(tk, { x: GATE.x, y: GATE.y - 20 })); t.stage = "leaving"; }
          }
          break;
        }
        case "exiting":
          if (tk.arrived) {
            if (t.mode === "outbound") {
              const job = eng.jobs.get(t.jobs[0]);
              const c = job && eng.inv.containers.get(job.containerId);
              if (c && tk.y < GATE.y + 5 && tk.y > GATE.y - 5) {
                eng.ingestMsg({ v: 1, dev: "gate-out-1", ts: eng.clock.now(), type: "rfid", reader: "GATE-OUT-1", location: "gate-out", tag: c.tag, rssi: -50 }, "sim");
                tk.goTo([{ x: GATE.x, y: GATE.y - 20 }]);
                break;
              }
            }
            this.trucks.delete(t.truckId); eng.trucks.delete(t.truckId); t.stage = "done";
          }
          break;
        case "leaving":
          if (tk.arrived) { this.trucks.delete(t.truckId); eng.trucks.delete(t.truckId); t.stage = "done"; }
          break;
        default: break;
      }
    }
    for (const [id, t] of this.tasks) if (t.stage === "done") this.tasks.delete(id);
  }

  /** Queue spot on the spine for the k-th truck waiting for a lane (inbound on the west side, outbound on the east side). */
  private holdSpot(mode: TruckMode, k: number): Vec2 {
    return { x: SPINE_X + (mode === "outbound" ? 3.5 : -3.5), y: 16 + 17 * k };
  }

  private route(tk: TruckAgent, dest: Vec2): Vec2[] {
    const cur = { x: tk.x, y: tk.y };
    return [cur, { x: SPINE_X, y: cur.y }, { x: SPINE_X, y: dest.y }, dest];
  }

  // ---------------- crane jobs ----------------
  private tryStart(craneId: string, vc: VirtualCrane): void {
    const eng = this.engine;
    const blockId = blockOfCrane(craneId).id;
    for (const j of eng.eligibleJobs(craneId)) {
      const truckId = j.from.kind === "truck" ? j.from.truckId : j.to.kind === "truck" ? j.to.truckId : null;
      let tk: TruckAgent | undefined;
      if (truckId) { tk = this.trucks.get(truckId); if (!tk || !tk.arrived || tk.laneBlock !== blockId) continue; const t = this.tasks.get(truckId); if (t?.stage !== "at-lane") continue; }
      const c = eng.inv.containers.get(j.containerId);
      if (!c) continue;
      const pick = this.pickPoint(j, tk);
      if (!pick) continue;
      const drop = this.dropPoint(j, c.sizeFt, tk, c.id);
      if (!drop) { eng.alert("warn", "SIM_NO_DROP", `simulator could not find a drop point for ${j.id}`); continue; }
      eng.activateJob(j.id);
      const plan = buildSteps({
        vc, pick, drop: drop.pos, weightKg: c.weightKg,
        onRfid: () => this.rfidRead(vc, c.id),
        onLock: () => { /* locked flag is set by the step; the spreader message follows from emit() */ },
        onUnlock: () => {
          const sp = vc.spreader;
          if (drop.toTruck) { this.truth.delete(c.id); } else {
            const sn = snapToSlot(sp.x, sp.y, sp.z, c.sizeFt);
            if (sn) this.truth.set(c.id, sn.addr);
          }
          if (tk) tk.carrying = drop.toTruck ? c.id : null;
          this.stats.moves++;
        },
      });
      this.ops.set(craneId, new CraneOperator(j.id, plan));
      return;
    }
  }

  private pickPoint(j: Job, tk?: TruckAgent): Vec3 | null {
    const eng = this.engine;
    const c = eng.inv.containers.get(j.containerId)!;
    const noise = () => (this.rnd() - 0.5) * 0.04;
    if (j.from.kind === "slot") {
      const p = slotCenter(j.from, c.sizeFt);
      return { x: p.x + noise(), y: p.y + noise(), z: slotTopZ(j.from.tier) };
    }
    if (j.from.kind === "truck" && tk) return { x: tk.x + noise(), y: tk.y + noise(), z: truckTopZ() };
    return null;
  }

  private dropPoint(j: Job, size: 20 | 40, tk: TruckAgent | undefined, containerId: string): { pos: Vec3; toTruck: boolean } | null {
    const eng = this.engine;
    const noise = () => (this.rnd() - 0.5) * 0.05;
    if (j.to.kind === "truck") {
      if (!tk) return null;
      return { pos: { x: tk.x + noise(), y: tk.y + noise(), z: truckTopZ() }, toTruck: true };
    }
    if (j.to.kind !== "slot") return null;
    let to: SlotAddr = j.to;
    if (this.controls.misplaceNext > 0) {
      const c = eng.inv.containers.get(containerId)!;
      const col = new Set(cellsOf(j.to, size).map((x) => colKey(x)));
      const alt = planSlot(eng.inv, c, { blocks: [j.to.block], avoidCols: col, moving: c.id, strictCategory: false });
      if (alt) { to = alt; this.controls.misplaceNext--; }
    }
    const p = slotCenter(to, size);
    void cellKey; void BOX; void CRANE; void slotString;
    return { pos: { x: p.x + noise(), y: p.y + noise(), z: slotTopZ(to.tier) }, toTruck: false };
  }

  /** Spreader RFID antenna reads the tag of what it is sitting on (sometimes nothing, sometimes the neighbour's). */
  private rfidRead(vc: VirtualCrane, containerId: string): void {
    const eng = this.engine, f = this.controls.faults, c = eng.inv.containers.get(containerId)!;
    const r = this.rnd();
    let tag = c.tag;
    if (r < f.rfidMissProb) return;
    if (r < f.rfidMissProb + f.rfidCrossReadProb) {
      const sp = vc.spreader;
      const sn = snapToSlot(sp.x, sp.y, sp.z, c.sizeFt);
      if (sn) {
        const cells = [{ di: 0, dr: 1 }, { di: 0, dr: -1 }, { di: 2, dr: 0 }, { di: -2, dr: 0 }];
        for (const o of cells) {
          const nb = eng.inv.grid.get(`${sn.addr.block}:${Math.floor((sn.addr.bay - 1) / 2) + o.di}:${sn.addr.row - 1 + o.dr}:${sn.addr.tier - 1}`);
          if (nb && nb !== containerId) { tag = eng.inv.containers.get(nb)!.tag; break; }
        }
      }
    }
    eng.ingestMsg({ v: 1, dev: vc.dev, crane: vc.craneId, ts: eng.clock.now(), type: "rfid", reader: `rfid-${vc.craneId.toLowerCase()}`, location: "spreader", tag, rssi: -55 }, "sim");
  }
}
