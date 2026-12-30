import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, CheckCircle2, Cog, Cpu, Loader2, Lock, Nfc, Radar, RefreshCw, Ruler, ScanSearch } from "lucide-react";
import type { SensorKind, SensorReading } from "@shared";
import { cn } from "@/lib/utils";
import { fmtClock } from "@/yard/format";
import { SENSOR_GROUPS, summarise, unitLabel, type SensorGroup } from "@/yard/sensorInfo";
import type { SensorsNow } from "@/yard/useSensors";

const ICON: Record<SensorKind, typeof Nfc> = { rfid: Nfc, heartbeat: Cpu, encoder: Cog, uwb: Radar, imu: Activity, hoist: Ruler, spreader: Lock };
const ACCENT = {
  blue: { tile: "bg-pri-blue text-white", btn: "border-pri-blue text-pri-blue hover:bg-pri-soft", ring: "ring-pri-blue" },
  red: { tile: "bg-pri-red text-white", btn: "border-pri-red text-pri-red hover:bg-pri-redsoft", ring: "ring-pri-red" },
  yellow: { tile: "bg-pri-yellow text-pri-deep", btn: "border-[#B88A00] text-[#7A5C00] hover:bg-pri-yellowsoft", ring: "ring-pri-yellow" },
} as const;

type State = "ok" | "degraded" | "offline" | "nodata";
const stateOf = (s: SensorReading): State => (!s.seen ? "nodata" : s.health);
const STATE_LABEL: Record<State, string> = { ok: "Online", degraded: "Weak", offline: "Offline", nodata: "No data yet" };
const STATE_CHIP: Record<State, string> = { ok: "bg-moss-soft text-moss", degraded: "bg-amber-soft text-[#9A6A08]", offline: "bg-brick-soft text-brick", nodata: "bg-sand text-slate" };
const STATE_DOT: Record<State, string> = { ok: "bg-moss text-white", degraded: "bg-amber text-ink", offline: "bg-brick text-white", nodata: "bg-hairline text-slate" };

function worst(list: SensorReading[]): State {
  const st = list.map(stateOf);
  return st.includes("offline") ? "offline" : st.includes("nodata") ? (st.every((s) => s === "nodata") ? "nodata" : "offline") : st.includes("degraded") ? "degraded" : "ok";
}

function ago(ms: number): string {
  if (ms < 900) return "just now";
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s ago`;
  return `${Math.round(ms / 60_000)} min ago`;
}

function shortUnit(s: SensorReading): string {
  if (s.craneId) return s.craneId.slice(-1);
  const d = (s.dev ?? s.key).toLowerCase();
  return d.includes("out") ? "OUT" : d.includes("in") ? "IN" : d.slice(0, 3).toUpperCase();
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Result { at: number; kinds: SensorKind[]; readings: SensorReading[] }

export function SensorPanel({ data, error, refresh }: { data: SensorsNow | null; error: boolean; refresh: () => Promise<SensorsNow | null> }) {
  const [checking, setChecking] = useState<Set<SensorKind>>(new Set());
  const [result, setResult] = useState<Result | null>(null);
  const byKind = useMemo(() => {
    const m = new Map<SensorKind, SensorReading[]>();
    for (const s of data?.sensors ?? []) m.set(s.kind, [...(m.get(s.kind) ?? []), s]);
    return m;
  }, [data]);

  const run = async (kinds: SensorKind[]) => {
    setChecking((c) => new Set([...c, ...kinds]));
    const [fresh] = await Promise.all([refresh(), wait(kinds.length > 1 ? 1100 : 700)]);
    setChecking((c) => { const n = new Set(c); kinds.forEach((k) => n.delete(k)); return n; });
    if (fresh) setResult({ at: fresh.now, kinds, readings: fresh.sensors.filter((s) => kinds.includes(s.kind)) });
  };
  const all = SENSOR_GROUPS.map((g) => g.kind);
  const total = data?.sensors.length ?? 0;
  const online = data?.sensors.filter((s) => stateOf(s) === "ok").length ?? 0;
  const weak = data?.sensors.filter((s) => stateOf(s) === "degraded").length ?? 0;
  const down = total - online - weak;
  const allChecking = checking.size === all.length;

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {SENSOR_GROUPS.map((g) => (
          <SensorCard key={g.kind} g={g} list={byKind.get(g.kind) ?? []} busy={checking.has(g.kind)} checked={!!result && result.kinds.length === 1 && result.kinds[0] === g.kind} onCheck={() => void run([g.kind])} />
        ))}

        <div className="flex flex-col rounded-2xl bg-pri-blue p-5 text-white shadow-lift">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-pri-yellow">All sensors</p>
          <p className="mt-2 text-[40px] font-extrabold leading-none tnum">{online}<span className="text-[22px] font-bold text-white/60"> / {total}</span></p>
          <p className="mt-1 text-[13px] text-white/80">online right now</p>
          <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-white/20" role="img" aria-label={`${online} online, ${weak} weak, ${down} not reporting`}>
            <span className="bg-[#46D39A] transition-[width] duration-700" style={{ width: `${total ? (online / total) * 100 : 0}%` }} />
            <span className="bg-pri-yellow transition-[width] duration-700" style={{ width: `${total ? (weak / total) * 100 : 0}%` }} />
            <span className="bg-pri-red transition-[width] duration-700" style={{ width: `${total ? (down / total) * 100 : 0}%` }} />
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-[12px]">
            <div><dt className="text-white/70">Online</dt><dd className="text-[17px] font-bold tnum">{online}</dd></div>
            <div><dt className="text-white/70">Weak</dt><dd className="text-[17px] font-bold tnum text-pri-yellow">{weak}</dd></div>
            <div><dt className="text-white/70">Offline</dt><dd className="text-[17px] font-bold tnum">{down}</dd></div>
          </dl>
          <button type="button" onClick={() => void run(all)} disabled={allChecking} className="mt-auto inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-pri-yellow px-4 text-[14px] font-bold text-pri-deep transition-transform hover:-translate-y-0.5 disabled:opacity-80 disabled:hover:translate-y-0">
            {allChecking ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}
            {allChecking ? "Checking…" : "Check all sensors"}
          </button>
        </div>
      </div>

      {error && !data ? <p className="mt-4 rounded-xl bg-pri-redsoft px-4 py-3 text-[13.5px] font-semibold text-pri-red">Cannot reach the yard server, so no sensor data is available. Start it with npm run dev.</p> : null}
      {result ? <ResultTable result={result} /> : null}
    </div>
  );
}

function SensorCard({ g, list, busy, checked, onCheck }: { g: SensorGroup; list: SensorReading[]; busy: boolean; checked: boolean; onCheck: () => void }) {
  const Icon = ICON[g.kind];
  const a = ACCENT[g.accent];
  const st = list.length ? worst(list) : "nodata";
  const ok = list.filter((s) => stateOf(s) === "ok").length;
  return (
    <div className={cn("flex flex-col rounded-2xl border border-[#DCE4F5] bg-white p-5 shadow-panel transition-shadow", checked && cn("ring-2", a.ring))}>
      <div className="flex items-start gap-3">
        <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", a.tile)}><Icon className="h-5 w-5" /></span>
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold leading-tight text-pri-deep">{g.title}</h3>
          <p className="mt-0.5 text-[12px] leading-snug text-slate">{g.hardware}</p>
        </div>
      </div>
      <p className="mt-3 flex-1 text-[13px] leading-snug text-ink/80">{g.measures}</p>

      <div className="mt-4 flex items-center justify-between">
        <span className="text-[13px] font-semibold text-pri-deep tnum">{ok}<span className="text-slate"> of {list.length} online</span></span>
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[11.5px] font-semibold", STATE_CHIP[st])}>
          <span className={cn("h-1.5 w-1.5 rounded-full", st === "ok" ? "bg-moss" : st === "degraded" ? "bg-amber" : st === "offline" ? "bg-brick" : "bg-slate")} />{STATE_LABEL[st]}
        </span>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label={`${g.title} units`}>
        {list.map((s) => <span key={s.key} title={`${unitLabel(s)}: ${STATE_LABEL[stateOf(s)]}`} className={cn("grid h-6 min-w-6 place-items-center rounded-md px-1 text-[10.5px] font-bold", STATE_DOT[stateOf(s)])}>{shortUnit(s)}</span>)}
      </div>

      <button type="button" onClick={onCheck} disabled={busy} className={cn("mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-xl border-2 bg-white px-4 text-[13.5px] font-bold transition-colors disabled:opacity-70", a.btn)}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : checked ? <CheckCircle2 className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
        {busy ? "Checking…" : checked ? "Check again" : "Check status"}
      </button>
    </div>
  );
}

function ResultTable({ result }: { result: Result }) {
  const ref = useRef<HTMLElement>(null);
  // a check can be started from a card far above, so bring the answer into view
  useEffect(() => { ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [result]);
  const groups = SENSOR_GROUPS.filter((g) => result.kinds.includes(g.kind));
  const bad = result.readings.filter((s) => stateOf(s) !== "ok").length;
  return (
    <section ref={ref} className="pw-rise mt-5 overflow-hidden rounded-2xl border border-[#DCE4F5] bg-white shadow-panel" aria-live="polite" aria-label="Sensor check result">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-pri-soft px-5 py-3">
        <h3 className="text-[15px] font-bold text-pri-deep">Check result · {groups.length === 1 ? groups[0].title : "all sensors"}</h3>
        <span className="text-[12.5px] text-slate">Checked at <span className="font-mono font-semibold text-ink">{fmtClock(result.at)}</span> · {bad === 0 ? <span className="font-semibold text-moss">all {result.readings.length} working</span> : <span className="font-semibold text-brick">{bad} of {result.readings.length} need attention</span>}</span>
      </header>
      <div className="scroll-thin max-h-[420px] overflow-y-auto">
        {groups.map((g) => (
          <div key={g.kind}>
            {groups.length > 1 ? <p className="sticky top-0 border-y border-[#E6ECF8] bg-[#F9FBFF] px-5 py-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-pri-blue">{g.title}</p> : null}
            <ul className="divide-y divide-[#EEF2FA]">
              {result.readings.filter((s) => s.kind === g.kind).map((s) => {
                const st = stateOf(s);
                return (
                  <li key={s.key} className="grid items-center gap-x-4 gap-y-0.5 px-5 py-2.5 sm:grid-cols-[110px_150px_110px_1fr]">
                    <span className="text-[13.5px] font-bold text-pri-deep">{unitLabel(s)}</span>
                    <span className="truncate font-mono text-[12px] text-slate">{s.dev ?? "not connected"}</span>
                    <span><span className={cn("inline-flex rounded-full px-2.5 py-[3px] text-[11.5px] font-semibold", STATE_CHIP[st])}>{STATE_LABEL[st]}</span></span>
                    <span className="min-w-0 text-[12.5px] text-ink/80">
                      {s.seen ? <>
                        <span className="text-slate">{s.kind === "rfid" ? `heartbeat ${ago(s.ageMs)}` : `${s.ratePerS ? `${s.ratePerS} msg/s · ` : ""}${ago(s.ageMs)}`}</span>
                        {summarise(s) ? <span className="block truncate font-mono text-[11.5px]">{summarise(s)}</span> : null}
                        {s.note ? <span className="block text-[11.5px] font-semibold text-brick">{s.note}</span> : null}
                      </> : <span className="text-slate">{s.note}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
