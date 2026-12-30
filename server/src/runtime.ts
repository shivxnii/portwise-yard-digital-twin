import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { Clock } from "./engine/clock";
import { EventStore } from "./engine/eventStore";
import { YardEngine } from "./engine/yard";
import { seedYard } from "./engine/seed";
import { Simulator } from "./engine/sim/simulator";
import { defaultCalibration, type Calibration } from "./engine/fusion/estimator";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface RuntimeOpts {
  /** "sim": virtual hardware drives the yard. "live": only real devices (the simulator exists but is paused). */
  mode?: "sim" | "live";
  dataFile?: string | null;
  seedCount?: number;
  speed?: number;
  tickMs?: number;
}

export interface Runtime { engine: YardEngine; sim: Simulator; mode: "sim" | "live"; start(): void; stop(): void }

export function createRuntime(o: RuntimeOpts = {}): Runtime {
  const mode = o.mode ?? ((process.env.YARD_MODE as "sim" | "live") || (process.argv.includes("--demo") ? "sim" : "live"));
  const dataFile = o.dataFile === undefined ? path.resolve(process.env.YARD_DATA ?? path.resolve(here, mode === "sim" ? "../data/demo.jsonl" : "../data/live.jsonl")) : o.dataFile;
  const clock = new Clock();
  const existing = dataFile && fs.existsSync(dataFile) ? EventStore.load(dataFile) : [];
  // A first start writes the generated history under a temporary name and renames it when complete, so stopping the
  // process half way through seeding never leaves a partial yard behind.
  const seedingFile = dataFile && !existing.length ? `${dataFile}.seeding` : null;
  if (seedingFile) fs.rmSync(seedingFile, { force: true });
  const store = new EventStore(seedingFile ?? dataFile);
  const engine = new YardEngine({ clock, store, calibrations: loadCalibrations() });
  if (existing.length) {
    engine.load(existing);
    // continue from the end of recorded history so timestamps stay monotonic
    const last = existing.reduce((m, e) => Math.max(m, e.ts), 0);
    clock.set(Math.max(Date.now(), last));
  } else {
    // a live yard starts empty (fake containers would be wrong next to real sensors); the simulator starts with a generated yard
    seedYard(engine, o.seedCount ?? Number(process.env.YARD_SEED ?? (mode === "live" ? 0 : 1000)));
    if (dataFile) store.moveTo(dataFile);
  }
  const sim = new Simulator(engine, 7, { speed: o.speed ?? Number(process.env.SIM_SPEED ?? 4), running: mode === "sim" });
  let timer: NodeJS.Timeout | null = null;
  let last = Date.now();
  return {
    engine, sim, mode,
    start() {
      const tickMs = o.tickMs ?? 50;
      last = Date.now();
      timer = setInterval(() => {
        const nowW = Date.now(), dt = nowW - last; last = nowW;
        if (sim.controls.running) sim.advance(dt);
        else { clock.set(Math.max(clock.now(), clock.now() + dt)); engine.tick(); }
      }, tickMs);
    },
    stop() { if (timer) clearInterval(timer); timer = null; store.close(); },
  };
}

/**
 * Per-crane sensor calibration from server/config/cranes.json (or $YARD_CONFIG). Missing file or missing crane = defaults.
 * Shape: { "RTG-A": { "gantry": {"mPerTick":0.01,"zeroX":74}, "trolley": {...}, "hoist": {"mPerTick":0.005,"ropeZero":3.5}, "trolleyZ": 17.5 } }
 */
/** Where crane calibrations are read from and saved to. */
export function calibrationFile(): string { return path.resolve(process.env.YARD_CONFIG ?? path.resolve(here, "../config/cranes.json")); }

function loadCalibrations(): Record<string, Calibration> | undefined {
  const file = calibrationFile();
  if (!fs.existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Partial<Calibration>>;
    const out: Record<string, Calibration> = {};
    for (const [id, c] of Object.entries(raw)) {
      if (id.startsWith("_")) continue;
      out[id] = { ...defaultCalibration(id), ...c, gantry: { ...defaultCalibration(id).gantry, ...c.gantry }, trolley: { ...defaultCalibration(id).trolley, ...c.trolley }, hoist: { ...defaultCalibration(id).hoist, ...c.hoist } };
    }
    console.log(`[yard] calibration loaded for ${Object.keys(out).join(", ")} from ${file}`);
    return out;
  } catch (e) {
    console.warn(`[yard] could not read ${file}: ${(e as Error).message}; using default calibration`);
    return undefined;
  }
}
