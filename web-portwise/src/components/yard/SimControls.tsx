import { api } from "@/yard/api";
import { useYard } from "@/yard/store";
import { btnGhost, Slider } from "@/components/yard/layout";
import { cn } from "@/lib/utils";

/** Simulator speed, truck traffic and fault injection. Only meaningful while the server runs its own simulator. */
export function SimControls() {
  const sim = useYard((s) => s.sim);
  const mode = useYard((s) => s.mode);
  if (mode !== "sim" || !sim) return <p className="text-[13px] text-slate">The server is running without its simulator (live mode), so there is nothing to control here. Real devices drive the yard.</p>;
  const f = sim.faults;
  const every = (s: number) => (s <= 0 ? "off" : `${Math.round(s)} s`);
  return (
    <div>
      <div className="flex items-center justify-between py-2.5">
        <div>
          <p className="text-[13.5px] font-semibold text-ink">Practice mode</p>
          <p className="text-[12px] text-slate">{sim.running ? "Running" : "Paused"} · {sim.stats.arrivals} trucks arrived · {sim.stats.moves} lifts · {sim.stats.departures} left</p>
        </div>
        <button type="button" className={btnGhost} onClick={() => api.sim({ running: !sim.running })}>{sim.running ? "Pause" : "Run"}</button>
      </div>
      <Slider label="Speed (1× is real time)" value={sim.speed} min={1} max={16} step={1} unit="×" onChange={(v) => api.sim({ speed: v })} />
      <Slider label="A new truck arrives every" value={sim.trafficInS} min={0} max={120} step={5} format={every} onChange={(v) => api.sim({ trafficInS: v })} />
      <Slider label="A box is collected every" value={sim.trafficOutS} min={0} max={120} step={5} format={every} onChange={(v) => api.sim({ trafficOutS: v })} />

      <p className="eyebrow mb-1 mt-4">Test what happens when things go wrong</p>
      <p className="mb-1 text-[12px] leading-snug text-slate">Make the practice sensors misbehave to see whether the system still keeps track of every box.</p>
      <Slider label="Gate reader misses a box" value={f.rfidMissProb} min={0} max={1} step={0.05} onChange={(v) => api.sim({ faults: { rfidMissProb: v } })} />
      <Slider label="Gate reader mixes up two boxes" value={f.rfidCrossReadProb} min={0} max={1} step={0.05} onChange={(v) => api.sim({ faults: { rfidCrossReadProb: v } })} />
      <Slider label="Position reading suddenly jumps" value={f.uwbOutlierProb} min={0} max={0.5} step={0.01} onChange={(v) => api.sim({ faults: { uwbOutlierProb: v } })} />
      <Slider label="Position reading disappears" value={f.uwbDropProb} min={0} max={1} step={0.05} onChange={(v) => api.sim({ faults: { uwbDropProb: v } })} />
      <Slider label="Position reading wobble" value={f.uwbSigma} min={0.02} max={0.6} step={0.01} unit=" m" onChange={(v) => api.sim({ faults: { uwbSigma: v } })} />
      <Slider label="Crane wheels slip" value={f.encoderSlip} min={0} max={0.2} step={0.005} onChange={(v) => api.sim({ faults: { encoderSlip: v } })} />
      <div className="flex flex-wrap gap-2 pt-2">
        <button type="button" className={cn(btnGhost, f.uwbOffline && "border-brick bg-brick-soft text-brick")} onClick={() => api.sim({ faults: { uwbOffline: !f.uwbOffline } })}>Radio position {f.uwbOffline ? "switched off" : "on"}</button>
        <button type="button" className={cn(btnGhost, f.encoderOffline && "border-brick bg-brick-soft text-brick")} onClick={() => api.sim({ faults: { encoderOffline: !f.encoderOffline } })}>Wheel counters {f.encoderOffline ? "switched off" : "on"}</button>
        <button type="button" className={btnGhost} onClick={() => api.sim({ misplaceNext: sim.misplaceNext + 1 })}>Misplace next drop{sim.misplaceNext ? ` (${sim.misplaceNext})` : ""}</button>
      </div>
      <p className="mt-2 text-[12px] leading-snug text-slate">“Misplace” makes a virtual operator set the next box down one slot from the plan. The sensors should notice, raise a "placement mismatch" alert and record where the box really is.</p>
      <button type="button" className={cn(btnGhost, "mt-3")} onClick={() => api.sim({ faults: { rfidMissProb: 0.1, rfidCrossReadProb: 0.03, uwbOutlierProb: 0.02, uwbDropProb: 0.03, uwbSigma: 0.08, encoderSlip: 0.002, uwbOffline: false, encoderOffline: false }, misplaceNext: 0 })}>Reset faults to normal</button>
    </div>
  );
}
