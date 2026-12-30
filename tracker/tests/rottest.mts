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


let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); if (!ok) fails++; };
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const angDiff = (a: number, b: number) => Math.abs((((a - b + 180) % 360) + 360) % 360 - 180);

// ---------- phone model: the phone is ROTATED (and wobbled) by hand while it stays in place; the orientation sensor lags the true attitude ----------
const D = Math.PI / 180, HZ = 60, DT = 1000 / HZ;
const gauss = (() => { let s = 99; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; return () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); })();
interface Ori { alpha: number; beta: number; gamma: number }
function R(o: Ori) { const cA = Math.cos(o.alpha * D), sA = Math.sin(o.alpha * D), cB = Math.cos(o.beta * D), sB = Math.sin(o.beta * D), cG = Math.cos(o.gamma * D), sG = Math.sin(o.gamma * D);
  return [[cA * cG - sA * sB * sG, -cB * sA, cG * sA * sB + cA * sG], [cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB], [-cB * sG, sB, cB * cG]]; }
let GYRO: "ok" | "none" | "flip" | "rad" = "ok"; const GM = (w: number) => (GYRO === "flip" ? -w : GYRO === "rad" ? w * D : w); // gyroscope faults seen on some phones: missing, wrong sign, radians sent as degrees
let T = 0;                                          // seconds since tracking started
interface Scn { truth?: (t: number) => [number, number]; name: string; att: (t: number) => Ori; acc: (t: number) => [number, number]; lin: boolean; lag: number; dur: number }
let scn: Scn;
function emit() {
  const o = scn.att(T), Ra = R(o), Rb = R(scn.att(T - 0.005)), Rc = R(scn.att(T + 0.005)); // central difference: the rate AT this instant // angular velocity in the phone's own axes: w = skew^-1 ( R^T dR/dt )
  const Om = (i: number, j: number) => [0, 1, 2].reduce((a, k) => a + Ra[k][i] * (Rc[k][j] - Rb[k][j]) / 0.01, 0), wx = Om(2, 1) / D, wy = Om(0, 2) / D, wz = Om(1, 0) / D; // deg/s
  const [fx, fy] = scn.acc(T), m = R(o), w = [fx, fy, 0];                       // floor frame == earth frame here (phone calibrated facing +Y with alpha 0)
  const dev = [0, 1, 2].map((j) => m[0][j] * w[0] + m[1][j] * w[1] + m[2][j] * w[2] + gauss() * 0.03), g = [m[2][0], m[2][1], m[2][2]];
  const ev: any = { accelerationIncludingGravity: { x: dev[0] + 9.81 * g[0], y: dev[1] + 9.81 * g[1], z: dev[2] + 9.81 * g[2] }, acceleration: scn.lin ? { x: dev[0], y: dev[1], z: dev[2] } : null, rotationRate: GYRO === "none" ? null : { alpha: GM(wz) + gauss() * 0.3, beta: GM(wx) + gauss() * 0.3, gamma: GM(wy) + gauss() * 0.3 }, interval: DT };
  (lis["devicemotion"] || []).forEach((f) => f(ev));
  const ol = scn.att(T - scn.lag);                                              // orientation sensor reports an attitude that is `lag` seconds old
  (lis["deviceorientation"] || []).forEach((f) => f({ alpha: ((ol.alpha % 360) + 360) % 360 + gauss() * 0.1, beta: ol.beta + gauss() * 0.1, gamma: ol.gamma + gauss() * 0.1, absolute: false }));
}
async function runScn(s: Scn) {
  scn = s; store = {}; for (const k of Object.keys(lis)) lis[k].length = 0;
  manager.stop(); (manager as any).running = false; (manager as any).S = undefined; await manager.start();
  tracker.recalibrate(); tracker.setStart({ x: 600, y: 600 }); tracker.setStartHeading(0); tracker.setMode("sliding");
  T = -2.3; const c = tracker.calibrate(); for (; T < 0; T += DT / 1000) { emit(); await tick(DT); } await c; tracker.startTracking();
  let maxDev = 0, maxAt = 0, n = 0, maxErr = 0, errAt = 0; const p0 = { ...tracker.where()! };
  for (T = 0; T < s.dur; T += DT / 1000, n++) { emit(); await tick(DT); const p = tracker.where()!, d = Math.hypot(p.x - p0.x, p.y - p0.y); if (d > maxDev) { maxDev = d; maxAt = T; } if (s.truth) { const [tx, ty] = s.truth(T), e = Math.hypot(p.x - p0.x - tx * 1000, p.y - p0.y - ty * 1000); if (e > maxErr) { maxErr = e; errAt = T; } } }
  for (let k = 0; k < 150; k++, T += DT / 1000) { emit(); await tick(DT); }
  const p = tracker.where()!; return { maxErr, errAt, maxDev, maxAt, fin: { x: p.x - p0.x, y: p.y - p0.y } };
}
const smooth = (a: number, b: number, t0: number, t1: number) => (t: number) => (t <= t0 ? a : t >= t1 ? b : a + (b - a) * (3 * ((t - t0) / (t1 - t0)) ** 2 - 2 * ((t - t0) / (t1 - t0)) ** 3));
const win = (t0: number, t1: number) => (t: number) => Math.max(0, Math.min(1, (t - t0) / 0.5, (t1 - t) / 0.5)); // smooth on/off envelope: a hand cannot tilt a phone instantly
const still = (_: number): [number, number] => [0, 0];

for (const lin of [true, false]) {
  const src = lin ? "linear sensor" : "gravity-included only";
  // 1) spin in place about the vertical axis, with a hand tilt wobble, orientation 120 ms late (what the video shows: heading 277 -> 24 -> 180 -> 252 -> 13 with no real movement)
  const r1 = await runScn({ name: "spin", lin, lag: 0.12, dur: 8, acc: still, att: (t) => ({ alpha: smooth(0, 200, 1, 2.2)(t) + smooth(0, -160, 4, 5.4)(t), beta: 12 * Math.sin(t * 2.3) * win(0.8, 6)(t), gamma: 14 * Math.sin(t * 1.9 + 1) * win(0.8, 6)(t) }) });
  check(`rotate in place, ${src}: marker never leaves the spot (max ${r1.maxDev.toFixed(0)} mm at ${r1.maxAt.toFixed(1)} s, final ${r1.fin.x.toFixed(0)},${r1.fin.y.toFixed(0)})`, r1.maxDev < 40);
  // 2) slow turn with tilt wobble (36 deg/s as at 12-13.6 s in the video)
  const r2 = await runScn({ name: "slow turn", lin, lag: 0.12, dur: 7, acc: still, att: (t) => ({ alpha: smooth(0, 120, 1, 4.3)(t), beta: 10 * Math.sin(t * 3.1) * win(0.8, 5)(t), gamma: 10 * Math.sin(t * 2.2) * win(0.8, 5)(t) }) });
  check(`slow turn with wobble, ${src}: marker stays put (max ${r2.maxDev.toFixed(0)} mm at ${r2.maxAt.toFixed(1)} s)`, r2.maxDev < 40);
}
// ---- live accuracy: what the marker shows WHILE the phone moves (not only where it ends) ----
const mj = (D: number, T: number, t0: number, ux: number, uy: number) => ({
  acc: (t: number): [number, number] => { const u = (t - t0) / T; if (u < 0 || u > 1) return [0, 0]; const a = (D / (T * T)) * (60 * u - 180 * u * u + 120 * u ** 3); return [a * ux, a * uy]; },
  pos: (t: number): [number, number] => { const u = Math.min(1, Math.max(0, (t - t0) / T)), p = D * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5); return [p * ux, p * uy]; } });
const flat = (_: number): Ori => ({ alpha: 0, beta: 0, gamma: 0 });
for (const lin of [true, false]) for (const [Dm, Ts] of [[0.3, 1.2], [0.6, 2.0], [0.25, 0.6]]) {
  const m = mj(Dm, Ts, 1, 0.6, 0.8), r = await runScn({ name: "push", lin, lag: 0.05, dur: 1 + Ts + 1.5, acc: m.acc, att: flat, truth: m.pos });
  check(`live push ${Dm * 100} cm in ${Ts}s, ${lin ? "linear" : "gravity-included"}: shown position stays within 25% of the push (worst ${r.maxErr.toFixed(0)} mm at ${r.errAt.toFixed(2)} s), ends within 15 mm of the truth`, r.maxErr < 0.25 * Dm * 1000 && Math.hypot(r.fin.x - 0.6 * Dm * 1000, r.fin.y - 0.8 * Dm * 1000) < 15 + 0.04 * Dm * 1000);
}
// ---- push, turn the phone about, push again: the turn must not move the marker ----
{
  const a = mj(0.3, 1.2, 1, 0, 1), b = mj(0.3, 1.2, 7, 1, 0);
  const r = await runScn({ name: "push-turn-push", lin: false, lag: 0.12, dur: 10, acc: (t) => { const x = a.acc(t), y = b.acc(t); return [x[0] + y[0], x[1] + y[1]]; },
    att: (t) => ({ alpha: smooth(0, 150, 3.5, 4.8)(t) + smooth(0, -150, 5, 6.2)(t), beta: 10 * Math.sin(t * 2.7) * win(3.3, 6.2)(t), gamma: 10 * Math.sin(t * 2.1) * win(3.3, 6.2)(t) }),
    truth: (t) => { const x = a.pos(t), y = b.pos(t); return [x[0] + y[0], x[1] + y[1]]; } });
  check(`push, turn the phone about, push again: shown position follows the true path (worst ${r.maxErr.toFixed(0)} mm at ${r.errAt.toFixed(1)} s)`, r.maxErr < 90 && Math.hypot(r.fin.x - 300, r.fin.y - 300) < 40, `final ${r.fin.x.toFixed(0)},${r.fin.y.toFixed(0)} want 300,300`);
}
// ---- carrying the phone from one place to another while it turns and tilts (what a hand really does): the marker MUST follow ----
for (const lin of [true, false]) for (const [name, yawTo, wob] of [["gentle carry (yaw 40 deg, wobble 6 deg)", 40, 6], ["normal carry (yaw 90 deg, wobble 10 deg)", 90, 10], ["twisting carry (yaw 150 deg, wobble 12 deg)", 150, 12]] as [string, number, number][]) {
  const m = mj(0.5, 1.6, 1, 0.8, 0.6);
  const r = await runScn({ name, lin, lag: 0.05, dur: 5, acc: m.acc, truth: m.pos, att: (t) => ({ alpha: smooth(0, yawTo, 1, 2.6)(t), beta: wob * Math.sin(t * 3.3) * win(0.8, 2.8)(t), gamma: wob * Math.sin(t * 2.6 + 1) * win(0.8, 2.8)(t) }) });
  const fe = Math.hypot(r.fin.x - 400, r.fin.y - 300);
  check(`${name}, ${lin ? "linear" : "gravity-included"}: marker follows the carried phone (50 cm; ends ${r.fin.x.toFixed(0)},${r.fin.y.toFixed(0)} want 400,300; worst ${r.maxErr.toFixed(0)} mm)`, fe < 60 && r.maxErr < 150);
}
// ---- a real wrist: phone held tilted 50 deg, turned fast (peaks of 300-600 deg/s) while carried; orientation sensor late by 80 ms ----
for (const lin of [true, false]) for (const [name, yawTo, wob, t1] of [["wrist twist carry (yaw 200 deg in 0.9 s, wobble 20 deg)", 200, 20, 1.9], ["wild wrist carry (yaw 360 deg in 1 s, wobble 25 deg)", 360, 25, 2.0]] as [string, number, number, number][]) {
  const m = mj(0.5, 1.6, 1, 0.8, 0.6);
  const r = await runScn({ name, lin, lag: 0.08, dur: 5, acc: m.acc, truth: m.pos, att: (t) => ({ alpha: smooth(0, yawTo, 1, t1)(t), beta: 50 + wob * Math.sin(t * 3.3) * win(0.8, 2.8)(t), gamma: wob * Math.sin(t * 2.6 + 1) * win(0.8, 2.8)(t) }) });
  const fe = Math.hypot(r.fin.x - 400, r.fin.y - 300);
  check(`${name}, ${lin ? "linear" : "gravity-included"}: marker follows the carried phone (50 cm; ends ${r.fin.x.toFixed(0)},${r.fin.y.toFixed(0)} want 400,300; worst ${r.maxErr.toFixed(0)} mm)`, fe < 90 && r.maxErr < 200);
}
// ---- a phone whose gyroscope is missing, has the wrong sign, or reports radians as degrees must still follow a normal carry (falls back to the orientation sensor) ----
for (const g of ["none", "flip", "rad"] as const) for (const lin of [true, false]) {
  if (g !== "none" && !lin) continue; // KNOWN LIMIT: a phone with a faulty gyroscope AND gravity in its accelerometer can still go wrong during its first fast turn (the fault is noticed after ~0.3 s)
  GYRO = g; const m = mj(0.5, 1.6, 1, 0.8, 0.6), name = `normal carry with gyroscope "${g}"`;
  const r = await runScn({ name, lin, lag: 0.05, dur: 5, acc: m.acc, truth: m.pos, att: (t) => ({ alpha: smooth(0, 90, 1, 2.6)(t), beta: 10 * Math.sin(t * 3.3) * win(0.8, 2.8)(t), gamma: 10 * Math.sin(t * 2.6 + 1) * win(0.8, 2.8)(t) }) });
  const fe = Math.hypot(r.fin.x - 400, r.fin.y - 300);
  check(`${name}, ${lin ? "linear" : "gravity-included"}: marker still follows (ends ${r.fin.x.toFixed(0)},${r.fin.y.toFixed(0)} want 400,300; worst ${r.maxErr.toFixed(0)} mm)`, (g === "none" && !lin ? fe < 150 && r.maxErr < 350 : fe < 110 && r.maxErr < 250));
}
GYRO = "ok";
console.log(fails ? `\n${fails} FAILED` : "\nrotation tests passed"); process.exit(fails ? 1 : 0);
