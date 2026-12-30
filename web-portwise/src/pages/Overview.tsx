import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Link } from "react-router-dom";
import { BLOCK_BY_ID } from "@shared";
import { ProgressBar, StatusChip } from "@/components/hud/primitives";
import { Card, SidePanel, Stat, Tabs } from "@/components/yard/layout";
import { useYard, yardNow } from "@/yard/store";
import { CATEGORY_LABEL, EVENT_LABEL, fmtAgo, fmtClock, fmtId, locText, nf } from "@/yard/format";
import { view } from "@/yard/view";
import { Hint, Term } from "@/components/hud/Hint";
import { StatusBanner } from "@/components/yard/StatusBanner";

const JOB_LABEL: Record<string, string> = { relocate: "Move", gate_out: "Send out", rehandle: "Clear the way", gate_in: "Store" };
const STATUS_WORD: Record<string, string> = { active: "Working", queued: "Waiting", done: "Done", cancelled: "Cancelled", failed: "Problem" };

export default function Overview() {
  const nav = useNavigate();
  const kpi = useYard((s) => s.kpi);
  const events = useYard((s) => s.events);
  const jobs = useYard((s) => s.jobs);
  const connected = useYard((s) => s.connected);
  const [tab, setTab] = useState<"activity" | "jobs">("activity");
  useEffect(() => { view.select(null); view.fly("overview"); }, []);
  const active = jobs.filter((j) => j.status === "active" || j.status === "queued").slice(-8).reverse();
  const now = yardNow();

  return (
    <>
      <SidePanel>
        <StatusBanner />
        <Card title="Yard right now">
          {!kpi ? (
            <p className="text-[13px] text-slate">{connected ? "Loading…" : "Waiting for the yard server (is it running on port 8787?)"}</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Containers" value={nf.format(kpi.containersInYard)} sub={<>{nf.format(kpi.teuInYard)} <Term k="teu" /></>} />
              <Stat label="Space used" value={`${Math.round(kpi.utilization * 100)}%`} sub="of all storage spaces" />
              <Stat label="Lifts per hour" value={kpi.movesLastHour} sub="boxes placed by cranes" tone="signal" />
              <Stat label="Crane jobs now" value={kpi.activeJobs} sub={`${kpi.queuedJobs} waiting`} />
              <Stat label="Arrived today" value={kpi.gateInToday} sub="through the gate" />
              <Stat label="Left today" value={kpi.gateOutToday} sub="through the gate" />
            </div>
          )}
        </Card>
        <Card title={<>Storage blocks <Hint k="teu" label="the numbers below" /></>}>
          <ul className="space-y-2.5">
            {kpi?.blocks.map((b) => (
              <li key={b.id}>
                <Link to={`/yard/${b.id}`} className="block rounded-[10px] px-2 py-1.5 hover:bg-sand">
                  <div className="mb-1 flex items-center justify-between text-[13px]">
                    <span className="font-semibold text-ink">Block {b.id} <span className="font-normal text-slate">· {CATEGORY_LABEL[b.category]}</span></span>
                    <span className="font-mono tnum text-[12px] text-ink">{b.teu} of {b.capacityTeu} spaces</span>
                  </div>
                  <ProgressBar value={b.fill} tone={b.fill > 0.85 ? "brick" : b.fill > 0.65 ? "amber" : "moss"} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </SidePanel>

      <SidePanel side="right">
        <Card>
          <Tabs<"activity" | "jobs"> value={tab} onChange={setTab} tabs={[{ id: "activity", label: "What just happened" }, { id: "jobs", label: `Crane jobs${active.length ? ` · ${active.length}` : ""}` }]} />
          {tab === "jobs" ? (
            active.length === 0 ? <p className="pt-3 text-[13px] text-slate">The cranes have no jobs right now.</p> : (
              <ul className="divide-y divide-hairline/70">
                {active.map((j) => (
                  <li key={j.id}>
                    <button type="button" onClick={() => nav(`/container/${j.containerId}`)} className="flex w-full items-center gap-2 py-2 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono text-[12.5px] font-semibold text-ink">{fmtId(j.containerId)}</span>
                        <span className="block truncate text-[11.5px] text-slate">Crane {j.craneId.replace("RTG-", "")} · {JOB_LABEL[j.type] ?? j.type} → {locText(j.to)}</span>
                      </span>
                      <StatusChip tone={j.status === "active" ? "signal" : "slate"} pulse={j.status === "active"}>{STATUS_WORD[j.status] ?? j.status}</StatusChip>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <ul className="divide-y divide-hairline/70">
              {events.slice(0, 12).map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => nav(`/container/${e.containerId}`)} className="flex w-full items-start gap-2 py-2 text-left">
                    <span className="mt-0.5 w-[58px] shrink-0 font-mono text-[11px] text-slate tnum">{fmtClock(e.ts)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-semibold text-ink">{EVENT_LABEL[e.type]}</span>
                      <span className="block truncate text-[11.5px] text-slate"><span className="font-mono">{fmtId(e.containerId)}</span>{e.to ? ` → ${locText(e.to)}` : ""} · {fmtAgo(e.ts, now)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {events.length === 0 ? <li className="py-2 text-[13px] text-slate">Nothing yet. Activity appears when your equipment sends it.</li> : null}
            </ul>
          )}
        </Card>
      </SidePanel>
    </>
  );
}
