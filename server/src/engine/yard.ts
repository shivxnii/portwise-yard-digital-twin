import { EventEmitter } from "node:events";
import {
  BAYS, BLOCKS, BLOCK_BY_ID, BOX, CRANE, GATE, ROWS, TIERS, TRUCK_DECK_Z, addrFromCell, blockOfCrane, cellsOf, craneHome, normalizeContainerId, slotCenter,
  slotString, slotTopZ, snapToSlot, spanOf, truckTopZ, laneY,
  type Alert, type Container, type ContainerEvent, type CraneState, type DeviceStatus, type Job, type JobType, type Kpis, type Location,
  type MappingCrane, type RfidMsg, type SensorHealth, type SensorKind, type SensorMsg, type SensorReading, type SensorReport, type SlotAddr, type TruckState, type Vec3, cellKey,
} from "@shared";
import { Clock } from "./clock";
import { EventStore } from "./eventStore";
import { Inventory, locationText } from "./inventory";
import { craneForBlock, planRetrieval, planSlot } from "./planner";
import { CraneEstimator, defaultCalibration, type Calibration } from "./fusion/estimator";
import { solveCalibration, type RefPoint } from "./fusion/calibrate";
import { CraneTracker, type PickObs, type PlaceObs } from "./fusion/tracker";
import { parseSensor } from "./validate";

export interface CraneChannel {
  id: string; blockId: string; est: CraneEstimator; tracker: CraneTracker;
  spreader: { locked: boolean; landed: boolean };
  state: CraneState;
}
interface DeviceRec extends DeviceStatus { window: number[]; count: number }
interface SensorStat { kind: SensorKind; dev: string; craneId?: string; lastAt: number; total: number; recent: number[]; last: Record<string, unknown> }
/** How often a healthy (idle) sensor reports, in ms. A sensor is "ok" up to 2.5x this, "degraded" up to 6x, then "offline". */
const SENSOR_EXPECT_MS: Record<SensorKind, number> = { encoder: 2000, imu: 1000, uwb: 1000, hoist: 1000, spreader: 1000, heartbeat: 5000, rfid: 5000 };
const CRANE_SENSOR_KINDS: SensorKind[] = ["heartbeat", "encoder", "imu", "uwb", "hoist", "spreader"];

export type Source = "sim" | "http" | "ws" | "mqtt";

export interface YardOpts { clock?: Clock; store?: EventStore; calibrations?: Record<string, Calibration> }

/**
 * The yard engine: sensor messages in, container events out. It never trusts a job list to know where a
 * container went; locations come from the pick/place observations produced by the fusion layer.
 */
export class YardEngine extends EventEmitter {
  readonly clock: Clock;
  readonly store: EventStore;
  readonly inv = new Inventory();
  readonly jobs = new Map<string, Job>();
  readonly cranes = new Map<string, CraneChannel>();
  readonly trucks = new Map<string, TruckState>();
  readonly devices = new Map<string, DeviceRec>();
  readonly alerts: Alert[] = [];
  private alertSeq = 0;
  private jobSeq = 0;
  private truckSeq = 100;
  private recentEvents: ContainerEvent[] = [];
  private placementConf: number[] = [];
  private lastRateT = 0;
  msgTotal = 0;
  /** Per-sensor message statistics (key = crane id or device id + kind), for GET /api/sensors. */
  private readonly sensorStats = new Map<string, SensorStat>();
  /** Recent raw sensor messages (accepted and rejected), newest last: shown in the device inspector. */
  readonly rawLog: Array<{ ts: number; source: Source; msg: unknown; ok: boolean; error?: string }> = [];

  constructor(opts: YardOpts = {}) {
    super();
    this.setMaxListeners(50);
    this.clock = opts.clock ?? new Clock();
    this.store = opts.store ?? new EventStore(null);
    for (const b of BLOCKS) {
      const est = new CraneEstimator(b.craneId, opts.calibrations?.[b.craneId] ?? defaultCalibration(b.craneId));
      const home = craneHome(b);
      const ch: CraneChannel = {
        id: b.craneId, blockId: b.id, est,
        spreader: { locked: false, landed: false },
        state: {
          id: b.craneId, blockId: b.id, pos: home, gantryX: home.x, trolleyY: home.y, hoistZ: home.z, velocity: { x: 0, y: 0, z: 0 },
          swingX: 0, swingY: 0, locked: false, landed: false, phase: "offline", carrying: null, jobId: null, health: "offline", lastMsgAt: 0, uwbQuality: 0,
        },
        tracker: null as unknown as CraneTracker,
      };
      ch.tracker = new CraneTracker(b.craneId, est, {
        identify: (pos) => this.identifyAt(pos),
        lookupTag: (tag) => this.inv.byTag.get(tag.toUpperCase()),
        isNear: (id, pos) => this.isNear(id, pos),
        onPick: (o) => this.handlePick(ch, o),
        onPlace: (o) => this.handlePlace(ch, o),
        onAlert: (sev, code, msg, cid) => this.alert(sev, code, msg, { containerId: cid, craneId: b.craneId }),
      });
      this.cranes.set(b.craneId, ch);
    }
  }

  // ---------------- events ----------------
  /** Replay persisted events (no persistence, no emit). */
  load(events: ContainerEvent[]): void {
    for (const e of events) this.inv.apply(e);
    for (const c of this.inv.containers.values()) {
      if (c.location.kind === "crane") this.cranes.get(c.location.craneId)?.tracker.restore(c.id, true);
    }
    this.recentEvents = events.slice(-3000);
  }

  record(e: Omit<ContainerEvent, "id" | "ts"> & { ts?: number }): ContainerEvent {
    const ev: ContainerEvent = { ...e, id: this.inv.lastEventId + 1, ts: e.ts ?? this.clock.now() } as ContainerEvent;
    this.inv.apply(ev);
    this.store.append(ev);
    this.recentEvents.push(ev);
    if (this.recentEvents.length > 4000) this.recentEvents.splice(0, 1000);
    this.emit("event", ev);
    const c = this.inv.containers.get(ev.containerId);
    if (c) this.emit("container", c);
    return ev;
  }

  alert(severity: Alert["severity"], code: string, message: string, ref: { containerId?: string; craneId?: string } = {}): Alert {
    const a: Alert = { id: ++this.alertSeq, ts: this.clock.now(), severity, code, message, ...ref };
    this.alerts.push(a);
    if (this.alerts.length > 300) this.alerts.shift();
    if (ref.containerId && this.inv.containers.has(ref.containerId)) {
      this.record({ type: "alert", containerId: ref.containerId, severity, note: `${code}: ${message}`, craneId: ref.craneId });
    }
    this.emit("alert", a);
    return a;
  }

  recent(n = 100): ContainerEvent[] { return this.recentEvents.slice(-n).reverse(); }

  // ---------------- pre-advice / gate ----------------
  preAdvise(c: Container, ts?: number): Container {
    this.record({ type: "registered", containerId: c.id, container: c, ts });
    return this.inv.containers.get(c.id)!;
  }

  newTruckId(): string { return `T-${++this.truckSeq}`; }

  /** Gate reader saw a container tag. */
  gateScan(m: RfidMsg): { ok: boolean; error?: string; containerId?: string; truckId?: string; jobId?: string; slot?: SlotAddr } {
    const c = this.inv.byTagOrId(m.tag);
    if (m.location === "gate-in") {
      if (!c) { this.alert("warn", "UNKNOWN_TAG", `Gate ${m.reader}: tag ${m.tag} is not in the pre-advice table`); return { ok: false, error: "unknown tag" }; }
      if (c.status !== "expected") {
        this.alert("warn", "DUPLICATE_GATE_IN", `Gate ${m.reader}: ${c.id} is already ${c.status}`, { containerId: c.id });
        return { ok: false, error: `container is ${c.status}`, containerId: c.id };
      }
      const truckId = m.truckId ?? this.newTruckId();
      this.record({ type: "gate_in", containerId: c.id, to: { kind: "truck", truckId }, truckId, readerId: m.reader });
      const t = this.trucks.get(truckId) ?? { id: truckId, pos: { x: GATE.x, y: GATE.y }, heading: Math.PI / 2, speed: 0, carrying: null, lastSeenAt: this.clock.now() };
      t.carrying = c.id; this.trucks.set(truckId, t);
      const slot = planSlot(this.inv, c);
      if (!slot) { this.alert("critical", "YARD_FULL", `No slot for ${c.id}`, { containerId: c.id }); return { ok: true, containerId: c.id, truckId }; }
      const job = this.createJob({ type: "gate_in", containerId: c.id, craneId: craneForBlock(slot.block), from: { kind: "truck", truckId }, to: { kind: "slot", ...slot }, truckId });
      this.record({ type: "assigned", containerId: c.id, to: { kind: "slot", ...slot }, jobId: job.id });
      return { ok: true, containerId: c.id, truckId, jobId: job.id, slot };
    }
    // gate-out
    if (!c) { this.alert("warn", "UNKNOWN_TAG", `Gate ${m.reader}: exit tag ${m.tag} is not known`); return { ok: false, error: "unknown tag" }; }
    if (c.status !== "on_truck") {
      this.alert("critical", "GATE_OUT_NOT_LOADED", `${c.id} passed the exit gate but inventory says it is ${c.status} (${locationText(c.location)})`, { containerId: c.id });
      return { ok: false, error: `container is ${c.status}`, containerId: c.id };
    }
    const from = c.location;
    this.record({ type: "gate_out", containerId: c.id, from, readerId: m.reader });
    if (from.kind === "truck") this.trucks.delete(from.truckId);
    return { ok: true, containerId: c.id };
  }

  // ---------------- jobs ----------------
  private createJob(j: Omit<Job, "id" | "status" | "createdAt">): Job {
    const job: Job = { ...j, id: `J-${String(++this.jobSeq).padStart(4, "0")}`, status: "queued", createdAt: this.clock.now() };
    this.jobs.set(job.id, job);
    const c = this.inv.containers.get(job.containerId)!;
    // Both ends are reserved: nobody may plan onto the destination, nor stack on / dig under the box that is about to leave.
    if (job.to.kind === "slot") this.inv.reserve(cellsOf(job.to, c.sizeFt), job.id);
    if (job.from.kind === "slot") this.inv.reserve(cellsOf(job.from, c.sizeFt), job.id);
    this.emit("job", job);
    return job;
  }
  private finishJob(job: Job, status: "done" | "failed" | "cancelled", note?: string): void {
    job.status = status; job.doneAt = this.clock.now(); if (note) job.note = note;
    this.inv.release(job.id);
    this.emit("job", job);
  }
  private openJobFor(containerId: string): Job | undefined {
    return [...this.jobs.values()].find((j) => j.containerId === containerId && (j.status === "queued" || j.status === "active"));
  }

  /** Queued jobs this crane may start now (dependencies done), oldest first. */
  eligibleJobs(craneId: string): Job[] {
    return [...this.jobs.values()]
      .filter((j) => j.craneId === craneId && j.status === "queued" && (j.dependsOn ?? []).every((d) => this.jobs.get(d)?.status === "done"))
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  activateJob(id: string): void {
    const j = this.jobs.get(id);
    if (j && j.status === "queued") { j.status = "active"; j.startedAt = this.clock.now(); this.cranes.get(j.craneId)!.state.jobId = id; this.emit("job", j); }
  }
  cancelJob(id: string): boolean {
    const j = this.jobs.get(id);
    if (!j || j.status === "done" || j.status === "active") return false;
    this.finishJob(j, "cancelled");
    for (const d of this.jobs.values()) if (d.dependsOn?.includes(id) && d.status === "queued") this.finishJob(d, "cancelled", "dependency cancelled");
    return true;
  }

  /** Why a stack cannot be dug into right now (open jobs on it, or a placement already planned onto it), or null. */
  private stackBusy(c: Container): string | null {
    const all = [c, ...this.inv.blockersOf(c)];
    const res = this.inv.reservedColumns();
    for (const x of all) {
      if (this.openJobFor(x.id)) return `${x.id} already has an open job`;
      if (x.location.kind === "slot") for (const cell of cellsOf(x.location, x.sizeFt)) if (res.has(`${cell.block}:${cell.i}:${cell.r}`)) return `a job is already planned for the stack at ${slotString(x.location)}`;
    }
    return null;
  }

  /** Dig out everything above a container (same-block rehandles) and return the job ids the real move depends on. */
  private extraction(c: Container, parent?: string): { deps: string[] } | { error: string } {
    const plan = planRetrieval(this.inv, c);
    if ("error" in plan) return plan;
    const deps: string[] = [];
    let prev: string | undefined;
    for (const rh of plan.rehandles) {
      const loc = rh.container.location as Extract<Location, { kind: "slot" }>;
      const job = this.createJob({
        type: "rehandle", containerId: rh.container.id, craneId: craneForBlock(loc.block), from: loc, to: { kind: "slot", ...rh.to },
        dependsOn: prev ? [prev] : undefined, parentJobId: parent, note: `moves out of the way of ${c.id}`,
      });
      this.record({ type: "assigned", containerId: rh.container.id, to: job.to, jobId: job.id, note: "rehandle" });
      deps.push(job.id); prev = job.id;
    }
    return { deps };
  }

  /** Move a container within the yard (any block). Without `to`, the planner picks the slot. */
  requestRelocate(containerId: string, to?: SlotAddr): { ok: true; jobs: Job[] } | { ok: false; error: string } {
    const c = this.inv.get(containerId);
    if (!c) return { ok: false, error: "unknown container" };
    if (c.location.kind !== "slot") return { ok: false, error: `container is ${c.status}, not in a slot` };
    const busy = this.stackBusy(c);
    if (busy) return { ok: false, error: busy };
    const from = c.location;
    // Destination first: while c is still in place, its own cells count as occupied.
    let dest = to ?? planSlot(this.inv, c, { moving: c.id, avoidCols: new Set(cellsOf(from, c.sizeFt).map((x) => `${x.block}:${x.i}:${x.r}`)) });
    if (!dest) return { ok: false, error: "no free slot" };
    if (to) {
      const chk = this.inv.canPlace(c.sizeFt, to, c.id);
      if (!chk.ok) return { ok: false, error: chk.reason ?? "slot not available" };
    }
    const created: Job[] = [];
    const ex = this.extraction(c);
    if ("error" in ex) return { ok: false, error: ex.error };
    created.push(...ex.deps.map((id) => this.jobs.get(id)!));
    if (dest.block === from.block) {
      const job = this.createJob({ type: "relocate", containerId: c.id, craneId: craneForBlock(from.block), from, to: { kind: "slot", ...dest }, dependsOn: ex.deps });
      this.record({ type: "assigned", containerId: c.id, to: job.to, jobId: job.id, note: "relocation" });
      created.push(job);
    } else {
      const shuttle = this.newTruckId();
      this.trucks.set(shuttle, { id: shuttle, pos: { x: GATE.x, y: laneY(BLOCK_BY_ID[from.block]) }, heading: Math.PI / 2, speed: 0, carrying: null, lastSeenAt: this.clock.now() });
      const a = this.createJob({ type: "relocate", containerId: c.id, craneId: craneForBlock(from.block), from, to: { kind: "truck", truckId: shuttle }, truckId: shuttle, dependsOn: ex.deps, note: `leg 1 to block ${dest.block}` });
      const b = this.createJob({ type: "relocate", containerId: c.id, craneId: craneForBlock(dest.block), from: { kind: "truck", truckId: shuttle }, to: { kind: "slot", ...dest }, truckId: shuttle, dependsOn: [a.id], parentJobId: a.id, note: `leg 2 from block ${from.block}` });
      this.record({ type: "assigned", containerId: c.id, to: b.to, jobId: b.id, note: "relocation (two legs via yard truck)" });
      created.push(a, b);
    }
    return { ok: true, jobs: created };
  }

  /** Pull a container out for a departing truck (rehandling whatever is on top). */
  requestRetrieve(containerId: string): { ok: true; jobs: Job[] } | { ok: false; error: string } {
    const c = this.inv.get(containerId);
    if (!c) return { ok: false, error: "unknown container" };
    if (c.location.kind !== "slot") return { ok: false, error: `container is ${c.status}, not in a slot` };
    const busy = this.stackBusy(c);
    if (busy) return { ok: false, error: busy };
    const ex = this.extraction(c);
    if ("error" in ex) return { ok: false, error: ex.error };
    const truckId = this.newTruckId();
    this.trucks.set(truckId, { id: truckId, pos: { x: GATE.x, y: GATE.y }, heading: Math.PI / 2, speed: 0, carrying: null, lastSeenAt: this.clock.now() });
    const job = this.createJob({ type: "gate_out", containerId: c.id, craneId: craneForBlock(c.location.block), from: c.location, to: { kind: "truck", truckId }, truckId, dependsOn: ex.deps });
    return { ok: true, jobs: [...ex.deps.map((id) => this.jobs.get(id)!), job] };
  }

  // ---------------- sensors ----------------
  ingest(raw: unknown, source: Source = "http"): { ok: boolean; error?: string } {
    const p = parseSensor(raw);
    if (!p.ok) { this.countError(raw, p.error); this.logRaw(source, raw, false, p.error); return { ok: false, error: p.error }; }
    this.ingestMsg(p.msg, source);
    return { ok: true };
  }
  private logRaw(source: Source, msg: unknown, ok: boolean, error?: string): void {
    this.rawLog.push({ ts: this.clock.now(), source, msg, ok, error });
    if (this.rawLog.length > 600) this.rawLog.splice(0, 200);
  }
  private countError(raw: unknown, err: string): void {
    const dev = typeof raw === "object" && raw && "dev" in raw ? String((raw as { dev: unknown }).dev) : "unknown";
    const d = this.devices.get(dev);
    if (d) d.lastError = err;
  }

  private touchDevice(m: SensorMsg, source: Source, t: number): void {
    let d = this.devices.get(m.dev);
    if (!d) {
      const kind: DeviceStatus["kind"] = (m.type === "rfid" && m.location !== "spreader") || /^gate/i.test(m.dev) ? "gate-reader" : m.type === "uwb" && m.entity === "truck" ? "truck-tag" : "crane-node";
      d = { id: m.dev, kind, craneId: kind === "crane-node" ? this.craneIdOf(m) : undefined, mode: source === "sim" ? "simulated" : "hardware", lastSeenAt: t, msgRate: 0, health: "ok", window: [], count: 0 };
      this.devices.set(m.dev, d);
    }
    d.lastSeenAt = t; d.count++; d.mode = source === "sim" ? "simulated" : "hardware";
    if (m.type === "heartbeat" && m.fw) d.firmware = m.fw;
    this.msgTotal++;
  }

  private touchSensor(m: SensorMsg, now: number): void {
    if (m.type === "uwb" && m.entity === "truck") return;
    if (m.type === "rfid" && m.location === "spreader") return;
    const cid = m.type === "rfid" ? undefined : this.craneIdOf(m);
    const key = `${cid ?? m.dev}:${m.type}`;
    let st = this.sensorStats.get(key);
    if (!st) { st = { kind: m.type, dev: m.dev, craneId: cid, lastAt: 0, total: 0, recent: [], last: {} }; this.sensorStats.set(key, st); }
    st.dev = m.dev; st.lastAt = now; st.total++;
    st.recent.push(now); if (st.recent.length > 20) st.recent.shift();
    const { v: _v, dev: _d, ts: _t, seq: _s, crane: _c, type: _ty, ...rest } = m as unknown as Record<string, unknown>;
    st.last = rest;
  }

  /** Status of every sensor we expect: six crane nodes with their five sensors each, plus the gate readers. */
  sensorReport(): SensorReport {
    const now = this.clock.now();
    const out: SensorReading[] = [];
    const health = (kind: SensorKind, age: number): SensorHealth => {
      const e = SENSOR_EXPECT_MS[kind];
      return age <= Math.max(2500, e * 2.5) ? "ok" : age <= Math.max(8000, e * 6) ? "degraded" : "offline";
    };
    const rate = (st: SensorStat): number => {
      if (st.recent.length < 2 || now - st.lastAt > 5000) return 0;
      const span = st.recent[st.recent.length - 1] - st.recent[0];
      return span > 0 ? Math.round(((st.recent.length - 1) / (span / 1000)) * 10) / 10 : 0;
    };
    const reading = (key: string, kind: SensorKind, craneId: string | undefined, st: SensorStat | undefined): SensorReading => {
      if (!st) return { key, kind, dev: null, craneId, seen: false, lastAt: 0, ageMs: 0, ratePerS: 0, total: 0, health: "offline", note: "no data received yet" };
      const age = Math.max(0, now - st.lastAt);
      let h = health(kind, age), note: string | undefined;
      if (kind === "uwb" && h === "ok" && typeof st.last.quality === "number" && st.last.quality < 0.4) { h = "degraded"; note = "weak UWB signal"; }
      if (h === "offline") note = "stopped sending";
      return { key, kind, dev: st.dev, craneId, seen: true, lastAt: st.lastAt, ageMs: age, ratePerS: rate(st), total: st.total, health: h, note, last: st.last };
    };
    for (const b of BLOCKS) for (const kind of CRANE_SENSOR_KINDS) out.push(reading(`${b.craneId}:${kind}`, kind, b.craneId, this.sensorStats.get(`${b.craneId}:${kind}`)));
    const gates = [...this.devices.values()].filter((d) => d.kind === "gate-reader").map((d) => d.id);
    for (const dev of gates.length ? gates : ["gate-in-1", "gate-out-1"]) {
      const scans = this.sensorStats.get(`${dev}:rfid`), hb = this.sensorStats.get(`${dev}:heartbeat`);
      const r = reading(`${dev}:rfid`, "rfid", undefined, scans ?? hb);
      if (hb || scans) {
        const link = hb ? Math.max(0, now - hb.lastAt) : Math.max(0, now - (scans as SensorStat).lastAt);
        // a reader only speaks when a tag passes, so its health comes from its heartbeat; without heartbeats a scan in the last 15 min counts as alive
        const h = hb ? health("heartbeat", link) : link <= 15 * 60_000 ? "ok" : "degraded";
        out.push({ ...r, dev, seen: true, lastAt: scans?.lastAt ?? 0, ageMs: link, ratePerS: 0, total: scans?.total ?? 0, health: h, note: h === "ok" ? undefined : "reader heartbeat missing", last: scans?.last });
      } else out.push({ ...r, dev });
    }
    return { now, sensors: out };
  }

  // ---------------- mapping check and calibration ----------------
  /** Per-crane view of how encoders, UWB and the fused position agree (GET /api/mapping). */
  mappingReport(): MappingCrane[] {
    const t = this.clock.now();
    return [...this.cranes.values()].map((ch) => {
      const d = ch.est.diagnostics(t);
      const pose = ch.est.pose(t);
      const gap = d.uwb ? Math.hypot(d.uwb.x - pose.x, d.uwb.y - pose.y) : null;
      // Encoders against UWB with the learnt correction removed: this is the calibration error the filter hides.
      const biasMag = Math.hypot(d.bias.x, d.bias.y);
      const fresh = (a: number | null) => a !== null && a < 3000;
      const enough = fresh(d.ageMs.encoder) && fresh(d.ageMs.uwb);
      const snap = snapToSlot(pose.x, pose.y, Math.max(pose.z, 2.6), 20);
      return {
        craneId: ch.id,
        raw: d.raw,
        encoder: d.encoder,
        uwb: d.uwb,
        hoistZ: d.hoistZ,
        bias: d.bias,
        fused: pose,
        uwbGap: gap,
        slot: snap ? { addr: slotString(snap.addr), dx: snap.dx, dy: snap.dy } : null,
        ageMs: d.ageMs,
        uwbStats: { accepted: ch.est.stats.uwbAccepted, rejected: ch.est.stats.uwbRejected, resync: ch.est.stats.uwbResync },
        calibration: ch.est.cal,
        quality: !enough ? "unknown" : biasMag < 0.3 ? "good" : biasMag < 1 ? "check" : "bad",
      };
    });
  }

  calibrationOf(craneId: string): Calibration | undefined { return this.cranes.get(craneId)?.est.cal; }

  /** Suggest a calibration from one or two reference points without applying it. */
  solveCalibration(craneId: string, p1: RefPoint, p2?: RefPoint) {
    const cal = this.calibrationOf(craneId);
    if (!cal) throw new Error(`unknown crane ${craneId}`);
    return solveCalibration(cal, p1, p2);
  }

  /** Apply a calibration live. */
  setCalibration(craneId: string, cal: Calibration): void {
    const ch = this.cranes.get(craneId);
    if (!ch) throw new Error(`unknown crane ${craneId}`);
    ch.est.setCalibration(cal);
  }

  private craneIdOf(m: SensorMsg): string | undefined {
    if (m.crane) return m.crane;
    if (m.type === "uwb" && m.entity === "crane") return m.id;
    const d = this.devices.get(m.dev);
    return d?.craneId;
  }

  ingestMsg(m: SensorMsg, source: Source = "sim"): void {
    const now = this.clock.now();
    // Trust a device timestamp only if it is close to our clock (devices without NTP send garbage).
    const t = m.ts !== undefined && Math.abs(m.ts - now) < 5000 ? m.ts : now;
    this.touchDevice(m, source, t);
    this.touchSensor(m, now);
    // heartbeats and per-sample streams would drown the inspector, so the log keeps every message type but only 1 in 4 of the fast ones from the simulator
    if (source !== "sim" || m.type === "rfid" || m.type === "spreader" || this.msgTotal % 4 === 0) this.logRaw(source, m, true);
    switch (m.type) {
      case "rfid":
        if (m.location === "spreader") {
          const id = m.crane ?? this.devices.get(m.dev)?.craneId ?? m.reader;
          this.cranes.get(id)?.tracker.onRfid(m.tag, t, m.rssi);
        } else this.gateScan(m);
        return;
      case "heartbeat":
        return;
      case "uwb":
        if (m.entity === "truck") {
          const tr = this.trucks.get(m.id) ?? { id: m.id, pos: { x: m.x, y: m.y }, heading: 0, speed: 0, carrying: null, lastSeenAt: t };
          const dx = m.x - tr.pos.x, dy = m.y - tr.pos.y, dt = Math.max(0.05, (t - tr.lastSeenAt) / 1000);
          const sp = Math.hypot(dx, dy) / dt;
          if (sp > 0.5) tr.heading = Math.atan2(dy, dx);
          tr.speed = sp; tr.pos = { x: m.x, y: m.y }; tr.lastSeenAt = t;
          this.trucks.set(tr.id, tr);
          return;
        }
        break;
      default: break;
    }
    const cid = this.craneIdOf(m);
    const ch = cid ? this.cranes.get(cid) : undefined;
    if (!ch) { const d = this.devices.get(m.dev); if (d) d.lastError = `no crane for device (set "crane" on the message)`; return; }
    const dev = this.devices.get(m.dev); if (dev) dev.craneId = ch.id;
    switch (m.type) {
      case "encoder": ch.est.onEncoder(m, t); break;
      case "imu": ch.est.onImu(m, t); break;
      case "uwb": ch.est.onUwb(m, t); break;
      case "hoist": ch.est.onHoist(m, t); break;
      case "spreader": ch.est.lastMsgAt = t; ch.spreader = { locked: m.locked, landed: m.landed }; ch.tracker.onSpreader(m, t); break;
      default: break;
    }
  }

  // ---------------- identification & placement ----------------
  private isNear(id: string, pos: Vec3): boolean {
    const c = this.inv.containers.get(id);
    if (!c) return false;
    if (c.location.kind === "slot") {
      const p = slotCenter(c.location, c.sizeFt);
      return Math.abs(p.x - pos.x) < (c.sizeFt === 40 ? 7.5 : 4.5) && Math.abs(p.y - pos.y) < 2.4 && Math.abs(slotTopZ(c.location.tier) - pos.z) < 0.9;
    }
    if (c.location.kind === "truck") {
      const t = this.trucks.get(c.location.truckId);
      // truck position unknown (no UWB tag on the truck) -> cannot contradict the tag
      return !t || Math.hypot(t.pos.x - pos.x, t.pos.y - pos.y) < 6;
    }
    if (c.location.kind === "ground") return Math.hypot(c.location.x - pos.x, c.location.y - pos.y) < 4;
    return false;
  }

  /** Which container is directly under a spreader at `pos` (top face at spreader height)? */
  identifyAt(pos: Vec3): { containerId: string; dist: number } | null {
    let best: { containerId: string; dist: number } | null = null;
    // stacks
    const tier = Math.round((pos.z - BOX.H) / 2.6) + 1;
    if (tier >= 1 && tier <= TIERS) {
      for (const b of BLOCKS) {
        if (pos.x < b.x0 - 2 || pos.x > b.x0 + BAYS * 6.5 + 2 || pos.y < b.y0 - 2 || pos.y > b.y0 + ROWS * 2.9 + 2) continue;
        const iApprox = Math.round((pos.x - b.x0) / 6.5 - 0.5);
        const rApprox = Math.round((pos.y - b.y0) / 2.9 + 0.5) - 1;
        for (let di = -2; di <= 2; di++) {
          const i = iApprox + di;
          if (i < 0 || i >= BAYS || rApprox < 0 || rApprox >= ROWS) continue;
          const id = this.inv.grid.get(cellKey({ block: b.id, i, r: rApprox, t: tier - 1 }));
          if (!id) continue;
          const c = this.inv.containers.get(id)!;
          if (c.location.kind !== "slot") continue;
          const cc = slotCenter(c.location, c.sizeFt);
          const dxy = Math.hypot(Math.max(0, Math.abs(cc.x - pos.x) - (c.sizeFt === 40 ? 6.1 : 3.0)), Math.abs(cc.y - pos.y));
          const d = Math.hypot(cc.x - pos.x, cc.y - pos.y) * 0.25 + Math.abs(slotTopZ(c.location.tier) - pos.z);
          if (dxy < 1.3 && (!best || d < best.dist)) best = { containerId: id, dist: d };
        }
      }
    }
    // trucks
    for (const t of this.trucks.values()) {
      if (!t.carrying) continue;
      const d = Math.hypot(t.pos.x - pos.x, t.pos.y - pos.y);
      if (d < 5 && Math.abs(pos.z - truckTopZ()) < 0.8 && (!best || d * 0.25 + Math.abs(pos.z - truckTopZ()) < best.dist)) best = { containerId: t.carrying, dist: d * 0.25 + Math.abs(pos.z - truckTopZ()) };
    }
    return best;
  }

  private handlePick(ch: CraneChannel, o: PickObs): void {
    if (!o.containerId) return;
    const c = this.inv.containers.get(o.containerId);
    if (!c) return;
    const from = c.location;
    if (from.kind === "truck") { const t = this.trucks.get(from.truckId); if (t) t.carrying = null; }
    const job = this.openJobFor(c.id);
    if (job) {
      if (job.status === "queued") { job.status = "active"; job.startedAt = o.ts; this.emit("job", job); }
      if (job.craneId !== ch.id) this.alert("warn", "WRONG_CRANE", `${ch.id} picked ${c.id}, job ${job.id} was assigned to ${job.craneId}`, { containerId: c.id, craneId: ch.id });
      ch.state.jobId = job.id;
    } else if (from.kind === "slot") {
      this.alert("info", "UNPLANNED_MOVE", `${ch.id} picked ${c.id} from ${slotString(from)} without a job`, { containerId: c.id, craneId: ch.id });
    }
    this.record({
      type: "picked", containerId: c.id, from, to: { kind: "crane", craneId: ch.id }, craneId: ch.id, jobId: job?.id,
      pos: o.pos, confidence: o.confidence, note: [`identified by ${o.via}`, ...o.notes].join("; "),
    });
  }

  private handlePlace(ch: CraneChannel, o: PlaceObs): void {
    const c = this.inv.containers.get(o.containerId);
    if (!c) return;
    const job = this.openJobFor(c.id);
    const res = this.resolvePlacement(c, o, job);
    const from = c.location;
    for (const n of res.notes) this.alert(res.confidence < 0.4 ? "warn" : "info", "PLACEMENT_NOTE", `${c.id}: ${n}`, { containerId: c.id, craneId: ch.id });
    this.record({
      type: "placed", containerId: c.id, from, to: res.to, craneId: ch.id, jobId: job?.id, pos: o.pos, confidence: res.confidence,
      note: o.notes.concat(res.notes).join("; ") || undefined,
    });
    this.placementConf.push(res.confidence); if (this.placementConf.length > 60) this.placementConf.shift();
    if (res.to.kind === "truck") { const t = this.trucks.get(res.to.truckId); if (t) t.carrying = c.id; }
    ch.state.jobId = null;

    if (!job) { if (res.to.kind === "slot") this.alert("info", "UNPLANNED_MOVE", `${c.id} set down at ${slotString(res.to)} without a job`, { containerId: c.id, craneId: ch.id }); return; }
    const sameKind = job.to.kind === res.to.kind;
    if (!sameKind) { job.actual = res.to; this.finishJob(job, "failed", `expected ${job.to.kind}, sensors saw ${res.to.kind}`); this.alert("critical", "JOB_MISMATCH", `${c.id}: job ${job.id} wanted a ${job.to.kind}, the box was set down on a ${res.to.kind}`, { containerId: c.id }); return; }
    if (job.to.kind === "slot" && res.to.kind === "slot" && slotString(job.to) !== slotString(res.to)) {
      job.actual = res.to;
      this.alert("warn", "PLACEMENT_MISMATCH", `${c.id} was planned for ${slotString(job.to)} but the sensors saw it set down at ${slotString(res.to)}; inventory now says ${slotString(res.to)}`, { containerId: c.id, craneId: ch.id });
    }
    this.finishJob(job, "done");
  }

  /** Decide where a released box ended up, and how sure we are. */
  private resolvePlacement(c: Container, o: PlaceObs, job?: Job): { to: Location; confidence: number; notes: string[] } {
    const notes: string[] = [];
    const pos = o.pos;
    const quality = (o.landed ? 1 : 0.3) * (o.uwbQuality > 0.3 ? 1 : 0.75) * (o.spread < 0.1 ? 1 : 0.85);
    // on a truck?
    let bestT: TruckState | null = null, bd = Infinity;
    for (const t of this.trucks.values()) {
      const d = Math.hypot(t.pos.x - pos.x, t.pos.y - pos.y);
      if (d < 4.5 && Math.abs(pos.z - truckTopZ()) < 0.8 && d < bd) { bestT = t; bd = d; }
    }
    if (bestT) return { to: { kind: "truck", truckId: bestT.id }, confidence: round2(Math.max(0.05, (1 - bd / 4.5)) * quality), notes };

    const snap = snapToSlot(pos.x, pos.y, pos.z, c.sizeFt);
    if (!snap) {
      notes.push(`set down at (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}) which is not a valid slot`);
      return { to: { kind: "ground", x: pos.x, y: pos.y }, confidence: 0.1, notes };
    }
    const resvId = job?.id;
    const conf = (s: typeof snap) => round2(Math.max(0.05, (1 - Math.hypot(s.dx, s.dy) / 1.3) * (1 - Math.min(0.5, (Math.abs(s.dz) / 0.6) * 0.5))) * quality);
    const chk = this.inv.canPlace(c.sizeFt, snap.addr, c.id, resvId);
    if (chk.ok) return { to: { kind: "slot", ...snap.addr }, confidence: conf(snap), notes };

    // The measured slot is impossible (occupied/unsupported): take the nearest valid neighbour and say so.
    notes.push(`measured slot ${slotString(snap.addr)} is invalid (${chk.reason})`);
    let best: { addr: SlotAddr; d: number } | null = null;
    const base = snap.addr;
    for (let dt = -1; dt <= 1; dt++) for (let dr = -1; dr <= 1; dr++) for (let db = -2; db <= 2; db++) {
      const bay = base.bay + db * 2, row = base.row + dr, tier = base.tier + dt;
      const addr: SlotAddr = { ...base, bay, row, tier };
      if (!this.inv.canPlace(c.sizeFt, addr, c.id, resvId).ok) continue;
      const p = slotCenter(addr, c.sizeFt);
      const d = Math.hypot(p.x - pos.x, p.y - pos.y, (slotTopZ(tier) - pos.z) * 2);
      if (!best || d < best.d) best = { addr, d };
    }
    if (best) { notes.push(`using nearest valid slot ${slotString(best.addr)}`); return { to: { kind: "slot", ...best.addr }, confidence: round2(Math.min(0.4, conf(snap))), notes }; }
    return { to: { kind: "ground", x: pos.x, y: pos.y }, confidence: 0.1, notes };
  }

  // ---------------- periodic ----------------
  /** Call at ~10 Hz of yard time. */
  tick(): void {
    const t = this.clock.now();
    for (const ch of this.cranes.values()) {
      ch.est.sample(t);
      const p = ch.est.pose(t);
      const s = ch.state;
      s.pos = p; s.gantryX = p.x - ch.est.swingX; s.trolleyY = p.y - ch.est.swingY; s.hoistZ = p.z;
      s.velocity = { ...ch.est.vel };
      s.swingX = ch.est.swingX; s.swingY = ch.est.swingY;
      s.locked = ch.spreader.locked; s.landed = ch.spreader.landed;
      s.phase = ch.tracker.update(t); s.carrying = ch.tracker.carrying;
      s.health = ch.est.health(t); s.lastMsgAt = ch.est.lastMsgAt; s.uwbQuality = round2(ch.est.uwbQuality);
    }
    // device rates over ~1 s windows
    if (t - this.lastRateT >= 1000) {
      const dt = (t - this.lastRateT) / 1000;
      this.lastRateT = t;
      for (const d of this.devices.values()) {
        d.window.push(d.count / dt); if (d.window.length > 3) d.window.shift();
        d.count = 0;
        d.msgRate = Math.round((d.window.reduce((a, b) => a + b, 0) / d.window.length) * 10) / 10;
        const age = t - d.lastSeenAt;
        // gate readers only send a heartbeat every 5 s (plus a scan now and then), so they get a longer leash than the 1 s streams
        const [slow, dead] = d.kind === "gate-reader" ? [12_000, 30_000] : [2500, 8000];
        d.health = age > dead ? "offline" : age > slow ? "degraded" : "ok";
      }
    }
  }

  // ---------------- views ----------------
  craneStates(): CraneState[] { return [...this.cranes.values()].map((c) => c.state); }
  truckStates(): TruckState[] { return [...this.trucks.values()]; }
  deviceList(): DeviceStatus[] { return [...this.devices.values()].map(({ window: _w, count: _c, ...d }) => d); }
  jobList(limit = 200): Job[] { return [...this.jobs.values()].slice(-limit); }

  kpis(): Kpis {
    const now = this.clock.now();
    let inYard = 0, teu = 0;
    for (const c of this.inv.containers.values()) if (c.location.kind === "slot") { inYard++; teu += spanOf(c.sizeFt); }
    const count = (type: string, ms: number) => this.recentEvents.filter((e) => e.type === type && now - e.ts <= ms).length;
    const jobs = [...this.jobs.values()];
    return {
      containersInYard: inYard, teuInYard: teu, utilization: this.inv.occupiedCells() / this.inv.totalCells(),
      movesLastHour: count("placed", 3600_000), gateInToday: count("gate_in", 86400_000), gateOutToday: count("gate_out", 86400_000),
      activeJobs: jobs.filter((j) => j.status === "active").length, queuedJobs: jobs.filter((j) => j.status === "queued").length,
      avgPlacementConfidence: this.placementConf.length ? round2(this.placementConf.reduce((a, b) => a + b, 0) / this.placementConf.length) : 1,
      openAlerts: this.alerts.filter((a) => a.severity !== "info" && now - a.ts < 3600_000).length,
      blocks: BLOCKS.map((b) => { const s = this.inv.blockStats(b.id); const cap = BAYS * ROWS * TIERS; return { id: b.id, fill: s.cells / cap, teu: s.teu, capacityTeu: cap, category: b.category }; }),
    };
  }

  /** History of one container incl. alerts, oldest first. */
  historyOf(id: string): ContainerEvent[] { return this.inv.history.get(normalizeContainerId(id)) ?? []; }
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
export { CRANE, TRUCK_DECK_Z, addrFromCell, blockOfCrane };
export type { JobType };
