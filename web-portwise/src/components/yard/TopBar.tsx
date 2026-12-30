import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { Bell, CircleHelp, Cpu, Cog, Home, LayoutDashboard, LayoutGrid, Plug, Settings, Smartphone, Wifi, WifiOff } from "lucide-react";
import { tour } from "@/components/WelcomeTour";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useYard, yardNow } from "@/yard/store";
import { useView } from "@/yard/view";
import { fmtClock } from "@/yard/format";
import { SearchBox } from "./SearchBox";

const TABS = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/overview", label: "Overview", icon: LayoutDashboard, end: false },
  { to: "/yard", label: "Yard", icon: LayoutGrid, end: false },
  { to: "/cranes", label: "Cranes", icon: Cog, end: false },
  { to: "/devices", label: "Devices", icon: Cpu, end: false },
  { to: "/phone", label: "Phone", icon: Smartphone, end: false },
  { to: "/connect", label: "Connect", icon: Plug, end: false },
];

function Clock() {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(id); }, []);
  return <span className="font-mono text-ink tnum">{fmtClock(yardNow())}</span>;
}

function ConnectionPill() {
  const connected = useYard((s) => s.connected);
  const mode = useYard((s) => s.mode);
  const running = useYard((s) => s.sim?.running);
  const speed = useYard((s) => s.sim?.speed ?? 1);
  if (!connected) {
    return (
      <div className="hidden items-center gap-2 whitespace-nowrap rounded-full border border-brick/40 bg-brick-soft px-3 py-1.5 text-[12.5px] font-semibold text-brick lg:flex">
        <WifiOff className="h-3.5 w-3.5" /> Reconnecting…
      </div>
    );
  }
  return (
    <div className="hidden items-center gap-2 whitespace-nowrap rounded-full border border-hairline bg-paper px-3 py-1.5 text-[12.5px] font-semibold text-moss lg:flex" aria-live="off">
      <Wifi className="h-3.5 w-3.5" />
      {mode === "sim" ? (running ? `Practice · ${speed}×` : "Practice · paused") : "Real equipment"}
      <Clock />
    </div>
  );
}

export function TopBar() {
  const nav = useNavigate();
  const alerts = useYard((s) => s.alerts);
  const open = [...alerts].reverse().slice(0, 30);
  const badgeLevel = useView((v) => v.badgeLevel);
  const rank = { info: 0, warn: 1, critical: 2 } as const;
  const warn = alerts.slice(-30).filter((a) => rank[a.severity] >= rank[badgeLevel]).length;
  return (
    <header
      className="pw-safe-x absolute inset-x-0 top-0 z-30 flex items-center gap-1.5 border-b border-hairline bg-paper/90 shadow-[0_8px_24px_-18px_rgba(7,43,120,0.5)] backdrop-blur-md [--pad-x:0.625rem] sm:gap-2 md:gap-4 md:[--pad-x:1.25rem]"
      style={{ height: "var(--hud-top)", paddingTop: "var(--sat)" }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[3px]"><span className="flex-1 bg-pri-red" /><span className="flex-1 bg-pri-yellow" /><span className="flex-[2] bg-pri-sky" /></div>
      <NavLink to="/" className="flex shrink-0 items-center gap-2 rounded-md" aria-label="Portwise Yard – Home">
        <img src="/icon.png" alt="" className="h-8 w-8 rounded-[9px]" />
        <span className="hidden whitespace-nowrap text-[18px] font-extrabold tracking-tight text-ink sm:inline xl:hidden 2xl:inline">Portwise <span className="text-signal">Yard</span></span>
      </NavLink>

      <nav aria-label="Main navigation" className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              cn(t.to === "/" && "max-sm:hidden", "flex h-10 min-w-7 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-1.5 text-[13.5px] font-semibold transition-colors sm:px-2 2xl:px-3", isActive ? "bg-signal-soft text-signal" : "text-ink/80 hover:bg-sand hover:text-ink")
            }
          >
            <t.icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <span className="sr-only xl:not-sr-only">{t.label}</span>
          </NavLink>
        ))}
      </nav>

      <SearchBox className="ml-auto min-w-10 flex-1 md:max-w-[460px]" />

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <ConnectionPill />
        <button type="button" onClick={tour.open} aria-label="Take the quick tour" title="Quick tour" className="hidden h-10 w-10 place-items-center rounded-full text-ink hover:bg-sand sm:grid"><CircleHelp className="h-[19px] w-[19px]" /></button>
        <Popover>
          <PopoverTrigger className="relative grid h-10 w-10 place-items-center rounded-full text-ink hover:bg-sand" aria-label={`Alerts (${open.length})`}>
            <Bell className="h-[19px] w-[19px]" />
            {warn > 0 ? <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-paper bg-signal" /> : null}
          </PopoverTrigger>
          <PopoverContent align="end" collisionPadding={12} className="w-[min(380px,calc(100vw-24px))] rounded-[14px] border-hairline bg-paper p-2">
            <p className="px-2 pb-1 pt-1 text-[14px] font-bold text-ink">Alerts</p>
            <ul className="scroll-thin max-h-[min(420px,60dvh)] overflow-y-auto overscroll-contain">
              {open.length === 0 ? <li className="px-2 py-3 text-[13px] text-slate">No alerts.</li> : null}
              {open.map((a) => (
                <li key={a.id}>
                  <button type="button" disabled={!a.containerId} onClick={() => a.containerId && nav(`/container/${a.containerId}`)} className="flex w-full items-start gap-2.5 rounded-[10px] px-2 py-2 text-left hover:bg-sand disabled:hover:bg-transparent">
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", a.severity === "critical" ? "bg-brick" : a.severity === "warn" ? "bg-amber" : "bg-harbor")} />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-semibold text-ink">{a.code.replace(/_/g, " ").toLowerCase()}</span>
                      <span className="block text-[12px] leading-snug text-slate">{a.message}</span>
                      <span className="mt-0.5 block font-mono text-[10.5px] text-slate/80">{fmtClock(a.ts)}{a.craneId ? ` · ${a.craneId}` : ""}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
        <NavLink to="/settings" aria-label="Settings" title="Settings" className={({ isActive }) => cn("grid h-10 w-10 place-items-center rounded-full hover:bg-sand", isActive ? "bg-signal-soft text-signal" : "text-ink")}>
          <Settings className="h-[19px] w-[19px]" />
        </NavLink>
      </div>
    </header>
  );
}
