import type { Container, ContainerEvent, Job, MappingCrane, SensorReport, SlotAddr } from "@shared";

async function j<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `${r.status} ${r.statusText}`);
  return body as T;
}
const post = <T,>(path: string, body?: unknown) => j<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export const api = {
  history: (id: string) => j<{ events: ContainerEvent[] }>(`/api/containers/${id}/history`).then((r) => r.events),
  detail: (id: string) => j<{ container: Container; jobs: Job[]; blockers: string[] }>(`/api/containers/${id}`),
  search: (q: string) => j<{ results: Container[] }>(`/api/containers/search?q=${encodeURIComponent(q)}`).then((r) => r.results),
  relocate: (containerId: string, to?: string) => post<{ jobs: Job[] }>("/api/jobs", { type: "relocate", containerId, to }),
  retrieve: (containerId: string) => post<{ jobs: Job[] }>("/api/jobs", { type: "gate_out", containerId }),
  cancelJob: (id: string) => post<{ ok: boolean }>(`/api/jobs/${id}/cancel`),
  correct: (id: string, slot: string, note?: string) => post(`/api/containers/${id}/correct`, { slot, note }),
  sim: (patch: Record<string, unknown>) => post("/api/sim", patch),
  arrival: (body: { category?: string; sizeFt?: number } = {}) => post<{ containerId: string }>("/api/sim/arrival", body),
  rawLog: () => j<{ messages: Array<{ ts: number; source: string; msg: Record<string, unknown>; ok: boolean; error?: string }> }>("/api/ingest/log").then((r) => r.messages),
  sensors: () => j<SensorReport & { mode: "sim" | "live" }>("/api/sensors"),
  mapping: () => j<{ mode: "sim" | "live"; cranes: MappingCrane[] }>("/api/mapping"),
  solveCal: (craneId: string, p1: RefPointBody, p2?: RefPointBody) => post<SolveBody>(`/api/mapping/${craneId}/solve`, { p1, p2 }),
  applyCal: (craneId: string, calibration: MappingCrane["calibration"], save: boolean) =>
    j<{ applied: boolean; saved: string | null }>(`/api/mapping/${craneId}/calibration`, { method: "POST", headers: { "x-yard-ui": "1" }, body: JSON.stringify({ calibration, save }) }),
  block: (id: string) => j<{ cells: Array<{ i: number; r: number; t: number; id: string }> }>(`/api/blocks/${id}`),
};
export interface RefPointBody { counts: { gantry: number; trolley: number; hoist: number }; truth: { x: number; y: number; z: number } }
export interface SolveBody { calibration: MappingCrane["calibration"]; warnings: string[]; solved: Record<"gantry" | "trolley" | "hoist", "scale+zero" | "zero" | "kept"> }
export type { SlotAddr };
