import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BAYS, BLOCKS, BLOCK_BY_ID, ROWS, TIERS, bayLabel } from "@shared";
import { cn } from "@/lib/utils";
import { Card, SidePanel, Stat } from "@/components/yard/layout";
import { ProgressBar } from "@/components/hud/primitives";
import { Hint, Term } from "@/components/hud/Hint";
import { api } from "@/yard/api";
import { useYard } from "@/yard/store";
import { CATEGORY_LABEL, fmtId } from "@/yard/format";
import { view } from "@/yard/view";

type Cell = { i: number; r: number; t: number; id: string };

/** Bay plan of one block: top-down stack heights, and a side cross-section of a chosen row. */
export default function YardPage() {
  const { blockId } = useParams();
  const nav = useNavigate();
  const block = BLOCK_BY_ID[(blockId ?? "").toUpperCase()] ?? null;
  const version = useYard((s) => s.version);
  const containers = useYard((s) => s.containers);
  const kpi = useYard((s) => s.kpi);
  const [cells, setCells] = useState<Cell[]>([]);
  const [row, setRow] = useState(0);

  useEffect(() => { view.select(null); if (block) view.fly("block", block.id); else view.fly("overview"); }, [block?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // refresh the bay plan at most every 1.5 s while the yard changes
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setTimeout(() => setTick((n) => n + 1), 1500); return () => clearTimeout(t); }, [version]);
  useEffect(() => {
    if (!block) return;
    let alive = true;
    api.block(block.id).then((r) => alive && setCells(r.cells)).catch(() => {});
    return () => { alive = false; };
  }, [block?.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const grid = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cells) m.set(`${c.i}:${c.r}:${c.t}`, c.id);
    return m;
  }, [cells]);
  const height = (i: number, r: number) => { let h = 0; for (let t = 0; t < TIERS; t++) if (grid.has(`${i}:${r}:${t}`)) h = t + 1; return h; };

  if (!block) {
    return (
      <SidePanel>
        <Card title="Pick a storage block">
          <p className="mb-2 text-[12.5px] leading-snug text-slate">The yard is split into six blocks, each a grid of storage spots. Pick one to see what is stored where, bay by bay.</p>
          <ul className="space-y-1">
            {BLOCKS.map((b) => {
              const s = kpi?.blocks.find((x) => x.id === b.id);
              return (
                <li key={b.id}>
                  <Link to={`/yard/${b.id}`} className="block rounded-[10px] px-3 py-2.5 hover:bg-sand">
                    <span className="flex items-center justify-between">
                      <span className="text-[14px] font-semibold text-ink">Block {b.id} <span className="font-normal text-slate">· {CATEGORY_LABEL[b.category]}</span></span>
                      <span className="text-[12px] font-semibold text-slate tnum">{s ? `${Math.round(s.fill * 100)}% full` : ""}</span>
                    </span>
                    <ProgressBar value={s?.fill ?? 0} tone={(s?.fill ?? 0) > 0.85 ? "brick" : (s?.fill ?? 0) > 0.65 ? "amber" : "moss"} className="mt-1.5" height="h-1.5" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      </SidePanel>
    );
  }

  const s = kpi?.blocks.find((x) => x.id === block.id);
  const shade = ["bg-sand/60", "bg-harbor/25", "bg-harbor/45", "bg-harbor/65", "bg-ink/80"];
  return (
    <>
      <SidePanel wide>
        <Card>
          <div className="mb-3 flex flex-wrap gap-1">
            {BLOCKS.map((b) => (
              <Link key={b.id} to={`/yard/${b.id}`} className={cn("rounded-[9px] px-3 py-1.5 text-[13px] font-semibold", b.id === block.id ? "bg-ink text-paper" : "bg-sand text-ink hover:bg-hairline")}>{b.id}</Link>
            ))}
          </div>
          <h1 className="text-[20px] font-extrabold text-ink">Block {block.id} <span className="text-[14px] font-medium text-slate">· {CATEGORY_LABEL[block.category]} · crane {block.craneId}</span></h1>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Stat label="Full" value={s ? `${Math.round(s.fill * 100)}%` : "-"} />
            <Stat label={<Term k="teu" />} value={s ? `${s.teu}/${s.capacityTeu}` : "-"} sub="spaces used" />
            <Stat label="Layout" value={`${BAYS}×${ROWS}×${TIERS}`} sub="bays × rows × layers" />
          </div>
        </Card>

        <Card title={<>Top view: how high each stack is <Hint text="Looking down on the block. Each square is one storage spot and the number is how many containers are stacked there. The darker the square, the taller the stack. Click a row to see it from the side." label="the top view" /></>}>
          <div className="overflow-x-auto scroll-thin">
            <div className="inline-block min-w-full">
              <div className="grid gap-[2px]" style={{ gridTemplateColumns: `22px repeat(${BAYS}, minmax(20px, 1fr))` }}>
                <span />
                {Array.from({ length: BAYS }, (_, i) => <span key={i} className="text-center font-mono text-[9.5px] text-slate">{bayLabel(i, 20)}</span>)}
                {Array.from({ length: ROWS }, (_, r) => (
                  <div key={r} className="contents">
                    <button type="button" onClick={() => setRow(r)} className={cn("font-mono text-[10.5px]", row === r ? "font-bold text-signal" : "text-slate")}>{r + 1}</button>
                    {Array.from({ length: BAYS }, (_, i) => {
                      const h = height(i, r);
                      return <button key={i} type="button" onClick={() => setRow(r)} className={cn("grid h-6 place-items-center rounded-[4px] font-mono text-[10px]", shade[h], h >= 3 ? "text-paper" : "text-ink", row === r && "ring-1 ring-signal")}>{h || ""}</button>;
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <p className="mt-2 text-[11.5px] text-slate">Each column is one 20 ft bay (odd bay numbers). A 40 ft container takes up two neighbouring columns.</p>
        </Card>

        <Card title={`Side view of row ${row + 1} (layer 1 is the ground)`}>
          <div className="overflow-x-auto scroll-thin">
            <div className="grid gap-[2px]" style={{ gridTemplateColumns: `22px repeat(${BAYS}, minmax(24px, 1fr))` }}>
              {Array.from({ length: TIERS }, (_, k) => TIERS - 1 - k).map((t) => (
                <div key={t} className="contents">
                  <span className="grid place-items-center font-mono text-[10.5px] text-slate">{t + 1}</span>
                  {Array.from({ length: BAYS }, (_, i) => {
                    const id = grid.get(`${i}:${row}:${t}`);
                    const c = id ? containers.get(id) : undefined;
                    return (
                      <button
                        key={i}
                        type="button"
                        disabled={!id}
                        title={id ? fmtId(id) : undefined}
                        onClick={() => id && nav(`/container/${id}`)}
                        className={cn("h-8 truncate rounded-[4px] px-0.5 font-mono text-[8.5px] leading-none", id ? "bg-harbor/70 text-paper hover:bg-signal" : "bg-sand/50")}
                      >
                        {c ? c.id.slice(-5, -1) : ""}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </Card>
      </SidePanel>
    </>
  );
}
