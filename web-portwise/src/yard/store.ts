import { useSyncExternalStore } from "react";
import type { Alert, Container, ContainerEvent, CraneState, DeviceStatus, Job, Kpis, TruckState } from "@shared";

export interface SimStatus {
  mode: "sim" | "live"; running: boolean; speed: number; trafficInS: number; trafficOutS: number; misplaceNext: number;
  faults: { uwbOutlierProb: number; uwbDropProb: number; uwbSigma: number; rfidMissProb: number; rfidCrossReadProb: number; encoderSlip: number; uwbOffline: boolean; encoderOffline: boolean };
  stats: { arrivals: number; departures: number; moves: number };
}

export interface YardState {
  connected: boolean;
  everConnected: boolean;
  mode: "sim" | "live";
  containers: Map<string, Container>;
  version: number; // bumps on every container change
  jobs: Job[];
  alerts: Alert[];
  events: ContainerEvent[];
  kpi: Kpis | null;
  devices: DeviceStatus[];
  sim: SimStatus | null;
}

const empty = (): YardState => ({ connected: false, everConnected: false, mode: "live", containers: new Map(), version: 0, jobs: [], alerts: [], events: [], kpi: null, devices: [], sim: null });

let state: YardState = empty();
const listeners = new Set<() => void>();
const containerListeners = new Set<(ids: string[]) => void>();
const emit = (next: YardState) => { state = next; listeners.forEach((l) => l()); };

/** Latest crane/truck poses: mutated in place at 10 Hz, read every frame by the 3D scene (no React renders). */
export const live = {
  cranes: new Map<string, CraneState>(),
  trucks: new Map<string, { id: string; pos: { x: number; y: number }; heading: number; speed: number; carrying: string | null }>(),
  now: 0,
  receivedAt: 0,
  speed: 1,
  seq: 0,
};

export const yardStore = {
  get: () => state,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  /** Called with the ids of containers that changed (for imperative 3D updates). */
  onContainers: (fn: (ids: string[]) => void) => { containerListeners.add(fn); return () => { containerListeners.delete(fn); }; },
};

export function useYard<T>(selector: (s: YardState) => T): T {
  return useSyncExternalStore(yardStore.subscribe, () => selector(state), () => selector(state));
}

/** Yard time now (ms): server clock extrapolated by the simulation speed, so the UI clock ticks smoothly. */
export function yardNow(): number {
  if (!live.receivedAt) return Date.now();
  return live.now + (performance.now() - live.receivedAt) * live.speed;
}

// ---------------- websocket ----------------
let ws: WebSocket | null = null;
let retry = 0;
let started = false;

function setLivePose(m: { now: number; cranes: CraneState[]; trucks: Array<{ id: string; pos: { x: number; y: number }; heading: number; speed: number; carrying: string | null }> }) {
  live.now = m.now; live.receivedAt = performance.now(); live.seq++;
  for (const c of m.cranes) live.cranes.set(c.id, c);
  const ids = new Set(m.trucks.map((t) => t.id));
  for (const id of live.trucks.keys()) if (!ids.has(id)) live.trucks.delete(id);
  for (const t of m.trucks) live.trucks.set(t.id, t);
}

// Server frames are a closed set tagged by `t`; each branch below reads the fields documented in server/src/api/ws.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function handle(msg: any) {
  switch (msg.t) {
    case "snapshot": {
      const containers = new Map<string, Container>();
      for (const c of msg.containers as Container[]) containers.set(c.id, c);
      setLivePose({ now: msg.now, cranes: msg.cranes, trucks: msg.trucks });
      emit({ ...state, connected: true, everConnected: true, mode: msg.mode, containers, version: state.version + 1, jobs: msg.jobs, alerts: msg.alerts, events: msg.events, kpi: msg.kpi, devices: msg.devices, sim: msg.sim });
      live.speed = msg.sim?.running ? msg.sim.speed : 1;
      containerListeners.forEach((l) => l([...containers.keys()]));
      break;
    }
    case "containers": {
      const items = msg.items as Container[];
      for (const c of items) state.containers.set(c.id, c);
      emit({ ...state, version: state.version + 1 });
      const ids = items.map((c) => c.id);
      containerListeners.forEach((l) => l(ids));
      break;
    }
    case "events":
      emit({ ...state, events: [...(msg.items as ContainerEvent[]).reverse().filter((e) => e.type !== "registered"), ...state.events].slice(0, 120) });
      break;
    case "job": {
      const j = msg.job as Job;
      const i = state.jobs.findIndex((x) => x.id === j.id);
      const jobs = i >= 0 ? state.jobs.map((x, k) => (k === i ? j : x)) : [...state.jobs, j].slice(-150);
      emit({ ...state, jobs });
      break;
    }
    case "alert":
      emit({ ...state, alerts: [...state.alerts, msg.alert].slice(-80) });
      break;
    case "poses":
      setLivePose(msg);
      break;
    case "status":
      live.now = msg.now; live.receivedAt = performance.now(); live.speed = msg.sim?.running ? msg.sim.speed : 1;
      emit({ ...state, kpi: msg.kpi, devices: msg.devices, sim: msg.sim });
      break;
    default: break;
  }
}

export function startYardClient(): void {
  if (started) return;
  started = true;
  const connect = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => { retry = 0; };
    ws.onmessage = (e) => { try { handle(JSON.parse(e.data)); } catch (err) { console.warn("[yard] bad message", err); } };
    ws.onclose = () => {
      emit({ ...state, connected: false });
      setTimeout(connect, Math.min(5000, 500 * 2 ** retry++));
    };
    ws.onerror = () => ws?.close();
  };
  connect();
}

// ---------------- selectors ----------------
export const useContainer = (id: string | undefined) => useYard((s) => (id ? s.containers.get(id) : undefined));
