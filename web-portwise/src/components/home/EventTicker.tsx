import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, LogIn, LogOut, MapPinCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ContainerEvent } from "@shared";
import { cn } from "@/lib/utils";
import { fmtClock, fmtId, locText } from "@/yard/format";
import { useYard } from "@/yard/store";

const ICON: Record<ContainerEvent["type"], { Icon: LucideIcon; tone: string }> = {
  registered: { Icon: CheckCircle2, tone: "bg-pri-soft text-pri-blue" },
  gate_in: { Icon: LogIn, tone: "bg-pri-yellow text-pri-deep" },
  assigned: { Icon: MapPinCheck, tone: "bg-pri-soft text-pri-blue" },
  picked: { Icon: ArrowUpFromLine, tone: "bg-pri-blue text-white" },
  placed: { Icon: ArrowDownToLine, tone: "bg-pri-blue text-white" },
  gate_out: { Icon: LogOut, tone: "bg-pri-yellow text-pri-deep" },
  alert: { Icon: TriangleAlert, tone: "bg-pri-red text-white" },
  corrected: { Icon: TriangleAlert, tone: "bg-pri-redsoft text-pri-red" },
};
const VERB: Partial<Record<ContainerEvent["type"], string>> = { gate_in: "entered at the gate", assigned: "assigned", picked: "lifted", placed: "placed at", gate_out: "left the yard", corrected: "location corrected to" };

/** The newest container events, newest on top. */
export function EventTicker({ rows = 4, className }: { rows?: number; className?: string }) {
  const events = useYard((s) => s.events);
  const list = events.filter((e) => e.type !== "registered").slice(0, rows);
  return (
    <ul className={cn("divide-y divide-white/10", className)} aria-live="off">
      {list.length === 0 && <li className="px-4 py-3 text-[13px] text-white/70">Waiting for the first container movement…</li>}
      {list.map((e) => {
        const { Icon, tone } = ICON[e.type];
        const where = e.type === "placed" || e.type === "assigned" || e.type === "corrected" ? ` ${locText(e.to)}` : e.type === "picked" ? ` ${locText(e.from)}` : "";
        return (
          <li key={e.id} className="flex animate-[pw-rise_0.4s_ease-out] items-center gap-3 px-4 py-2.5">
            <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg", tone)}><Icon className="h-4 w-4" /></span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-white/90"><span className="font-mono font-semibold text-white">{fmtId(e.containerId)}</span> {VERB[e.type] ?? e.type}{where}{e.craneId ? ` · ${e.craneId}` : ""}</span>
            <span className="shrink-0 font-mono text-[11.5px] text-white/60">{fmtClock(e.ts)}</span>
          </li>
        );
      })}
    </ul>
  );
}
