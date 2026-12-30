// Direction + boundary-area tests. Real sensorManager + tracker + areaStore, synthetic phones whose accelerometer is inverted / turned / mirrored.
type Fn = () => void;
let vt = 0;
const timers: { at: number; fn: Fn; id: number; every?: number }[] = []; let tid = 1;
(globalThis as any).performance = { now: () => vt };
(globalThis as any).setTimeout = (fn: Fn, ms = 0) => { const id = tid++; timers.push({ at: vt + ms, fn, id }); return id; };
(globalThis as any).setInterval = (fn: Fn, ms = 0) => { const id = tid++; timers.push({ at: vt + ms, fn, id, every: ms }); return id; };
(globalThis as any).clearTimeout = (id: number) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
(globalThis as any).clearInterval = (globalThis as any).clearTimeout;
let store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
const lis: Record<string, ((e: any) => void)[]> = {};
(globalThis as any).window = { isSecureContext: true, DeviceMotionEvent: function () {}, addEventListener: (n: string, f: any) => { (lis[n] ||= []).push(f); }, removeEventListener: () => {} };
Object.defineProperty(globalThis, "navigator", { value: { permissions: { query: () => Promise.reject() } }, configurable: true });
const tick = async (dt: number) => { vt += dt; for (let i = 0; i < timers.length; i++) { const t = timers[i]; if (t.at <= vt) { if (t.every) t.at += t.every; else { timers.splice(i, 1); i--; } t.fn(); } } await new Promise((r) => setImmediate(r)); };

const { manager } = await import("../src/sensors/sensorManager");
const { tracker } = await import("../src/tracking/tracker");
const A = await import("../src/tracking/area");

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); if (!ok) fails++; };
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const angDiff = (a: number, b: number) => Math.abs((((a - b + 180) % 360) + 360) % 360 - 180);

// ---------- phone model ----------
const rnd = (() => { let s = 777; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
interface Phone { sign: 1 | -1; rotDeg: number; mirror: boolean; hasLinear: boolean; hz: number; noise: number }
const HZ = 60, DT = 1000 / HZ;
let phone: Phone;
function emit(fX: number, fY: number) {          // flat phone facing floor +Y; truth acceleration in floor frame = device frame
  const r = (phone.rotDeg * Math.PI) / 180, bx = fX + gauss() * phone.noise, by = fY + gauss() * phone.noise, bz = gauss() * phone.noise;
  const mx = phone.mirror ? -bx : bx, rx = mx * Math.cos(r) - by * Math.sin(r), ry = mx * Math.sin(r) + by * Math.cos(r); // what the sensor claims
  const s = phone.sign;
  const ev: any = {
    accelerationIncludingGravity: { x: s * rx, y: s * ry, z: s * (bz + 9.81) },
    acceleration: phone.hasLinear ? { x: s * rx, y: s * ry, z: s * bz } : null,
    rotationRate: { alpha: gauss() * 0.3, beta: gauss() * 0.3, gamma: gauss() * 0.3 }, interval: DT
  };
  (lis["devicemotion"] || []).forEach((f) => f(ev));
  (lis["deviceorientation"] || []).forEach((f) => f({ alpha: gauss() * 0.1, beta: gauss() * 0.1, gamma: gauss() * 0.1, absolute: false }));
}
const still = async (sec: number) => { for (let t = 0; t < sec * 1000; t += DT) { emit(0, 0); await tick(DT); } };
const minJerk = (D: number, T: number, ux: number, uy: number) => (s: number): [number, number] => { if (s < 0 || s > 1) return [0, 0]; const a = (D / (T * T)) * (60 * s - 180 * s * s + 120 * s ** 3); return [a * ux, a * uy]; };
/** push the phone `mm` along floor direction `deg` (clockwise from +Y), taking `T` s, then rest */
async function push(mm: number, deg: number, T = 1.2) {
  const f = minJerk(mm / 1000, T, Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180));
  for (let t = 0; t < T * 1000; t += DT) { const [ax, ay] = f(t / 1000 / T); emit(ax, ay); await tick(DT); }
  await still(1.6);
}
async function session(p: Phone, keepAxes = false) {
  phone = p; if (!keepAxes) store = {};
  for (const k of Object.keys(lis)) lis[k].length = 0;
  manager.stop(); (manager as any).running = false; (manager as any).S = undefined; await manager.start();
  tracker.recalibrate(); tracker.resetAxes?.(); if (keepAxes) {/* axes reloaded below */}
  tracker.setStart({ x: 600, y: 600 }); tracker.setStartHeading(0); tracker.setMode("sliding");
  const c = tracker.calibrate(); await still(2.3); await c; tracker.startTracking();
  return tracker.getSnapshot().status === "tracking";
}
const pos = () => tracker.where()!;
/** push in a direction from the current spot; return the direction actually drawn (clockwise from +Y) and the length */
async function probe(mm: number, deg: number) { const a = { ...pos() }; await push(mm, deg); const b = pos(); return { deg: ((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360, len: Math.hypot(b.x - a.x, b.y - a.y) }; }

// ================= 1. pure geometry =================
{
  const sq = [{ x: 0, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 600 }, { x: 0, y: 600 }];
  check("polygon area (shoelace) of 800x600", near(A.polyArea(sq), 480000, 1e-6));
  check("perimeter", near(A.perimeter(sq), 2800, 1e-6));
  check("point inside / outside", A.inside(sq, { x: 400, y: 300 }) && !A.inside(sq, { x: 900, y: 300 }) && !A.inside(sq, { x: 400, y: -5 }));
  const e = A.edgeDist(sq, { x: 700, y: 100 }); check("nearest side distance", near(e.d, 100, 1e-6) && e.side === 0, `d=${e.d} side=${e.side}`);
  const f0 = A.roomFrame(sq, 0)!, r0 = A.toRoom(f0, { x: 700, y: 100 });
  check("room frame, origin C1: u along C1->C2, v into the area", near(r0.u, 700, 1e-6) && near(r0.v, 100, 1e-6));
  const f2 = A.roomFrame(sq, 2)!, r2 = A.toRoom(f2, { x: 700, y: 100 });   // origin C3 (800,600), next C4 (0,600): u runs to -X, v must point into the area (down)
  check("room frame, origin C3", near(r2.u, 100, 1e-6) && near(r2.v, 500, 1e-6), `u=${r2.u.toFixed(1)} v=${r2.v.toFixed(1)}`);
  const back = A.fromRoom(f2, r2.u, r2.v); check("room <-> floor round trip", near(back.x, 700, 1e-6) && near(back.y, 100, 1e-6));
  const mirrorSq = sq.slice().reverse(); const fm = A.roomFrame(mirrorSq, 0)!, rm = A.toRoom(fm, { x: 400, y: 300 }); check("frame works for either walking direction (v positive inside)", rm.v > 0 && near(rm.v, 300, 1e-6), `v=${rm.v}`);
  // compass rule: every leg drifts by +3% in x, so the walk back ends 3% x-length off
  const drift = sq.map((p, i) => ({ x: p.x + (i ? 24 * i / 3 : 0), y: p.y })), adj = A.compassAdjust(drift, { x: 24, y: 0 });
  check("compass-rule closure pulls the corners toward the truth", adj.every((p, i) => Math.hypot(p.x - sq[i].x, p.y - sq[i].y) <= Math.hypot(drift[i].x - sq[i].x, drift[i].y - sq[i].y) + 1e-9) && Math.hypot(adj[3].x - sq[3].x, adj[3].y - sq[3].y) < 15, `corner4 err ${Math.hypot(adj[3].x - sq[3].x, adj[3].y - sq[3].y).toFixed(1)} mm`);
}

// ================= 2. normal phone =================
const base: Phone = { sign: 1, rotDeg: 0, mirror: false, hasLinear: true, hz: HZ, noise: 0.03 };
{
  check("session starts (normal phone)", await session(base));
  const out: string[] = [];
  for (const deg of [0, 90, 180, 270, 45]) { const r = await probe(300, deg); out.push(`${deg}->${r.deg.toFixed(0)}/${(r.len / 10).toFixed(0)}cm`); }
  const ls = tracker.getSnapshot().lastStroke;
  check("normal phone: pushes are drawn in the pushed direction", out.every((s) => { const [a, b] = s.split("->"); return angDiff(Number(a), Number(b.split("/")[0])) < 12; }), out.join("  "));
  check("lastStroke is recorded with length", !!ls && ls.lenMm > 200, JSON.stringify(ls && { len: ls.lenMm.toFixed(0), shown: ls.shownDeg.toFixed(0) }));
}

// ================= 3. inverted-sign phone (accelerationIncludingGravity z = -9.81 flat, no linear sensor) =================
{
  check("session starts (inverted sign)", await session({ ...base, sign: -1, hasLinear: false }));
  const ax = tracker.getSnapshot().axis;
  check("inverted sign detected automatically", ax.inverted === true);
  const out: { a: number; d: number }[] = [];
  for (const deg of [0, 90, 180, 270]) { const r = await probe(300, deg); out.push({ a: deg, d: r.deg }); }
  check("inverted phone: directions are right without any user action", out.every((o) => angDiff(o.a, o.d) < 12), out.map((o) => `${o.a}->${o.d.toFixed(0)}`).join(" "));
}

// ================= 4. turned / mirrored axes, fixed by the two calibration pushes =================
for (const v of [{ rotDeg: 90, mirror: false, name: "axes turned 90°" }, { rotDeg: 180, mirror: false, name: "axes turned 180° (x and y both reversed)" }, { rotDeg: 30, mirror: true, name: "x mirrored and turned 30°" }]) {
  check(`session starts (${v.name})`, await session({ ...base, rotDeg: v.rotDeg, mirror: v.mirror }));
  await probe(300, 90);
  const before = await probe(300, 0);
  const wrong = angDiff(before.deg, 0) > 20;
  await push(300, 0);                                    // the 'last push' for the forward calibration is straight forward
  check(`${v.name}: really is wrong before calibration`, wrong, `forward drawn at ${before.deg.toFixed(0)}°`);
  check(`${v.name}: learnForward accepted`, tracker.learnForward());
  await push(300, 90);
  check(`${v.name}: learnRight accepted`, tracker.learnRight());
  const res: string[] = []; let ok = true;
  for (const deg of [0, 90, 180, 270, 135, 315]) { const r = await probe(300, deg); res.push(`${deg}->${r.deg.toFixed(0)}`); if (angDiff(deg, r.deg) > 12) ok = false; }
  check(`${v.name}: all directions correct after calibration`, ok, res.join(" "));
  { const saved = JSON.parse(store["imu-tracker.axis.v1"] || "null"); check(`${v.name}: calibration is saved for the next visit`, !!saved && saved.level === "full" && saved.mirror === v.mirror, JSON.stringify(saved)); }
}

// ================= 5. four corners, closure, one origin edge, marks =================
{
  check("session starts (area)", await session(base));
  A.areaStore.clear();
  const truth = [{ x: 600, y: 600 }, { x: 1400, y: 600 }, { x: 1400, y: 1200 }, { x: 600, y: 1200 }];     // 800 x 600 mm, starting at C1, going right, then up
  const acc = () => ({ x: 0, y: 0, z: 9.81, mag: 9.81, source: "test", peak: tracker.getSnapshot().lastStroke?.peak ?? null, push: tracker.getSnapshot().lastStroke?.lenMm ?? null, scale: 1 });
  A.areaStore.addCorner(pos(), acc());
  await push(800, 90); A.areaStore.addCorner(pos(), acc());
  await push(600, 0);  A.areaStore.addCorner(pos(), acc());
  await push(800, 270); A.areaStore.addCorner(pos(), acc());
  const st = A.areaStore.getSnapshot();
  check("4 corners registered, each with acceleration values", st.corners.length === 4 && st.corners.every((c) => c.acc.z === 9.81 && c.acc.source === "test"));
  check("a 5th corner is refused", A.areaStore.addCorner(pos(), acc()) === false);
  const errs = st.corners.map((c, i) => Math.hypot(c.x - truth[i].x, c.y - truth[i].y));
  check("corner positions are close to the walked ones (< 60 mm each)", errs.every((e) => e < 60), errs.map((e) => e.toFixed(0)).join(" ") + " mm");
  const ar = A.polyArea(st.corners) / 1e6;
  check("area close to 0.48 m² (± 12%)", near(ar, 0.48, 0.06), `${ar.toFixed(3)} m²`);
  await push(600, 180); // walk back to corner 1
  const gap = Math.hypot(pos().x - 600, pos().y - 600), g2 = A.areaStore.closeLoop(pos())!;
  check("closure gap reported", near(g2, gap, 1e-6), `${g2.toFixed(0)} mm`);
  const c2 = A.areaStore.getSnapshot().corners, errs2 = c2.map((c, i) => Math.hypot(c.x - truth[i].x, c.y - truth[i].y));
  check("after closing, corners are still within 60 mm", errs2.every((e) => e < 60), errs2.map((e) => e.toFixed(0)).join(" "));
  const sd = A.sides(c2, 0)!; check("sides ~ 800 x 600", near(sd.w, 800, 50) && near(sd.d, 600, 50), `${sd.w.toFixed(0)} x ${sd.d.toFixed(0)}`);
  // one origin edge for all measurements: walk to a point 300 along / 200 from the edge
  await push(300, 90); await push(200, 0);
  const m = A.areaStore.mark(pos())!;
  check("M1 measured against the origin edge: ~300 along, ~200 from it, inside", near(m.u, 300, 45) && near(m.v, 200, 45) && m.inside, `u=${m.u.toFixed(0)} v=${m.v.toFixed(0)}`);
  A.areaStore.setOrigin(2);
  const m2 = A.areaStore.getSnapshot().marks[0], f2 = A.roomFrame(A.areaStore.getSnapshot().corners, 2)!, e = A.toRoom(f2, { x: m2.x, y: m2.y });
  check("changing the origin corner re-expresses the marks", near(m2.u, e.u, 1e-6) && near(m2.v, e.v, 1e-6) && near(m2.dist, Math.hypot(e.u, e.v), 1e-6));
  const out = pos(); await push(900, 90);
  const m3 = A.areaStore.mark(pos())!; check("a point beyond the boundary is flagged outside", m3.inside === false, `moved ${Math.hypot(pos().x - out.x, pos().y - out.y).toFixed(0)} mm`);
  A.areaStore.undoCorner(); check("undo corner clears marks and reopens", A.areaStore.getSnapshot().corners.length === 3 && A.areaStore.getSnapshot().marks.length === 0);
}
console.log(fails ? `\n${fails} FAILED` : "\nall direction/area tests passed"); process.exit(fails ? 1 : 0);
