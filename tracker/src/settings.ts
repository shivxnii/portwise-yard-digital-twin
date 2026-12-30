import { useSyncExternalStore } from "react";

/** App-wide display settings for the homepage and the laptop dashboard. Saved in this browser only. */
export interface Settings {
  theme: "dark" | "light" | "auto";
  units: "m" | "cm";
  map: "3d" | "2d";
  range: 5 | 10 | 30;
  compact: boolean;
  calm: boolean;           // reduce motion: no animations or transitions
}
export const DEFAULTS: Settings = { theme: "dark", units: "m", map: "3d", range: 10, compact: false, calm: false };
const KEY = "imu-tracker.settings.v1";

function load(): Settings {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    return {
      theme: o.theme === "light" || o.theme === "auto" ? o.theme : "dark",
      units: o.units === "cm" ? "cm" : "m",
      map: o.map === "2d" ? "2d" : "3d",
      range: o.range === 5 || o.range === 30 ? o.range : 10,
      compact: o.compact === true,
      calm: o.calm === true,
    };
  } catch { return { ...DEFAULTS }; }
}

let cur = load();
const subs = new Set<() => void>();
const media = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

/** Writes the settings onto <html> so plain CSS can react to them. */
export function apply(s: Settings = cur) {
  const root = document.documentElement, light = s.theme === "light" || (s.theme === "auto" && !!media?.matches);
  root.dataset.theme = light ? "light" : "dark";
  root.dataset.compact = s.compact ? "1" : "0";
  root.dataset.calm = s.calm ? "1" : "0";
}
apply();
media?.addEventListener?.("change", () => { if (cur.theme === "auto") apply(); });

export const settings = {
  get: () => cur,
  subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  set(p: Partial<Settings>) {
    cur = { ...cur, ...p };
    try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* private mode: keep it for this visit only */ }
    apply(); subs.forEach((f) => f());
  },
  reset() { this.set({ ...DEFAULTS }); },
};
export const useSettings = () => useSyncExternalStore(settings.subscribe, settings.get);

/** A length given in millimetres, written in the unit the person chose. */
export const fmtLen = (mm: number, units: Settings["units"], dp = 2) => (units === "m" ? `${(mm / 1000).toFixed(dp)} m` : `${Math.round(mm / 10)} cm`);
