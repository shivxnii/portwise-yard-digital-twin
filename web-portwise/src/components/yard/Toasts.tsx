import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { Alert } from "@shared";
import { cn } from "@/lib/utils";
import { useYard } from "@/yard/store";
import { view } from "@/yard/view";
import { fmtId } from "@/yard/format";

interface Item { alert: Alert; until: number }

/** Corner pop-ups for new alerts. Which ones appear is a setting; the bell keeps the full list either way. */
export function Toasts() {
  const alerts = useYard((s) => s.alerts);
  const connected = useYard((s) => s.connected);
  const nav = useNavigate();
  const [items, setItems] = useState<Item[]>([]);
  const seen = useRef<number | null>(null); // highest alert id already handled; null until the first snapshot arrives

  useEffect(() => {
    if (!connected) return;
    const top = alerts.reduce((m, a) => Math.max(m, a.id), 0);
    // the first snapshot (or a reconnect to a restarted server) only sets the baseline: old alerts are not announced
    if (seen.current === null || top < seen.current) { seen.current = top; return; }
    const fresh = alerts.filter((a) => a.id > (seen.current ?? 0));
    if (!fresh.length) return;
    seen.current = top;
    const level = view.get().toasts;
    const shown = fresh.filter((a) => level === "all" || (level === "important" && a.severity !== "info"));
    if (!shown.length) return;
    const now = Date.now();
    setItems((cur) => [...cur, ...shown.map((alert) => ({ alert, until: now + (alert.severity === "critical" ? 12000 : 7000) }))].slice(-4));
  }, [alerts, connected]);

  useEffect(() => {
    if (!items.length) return;
    const id = setInterval(() => setItems((cur) => { const n = cur.filter((i) => i.until > Date.now()); return n.length === cur.length ? cur : n; }), 500);
    return () => clearInterval(id);
  }, [items.length]);

  if (!items.length) return null;
  return (
    <div className="pointer-events-none absolute bottom-20 right-3 z-40 flex w-[min(340px,calc(100vw-24px))] flex-col gap-2" role="status" aria-live="polite">
      {items.map(({ alert: a }) => (
        <div key={a.id} className={cn("panel pointer-events-auto flex items-start gap-2.5 border-l-4 p-3", a.severity === "critical" ? "border-l-brick" : a.severity === "warn" ? "border-l-amber" : "border-l-harbor")}>
          <button type="button" disabled={!a.containerId} onClick={() => a.containerId && nav(`/container/${a.containerId}`)} className="min-w-0 flex-1 text-left">
            <span className="block text-[12.5px] font-bold text-ink">{a.code.replace(/_/g, " ").toLowerCase()}{a.containerId ? <span className="ml-1.5 font-mono font-medium text-slate">{fmtId(a.containerId)}</span> : null}</span>
            <span className="block text-[12px] leading-snug text-slate">{a.message}</span>
          </button>
          <button type="button" aria-label="Dismiss" className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-slate hover:bg-sand" onClick={() => setItems((cur) => cur.filter((i) => i.alert.id !== a.id))}><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
    </div>
  );
}
