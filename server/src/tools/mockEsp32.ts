/**
 * Mock ESP32 crane node.
 *
 * A separate process that behaves like the real hardware on one RTG: it integrates a physical crane model and streams the raw
 * sensor messages (encoders, spreader IMU, UWB, hoist, twist-lock switches, spreader RFID) over WebSocket to the server's
 * /ingest endpoint. The server knows nothing about this process except those messages, so everything it concludes
 * (pick detected, container identified, slot resolved, 3D updated) comes from sensor data alone.
 *
 * Use it against a server started in live mode (no built-in simulator):
 *
 *   YARD_MODE=live YARD_DATA=/tmp/live.jsonl YARD_SEED=400 PORT=8788 npx tsx src/index.ts
 *   npx tsx src/tools/mockEsp32.ts --api http://localhost:8788 --crane RTG-A
 *
 * It asks the server for a job (relocate one container), drives the crane to do it in real time, then checks the inventory.
 */
import WebSocket from "ws";
import { BLOCK_BY_ID, TIERS, blockOfCrane, parseSlot, slotString, type Container, type SensorMsg, type Vec3, slotCenter, slotTopZ } from "@shared";
import { rng } from "../engine/clock";
import { buildSteps, CraneOperator } from "../engine/sim/operator";
import { VirtualCrane, defaultFaults } from "../engine/sim/virtualCrane";

const arg = (name: string, d: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const API = arg("api", "http://localhost:8787");
const CRANE = arg("crane", "RTG-A");
const MOVES = Number(arg("moves", "1"));
const WS_URL = arg("ws", API.replace(/^http/, "ws") + "/ingest");
const STEP_MS = 50;

async function j<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(API + path, { ...init, headers: { "content-type": "application/json" } });
  const body = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(body as { error?: string }).error ?? ""}`);
  return body;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A 20 ft container with nothing on top, and an empty column to move it to (both in this crane's block). */
async function pickWork(): Promise<{ c: Container; to: string }> {
  const block = blockOfCrane(CRANE).id;
  const { containers } = await j<{ containers: Container[] }>("/api/containers?status=in_yard&limit=3000");
  const { cells } = await j<{ cells: Array<{ i: number; r: number; t: number; id: string }> }>(`/api/blocks/${block}`);
  const col = new Map<string, number>();
  for (const x of cells) col.set(`${x.i}:${x.r}`, Math.max(col.get(`${x.i}:${x.r}`) ?? 0, x.t + 1));
  const inBlock = containers.filter((c) => c.sizeFt === 20 && c.location.kind === "slot" && c.location.block === block);
  const top = inBlock.filter((c) => {
    const l = c.location as Extract<Container["location"], { kind: "slot" }>;
    return col.get(`${(l.bay - 1) / 2}:${l.row - 1}`) === l.tier;
  });
  if (!top.length) throw new Error("no movable container in block " + block);
  const c = top[Math.floor(Math.random() * top.length)];
  const src = c.location as Extract<Container["location"], { kind: "slot" }>;
  const bays = 16, rows = BLOCK_BY_ID[block] ? 6 : 6;
  const free: string[] = [];
  for (let i = 0; i < bays; i++) for (let r = 0; r < rows; r++) if (!col.get(`${i}:${r}`)) free.push(slotString({ block, bay: 2 * i + 1, row: r + 1, tier: 1 }));
  void TIERS; void src;
  if (!free.length) throw new Error("no empty column to move to");
  return { c, to: free[Math.floor(Math.random() * free.length)] };
}

async function main(): Promise<void> {
  const health = await j<{ mode: string }>("/api/health");
  console.log(`[mock-esp32] server mode=${health.mode}. crane=${CRANE} ws=${WS_URL}`);
  if (health.mode === "sim") console.warn("[mock-esp32] WARNING: server runs its own simulator; start it with YARD_MODE=live so only this device moves the crane.");

  const ws = new WebSocket(WS_URL);
  await new Promise<void>((res, rej) => { ws.once("open", () => res()); ws.once("error", rej); });
  const rnd = rng(1234);
  const vc = new VirtualCrane(CRANE, rnd, defaultFaults());
  let out: SensorMsg[] = [];
  const flush = () => { if (out.length && ws.readyState === ws.OPEN) ws.send(JSON.stringify(out)); out = []; };
  let vt = 0; // seconds since start; timestamps are left to the server (arrival time), as a cheap real board without NTP would
  const stepOnce = () => {
    vc.step(STEP_MS / 1000);
    vt += STEP_MS / 1000;
    vc.emit(Date.now(), (m) => { const { ts: _ts, ...rest } = m as SensorMsg & { ts?: number }; out.push(rest as SensorMsg); });
    flush();
  };

  // announce and let the fusion filter lock onto the UWB for a few seconds
  out.push({ v: 1, dev: vc.dev, crane: CRANE, type: "heartbeat", fw: "mock-esp32-0.1" } as SensorMsg); flush();
  for (let k = 0; k < 100; k++) { stepOnce(); await sleep(STEP_MS); }

  for (let n = 1; n <= MOVES; n++) {
    const { c, to } = await pickWork();
    const from = c.location as Extract<Container["location"], { kind: "slot" }>;
    const dest = parseSlot(to)!;
    console.log(`[mock-esp32] move ${n}/${MOVES}: ${c.id} ${slotString(from)} -> ${to}`);
    await j("/api/jobs", { method: "POST", body: JSON.stringify({ type: "relocate", containerId: c.id, to }) }).catch((e) => console.log("  (job not created:", (e as Error).message + ")"));

    const pc = slotCenter(from, 20), dc = slotCenter(dest, 20);
    const pick: Vec3 = { x: pc.x + 0.01, y: pc.y - 0.01, z: slotTopZ(from.tier) };
    const drop: Vec3 = { x: dc.x - 0.02, y: dc.y + 0.015, z: slotTopZ(dest.tier) };
    vc.active = true;
    const plan = buildSteps({
      vc, pick, drop, weightKg: c.weightKg,
      onRfid: () => { out.push({ v: 1, dev: vc.dev, crane: CRANE, type: "rfid", reader: `rfid-${CRANE.toLowerCase()}`, location: "spreader", tag: c.tag, rssi: -52 } as SensorMsg); flush(); },
      onLock: () => {}, onUnlock: () => {},
    });
    const op = new CraneOperator(`mock-${n}`, plan);
    let lastLog = "";
    const t0 = Date.now();
    while (!op.finished) {
      op.update(STEP_MS / 1000);
      stepOnce();
      if (op.step !== lastLog) { lastLog = op.step; console.log(`  ${((Date.now() - t0) / 1000).toFixed(0).padStart(3)} s  ${op.step}`); }
      await sleep(STEP_MS);
    }
    vc.active = false;
    for (let k = 0; k < 60; k++) { stepOnce(); await sleep(STEP_MS); }

    const after = await j<{ container: Container }>(`/api/containers/${c.id}`);
    const l = after.container.location;
    const ok = l.kind === "slot" && slotString(l) === to;
    console.log(`[mock-esp32] server now reports ${c.id} at ${l.kind === "slot" ? slotString(l) : l.kind} -> ${ok ? "MATCHES the physical drop" : "DIFFERENT from the intended slot (see alerts)"}`);
    if (!ok) process.exitCode = 1;
  }
  ws.close();
}

main().catch((e) => { console.error("[mock-esp32] failed:", e); process.exit(1); });
