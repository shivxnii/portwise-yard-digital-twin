import fs from "node:fs";
import path from "node:path";
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import { BLOCKS, BAYS, ROWS, TIERS, normalizeContainerId, isValidContainerId, slotString, parseSlot, spanOf, type Container, type SlotAddr } from "@shared";
import { calibrationFile, type Runtime } from "../runtime";
import { makeContainer } from "../engine/factory";
import { locationText } from "../engine/inventory";
import { rng } from "../engine/clock";

const ok = (res: Response, body: unknown) => res.json(body);
const bad = (res: Response, code: number, error: string) => res.status(code).json({ error });

export function buildApi(rt: Runtime): Express {
  const app = express();
  const eng = rt.engine;
  app.use(express.json({ limit: "2mb" }));
  app.use((_, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Access-Control-Allow-Headers", "content-type"); next(); });
  app.options("*", (_, res) => { res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS"); res.sendStatus(204); });

  app.get("/api/health", (_, res) => ok(res, { ok: true, mode: rt.mode, yardTime: eng.clock.now(), containers: eng.inv.containers.size, events: eng.inv.lastEventId, messages: eng.msgTotal }));

  app.get("/api/yard", (_, res) => ok(res, { blocks: BLOCKS, bays: BAYS, rows: ROWS, tiers: TIERS, mode: rt.mode, yardTime: eng.clock.now(), sim: simStatus(rt) }));

  app.get("/api/containers", (req, res) => {
    const { status, block, category, q } = req.query as Record<string, string | undefined>;
    const limit = Math.min(5000, Number(req.query.limit ?? 500));
    let list: Container[] = q ? eng.inv.search(q, limit) : [...eng.inv.containers.values()];
    if (status) list = list.filter((c) => c.status === status);
    if (category) list = list.filter((c) => c.category === category);
    if (block) list = list.filter((c) => c.location.kind === "slot" && c.location.block === block.toUpperCase());
    ok(res, { total: list.length, containers: list.slice(0, limit) });
  });

  app.get("/api/containers/search", (req, res) => ok(res, { results: eng.inv.search(String(req.query.q ?? ""), 25) }));

  app.get("/api/containers/:id", (req, res) => {
    const c = eng.inv.byTagOrId(req.params.id);
    if (!c) return bad(res, 404, "container not found");
    const jobs = [...eng.jobs.values()].filter((j) => j.containerId === c.id);
    ok(res, { container: c, jobs, blockers: eng.inv.blockersOf(c).map((b) => b.id) });
  });

  app.get("/api/containers/:id/history", (req, res) => {
    const c = eng.inv.byTagOrId(req.params.id);
    if (!c) return bad(res, 404, "container not found");
    ok(res, { containerId: c.id, events: [...eng.historyOf(c.id)].sort((a, b) => a.ts - b.ts || a.id - b.id) });
  });

  /** Register a container that is expected at the gate (pre-advice). */
  app.post("/api/containers", (req, res) => {
    const body = z.object({ id: z.string().optional(), tag: z.string().optional(), sizeFt: z.union([z.literal(20), z.literal(40)]).default(20), category: z.enum(["import", "export", "empty", "reefer"]).default("import"), line: z.string().default("MSK"), weightKg: z.number().optional(), cargo: z.string().optional(), plannedOutAt: z.number().optional() }).safeParse(req.body);
    if (!body.success) return bad(res, 400, body.error.message);
    const b = body.data;
    const proto = makeContainer(rng(Date.now() & 0xffff), { now: eng.clock.now(), sizeFt: b.sizeFt, category: b.category, line: b.line });
    const id = b.id ? normalizeContainerId(b.id) : proto.id;
    if (b.id && !isValidContainerId(id)) return bad(res, 400, "container number fails the ISO 6346 check digit");
    if (eng.inv.containers.has(id)) return bad(res, 409, "container already registered");
    const c: Container = { ...proto, id, tag: (b.tag ?? proto.tag).toUpperCase(), weightKg: b.weightKg ?? proto.weightKg, cargo: b.cargo ?? proto.cargo, plannedOutAt: b.plannedOutAt ?? proto.plannedOutAt };
    ok(res, { container: eng.preAdvise(c) });
  });

  app.post("/api/containers/:id/correct", (req, res) => {
    const c = eng.inv.byTagOrId(req.params.id);
    if (!c) return bad(res, 404, "container not found");
    const slot = parseSlot(String(req.body?.slot ?? ""));
    if (!slot) return bad(res, 400, "slot must look like A-05-03-2");
    const chk = eng.inv.canPlace(c.sizeFt, slot, c.id);
    if (!chk.ok) return bad(res, 409, chk.reason ?? "slot not available");
    const ev = eng.record({ type: "corrected", containerId: c.id, from: c.location, to: { kind: "slot", ...slot }, note: String(req.body?.note ?? "manual correction") });
    ok(res, { event: ev, container: eng.inv.containers.get(c.id) });
  });

  /** Bay plan of one block: every occupied cell with its container, for the row/tier cross-section views. */
  app.get("/api/blocks/:id", (req, res) => {
    const b = BLOCKS.find((x) => x.id === req.params.id.toUpperCase());
    if (!b) return bad(res, 404, "block not found");
    const cells: Array<{ i: number; r: number; t: number; id: string }> = [];
    for (const [k, id] of eng.inv.grid) { const [bl, i, r, t] = k.split(":"); if (bl === b.id) cells.push({ i: +i, r: +r, t: +t, id }); }
    ok(res, { block: b, stats: eng.inv.blockStats(b.id), cells });
  });

  app.get("/api/cranes", (_, res) => ok(res, { cranes: eng.craneStates() }));
  app.get("/api/trucks", (_, res) => ok(res, { trucks: eng.truckStates() }));
  app.get("/api/devices", (_, res) => ok(res, { devices: eng.deviceList() }));
  app.get("/api/alerts", (_, res) => ok(res, { alerts: eng.alerts.slice(-100).reverse() }));
  app.get("/api/events", (req, res) => ok(res, { events: eng.recent(Math.min(500, Number(req.query.limit ?? 100))) }));
  app.get("/api/stats", (_, res) => ok(res, eng.kpis()));

  app.get("/api/jobs", (req, res) => {
    const st = req.query.status as string | undefined;
    ok(res, { jobs: eng.jobList(300).filter((j) => !st || j.status === st).reverse() });
  });
  app.post("/api/jobs", (req, res) => {
    const body = z.object({ type: z.enum(["relocate", "gate_out"]), containerId: z.string(), to: z.string().optional() }).safeParse(req.body);
    if (!body.success) return bad(res, 400, body.error.message);
    const { type, containerId, to } = body.data;
    let slot: SlotAddr | undefined;
    if (to) { const s = parseSlot(to); if (!s) return bad(res, 400, "`to` must look like C-07-02-1"); slot = s; }
    const r = type === "relocate" ? eng.requestRelocate(containerId, slot) : eng.requestRetrieve(containerId);
    if (!r.ok) return bad(res, 409, r.error);
    ok(res, { jobs: r.jobs });
  });
  app.post("/api/jobs/:id/cancel", (req, res) => (eng.cancelJob(req.params.id) ? ok(res, { ok: true }) : bad(res, 409, "job cannot be cancelled (unknown, active or finished)")));

  /** Sensor ingest over HTTP: one message or an array. */
  app.post("/api/ingest", (req, res) => {
    const msgs: unknown[] = Array.isArray(req.body) ? req.body : [req.body];
    let accepted = 0; const errors: Array<{ index: number; error: string }> = [];
    msgs.forEach((m, index) => { const r = eng.ingest(m, "http"); if (r.ok) accepted++; else errors.push({ index, error: r.error ?? "invalid" }); });
    res.status(errors.length && !accepted ? 400 : 200).json({ accepted, rejected: errors.length, errors: errors.slice(0, 10) });
  });

  /** Convenience for gate software: `{ "tag": "E280...", "location": "gate-in" }`. */
  app.post("/api/gate/scan", (req: Request, res: Response) => {
    const b = z.object({ tag: z.string(), location: z.enum(["gate-in", "gate-out"]).default("gate-in"), reader: z.string().default("GATE-API"), truckId: z.string().optional() }).safeParse(req.body);
    if (!b.success) return bad(res, 400, b.error.message);
    const r = eng.gateScan({ v: 1, dev: b.data.reader, type: "rfid", reader: b.data.reader, location: b.data.location, tag: b.data.tag, truckId: b.data.truckId });
    const c = r.containerId ? eng.inv.containers.get(r.containerId) : undefined;
    res.status(r.ok ? 200 : 409).json({ ...r, slot: r.slot ? slotString(r.slot) : undefined, container: c });
  });

  // ---- CSV exports (open in Excel / Google Sheets) ----
  const csvCell = (v: unknown): string => { const t = v === undefined || v === null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const csv = (rows: unknown[][]): string => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  const sendCsv = (res: Response, name: string, body: string) => { res.setHeader("content-type", "text/csv; charset=utf-8"); res.setHeader("content-disposition", `attachment; filename="${name}"`); res.send("\ufeff" + body); };
  const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : "");

  app.get("/api/export/containers.csv", (_req, res) => {
    const rows: unknown[][] = [["container_id", "rfid_tag", "size_ft", "type", "category", "line", "weight_kg", "cargo", "status", "location", "entered_yard", "planned_departure", "updated"]];
    for (const c of eng.inv.containers.values()) rows.push([c.id, c.tag, c.sizeFt, c.type, c.category, c.line, c.weightKg, c.cargo, c.status, locationText(c.location), iso(c.arrivedAt), iso(c.plannedOutAt), iso(c.updatedAt)]);
    sendCsv(res, "containers.csv", csv(rows));
  });

  app.get("/api/export/events.csv", (_req, res) => {
    const rows: unknown[][] = [["time", "container_id", "event", "from", "to", "crane", "truck", "confidence", "x_m", "y_m", "z_m", "note"]];
    const all = [...eng.inv.containers.values()].flatMap((c) => eng.historyOf(c.id));
    all.sort((a, b) => a.ts - b.ts || a.id - b.id);
    for (const e of all) rows.push([iso(e.ts), e.containerId, e.type, e.from ? locationText(e.from) : "", e.to ? locationText(e.to) : "", e.craneId ?? "", e.truckId ?? "", e.confidence ?? "", e.pos?.x.toFixed(2) ?? "", e.pos?.y.toFixed(2) ?? "", e.pos?.z.toFixed(2) ?? "", e.note ?? ""]);
    sendCsv(res, "movement-history.csv", csv(rows));
  });

  app.get("/api/ingest/log", (req, res) => {
    const type = req.query.type as string | undefined, dev = req.query.dev as string | undefined;
    const rows = eng.rawLog.filter((r) => (!type || (r.msg as { type?: string })?.type === type) && (!dev || (r.msg as { dev?: string })?.dev === dev)).slice(-100).reverse();
    ok(res, { messages: rows });
  });

  app.get("/api/sensors", (_, res) => ok(res, { ...eng.sensorReport(), mode: rt.mode }));

  // ---- mapping check and calibration ----
  const num = z.number().finite();
  const refPoint = z.object({ counts: z.object({ gantry: num, trolley: num, hoist: num }), truth: z.object({ x: num, y: num, z: num }) });
  const calSchema = z.object({
    gantry: z.object({ mPerTick: num.refine((v) => v !== 0 && Math.abs(v) < 1), zeroX: num }),
    trolley: z.object({ mPerTick: num.refine((v) => v !== 0 && Math.abs(v) < 1), zeroY: num }),
    hoist: z.object({ mPerTick: num.refine((v) => v !== 0 && Math.abs(v) < 1), ropeZero: num }),
    trolleyZ: num.refine((v) => v > 3 && v < 60),
  });
  app.get("/api/mapping", (_, res) => ok(res, { mode: rt.mode, cranes: eng.mappingReport() }));
  app.post("/api/mapping/:craneId/solve", (req: Request, res: Response) => {
    const b = z.object({ p1: refPoint, p2: refPoint.optional() }).safeParse(req.body);
    if (!b.success) return bad(res, 400, b.error.message);
    try { ok(res, eng.solveCalibration(String(req.params.craneId), b.data.p1, b.data.p2)); } catch (e) { bad(res, 404, (e as Error).message); }
  });
  app.post("/api/mapping/:craneId/calibration", (req: Request, res: Response) => {
    // The API allows any origin (devices and tools call it), so this one change that survives a restart also needs a header that a web page
    // on another site cannot send without a failed CORS preflight.
    if (req.get("x-yard-ui") !== "1") return bad(res, 403, "calibration changes must come from the yard UI or a tool that sends the header x-yard-ui: 1");
    const b = z.object({ calibration: calSchema, save: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return bad(res, 400, b.error.message);
    const id = String(req.params.craneId);
    try { eng.setCalibration(id, b.data.calibration); } catch (e) { return bad(res, 404, (e as Error).message); }
    let saved: string | null = null;
    if (b.data.save) {
      const file = calibrationFile();
      try {
        let all: Record<string, unknown> = {};
        if (fs.existsSync(file)) all = JSON.parse(fs.readFileSync(file, "utf8"));
        all[id] = b.data.calibration;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(all, null, 2) + "\n");
        saved = file;
      } catch (e) { return bad(res, 500, `applied, but could not save ${file}: ${(e as Error).message}`); }
    }
    ok(res, { applied: true, saved });
  });

  app.get("/api/sim", (_, res) => ok(res, simStatus(rt)));
  app.post("/api/sim", (req, res) => {
    const b = z.object({
      running: z.boolean().optional(), speed: z.number().optional(), trafficInS: z.number().min(0).optional(), trafficOutS: z.number().min(0).optional(), misplaceNext: z.number().int().min(0).max(5).optional(),
      faults: z.object({ uwbOutlierProb: z.number(), uwbDropProb: z.number(), uwbSigma: z.number(), rfidMissProb: z.number(), rfidCrossReadProb: z.number(), encoderSlip: z.number(), uwbOffline: z.boolean(), encoderOffline: z.boolean() }).partial().optional(),
    }).safeParse(req.body);
    if (!b.success) return bad(res, 400, b.error.message);
    rt.sim.setControls(b.data);
    ok(res, simStatus(rt));
  });
  app.post("/api/sim/arrival", (req, res) => {
    const id = rt.sim.spawnArrival({ category: req.body?.category, sizeFt: req.body?.sizeFt });
    ok(res, { containerId: id });
  });

  void spanOf;
  return app;
}

export function simStatus(rt: Runtime) {
  const c = rt.sim.controls;
  return { mode: rt.mode, running: c.running, speed: c.speed, trafficInS: c.trafficInS, trafficOutS: c.trafficOutS, misplaceNext: c.misplaceNext, faults: c.faults, stats: rt.sim.stats };
}
