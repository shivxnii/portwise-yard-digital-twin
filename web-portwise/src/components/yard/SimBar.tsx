import { Eye, Moon, PanelLeftClose, PanelLeftOpen, Pause, Play, Plus, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/yard/api";
import { useYard } from "@/yard/store";
import { view, useView, type ColorBy } from "@/yard/view";

const SPEEDS = [1, 4, 16];
const COLORS: Array<{ id: ColorBy; label: string }> = [{ id: "line", label: "Shipping line" }, { id: "category", label: "Box type" }, { id: "dwell", label: "Days in yard" }];

const btn = "grid h-8 min-w-8 place-items-center rounded-[9px] px-2 text-[12px] font-semibold transition-colors";
const group = "flex items-center rounded-[10px] bg-sand p-0.5";

/** Bottom toolbar: the few things used all the time. Everything else lives in Settings. */
export function SimBar() {
  const sim = useYard((s) => s.sim);
  const mode = useYard((s) => s.mode);
  const colorBy = useView((v) => v.colorBy);
  const night = useView((v) => v.night);
  const hidden = useView((v) => v.panelsHidden);
  const traffic = !!sim && sim.trafficInS > 0;
  const isSim = mode === "sim" && !!sim;
  return (
    <div className="panel pointer-events-auto absolute bottom-3 left-1/2 z-20 flex w-max max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 px-2 py-1.5">
      {isSim ? (
        <>
          <button type="button" aria-label={sim.running ? "Pause" : "Play"} className={cn(btn, "bg-ink text-paper")} onClick={() => api.sim({ running: !sim.running })}>
            {sim.running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <div className={group} role="group" aria-label="Simulation speed">
            {SPEEDS.map((s) => (
              <button key={s} type="button" className={cn(btn, "h-7 min-w-7 px-2", Math.round(sim.speed) === s ? "bg-paper text-ink shadow-sm" : "text-slate hover:text-ink")} onClick={() => api.sim({ speed: s })}>{s}×</button>
            ))}
          </div>
          <button type="button" title="Trucks keep arriving and leaving by themselves: on or off" aria-pressed={traffic} className={cn(btn, traffic ? "bg-moss-soft text-moss" : "bg-sand text-slate")} onClick={() => api.sim(traffic ? { trafficInS: 0, trafficOutS: 0 } : { trafficInS: 35, trafficOutS: 45 })}>
            Trucks {traffic ? "arriving" : "stopped"}
          </button>
          <button type="button" title="Send one truck with a new container to the gate" className={cn(btn, "bg-signal-soft text-signal")} onClick={() => api.arrival()}>
            <span className="flex items-center gap-1"><Plus className="h-3.5 w-3.5" />Send a truck</span>
          </button>
          <span className="mx-0.5 h-5 w-px bg-hairline" />
        </>
      ) : null}
      <span className="hidden pl-1 text-[11.5px] font-semibold text-slate sm:inline">Colour boxes by</span>
      <div className={group} role="group" aria-label="Colour containers by">
        {COLORS.map((c) => (
          <button key={c.id} type="button" className={cn(btn, "h-7 px-2", colorBy === c.id ? "bg-paper text-ink shadow-sm" : "text-slate hover:text-ink")} onClick={() => view.setColorBy(c.id)}>{c.label}</button>
        ))}
      </div>
      <button type="button" aria-label={night ? "Switch to day" : "Switch to night"} title="Day / night" className={cn(btn, "bg-sand text-ink")} onClick={view.toggleNight}>{night ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
      <button type="button" aria-label="Reset camera to yard overview" title="Yard overview" className={cn(btn, "bg-sand text-ink")} onClick={() => { view.select(null); view.fly("overview"); }}><Eye className="h-4 w-4" /></button>
      <button type="button" aria-label={hidden ? "Show panels" : "Hide panels"} aria-pressed={hidden} title={hidden ? "Show panels (H)" : "Hide panels to see the whole yard (H)"} className={cn(btn, hidden ? "bg-ink text-paper" : "bg-sand text-ink")} onClick={view.togglePanels}>{hidden ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}</button>
    </div>
  );
}
