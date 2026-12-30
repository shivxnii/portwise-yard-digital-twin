import { useEffect, useMemo, useRef } from "react";
import { BAYS, BLOCKS, BLOCK_D, BLOCK_W, GATE, ROWS, SPINE_X, TIERS, YARD, type Category } from "@shared";
import { live, useYard } from "@/yard/store";

const CAT_FILL: Record<Category, string> = { import: "#4F83F0", export: "#FFC400", empty: "#9FB6E8", reefer: "#E3262E" };
const CAT_NAME: Record<Category, string> = { import: "Import", export: "Export", empty: "Empty", reefer: "Reefer" };
const MAX_TRUCKS = 14;
const sy = (y: number) => YARD.D - y;

/** Top-down map of the whole yard. Blocks fill with the real stack count; cranes and trucks move with the live poses (updated without React renders). */
export function LiveYardMap({ className }: { className?: string }) {
  const containers = useYard((s) => s.containers);
  const version = useYard((s) => s.version);
  const connected = useYard((s) => s.connected);
  const craneRefs = useRef<Record<string, { bar: SVGRectElement | null; dot: SVGGElement | null; ring: SVGCircleElement | null }>>({});
  const truckRefs = useRef<(SVGGElement | null)[]>([]);

  // stack height per bay and row for every block, from the real inventory
  const { stacks, fill } = useMemo(() => {
    const st: Record<string, Uint8Array> = Object.fromEntries(BLOCKS.map((b) => [b.id, new Uint8Array(BAYS * ROWS)]));
    const n: Record<string, number> = {};
    for (const c of containers.values()) {
      const l = c.location;
      if (l.kind !== "slot" || !st[l.block]) continue;
      const i = c.sizeFt === 20 ? (l.bay - 1) >> 1 : (l.bay - 2) >> 1;
      const r = Math.min(ROWS - 1, Math.max(0, l.row - 1));
      for (let k = 0; k < (c.sizeFt === 40 ? 2 : 1); k++) {
        const idx = Math.min(BAYS - 1, Math.max(0, i + k)) * ROWS + r;
        st[l.block][idx] = Math.max(st[l.block][idx], l.tier);
      }
      n[l.block] = (n[l.block] ?? 0) + (c.sizeFt === 40 ? 2 : 1);
    }
    const cap = BAYS * ROWS * TIERS;
    return { stacks: st, fill: Object.fromEntries(BLOCKS.map((b) => [b.id, Math.min(1, (n[b.id] ?? 0) / cap)])) as Record<string, number> };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, containers]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      for (const b of BLOCKS) {
        const r = craneRefs.current[b.craneId];
        const c = live.cranes.get(b.craneId);
        if (!r || !c) continue;
        const heard = c.lastMsgAt > 0; // draw a crane only once it has really reported
        r.bar?.setAttribute("visibility", heard ? "visible" : "hidden");
        r.dot?.setAttribute("visibility", heard ? "visible" : "hidden");
        r.bar?.setAttribute("x", (c.pos.x - 1.4).toFixed(2));
        r.dot?.setAttribute("transform", `translate(${c.pos.x.toFixed(2)} ${sy(c.pos.y).toFixed(2)})`);
        r.dot?.setAttribute("data-busy", c.locked ? "1" : "0");
        r.ring?.setAttribute("opacity", c.locked ? "1" : "0");
      }
      let i = 0;
      for (const t of live.trucks.values()) {
        const g = truckRefs.current[i++];
        if (!g) break;
        g.setAttribute("transform", `translate(${t.pos.x.toFixed(2)} ${sy(t.pos.y).toFixed(2)}) rotate(${(-t.heading * 180 / Math.PI).toFixed(1)})`);
        g.setAttribute("opacity", "1");
        g.setAttribute("data-load", t.carrying ? "1" : "0");
      }
      for (; i < MAX_TRUCKS; i++) truckRefs.current[i]?.setAttribute("opacity", "0");
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <svg viewBox="-8 -10 302 188" className={className} role="img" aria-label="Live top-down map of the container yard with its cranes and trucks">
      <defs>
        <pattern id="lym-grid" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#fff" strokeOpacity="0.06" strokeWidth="0.4" /></pattern>
        <linearGradient id="lym-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#0A3590" /><stop offset="1" stopColor="#051F57" /></linearGradient>
        <filter id="lym-glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="1.6" /></filter>
      </defs>
      <rect x="-8" y="-10" width="302" height="188" rx="8" fill="url(#lym-bg)" />
      <rect x="-8" y="-10" width="302" height="188" rx="8" fill="url(#lym-grid)" />
      <rect x="0" y="0" width={YARD.W} height={YARD.D} rx="3" fill="none" stroke="#fff" strokeOpacity="0.28" strokeDasharray="2 2" strokeWidth="0.5" />
      {/* spine road */}
      <rect x={SPINE_X - 4} y="0" width="8" height={YARD.D} fill="#fff" fillOpacity="0.07" />
      <line x1={SPINE_X} y1="2" x2={SPINE_X} y2={YARD.D - 2} stroke="#fff" strokeOpacity="0.35" strokeDasharray="3 3" strokeWidth="0.5" />

      {BLOCKS.map((b) => {
        const f = fill[b.id] ?? 0;
        const top = sy(b.y0 + BLOCK_D);
        return (
          <g key={b.id}>
            <rect x={b.x0 - 1.5} y={top - 1.5} width={BLOCK_W + 3} height={BLOCK_D + 3} rx="2.5" fill="#fff" fillOpacity="0.07" stroke="#fff" strokeOpacity="0.22" strokeWidth="0.4" />
            {/* one cell per bay and row; the stronger the colour, the higher the stack */}
            {Array.from(stacks[b.id], (h, k) => {
              const i = Math.floor(k / ROWS), r = k % ROWS;
              const cw = BLOCK_W / BAYS, ch = BLOCK_D / ROWS;
              return <rect key={k} x={b.x0 + i * cw + 0.2} y={top + (ROWS - 1 - r) * ch + 0.2} width={cw - 0.4} height={ch - 0.4} rx="0.4" fill={h ? CAT_FILL[b.category] : "#fff"} fillOpacity={h ? 0.35 + 0.65 * (h / TIERS) : 0.05} />;
            })}
            <text x={b.x0 + 1} y={top - 4.2} fontSize="6.4" fontWeight="800" fill="#fff" fontFamily="inherit">Block {b.id}</text>
            <text x={b.x0 + BLOCK_W} y={top - 4.2} textAnchor="end" fontSize="5" fill="#fff" fillOpacity="0.7" fontFamily="inherit">{CAT_NAME[b.category]} · {Math.round(f * 100)}%</text>
          </g>
        );
      })}

      {/* cranes: gantry bar across the block, spreader dot at the live position */}
      {BLOCKS.map((b) => (
        <g key={b.craneId}>
          <rect ref={(el) => { (craneRefs.current[b.craneId] ??= { bar: null, dot: null, ring: null }).bar = el; }} x={b.x0 + BLOCK_W / 2 - 1.4} y={sy(b.y0 + BLOCK_D) - 2.5} width="2.8" height={BLOCK_D + 5} rx="1" fill="#E3262E" stroke="#fff" strokeWidth="0.4" />
          <g ref={(el) => { (craneRefs.current[b.craneId] ??= { bar: null, dot: null, ring: null }).dot = el; }} transform={`translate(${b.x0 + BLOCK_W / 2} ${sy(b.y0 + BLOCK_D / 2)})`}>
            <circle ref={(el) => { (craneRefs.current[b.craneId] ??= { bar: null, dot: null, ring: null }).ring = el; }} r="5.2" fill="#FFC400" fillOpacity="0.45" filter="url(#lym-glow)" opacity="0" />
            <rect x="-3.4" y="-2.4" width="6.8" height="4.8" rx="1" fill="#FFC400" stroke="#072B78" strokeWidth="0.6" />
          </g>
        </g>
      ))}

      {/* gate */}
      <g transform={`translate(${GATE.x} ${sy(GATE.y)})`}>
        <rect x="-11" y="-1" width="22" height="5.5" rx="1.5" fill="#FFC400" />
        <text y="3" textAnchor="middle" fontSize="4" fontWeight="800" fill="#072B78" fontFamily="inherit">RFID GATE</text>
        <circle r="9" cy="1.5" fill="none" stroke="#FFC400" strokeOpacity="0.6" strokeWidth="0.5" style={{ transformBox: "fill-box", transformOrigin: "center" }} className="pw-ping-svg" />
      </g>

      {/* trucks (pool) */}
      {Array.from({ length: MAX_TRUCKS }, (_, i) => (
        <g key={i} ref={(el) => { truckRefs.current[i] = el; }} opacity="0">
          <rect x="-6" y="-2" width="12" height="4" rx="0.9" fill="#fff" stroke="#072B78" strokeWidth="0.4" />
          <rect x="-5" y="-1.3" width="7.6" height="2.6" rx="0.5" className="pw-truck-load" />
          <rect x="3" y="-1.6" width="3" height="3.2" rx="0.6" fill="#E3262E" />
        </g>
      ))}

      <g transform="translate(0 172)" fontFamily="inherit" fontSize="5" fill="#fff" fillOpacity="0.85">
        <circle cx="3" cy="-1.6" r="1.5" fill="#E3262E" /><text x="7" y="0">crane</text>
        <rect x="26" y="-3.4" width="3.4" height="3.4" rx="0.8" fill="#FFC400" /><text x="32" y="0">spreader</text>
        <rect x="62" y="-3.4" width="6" height="3.4" rx="0.8" fill="#fff" /><text x="71" y="0">truck</text>
      </g>
      {!connected && <text x={YARD.W / 2} y={YARD.D / 2} textAnchor="middle" fontSize="8" fill="#fff" fillOpacity="0.8" fontFamily="inherit">Waiting for the server…</text>}
    </svg>
  );
}
