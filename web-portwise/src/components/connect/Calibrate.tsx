import { useState } from "react";
import { Crosshair, Copy } from "lucide-react";
import { parseSlot, slotCenter, type MappingCrane } from "@shared";
import { cn } from "@/lib/utils";
import { api, type RefPointBody, type SolveBody } from "@/yard/api";
import { btnGhost, btnPrimary } from "@/components/yard/layout";

interface Draft { counts: RefPointBody["counts"] | null; x: string; y: string; z: string; slot: string }
const empty = (): Draft => ({ counts: null, x: "", y: "", z: "", slot: "" });
const num = (s: string): number | null => (s.trim() !== "" && Number.isFinite(+s) ? +s : null);
const f = (v: number, d = 4) => (Number.isFinite(v) ? v.toFixed(d) : "–");

function PointForm({ title, d, setD, crane, hint }: { title: string; d: Draft; setD: (d: Draft) => void; crane: MappingCrane; hint: string }) {
  const field = (k: "x" | "y" | "z", label: string) => (
    <label className="block">
      <span className="text-[11.5px] font-semibold text-slate">{label}</span>
      <input inputMode="decimal" value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} placeholder="m" className="mt-0.5 h-9 w-full rounded-lg border border-hairline bg-paper px-2 font-mono text-[13px] text-ink outline-none focus:border-signal" />
    </label>
  );
  const fromSlot = () => {
    const a = parseSlot(d.slot.trim().toUpperCase());
    if (!a) return; // not a valid address: leave the fields alone
    const c = slotCenter(a, a.bay % 2 ? 20 : 40);
    setD({ ...d, x: c.x.toFixed(2), y: c.y.toFixed(2) });
  };
  return (
    <div className="rounded-xl border border-hairline p-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-bold text-ink">{title}</p>
        <button type="button" disabled={!crane.raw} onClick={() => setD({ ...d, counts: crane.raw })} className={cn(btnGhost, "h-8 px-2.5 text-[12px]")}><Crosshair className="h-3.5 w-3.5" />Record the readings now</button>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-slate">{hint}</p>
      <p className="mt-2 rounded-lg bg-sand px-2.5 py-1.5 font-mono text-[11.5px] text-ink">
        {d.counts ? `gantry ${d.counts.gantry} · trolley ${d.counts.trolley} · hoist ${d.counts.hoist}` : "counts not captured yet"}
      </p>
      <div className="mt-2 grid grid-cols-3 gap-2">{field("x", "Real X (east)")}{field("y", "Real Y (north)")}{field("z", "Height above ground")}</div>
      <div className="mt-2 flex items-end gap-2">
        <label className="min-w-0 flex-1"><span className="text-[11.5px] font-semibold text-slate">or take X, Y from a slot centre</span>
          <input value={d.slot} onChange={(e) => setD({ ...d, slot: e.target.value })} placeholder="A-05-03-1" className="mt-0.5 h-9 w-full rounded-lg border border-hairline bg-paper px-2 font-mono text-[13px] text-ink outline-none focus:border-signal" />
        </label>
        <button type="button" onClick={fromSlot} className={cn(btnGhost, "h-9 px-3")}>Fill</button>
      </div>
    </div>
  );
}

function toBody(d: Draft): RefPointBody | null {
  const x = num(d.x), y = num(d.y), z = num(d.z);
  return d.counts && x !== null && y !== null && z !== null ? { counts: d.counts, truth: { x, y, z } } : null;
}

export function Calibrate({ crane }: { crane: MappingCrane }) {
  const [p1, setP1] = useState<Draft>(empty);
  const [p2, setP2] = useState<Draft>(empty);
  const [res, setRes] = useState<SolveBody | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const b1 = toBody(p1), b2 = toBody(p2);

  const solve = async () => {
    if (!b1) return;
    setBusy(true); setMsg(null);
    try { setRes(await api.solveCal(crane.craneId, b1, b2 ?? undefined)); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); setRes(null); }
    setBusy(false);
  };
  const apply = async (save: boolean) => {
    if (!res) return;
    setBusy(true);
    try {
      const r = await api.applyCal(crane.craneId, res.calibration, save);
      setMsg({ ok: true, text: r.saved ? `Applied and saved to ${r.saved}. Now open “2 · Check position”: the crane should read “Position looks right”.` : "Applied until the server restarts. Now open “2 · Check position”: the crane should read “Position looks right”. Use “Apply and keep after restart” to keep it." });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  };
  const cur = crane.calibration;
  const rows = res ? ([
    ["Along the block: metres per count", cur.gantry.mPerTick, res.calibration.gantry.mPerTick, res.solved.gantry],
    ["Along the block: start position X (m)", cur.gantry.zeroX, res.calibration.gantry.zeroX, ""],
    ["Across the block: metres per count", cur.trolley.mPerTick, res.calibration.trolley.mPerTick, res.solved.trolley],
    ["Across the block: start position Y (m)", cur.trolley.zeroY, res.calibration.trolley.zeroY, ""],
    ["Height: metres per count", cur.hoist.mPerTick, res.calibration.hoist.mPerTick, res.solved.hoist],
    ["Rope length at the start (m)", cur.hoist.ropeZero, res.calibration.hoist.ropeZero, ""],
  ] as const) : [];

  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-snug text-slate">
        <li>Move the crane's spreader to a spot whose position you know for certain, for example measured from a fence corner or a surveyed mark. Keep it still.</li>
        <li>Press <b>Record the readings now</b>, then type the real position (X east, Y north) and the height of the spreader above the ground.</li>
        <li>One point is enough to fix the crane's starting position. For distances to be exact as well, repeat at a second spot at least 3 m away (1.5 m for height).</li>
      </ol>
      <PointForm title="Point 1" d={p1} setD={setP1} crane={crane} hint="Required." />
      <PointForm title="Point 2 (optional)" d={p2} setD={setP2} crane={crane} hint="Move the gantry, trolley and hoist, then capture again." />
      <button type="button" disabled={!b1 || busy} onClick={() => void solve()} className={btnPrimary}>Work out the correction</button>

      {res ? (
        <div className="rounded-xl border border-hairline p-3">
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-[10.5px] uppercase tracking-wider text-slate"><th className="pb-1 font-semibold">Value</th><th className="pb-1 text-right font-semibold">Now</th><th className="pb-1 text-right font-semibold">New</th></tr></thead>
            <tbody>{rows.map(([l, a, n, how]) => (
              <tr key={l} className="border-t border-hairline/70"><td className="py-1.5">{l}{how ? <span className="ml-1.5 text-[11px] text-slate">({how === "scale+zero" ? "solved" : how === "zero" ? "scale kept" : "kept"})</span> : null}</td><td className="py-1.5 text-right font-mono tnum text-slate">{f(a)}</td><td className="py-1.5 text-right font-mono font-semibold tnum text-ink">{f(n)}</td></tr>
            ))}</tbody>
          </table>
          {res.warnings.length ? <ul className="mt-2 space-y-1">{res.warnings.map((w) => <li key={w} className="rounded-lg bg-amber-soft px-2.5 py-1.5 text-[12px] text-[#7A5206]">{w}</li>)}</ul> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void apply(false)} className={btnPrimary}>Try it now</button>
            <button type="button" disabled={busy} onClick={() => void apply(true)} className={btnGhost}>Apply and keep after restart</button>
            <button type="button" onClick={() => void navigator.clipboard?.writeText(JSON.stringify({ [crane.craneId]: res.calibration }, null, 2))} className={btnGhost}><Copy className="h-3.5 w-3.5" />Copy settings</button>
          </div>
        </div>
      ) : null}
      {msg ? <p className={cn("rounded-lg px-3 py-2 text-[12.5px] font-semibold", msg.ok ? "bg-moss-soft text-moss" : "bg-brick-soft text-brick")}>{msg.text}</p> : null}
    </div>
  );
}
