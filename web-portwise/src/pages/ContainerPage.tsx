import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Crosshair, LogOut, MoveRight } from "lucide-react";
import { normalizeContainerId } from "@shared";
import type { ContainerEvent, Job } from "@shared";
import { StatusChip } from "@/components/hud/primitives";
import { Card, SidePanel, Tabs, btnGhost, btnPrimary } from "@/components/yard/layout";
import { api } from "@/yard/api";
import { useContainer, useYard, yardNow } from "@/yard/store";
import { CATEGORY_LABEL, EVENT_LABEL, STATUS_LABEL, STATUS_TONE, fmtAgo, fmtDateTime, fmtDuration, fmtId, locText, nf } from "@/yard/format";
import { view } from "@/yard/view";
import { searchContainers } from "@/components/yard/SearchBox";

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-hairline/70 py-1.5 text-[13px] last:border-0">
      <dt className="text-slate">{k}</dt>
      <dd className="text-right font-semibold text-ink">{v}</dd>
    </div>
  );
}

const DOT: Record<string, string> = { gate_in: "bg-harbor", assigned: "bg-slate", picked: "bg-signal", placed: "bg-moss", gate_out: "bg-ink", alert: "bg-amber", corrected: "bg-amber", registered: "bg-slate" };

function Timeline({ events }: { events: ContainerEvent[] }) {
  const items = [...events].reverse();
  return (
    <ol className="relative space-y-3 pl-5 before:absolute before:bottom-1 before:left-[5px] before:top-1 before:w-px before:bg-hairline">
      {items.map((e) => (
        <li key={e.id} className="relative">
          <span className={`absolute -left-5 top-1 h-[11px] w-[11px] rounded-full border-2 border-paper ${DOT[e.type] ?? "bg-slate"}`} />
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[13px] font-semibold text-ink">{EVENT_LABEL[e.type]}</p>
            <time className="shrink-0 font-mono text-[10.5px] text-slate tnum">{fmtDateTime(e.ts)}</time>
          </div>
          <p className="text-[12px] leading-snug text-slate">
            {e.from && e.to ? `${locText(e.from)} → ${locText(e.to)}` : e.to ? locText(e.to) : e.note ?? ""}
            {e.craneId ? ` · ${e.craneId}` : ""}{e.truckId ? ` · ${e.truckId}` : ""}
          </p>
          {e.type === "placed" && e.confidence !== undefined ? (
            <p className="text-[11.5px] text-slate">The sensors are {Math.round(e.confidence * 100)}% sure of this spot{e.pos ? ` (measured at ${e.pos.x.toFixed(1)} m east, ${e.pos.y.toFixed(1)} m north, ${e.pos.z.toFixed(1)} m high)` : ""}</p>
          ) : null}
          {e.note && (e.from || e.to) ? <p className="text-[11.5px] text-amber">{e.note.replace("rfid+geometry", "tag read plus crane position").replace(/\brfid\b/gi, "tag read")}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export default function ContainerPage() {
  const params = useParams();
  const nav = useNavigate();
  const id = normalizeContainerId(params.id ?? "");
  const c = useContainer(id);
  const all = useYard((s) => s.containers);
  const allJobs = useYard((s) => s.jobs);
  const [history, setHistory] = useState<ContainerEvent[]>([]);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"history" | "details">("history");
  const stamp = c?.updatedAt ?? 0;

  // highlight + fly the camera as soon as the page opens
  useEffect(() => {
    if (!c) return;
    view.select(c.id, []);
    view.fly("container", c.id);
    return () => view.select(null);
    // only when the id changes: later updates move the beacon by themselves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !!c]);

  useEffect(() => {
    if (!c) return;
    let live = true;
    api.history(c.id).then((h) => live && setHistory(h)).catch(() => {});
    api.detail(c.id).then((d) => { if (live) { setBlockers(d.blockers); view.setBlockers(d.blockers); } }).catch(() => {});
    return () => { live = false; };
  }, [c?.id, stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const jobs: Job[] = useMemo(() => allJobs.filter((j) => j.containerId === id && (j.status === "queued" || j.status === "active")), [allJobs, id]);
  const similar = useMemo(() => (c ? [] : searchContainers(all, id, 5)), [all, c, id]);
  const now = yardNow();

  if (!c) {
    return (
      <SidePanel>
        <Card>
          <Link to="/overview" className="mb-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-slate hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" /> Overview</Link>
          <p className="text-[15px] font-bold text-ink">No container “{params.id}”</p>
          <p className="mt-1 text-[13px] text-slate">The ID is not in the yard inventory{all.size === 0 ? " yet (still connecting)" : ""}.</p>
          {similar.map((s) => <button key={s.id} className="mt-2 block font-mono text-[13px] text-signal underline" onClick={() => nav(`/container/${s.id}`)}>{fmtId(s.id)}</button>)}
        </Card>
      </SidePanel>
    );
  }

  const inYard = c.status === "in_yard";
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const dwell = c.arrivedAt ? now - c.arrivedAt : 0;

  return (
    <>
      <SidePanel>
        <Card>
          <Link to="/overview" className="mb-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-slate hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" /> Overview</Link>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="eyebrow">Container</p>
              <h1 className="font-mono text-[24px] font-bold leading-tight tracking-tight text-ink">{fmtId(c.id)}</h1>
            </div>
            <StatusChip tone={STATUS_TONE[c.status]} pulse={c.status === "on_crane"}>{STATUS_LABEL[c.status]}</StatusChip>
          </div>

          <div className="mt-3 rounded-[12px] border border-signal/30 bg-signal-soft px-3.5 py-3">
            <p className="eyebrow !text-signal">Location</p>
            <p className="font-mono text-[22px] font-bold leading-tight text-ink">{locText(c.location)}</p>
            {c.location.kind === "slot" ? (
              <p className="text-[12px] text-slate">Block {c.location.block} · bay {c.location.bay} · row {c.location.row} · layer {c.location.tier}</p>
            ) : c.planned ? (
              <p className="text-[12px] text-slate">Planned slot {locText({ kind: "slot", ...c.planned })}</p>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} onClick={() => { view.fly("container", c.id); }}><Crosshair className="h-4 w-4" /> Locate in 3D</button>
            {inYard ? (
              <>
                <button type="button" disabled={busy} className={btnGhost} onClick={() => run(() => api.relocate(c.id))}><MoveRight className="h-4 w-4" /> Relocate</button>
                <button type="button" disabled={busy} className={btnGhost} onClick={() => run(() => api.retrieve(c.id))}><LogOut className="h-4 w-4" /> Release to truck</button>
              </>
            ) : null}
          </div>
          {err ? <p className="mt-2 text-[12.5px] text-brick">{err}</p> : null}
          {jobs.length > 0 ? (
            <div className="mt-3 space-y-1">
              {jobs.map((j) => <p key={j.id} className="text-[12.5px] text-slate"><span className="font-semibold text-ink">{j.type.replace("_", " ")}</span> on {j.craneId} → {locText(j.to)} · {j.status}</p>)}
            </div>
          ) : null}
          {blockers.length > 0 && inYard ? (
            <div className="mt-3 rounded-[10px] bg-amber-soft px-3 py-2 text-[12.5px] text-[#7a5206]">
              {blockers.length} container{blockers.length > 1 ? "s" : ""} stacked on top (shown amber). They must be moved before this one can leave.
            </div>
          ) : null}
        </Card>

        <Card>
          <Tabs<"history" | "details"> value={tab} onChange={setTab} tabs={[{ id: "history", label: `Movement history · ${history.filter((e) => e.type !== "registered").length}` }, { id: "details", label: "Details" }]} />
          <div className="mt-3">
            {tab === "history" ? (
              history.length ? <Timeline events={history} /> : <p className="text-[13px] text-slate">Loading…</p>
            ) : (
              <dl>
                <Row k="Size / type" v={`${c.sizeFt} ft · ${c.type}`} />
                <Row k="Category" v={CATEGORY_LABEL[c.category]} />
                <Row k="Line" v={c.line} />
                <Row k="Cargo" v={c.cargo} />
                <Row k="Gross weight" v={`${nf.format(c.weightKg)} kg`} />
                <Row k="RFID tag" v={<span className="font-mono text-[12px]">{c.tag}</span>} />
                {c.arrivedAt ? <Row k="Entered yard" v={`${fmtDateTime(c.arrivedAt)} (${fmtAgo(c.arrivedAt, now)})`} /> : null}
                {c.status === "in_yard" && dwell > 0 ? <Row k="Dwell time" v={fmtDuration(dwell)} /> : null}
                {c.plannedOutAt ? <Row k="Planned departure" v={fmtDateTime(c.plannedOutAt)} /> : null}
              </dl>
            )}
          </div>
        </Card>
      </SidePanel>
    </>
  );
}
