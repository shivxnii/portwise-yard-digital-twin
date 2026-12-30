import { CheckCircle2, TriangleAlert, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { live, useYard } from "@/yard/store";
import { useSensors } from "@/yard/useSensors";
import { Link } from "react-router-dom";

/** One plain sentence answering "is everything OK?" with a colour. */
export function StatusBanner({ className }: { className?: string }) {
  const connected = useYard((s) => s.connected);
  const kpi = useYard((s) => s.kpi);
  const alerts = useYard((s) => s.alerts);
  const mode = useYard((s) => s.mode);
  const { report } = useSensors(4000);
  const bad = report ? report.sensors.filter((s) => s.seen && s.health !== "ok").length : 0;
  const missing = report && mode === "live" ? report.sensors.filter((s) => !s.seen).length : 0;
  const recent = alerts.slice(-30).filter((a) => a.severity !== "info").length;
  const working = [...live.cranes.values()].filter((c) => c.phase !== "idle" && c.phase !== "offline").length;

  let tone: "ok" | "warn" | "off" = "ok";
  let title = "Everything is running normally";
  let detail = kpi ? `${kpi.containersInYard.toLocaleString()} containers in the yard${working ? `, ${working} ${working === 1 ? "crane" : "cranes"} working` : ", cranes waiting for jobs"}.` : "Loading the yard…";
  if (!connected) { tone = "off"; title = "Not connected to the yard server"; detail = "Trying again automatically. Check that the server is running."; }
  else if (mode === "live" && report && report.sensors.every((s) => !s.seen)) { tone = "warn"; title = "No equipment connected yet"; detail = "The yard fills in when your own sensors send data."; }
  else if (bad > 0 || missing > 0) { tone = "warn"; title = bad ? `${bad} ${bad === 1 ? "sensor needs" : "sensors need"} attention` : `${missing} sensors have not reported yet`; detail = "Open the sensor check to see which ones."; }
  else if (recent > 0) { tone = "warn"; title = `${recent} ${recent === 1 ? "thing needs" : "things need"} a look`; detail = "See the bell at the top right for details."; }
  const Icon = tone === "ok" ? CheckCircle2 : tone === "off" ? WifiOff : TriangleAlert;
  return (
    <div role="status" className={cn("flex items-start gap-3 rounded-[14px] border px-3.5 py-3", tone === "ok" && "border-moss/30 bg-moss-soft", tone === "warn" && "border-amber/50 bg-amber-soft", tone === "off" && "border-brick/40 bg-brick-soft", className)}>
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", tone === "ok" && "text-moss", tone === "warn" && "text-[#9A6A08]", tone === "off" && "text-brick")} />
      <div className="min-w-0">
        <p className="text-[14px] font-bold leading-tight text-ink">{title}</p>
        <p className="mt-0.5 text-[12.5px] leading-snug text-slate">{detail}{tone === "warn" && bad + missing > 0 ? <> <Link to="/#sensors" className="font-semibold text-signal underline-offset-2 hover:underline">Check sensors</Link></> : null}</p>
      </div>
    </div>
  );
}
