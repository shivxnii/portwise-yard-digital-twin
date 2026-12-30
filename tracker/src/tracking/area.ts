import type { Pt } from "./grid";

/*
 * BOUNDARY AREA + ONE ORIGIN EDGE FOR ALL MEASUREMENTS
 *
 * 1. Walk the phone to each of the 4 corner ("edge") points of the area and press Register. Every corner is stored with the position the
 *    tracker estimated there AND the acceleration values at that moment (live reading, size of the push that brought the phone there).
 * 2. Pick ONE corner as the origin. The room frame is built from it: u runs along the edge origin -> next corner, v runs from that edge
 *    into the area. Every measurement point (M) is then reported only against this one edge: u = along the edge, v = distance from the edge.
 * 3. Optional closure: walk back to corner 1 and press "Close loop". The leftover gap is drift; it is spread over the corners
 *    in proportion to the distance walked (compass rule).
 *
 * All positions are in the tracker's floor frame (mm). Nothing here touches the sensors; it is plain geometry so it can be tested.
 */
export interface CornerAcc { x: number | null; y: number | null; z: number | null; mag: number | null; source: string; peak: number | null; push: number | null; scale: number }
export interface Corner { id: number; x: number; y: number; at: number; acc: CornerAcc }
export interface Mark { id: number; x: number; y: number; u: number; v: number; dist: number; inside: boolean; edge: number; at: number }
export interface AreaState { corners: Corner[]; origin: number; marks: Mark[]; closed: { gapMm: number; at: number } | null }
export interface Frame { o: Pt; ux: number; uy: number; vx: number; vy: number }

const KEY = "imu-tracker.area.v1";
const EMPTY: AreaState = { corners: [], origin: 0, marks: [], closed: null };

/** Room frame at the origin corner: u along origin -> next corner, v perpendicular, on the side where the other corners are. Null until two corners exist. */
export function roomFrame(c: Pt[], origin: number): Frame | null {
  if (c.length < 2 || origin < 0 || origin >= c.length) return null;
  const o = c[origin], n = c[(origin + 1) % c.length], L = Math.hypot(n.x - o.x, n.y - o.y); if (L < 1) return null;
  const ux = (n.x - o.x) / L, uy = (n.y - o.y) / L; let vx = -uy, vy = ux;
  let side = 0; c.forEach((q, i) => { if (i !== origin && i !== (origin + 1) % c.length) side += (q.x - o.x) * vx + (q.y - o.y) * vy; });
  if (side < 0) { vx = -vx; vy = -vy; }
  return { o: { ...o }, ux, uy, vx, vy };
}
export const toRoom = (f: Frame, p: Pt): { u: number; v: number } => ({ u: (p.x - f.o.x) * f.ux + (p.y - f.o.y) * f.uy, v: (p.x - f.o.x) * f.vx + (p.y - f.o.y) * f.vy });
export const fromRoom = (f: Frame, u: number, v: number): Pt => ({ x: f.o.x + u * f.ux + v * f.vx, y: f.o.y + u * f.uy + v * f.vy });
export function polyArea(c: Pt[]): number { let a = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; a += p.x * q.y - q.x * p.y; } return Math.abs(a) / 2; }
export function perimeter(c: Pt[]): number { let L = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; L += Math.hypot(q.x - p.x, q.y - p.y); } return L; }
export function inside(c: Pt[], p: Pt): boolean {
  if (c.length < 3) return false; let r = false;
  for (let i = 0, j = c.length - 1; i < c.length; j = i++) { const a = c[i], b = c[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) r = !r; }
  return r;
}
/** Distance from p to the nearest side of the polygon (mm), and which side (0 = corner 1 -> corner 2, ...). */
export function edgeDist(c: Pt[], p: Pt): { d: number; side: number } {
  let best = Infinity, side = 0;
  for (let i = 0; i < c.length; i++) {
    const a = c[i], b = c[(i + 1) % c.length], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)); if (d < best) { best = d; side = i; }
  }
  return { d: best, side };
}
/** Compass-rule closure: `end` is where the phone believes it is after walking back to corner 1. The gap end - corner1 is removed from corners 2..n in proportion to the distance walked. */
export function compassAdjust(c: Pt[], end: Pt): Pt[] {
  if (c.length < 3) return c.map((p) => ({ ...p }));
  const legs = c.map((p, i) => (i === 0 ? 0 : Math.hypot(p.x - c[i - 1].x, p.y - c[i - 1].y))), last = Math.hypot(end.x - c[c.length - 1].x, end.y - c[c.length - 1].y), tot = legs.reduce((a, b) => a + b, 0) + last || 1;
  const ex = end.x - c[0].x, ey = end.y - c[0].y; let run = 0;
  return c.map((p, i) => { run += legs[i]; const w = run / tot; return i === 0 ? { ...p } : { x: p.x - ex * w, y: p.y - ey * w }; });
}
/** Width/depth of the area measured in the room frame (mean of the two parallel sides each). */
export function sides(c: Pt[], origin: number): { w: number; d: number } | null {
  if (c.length !== 4) return null; const s = (i: number) => Math.hypot(c[(i + 1) % 4].x - c[i].x, c[(i + 1) % 4].y - c[i].y), a = origin;
  return { w: (s(a) + s((a + 2) % 4)) / 2, d: (s((a + 1) % 4) + s((a + 3) % 4)) / 2 };
}

class AreaStore {
  private st: AreaState = load(); private ls = new Set<() => void>();
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  getSnapshot = () => this.st;
  private set(p: Partial<AreaState>) { this.st = { ...this.st, ...p }; try { localStorage.setItem(KEY, JSON.stringify(this.st)); } catch { /* ignore */ } this.ls.forEach((l) => l()); }
  frame(): Frame | null { return roomFrame(this.st.corners, this.st.origin); }
  addCorner(p: Pt, acc: CornerAcc): boolean {
    if (this.st.corners.length >= 4) return false;
    this.set({ corners: [...this.st.corners, { id: this.st.corners.length + 1, x: p.x, y: p.y, at: Date.now(), acc }], closed: null }); return true;
  }
  undoCorner() { this.set({ corners: this.st.corners.slice(0, -1), marks: [], closed: null, origin: Math.min(this.st.origin, Math.max(0, this.st.corners.length - 2)) }); }
  setOrigin(i: number) { if (i >= 0 && i < this.st.corners.length) this.set({ origin: i, marks: this.st.marks.map((m) => this.reproject(m, i)) }); }
  private reproject(m: Mark, origin = this.st.origin): Mark { const f = roomFrame(this.st.corners, origin); if (!f) return m; const r = toRoom(f, m); return { ...m, u: r.u, v: r.v, dist: Math.hypot(r.u, r.v) }; }
  /** Replace the corners (after closure) and re-express the marks. */
  closeLoop(end: Pt): number | null {
    const c = this.st.corners; if (c.length < 4) return null;
    const gap = Math.hypot(end.x - c[0].x, end.y - c[0].y), adj = compassAdjust(c, end);
    const corners = c.map((q, i) => ({ ...q, x: adj[i].x, y: adj[i].y }));
    this.st = { ...this.st, corners }; this.set({ corners, marks: this.st.marks.map((m) => this.reproject(m)), closed: { gapMm: gap, at: Date.now() } }); return gap;
  }
  mark(p: Pt): Mark | null {
    const f = this.frame(); if (!f || this.st.corners.length < 4) return null;
    const r = toRoom(f, p), pts = this.st.corners, e = edgeDist(pts, p), m: Mark = { id: this.st.marks.length + 1, x: p.x, y: p.y, u: r.u, v: r.v, dist: Math.hypot(r.u, r.v), inside: inside(pts, p), edge: e.d, at: Date.now() };
    this.set({ marks: [...this.st.marks, m] }); return m;
  }
  undoMark() { this.set({ marks: this.st.marks.slice(0, -1) }); }
  clearMarks() { this.set({ marks: [] }); }
  clear() { this.set({ ...EMPTY, corners: [], marks: [] }); }
  /** Receive a snapshot (laptop side only, from the phone). */
  replace(a: AreaState) { this.st = a; this.ls.forEach((l) => l()); }
}
function load(): AreaState {
  try { const o = JSON.parse(localStorage.getItem(KEY) || "null"); if (o && Array.isArray(o.corners) && Array.isArray(o.marks)) return { corners: o.corners, origin: Number.isInteger(o.origin) ? o.origin : 0, marks: o.marks, closed: o.closed ?? null }; } catch { /* ignore */ }
  return { corners: [], origin: 0, marks: [], closed: null };
}
export const areaStore = new AreaStore();
