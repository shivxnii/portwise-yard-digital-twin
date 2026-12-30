import { useEffect } from "react";
import { settings, useSettings, type Settings } from "../settings";
import Ico from "./Ico";

function Seg<T extends string | number | boolean>({ label, hint, value, opts, onPick }: { label: string; hint?: string; value: T; opts: { v: T; t: string }[]; onPick: (v: T) => void }) {
  return (
    <div className="s-row">
      <div><b>{label}</b>{hint && <small>{hint}</small>}</div>
      <div className="s-seg" role="radiogroup" aria-label={label}>
        {opts.map((o) => <button key={String(o.v)} role="radio" aria-checked={o.v === value} className={o.v === value ? "on" : ""} onClick={() => onPick(o.v)}>{o.t}</button>)}
      </div>
    </div>
  );
}

/** Slide-in settings drawer, shared by the homepage and the dashboard. Every change applies at once. */
export default function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSettings(), set = (p: Partial<Settings>) => settings.set(p);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="s-back" onClick={onClose}>
      <aside className="s-panel" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <header><h3><Ico n="gear" />Settings</h3><button className="s-x" onClick={onClose} aria-label="Close settings"><Ico n="x" /></button></header>

        <Seg label="Theme" hint="Auto follows your computer" value={s.theme} opts={[{ v: "dark", t: "Dark" }, { v: "light", t: "Light" }, { v: "auto", t: "Auto" }]} onPick={(v) => set({ theme: v })} />
        <Seg label="Units" hint="For positions and distance" value={s.units} opts={[{ v: "m", t: "Metres" }, { v: "cm", t: "Centimetres" }]} onPick={(v) => set({ units: v })} />
        <Seg label="Map view" hint="What the live map opens in" value={s.map} opts={[{ v: "3d", t: "3D" }, { v: "2d", t: "2D" }]} onPick={(v) => set({ map: v })} />
        <Seg label="Graph range" hint="Time shown in the speed graph" value={s.range} opts={[{ v: 5, t: "5 min" }, { v: 10, t: "10 min" }, { v: 30, t: "30 min" }]} onPick={(v) => set({ range: v })} />
        <Seg label="Compact layout" hint="Smaller cards, more on screen" value={s.compact} opts={[{ v: false, t: "Off" }, { v: true, t: "On" }]} onPick={(v) => set({ compact: v })} />
        <Seg label="Reduce motion" hint="Stops animations" value={s.calm} opts={[{ v: false, t: "Off" }, { v: true, t: "On" }]} onPick={(v) => set({ calm: v })} />

        <button className="s-reset" onClick={() => settings.reset()}>Restore defaults</button>
        <p className="s-note">Saved in this browser. The phone app is not affected.</p>
      </aside>
    </div>
  );
}
