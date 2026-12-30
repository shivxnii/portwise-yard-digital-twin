import { useEffect, useRef } from "react";
import type { Pt } from "../tracking/grid";
import { AreaState, fromRoom, roomFrame, toRoom } from "../tracking/area";

/* Boundary-area map. When the corners are registered it is drawn in the ROOM frame: the origin corner at the bottom-left, the origin edge along the bottom,
 * the area growing upward. This view is not clamped to the 1200 mm floor, so it shows where the phone really is, even beyond the registered boundary. */
export default function AreaMap({ area, pos, heading, include, onTap }: { area: AreaState; pos: Pt | null; heading: number | null; include?: Pt[]; onTap?: (p: Pt) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), tf = useRef<{ S: number; k: number; cx: number; cy: number; f: ReturnType<typeof roomFrame> } | null>(null), key = JSON.stringify([area, pos && [Math.round(pos.x), Math.round(pos.y)], heading && Math.round(heading), include]);
  useEffect(() => {
    const c = ref.current; if (!c) return; const g = c.getContext("2d")!, S = 360, f = roomFrame(area.corners, area.origin);
    const T = (p: Pt) => (f ? (({ u, v }) => ({ x: u, y: v }))(toRoom(f, p)) : { x: p.x, y: p.y });
    const cs = area.corners.map(T), ms = area.marks.map(T), me = pos ? T(pos) : null;
    const all = [...cs, ...ms, ...(me ? [me] : []), ...(!f && include ? include : [])]; if (!all.length) all.push({ x: 0, y: 0 }, { x: 1200, y: 1200 });
    let x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x)), y0 = Math.min(...all.map((p) => p.y)), y1 = Math.max(...all.map((p) => p.y));
    const span = Math.max(x1 - x0, y1 - y0, 300), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, M = 34, k = (S - 2 * M) / (span * 1.1);
    tf.current = { S, k, cx, cy, f };
    const X = (x: number) => S / 2 + (x - cx) * k, Y = (y: number) => S / 2 - (y - cy) * k;
    g.setTransform(c.width / S, 0, 0, c.width / S, 0, 0); g.clearRect(0, 0, S, S); g.fillStyle = "#0b0e13"; g.fillRect(0, 0, S, S);
    g.strokeStyle = "rgba(148,163,184,.15)"; g.lineWidth = 1; // 100 mm grid
    for (let v = Math.floor((cx - span) / 100) * 100; v < cx + span; v += 100) { g.beginPath(); g.moveTo(X(v), 0); g.lineTo(X(v), S); g.stroke(); }
    for (let v = Math.floor((cy - span) / 100) * 100; v < cy + span; v += 100) { g.beginPath(); g.moveTo(0, Y(v)); g.lineTo(S, Y(v)); g.stroke(); }
    if (cs.length >= 2) {
      g.beginPath(); cs.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y)))); if (cs.length === 4) g.closePath();
      if (cs.length === 4) { g.fillStyle = "rgba(56,189,248,.12)"; g.fill(); }
      g.strokeStyle = "#38bdf8"; g.lineWidth = 2; g.stroke();
      const o = cs[area.origin], n = cs[(area.origin + 1) % cs.length]; // the ONE edge all measurements refer to
      g.strokeStyle = "#f59e0b"; g.lineWidth = 4; g.beginPath(); g.moveTo(X(o.x), Y(o.y)); g.lineTo(X(n.x), Y(n.y)); g.stroke();
    }
    if (ms.length > 1) { g.setLineDash([5, 5]); g.strokeStyle = "rgba(226,232,240,.7)"; g.lineWidth = 1.5; g.beginPath(); ms.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y)))); g.stroke(); g.setLineDash([]); }
    g.font = "bold 12px system-ui,sans-serif";
    cs.forEach((p, i) => { g.fillStyle = i === area.origin ? "#f59e0b" : "#38bdf8"; g.beginPath(); g.arc(X(p.x), Y(p.y), 6, 0, 7); g.fill(); g.fillStyle = "#e2e8f0"; g.fillText(`C${i + 1}${i === area.origin ? " (origin)" : ""}`, X(p.x) + 9, Y(p.y) - 8); });
    ms.forEach((p, i) => { g.fillStyle = "#0b0e13"; g.strokeStyle = "#e2e8f0"; g.lineWidth = 2; g.fillRect(X(p.x) - 8, Y(p.y) - 8, 16, 16); g.strokeRect(X(p.x) - 8, Y(p.y) - 8, 16, 16); g.fillStyle = "#e2e8f0"; g.textAlign = "center"; g.fillText(`M${i + 1}`, X(p.x), Y(p.y) + 4); g.textAlign = "start"; });
    if (me) {
      g.fillStyle = "#4ade80"; g.beginPath(); g.arc(X(me.x), Y(me.y), 7, 0, 7); g.fill(); g.strokeStyle = "#000"; g.lineWidth = 2; g.stroke();
      if (heading !== null) { const h = (heading * Math.PI) / 180, d = { x: Math.sin(h), y: Math.cos(h) }, a = f ? { x: d.x * f.ux + d.y * f.uy, y: d.x * f.vx + d.y * f.vy } : d; g.strokeStyle = "#4ade80"; g.lineWidth = 3; g.beginPath(); g.moveTo(X(me.x), Y(me.y)); g.lineTo(X(me.x) + a.x * 22, Y(me.y) - a.y * 22); g.stroke(); }
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Tap on the map -> floor position in mm (the inverse of the drawing transform). */
  const tap = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = ref.current, m = tf.current; if (!c || !m || !onTap) return;
    const r = c.getBoundingClientRect(), lx = ((e.clientX - r.left) / r.width) * m.S, ly = ((e.clientY - r.top) / r.height) * m.S;
    const u = m.cx + (lx - m.S / 2) / m.k, v = m.cy - (ly - m.S / 2) / m.k;
    onTap(m.f ? fromRoom(m.f, u, v) : { x: u, y: v });
  };
  return <canvas ref={ref} width={720} height={720} onClick={tap} className="a-canvas" style={{ cursor: onTap ? "crosshair" : "default" }} />;
}
