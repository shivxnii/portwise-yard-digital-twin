import { useSyncExternalStore } from "react";

export type ColorBy = "line" | "category" | "dwell";
export type Quality = "low" | "medium" | "high";
export type ToastLevel = "off" | "important" | "all";

/** Preferences kept in the browser (localStorage). Everything else in the view state is per-session. */
export interface Prefs {
  colorBy: ColorBy;
  night: boolean;
  labels: boolean;
  quality: Quality;
  showTrucks: boolean;
  toasts: ToastLevel;
  /** Bell badge counts alerts at or above this level. */
  badgeLevel: "info" | "warn" | "critical";
}
export const DEFAULT_PREFS: Prefs = { colorBy: "line", night: true, labels: true, quality: "high", showTrucks: true, toasts: "important", badgeLevel: "warn" };
const KEY = "portwise-yard-prefs-v1";

function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    const out = { ...DEFAULT_PREFS };
    // accept only known values, so an old or hand-edited entry can never break the scene
    if (raw.colorBy && ["line", "category", "dwell"].includes(raw.colorBy)) out.colorBy = raw.colorBy;
    if (typeof raw.night === "boolean") out.night = raw.night;
    if (typeof raw.labels === "boolean") out.labels = raw.labels;
    if (raw.quality && ["low", "medium", "high"].includes(raw.quality)) out.quality = raw.quality;
    if (typeof raw.showTrucks === "boolean") out.showTrucks = raw.showTrucks;
    if (raw.toasts && ["off", "important", "all"].includes(raw.toasts)) out.toasts = raw.toasts;
    if (raw.badgeLevel && ["info", "warn", "critical"].includes(raw.badgeLevel)) out.badgeLevel = raw.badgeLevel;
    return out;
  } catch { return { ...DEFAULT_PREFS }; }
}
const PREF_KEYS = Object.keys(DEFAULT_PREFS) as Array<keyof Prefs>;

export interface ViewState {
  /** Container the user is looking at (search result / detail page): highlighted in 3D with a beacon. */
  selectedId: string | null;
  /** Containers to tint as "in the way" (stacked on the selection). */
  blockerIds: string[];
  colorBy: ColorBy;
  night: boolean;
  labels: boolean;
  quality: Quality;
  showTrucks: boolean;
  toasts: ToastLevel;
  badgeLevel: Prefs["badgeLevel"];
  /** Side panels hidden to see the whole 3D yard. */
  panelsHidden: boolean;
  /** One-shot camera command; the camera rig consumes it by id. */
  cameraCmd: { id: number; kind: "container" | "block" | "crane" | "overview" | "gate"; ref?: string } | null;
  followCrane: string | null;
}

let state: ViewState = { selectedId: null, blockerIds: [], ...loadPrefs(), panelsHidden: false, cameraCmd: null, followCrane: null };
const listeners = new Set<() => void>();
let cmdSeq = 0;
const set = (p: Partial<ViewState>) => {
  state = { ...state, ...p };
  if (PREF_KEYS.some((k) => k in p)) {
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(PREF_KEYS.map((k) => [k, state[k]])))); } catch { /* private mode: keep going without saving */ }
  }
  listeners.forEach((l) => l());
};

export const view = {
  get: () => state,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  select: (id: string | null, blockers: string[] = []) => set({ selectedId: id, blockerIds: blockers }),
  setBlockers: (ids: string[]) => set({ blockerIds: ids }),
  setColorBy: (colorBy: ColorBy) => set({ colorBy }),
  toggleNight: () => set({ night: !state.night }),
  toggleLabels: () => set({ labels: !state.labels }),
  setNight: (night: boolean) => set({ night }),
  setLabels: (labels: boolean) => set({ labels }),
  setQuality: (quality: Quality) => set({ quality }),
  setShowTrucks: (showTrucks: boolean) => set({ showTrucks }),
  setToasts: (toasts: ToastLevel) => set({ toasts }),
  setBadgeLevel: (badgeLevel: Prefs["badgeLevel"]) => set({ badgeLevel }),
  togglePanels: () => set({ panelsHidden: !state.panelsHidden }),
  showPanels: () => { if (state.panelsHidden) set({ panelsHidden: false }); },
  resetPrefs: () => set({ ...DEFAULT_PREFS }),
  fly: (kind: NonNullable<ViewState["cameraCmd"]>["kind"], ref?: string) => set({ cameraCmd: { id: ++cmdSeq, kind, ref }, followCrane: kind === "crane" ? ref ?? null : null }),
  stopFollow: () => set({ followCrane: null }),
};

export function useView<T>(selector: (s: ViewState) => T): T {
  return useSyncExternalStore(view.subscribe, () => selector(state), () => selector(state));
}
