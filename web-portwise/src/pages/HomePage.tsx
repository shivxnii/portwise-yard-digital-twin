import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Boxes, CircleHelp, Cog, Cpu, LayoutGrid, Plug, Radar, Search, Settings, ShieldCheck, Smartphone, Waypoints } from "lucide-react";
import { cn } from "@/lib/utils";
import { tour } from "@/components/WelcomeTour";
import { EventTicker } from "@/components/home/EventTicker";
import { LiveYardMap } from "@/components/home/LiveYardMap";
import { SensorPanel } from "@/components/home/SensorPanel";
import { searchContainers } from "@/components/yard/SearchBox";
import { useYard } from "@/yard/store";
import { useSensors } from "@/yard/useSensors";

function Kpi({ label, value, hint, bar }: { label: string; value: ReactNode; hint: string; bar: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#DCE4F5] bg-white shadow-lift">
      <div className={cn("h-1.5", bar)} />
      <div className="px-5 py-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate">{label}</p>
        <p className="mt-1 text-[32px] font-extrabold leading-none text-pri-deep tnum">{value}</p>
        <p className="mt-1.5 text-[12.5px] text-slate">{hint}</p>
      </div>
    </div>
  );
}

const TILES = [
  { to: "/overview", icon: Boxes, title: "Watch the yard live", text: "The whole yard in 3D, with moving cranes, trucks and containers.", bg: "bg-pri-blue text-white", sub: "text-white/80", chip: "bg-white/15" },
  { to: "/yard", icon: LayoutGrid, title: "See every storage block", text: "A top-down plan of each block, row by row, to see what is stored where.", bg: "bg-white text-pri-deep border border-[#DCE4F5]", sub: "text-slate", chip: "bg-pri-redsoft text-pri-red" },
  { to: "/cranes", icon: Cog, title: "See what the cranes do", text: "What each crane is doing right now, with a camera that follows it.", bg: "bg-pri-yellow text-pri-deep", sub: "text-pri-deep/75", chip: "bg-white/50" },
  { to: "/devices", icon: Cpu, title: "Check the devices", text: "Which boards and readers are online, and how to connect real equipment.", bg: "bg-white text-pri-deep border border-[#DCE4F5]", sub: "text-slate", chip: "bg-pri-soft text-pri-blue" },
] as const;

const STEPS = [
  { icon: Waypoints, title: "Gate check-in", text: "A tag reader identifies the container as the truck drives in." },
  { icon: Cpu, title: "Crane sensors", text: "Each crane reports how far it moved, how high it lifted and where it is." },
  { icon: ShieldCheck, title: "Spot check", text: "The system combines the readings and confirms the exact storage spot." },
  { icon: Radar, title: "Twin updates", text: "The 3D yard, the stock list and the history update by themselves." },
];

export default function HomePage() {
  const nav = useNavigate();
  const hash = useLocation().hash;
  useEffect(() => { if (hash === "#sensors") setTimeout(() => document.getElementById("sensors")?.scrollIntoView({ behavior: "smooth", block: "start" }), 400); }, [hash]);
  const kpi = useYard((s) => s.kpi);
  const containers = useYard((s) => s.containers);
  const mode = useYard((s) => s.mode);
  const { report, error, refresh } = useSensors(2000);
  const [q, setQ] = useState("");
  const [miss, setMiss] = useState(false);

  const online = report?.sensors.filter((s) => s.seen && s.health === "ok").length ?? 0;
  const total = report?.sensors.length ?? 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const hit = searchContainers(containers, q)[0];
    if (hit) nav(`/container/${hit.id}`); else setMiss(true);
  };

  return (
    <div className="scroll-thin absolute inset-x-0 bottom-0 z-20 overflow-y-auto overflow-x-hidden bg-pri-page" style={{ top: "var(--hud-top)" }} id="home-scroll">
      {/* hero */}
      <section className="relative overflow-hidden bg-pri-blue text-white">
        <div className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] items-center gap-6 px-5 pb-24 pt-10 md:px-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:pb-24 lg:pt-12">
          <div>
            <h1 className="text-[32px] font-extrabold leading-tight tracking-tight sm:text-[40px]">Your container yard</h1>
            <p className="mt-3 max-w-[520px] text-[16px] leading-relaxed text-white/85">
              {mode === "sim" ? "Demo data is on: the boxes and movements here are made up." : "Only what your own devices send appears here. Connect a phone or your sensors to begin."}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link to="/overview" className="inline-flex h-12 items-center gap-2 rounded-xl bg-pri-yellow px-6 text-[15px] font-bold text-pri-deep shadow-lift transition-transform hover:-translate-y-0.5">Open the 3D yard <ArrowRight className="h-4 w-4" /></Link>
              <Link to="/phone" className="inline-flex h-12 items-center gap-2 rounded-xl border-2 border-white/80 px-6 text-[15px] font-bold text-white transition-colors hover:bg-white hover:text-pri-blue"><Smartphone className="h-4 w-4" /> Track my phone</Link>
            </div>
            <form onSubmit={submit} className="mt-8 max-w-[520px]" role="search">
              <label className="flex h-14 items-center gap-3 rounded-2xl bg-white px-4 shadow-lift focus-within:ring-4 focus-within:ring-pri-yellow/60">
                <Search className="h-5 w-5 shrink-0 text-pri-blue" />
                <input value={q} onChange={(e) => { setQ(e.target.value); setMiss(false); }} placeholder="Find a container: ID, RFID tag or slot" aria-label="Find a container" spellCheck={false} autoComplete="off" className="min-w-0 flex-1 bg-transparent font-mono text-[14px] text-ink outline-none placeholder:font-sans placeholder:text-slate" />
                <button type="submit" className="h-9 rounded-lg bg-pri-red px-4 text-[13.5px] font-bold text-white hover:brightness-110">Locate</button>
              </label>
              <p className={cn("mt-2 h-5 text-[13px]", miss ? "font-semibold text-pri-yellow" : "text-white/70")}>{miss ? `No container matches “${q}”.` : "Try a container number, or a spot like A-05-03-2"}</p>
            </form>
          </div>
          <div className="mx-auto w-full max-w-[640px]">
            <div className="overflow-hidden rounded-3xl border border-white/20 bg-[#051F57] shadow-[0_30px_70px_-20px_rgba(2,12,40,0.7)]">
              <div className="flex items-center justify-between px-4 py-2.5 text-[12px] font-bold uppercase tracking-[0.12em] text-white/80">
                <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-pri-yellow pw-blink" /> Yard map</span>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 normal-case tracking-normal">{mode === "sim" ? "practice mode" : "real equipment"}</span>
              </div>
              <LiveYardMap className="block h-auto w-full" />
              <EventTicker rows={3} className="border-t border-white/10" />
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] px-5 md:px-8">
        {/* live numbers */}
        <div className="relative z-10 -mt-14 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Kpi label="Containers in yard" value={kpi ? kpi.containersInYard.toLocaleString() : "–"} hint={kpi ? `${Math.round(kpi.utilization * 100)}% of the storage space is used` : "waiting for server"} bar="bg-pri-blue" />
          <Kpi label="Lifts per hour" value={kpi ? kpi.movesLastHour : "–"} hint="boxes placed by cranes in the last hour" bar="bg-pri-red" />
          <Kpi label="Crane jobs now" value={kpi ? kpi.activeJobs : "–"} hint={kpi ? `${kpi.queuedJobs} waiting in the queue` : "waiting for server"} bar="bg-pri-yellow" />
          <Kpi label="Sensors online" value={total ? <>{online}<span className="text-[20px] text-slate"> / {total}</span></> : "–"} hint={report ? (report.sensors.every((s) => !s.seen) ? "nothing connected yet" : online === total ? "all reporting" : `${total - online} need attention`) : "checking…"} bar="bg-pri-blue" />
        </div>

        {/* sensors */}
        <section id="sensors" className="scroll-mt-4 pt-14">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-pri-red">Hardware</p>
              <h2 className="mt-1 text-[30px] font-extrabold leading-tight text-pri-deep">Sensor status</h2>
              <p className="mt-1 max-w-[620px] text-[14px] leading-relaxed text-slate">Sensors are the eyes of the digital twin. Each tile below is one kind of sensor; the coloured dots are the individual units (A to F are the six cranes). Green means working. Press a button to run a fresh check.</p>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#DCE4F5] bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-pri-deep">
              <span className={cn("h-2 w-2 rounded-full", error ? "bg-pri-red" : "bg-moss pw-blink")} />
              {error ? "Server not reachable" : mode === "sim" ? "Practice mode (simulated sensors)" : "Real equipment"}
            </span>
          </div>
          <SensorPanel data={report} error={error} refresh={refresh} />
        </section>

        {/* connect */}
        <section className="pt-16">
          <div className="relative overflow-hidden rounded-3xl bg-pri-deep px-6 py-8 text-white shadow-panel md:px-10 md:py-10">
            <div aria-hidden className="absolute inset-y-0 right-0 flex w-3"><span className="flex-1 bg-pri-red" /><span className="flex-1 bg-pri-yellow" /><span className="flex-1 bg-pri-sky" /></div>
            <div className="grid items-center gap-6 md:grid-cols-[1.3fr_1fr]">
              <div>
                <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-pri-yellow">Ready for real hardware</p>
                <h2 className="mt-1 text-[28px] font-extrabold leading-tight">Go live, then check the mapping</h2>
                <p className="mt-2 max-w-[560px] text-[14.5px] leading-relaxed text-white/80">Switch the server to live mode, point each ESP32 at it, then compare encoder, UWB and fused positions on the twin. If a crane sits in the wrong place, two reference points fix the calibration.</p>
                <Link to="/connect" className="mt-5 inline-flex h-12 items-center gap-2 rounded-xl bg-pri-yellow px-6 text-[15px] font-bold text-pri-deep transition-transform hover:-translate-y-0.5">Open Connect and calibrate <ArrowRight className="h-4 w-4" /></Link>
              </div>
              <ol className="space-y-2.5 text-[13.5px]">
                {["Start the server in live mode", "Connect each ESP32 to the ingest address", "See every sensor go green", "Compare encoder, UWB and fused positions"].map((t, i) => (
                  <li key={t} className="flex items-center gap-3 rounded-xl bg-white/10 px-3.5 py-2.5"><span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-extrabold", ["bg-pri-red text-white", "bg-pri-yellow text-pri-deep", "bg-pri-sky text-white", "bg-white text-pri-blue"][i])}>{i + 1}</span>{t}</li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* explore */}
        <section className="pt-16">
          <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-pri-red">Start here</p>
          <h2 className="mt-1 text-[30px] font-extrabold leading-tight text-pri-deep">What would you like to do?</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {TILES.map((t) => (
              <Link key={t.to} to={t.to} className={cn("group flex min-h-[170px] flex-col justify-between rounded-2xl p-5 shadow-panel transition-transform hover:-translate-y-1", t.bg)}>
                <span className={cn("grid h-11 w-11 place-items-center rounded-xl", t.chip)}><t.icon className="h-5 w-5" /></span>
                <span>
                  <span className="flex items-center justify-between text-[17px] font-bold">{t.title}<ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></span>
                  <span className={cn("mt-1 block text-[13px] leading-snug", t.sub)}>{t.text}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* how it works */}
        <section className="pb-16 pt-16">
          <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-pri-red">How it works</p>
          <h2 className="mt-1 text-[30px] font-extrabold leading-tight text-pri-deep">From the gate to the screen in four steps</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative rounded-2xl border border-[#DCE4F5] bg-white p-5">
                <span className={cn("absolute -top-3 left-5 grid h-7 w-7 place-items-center rounded-full text-[13px] font-extrabold", ["bg-pri-red text-white", "bg-pri-yellow text-pri-deep", "bg-pri-blue text-white", "bg-pri-red text-white"][i])}>{i + 1}</span>
                <s.icon className="h-6 w-6 text-pri-blue" />
                <h3 className="mt-3 text-[15px] font-bold text-pri-deep">{s.title}</h3>
                <p className="mt-1 text-[13px] leading-snug text-slate">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <footer className="border-t border-[#DCE4F5] bg-white">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-5 py-5 text-[13px] text-slate md:px-8">
          <span><strong className="text-pri-deep">Portwise Yard</strong> · {mode === "sim" ? "running in practice mode (simulated sensors); connect real equipment any time" : "connected to real equipment"}</span>
          <button type="button" onClick={tour.open} className="inline-flex items-center gap-1.5 font-semibold text-pri-blue hover:underline"><CircleHelp className="h-4 w-4" />Take the quick tour</button>
          <Link to="/settings" className="inline-flex items-center gap-1.5 font-semibold text-pri-blue hover:underline"><Settings className="h-4 w-4" />Settings and connection details</Link>
        </div>
      </footer>
    </div>
  );
}
