import { useSyncExternalStore } from "react";
import type { MappingCrane } from "@shared";
import { api } from "./api";

export interface MappingState { cranes: MappingCrane[]; selected: string; markers: boolean; active: boolean; error: boolean }
let state: MappingState = { cranes: [], selected: "RTG-A", markers: true, active: false, error: false };
const listeners = new Set<() => void>();
const set = (p: Partial<MappingState>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };

let timer: ReturnType<typeof setInterval> | null = null;
let users = 0;

/** Live mapping data from the server. Polls only while the Connect page is open. */
export const mapping = {
  get: () => state,
  select: (id: string) => set({ selected: id }),
  setMarkers: (on: boolean) => set({ markers: on }),
  /** Start polling; returns the function that stops it. */
  start(everyMs = 400): () => void {
    users++;
    set({ active: true });
    const tick = () => { api.mapping().then((r) => set({ cranes: r.cranes, error: false })).catch(() => set({ error: true })); };
    if (!timer) { tick(); timer = setInterval(tick, everyMs); }
    return () => { users--; if (users <= 0 && timer) { clearInterval(timer); timer = null; users = 0; set({ active: false }); } };
  },
};

export function useMapping<T>(pick: (s: MappingState) => T): T {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => pick(state));
}
