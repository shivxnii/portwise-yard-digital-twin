import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, Video, VideoOff } from "lucide-react";
import { Term } from "@/components/hud/Hint";
import type { CraneState, Job } from "@shared";
import { BLOCK_BY_ID, craneLimits } from "@shared";
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/hud/primitives";
import type { Tone } from "@/components/hud/primitives";
import { Card, SidePanel, btnGhost } from "@/components/yard/layout";
import { live, useYard, yardNow } from "@/yard/store";
import { PHASE_LABEL, fmtAgo, fmtId, locText } from "@/yard/format";
import { useView, view } from "@/yard/view";

const HEALTH: Record<string, Tone> = { ok: "moss", degraded: "amber", offline: "brick" };
const HEALTH_WORD: Record<string, string> = { ok: "Online", degraded: "Weak signal", offline: "Offline" };
const JOB_SHORT: Record<string, string> = { relocate: "Move", gate_out: "Send out", rehandle: "Clear the way", gate_in: "Store" };
const JOB_VERB: Record<string, string> = { relocate: "Moving a container", gate_out: "Loading a container onto a truck", rehandle: "Moving a box out of the way", gate_in: "Storing a new container" };

/** One sentence saying what this crane is doing right now. */
function summary(c: CraneState, job: Job | undefined): string {
  if (c.health === "offline") return "No readings from this crane. Check that its controller board has power and Wi-Fi.";
  if (c.carrying) {
    if (job?.type === "gate_out") return `Loading a container onto ${locText(job.to)}.`;
    return `${JOB_VERB[job?.type ?? ""] ?? "Carrying a container"}${job?.to ? ` to ${locText(job.to)}` : ""}.`;
  }
  if (job) return `${JOB_VERB[job.type] ?? "Working"}: heading to pick it up.`;
  return "Waiting for the next job.";
}

/** Live telemetry of every RTG, read from the 10 Hz pose feed (not from React state), refreshed 4× per second. */
export default function CranesPage() {
  const nav = useNavigate();
  const [, tick] = useState(0);
  const jobs = useYard((s) => s.jobs);
  const following = useView((v) => v.followCrane);
  const [more, setMore] = useState<Record<string, boolean>>({});
  useEffect(() => { view.select(null); view.fly("overview"); const id = setInterval(() => tick((n) => n + 1), 250); return () => { clearInterval(id); view.stopFollow(); }; }, []);
  const cranes = [...live.cranes.values()].sort((a, b) => a.id.localeCompare(b.id));
  const now = yardNow();

  return (
    <SidePanel wide>
      {cranes.length === 0 ? <Card><p className="text-[13px] text-slate">No crane has reported yet. Cranes appear here as soon as their sensors send data.</p></Card> : null}
      {cranes.map((c) => {
        const job = jobs.find((j) => j.id === c.jobId);
        const b = BLOCK_BY_ID[c.blockId];
        const lim = craneLimits(b);
        const f = following === c.id;
        const showMore = !!more[c.id];
        return (
          <Card key={c.id}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-extrabold text-ink">Crane for Block {c.blockId} <span className="text-[12px] font-medium text-slate">{c.id}</span></h2>
              <div className="flex items-center gap-1.5">
                <StatusChip tone={HEALTH[c.health]}>{HEALTH_WORD[c.health] ?? c.health}</StatusChip>
                <StatusChip tone={c.phase === "idle" || c.phase === "offline" ? "slate" : "signal"} pulse={c.phase !== "idle" && c.phase !== "offline"}>{PHASE_LABEL[c.phase]}</StatusChip>
              </div>
            </div>
            <p className="mt-2 text-[13px] leading-snug text-ink">{summary(c, job)}</p>
            <button type="button" aria-expanded={showMore} onClick={() => setMore((m) => ({ ...m, [c.id]: !showMore }))} className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-signal">
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showMore && "rotate-180")} />{showMore ? "Hide the technical readings" : "Show the technical readings"}
            </button>
            {showMore ? (
              <>
                <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-2 font-mono text-[12px] tnum">
                  {([
                    [<Term key="g" k="gantry" />, `${c.gantryX.toFixed(2)} m`],
                    [<Term key="t" k="trolley" />, `${c.trolleyY.toFixed(2)} m`],
                    [<Term key="h" k="height" />, `${c.pos.z.toFixed(2)} m`],
                    ["Speed", `${Math.hypot(c.velocity.x, c.velocity.y, c.velocity.z).toFixed(2)} m/s`],
                    [<Term key="s" k="swing" />, `${(Math.hypot(c.swingX, c.swingY) * 57.3).toFixed(1)}°`],
                    [<Term key="u" k="uwbq" />, `${Math.round(c.uwbQuality * 100)}%`],
                  ] as const).map(([k, v], i) => (
                    <div key={i}><dt className="font-sans text-[10.5px] uppercase tracking-wider text-slate">{k}</dt><dd className="font-semibold text-ink">{v}</dd></div>
                  ))}
                </dl>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-slate">
                  <span><Term k="twistlock" /> <b className={c.locked ? "text-signal" : "text-ink"}>{c.locked ? "locked" : "open"}</b></span>
                  <span>{c.landed ? "load resting down" : "load in the air"}</span>
                  <span>Last reading {fmtAgo(c.lastMsgAt, now)}</span>
                  <span className="font-mono text-[11px]">can travel {lim.x[0].toFixed(0)}–{lim.x[1].toFixed(0)} m</span>
                </div>
              </>
            ) : null}
            <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-hairline/70 pt-2.5">
              <div className="min-w-0 text-[12.5px]">
                {c.carrying ? (
                  <button type="button" className="font-mono font-semibold text-signal underline-offset-2 hover:underline" onClick={() => nav(`/container/${c.carrying}`)}>Carrying {fmtId(c.carrying)}</button>
                ) : <span className="text-slate">Not carrying</span>}
                {job ? <p className="truncate text-slate">{JOB_SHORT[job.type] ?? job.type} → {locText(job.to)}</p> : null}
              </div>
              <button type="button" className={cn(btnGhost, f && "border-signal bg-signal-soft text-signal")} onClick={() => (f ? view.stopFollow() : view.fly("crane", c.id))}>
                {f ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}{f ? "Stop following" : "Follow"}
              </button>
            </div>
          </Card>
        );
      })}
    </SidePanel>
  );
}
