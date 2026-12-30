import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/hud/primitives";
import type { Tone } from "@/components/hud/primitives";
import { Card, SidePanel, btnGhost } from "@/components/yard/layout";
import { api } from "@/yard/api";
import { useYard, yardNow } from "@/yard/store";
import { fmtAgo, fmtClock } from "@/yard/format";
import { Hint } from "@/components/hud/Hint";
import { ChevronDown } from "lucide-react";

const HEALTH_WORD: Record<string, string> = { ok: "Working", degraded: "Slow", offline: "Silent" };
const KIND_WORD: Record<string, string> = { "crane-node": "Crane controller board", "gate-reader": "Gate tag reader", "truck-tag": "Truck position tag" };
/** "esp32-rtg-c" -> "Crane C", "gate-in-1" -> "Entry gate", "uwb-t-101" -> "Truck 101". */
function niceName(id: string): string {
  let m = /rtg-([a-f])/i.exec(id); if (m) return `Crane ${m[1].toUpperCase()}`;
  if (/^gate-?in/i.test(id)) return "Entry gate"; if (/^gate-?out/i.test(id)) return "Exit gate";
  m = /(\d{3,})/.exec(id); if (/^uwb/i.test(id) && m) return `Truck ${m[1]}`;
  return id;
}

const TYPES = ["all", "encoder", "imu", "uwb", "hoist", "spreader", "rfid", "heartbeat"] as const;
const HEALTH: Record<string, Tone> = { ok: "moss", degraded: "amber", offline: "brick" };

function Slider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between text-[12.5px]"><span className="text-slate">{label}</span><span className="font-mono font-semibold text-ink tnum">{value}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="mt-1 w-full accent-[#0B3FA8]" />
    </label>
  );
}

const EXAMPLES = `# any device can send JSON over HTTP (batches allowed)
POST /api/ingest        { "type":"encoder", "dev":"RTG-A", "ts":1736000000000, ... }

# or keep a WebSocket open (lowest latency)
ws://<server>:8787/ingest

# gate reader (RFID portal)
{ "type":"rfid", "dev":"gate-in-1", "reader":"gate-in-1",
  "location":"gate-in", "tag":"E2801160..." }`;

export default function DevicesPage() {
  const devices = useYard((s) => s.devices);
  const sim = useYard((s) => s.sim);
  const mode = useYard((s) => s.mode);
  const [type, setType] = useState<(typeof TYPES)[number]>("all");
  const [log, setLog] = useState<Awaited<ReturnType<typeof api.rawLog>>>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => api.rawLog().then((m) => alive && setLog(m)).catch(() => {});
    load();
    const id = setInterval(load, 1500);
    return () => { alive = false; clearInterval(id); };
  }, []);
  // truck tags that stopped reporting are just trucks that left, so they are summarised instead of listed
  const shown = devices.filter((d) => d.kind !== "truck-tag" || d.health !== "offline");
  const hidden = devices.length - shown.length;
  const rows = log.filter((r) => type === "all" || (r.msg as { type?: string }).type === type).slice(0, 40);
  const now = yardNow();

  return (
    <>
      <SidePanel wide>
        <Card title={<>Connected devices <Hint text="Every electronic box that sends readings to the yard. If a device shows Silent, it is off, out of Wi-Fi range, or unplugged." label="devices" /></>}>
          <p className="mb-2.5 text-[12.5px] leading-snug text-slate">These are the small boards, readers and tags that feed the live 3D yard. Green means they are reporting normally.</p>
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-[10.5px] uppercase tracking-wider text-slate"><th className="pb-1.5 font-semibold">Device</th><th className="pb-1.5 font-semibold">Source</th><th className="pb-1.5 text-right font-semibold">Updates / s</th><th className="pb-1.5 text-right font-semibold">Status</th></tr></thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className="border-t border-hairline/70">
                  <td className="py-1.5"><span className="font-semibold text-ink">{niceName(d.id)}</span><span className="block text-[11px] text-slate">{KIND_WORD[d.kind] ?? d.kind} · {d.id} · {fmtAgo(d.lastSeenAt, now)}</span></td>
                  <td className="py-1.5 text-slate">{d.mode === "simulated" ? "Practice" : "Real"}</td>
                  <td className="py-1.5 text-right font-mono tnum">{d.msgRate.toFixed(1)}</td>
                  <td className="py-1.5 text-right"><StatusChip tone={HEALTH[d.health]}>{HEALTH_WORD[d.health] ?? d.health}</StatusChip></td>
                </tr>
              ))}
              {shown.length === 0 ? <tr><td colSpan={4} className="py-2 text-slate">No device has reported yet. Once your boards are switched on and connected, they appear here.</td></tr> : null}
            </tbody>
          </table>
          {hidden > 0 ? <p className="mt-2 text-[11.5px] text-slate">{hidden} truck tags that left the yard are not listed.</p> : null}
        </Card>

        <Card title="For engineers: raw sensor messages" action={<button type="button" aria-expanded={showRaw} onClick={() => setShowRaw((v) => !v)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-signal">{showRaw ? "Hide" : "Show"}<ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showRaw && "rotate-180")} /></button>}>
          {showRaw ? <>
          <div className="mb-2 flex flex-wrap gap-1">
            {TYPES.map((t) => <button key={t} type="button" onClick={() => setType(t)} className={cn("rounded-full px-2.5 py-1 text-[11.5px] font-semibold", type === t ? "bg-ink text-paper" : "bg-sand text-slate hover:text-ink")}>{t}</button>)}
          </div>
          <ul className="scroll-thin max-h-[340px] divide-y divide-hairline/60 overflow-y-auto font-mono text-[11px]">
            {rows.map((r, k) => (
              <li key={`${r.ts}-${k}`}>
                <button type="button" onClick={() => setOpen(open === k ? null : k)} className="flex w-full items-baseline gap-2 py-1.5 text-left">
                  <span className="text-slate tnum">{fmtClock(r.ts)}</span>
                  <span className={cn("font-semibold", r.ok ? "text-ink" : "text-brick")}>{String((r.msg as { type?: string }).type ?? "?")}</span>
                  <span className="truncate text-slate">{String((r.msg as { dev?: string }).dev ?? "")}{r.ok ? "" : ` · rejected: ${r.error}`}</span>
                </button>
                {open === k ? <pre className="mb-1.5 overflow-x-auto rounded-md bg-canvas p-2 text-[10.5px] leading-snug text-ink">{JSON.stringify(r.msg, null, 1)}</pre> : null}
              </li>
            ))}
            {rows.length === 0 ? <li className="py-2 font-sans text-[13px] text-slate">No messages yet.</li> : null}
          </ul>
          </> : <p className="text-[12.5px] text-slate">The exact messages the devices send, one line each. Only needed when you are setting up or debugging hardware.</p>}
        </Card>
      </SidePanel>

      <SidePanel side="right">
        <Card title="Practice mode">
          <p className="text-[13px] leading-snug text-slate">{mode === "sim" ? "The yard is being driven by a built-in simulator, so nothing here is real equipment. You can change its speed and even make it misbehave on purpose in Settings." : "The simulator is off. Everything you see comes from real equipment."}</p>
          <Link to="/settings" className={`${btnGhost} mt-3`}>Open practice settings</Link>
        </Card>
        <Card title="Connect real equipment">
          <p className="text-[13px] leading-snug text-slate">The Connect page walks you through it step by step: where to send the data, whether each sensor is reporting, and whether the crane appears in the right place.</p>
          <Link to="/connect" className={`${btnGhost} mt-3`}>Open the Connect guide</Link>
          <p className="mb-1 mt-4 text-[11px] font-bold uppercase tracking-wider text-slate">For engineers</p>
          <pre className="overflow-x-auto rounded-md bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">{EXAMPLES}</pre>
          <p className="mt-2 text-[12px] text-slate">Switch the server to <code className="font-mono">YARD_MODE=live</code> to stop the built-in simulator. The same messages are what the simulator produces now. See <code className="font-mono">docs/sensor-protocol.md</code>.</p>
        </Card>
      </SidePanel>
    </>
  );
}
