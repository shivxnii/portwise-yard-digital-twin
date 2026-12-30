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
const D = Math.PI / 180; let HZ = 60, DT = 1000 / HZ;
const gauss = (() => { let s = 99; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; return () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); })();
interface Ori { alpha: number; beta: number; gamma: number }
function R(o: Ori) { const cA = Math.cos(o.alpha * D), sA = Math.sin(o.alpha * D), cB = Math.cos(o.beta * D), sB = Math.sin(o.beta * D), cG = Math.cos(o.gamma * D), sG = Math.sin(o.gamma * D);
  return [[cA * cG - sA * sB * sG, -cB * sA, cG * sA * sB + cA * sG], [cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB], [-cB * sG, sB, cB * cG]]; }
let GYRO: "ok" | "none" | "flip" | "rad" = "ok"; const GM = (w: number) => (GYRO === "flip" ? -w : GYRO === "rad" ? w * D : w); // gyroscope faults seen on some phones: missing, wrong sign, radians sent as degrees
let T = 0;                                          // seconds since tracking started
interface Scn { truth?: (t: number) => [number, number]; name: string; att: (t: number) => Ori; acc: (t: number) => [number, number]; lin: boolean; lag: number; dur: number }
let scn: Scn;
let DROP = 0; let NOISE = 1; let PROBE: ((t: number, p: { x: number; y: number }) => void) | null = null; const drnd = (() => { let s = 777; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
function emit() {
  if (DROP > 0 && drnd() < DROP) return; // sensor events that never arrive
  const o = scn.att(T), Ra = R(o), Rb = R(scn.att(T - 0.005)), Rc = R(scn.att(T + 0.005)); // central difference: the rate AT this instant // angular velocity in the phone's own axes: w = skew^-1 ( R^T dR/dt )
  const Om = (i: number, j: number) => [0, 1, 2].reduce((a, k) => a + Ra[k][i] * (Rc[k][j] - Rb[k][j]) / 0.01, 0), wx = Om(2, 1) / D, wy = Om(0, 2) / D, wz = Om(1, 0) / D; // deg/s
  const [fx, fy] = scn.acc(T), m = R(o), w = [fx, fy, 0];                       // floor frame == earth frame here (phone calibrated facing +Y with alpha 0)
  const dev = [0, 1, 2].map((j) => m[0][j] * w[0] + m[1][j] * w[1] + m[2][j] * w[2] + gauss() * 0.03 * NOISE), g = [m[2][0], m[2][1], m[2][2]];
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
  for (T = 0; T < s.dur; T += DT / 1000, n++) { emit(); await tick(DT); const p = tracker.where()!, d = Math.hypot(p.x - p0.x, p.y - p0.y); PROBE?.(T, { x: p.x - p0.x, y: p.y - p0.y }); if (d > maxDev) { maxDev = d; maxAt = T; } if (s.truth) { const [tx, ty] = s.truth(T), e = Math.hypot(p.x - p0.x - tx * 1000, p.y - p0.y - ty * 1000); if (e > maxErr) { maxErr = e; errAt = T; } } }
  for (let k = 0; k < 150; k++, T += DT / 1000) { emit(); await tick(DT); const q = tracker.where()!; PROBE?.(T, { x: q.x - p0.x, y: q.y - p0.y }); }
  const p = tracker.where()!; return { maxErr, errAt, maxDev, maxAt, fin: { x: p.x - p0.x, y: p.y - p0.y } };
}
const smooth = (a: number, b: number, t0: number, t1: number) => (t: number) => (t <= t0 ? a : t >= t1 ? b : a + (b - a) * (3 * ((t - t0) / (t1 - t0)) ** 2 - 2 * ((t - t0) / (t1 - t0)) ** 3));
const win = (t0: number, t1: number) => (t: number) => Math.max(0, Math.min(1, (t - t0) / 0.5, (t1 - t) / 0.5)); // smooth on/off envelope: a hand cannot tilt a phone instantly
const still = (_: number): [number, number] => [0, 0];


const mj = (D: number, T: number, t0: number, ux: number, uy: number) => ({
  acc: (t: number): [number, number] => { const u = (t - t0) / T; if (u < 0 || u > 1) return [0, 0]; const a = (D / (T * T)) * (60 * u - 180 * u * u + 120 * u ** 3); return [a * ux, a * uy]; },
  pos: (t: number): [number, number] => { const u = Math.min(1, Math.max(0, (t - t0) / T)), p = D * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5); return [p * ux, p * uy]; } });

if (process.env.ONE) { // single carry with explicit parameters:  ONE=1 HZ=30 LAG=0.09 NOISE=2 YAW=92 TILT=25 WOB=17 LIN=1 DIST=1.1 T=2.4 DIR=0
  const e = (k: string, d: number) => (process.env[k] !== undefined ? Number(process.env[k]) : d), Dm = e("DIST", 0.6), T = e("T", 2), a = e("DIR", 0.7), ux = Math.sin(a), uy = Math.cos(a), yaw = e("YAW", 0), tilt = e("TILT", 0), wob = e("WOB", 0), wf = 3;
  const mm = mj(Dm, T, 1, ux, uy); HZ = e("HZ", 60); DT = 1000 / HZ; NOISE = e("NOISE", 1); DROP = e("DROP", 0); GYRO = process.env.GYRO === "none" ? "none" : "ok";
  const att = (tt: number): Ori => { const u = Math.min(1, Math.max(0, (tt - 1) / T)), env = Math.max(0, Math.min(1, (tt - 0.7) / 0.4, (1 + T + 0.4 - tt) / 0.4)); return { alpha: yaw * (3 * u * u - 2 * u ** 3), beta: tilt + wob * Math.sin(tt * wf * 2) * env, gamma: wob * Math.sin(tt * wf * 1.6 + 1) * env }; };
  const r = await runScn({ name: "one", lin: e("LIN", 1) === 1, lag: e("LAG", 0.05), dur: 1 + T + 1.5, acc: mm.acc, att, truth: mm.pos });
  const [tx, ty] = mm.pos(1 + T + 1.5); console.log(`end ${r.fin.x.toFixed(0)},${r.fin.y.toFixed(0)} truth ${(tx * 1000).toFixed(0)},${(ty * 1000).toFixed(0)} err ${Math.hypot(r.fin.x - tx * 1000, r.fin.y - ty * 1000).toFixed(0)} mm, worst ${r.maxErr.toFixed(0)} mm; direction est ${(Math.atan2(r.fin.x, r.fin.y) / D).toFixed(0)} deg truth ${(a / D).toFixed(0)} deg`); process.exit(0);
}
// ================= FUZZ: many random hand-like carries, chained, with random phones. The marker must end where the phone ended. =================
const rnd = (() => { let s = 12345; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
const U = (a: number, b: number) => a + (b - a) * rnd();
const N = Number(process.env.N || 60);
interface Fail { i: number; why: string }
const fails2: Fail[] = []; const stats: Record<string, { n: number; bad: number }> = {};
const bump = (k: string, bad: boolean) => { (stats[k] ||= { n: 0, bad: 0 }).n++; if (bad) stats[k].bad++; };
for (let i = 0; i < N; i++) {
  const lin = rnd() < 0.5, lag = U(0.02, 0.12), hz = [30, 50, 60, 100][Math.floor(rnd() * 4)], drop = rnd() < 0.4 ? U(0, 0.05) : 0, noise = U(0.6, 2.5);
  const tilt = U(0, 55), gam = U(-15, 15), wob = U(0, 20), wf = U(1.5, 4), gyro = rnd() < 0.1 ? "none" : "ok";
  // carries: [start, duration, distance, direction (rad from +Y... floor frame), yaw change]
  const moves: { t0: number; T: number; Dm: number; ux: number; uy: number; yaw: number }[] = []; let t = 1.0, total = 0;
  const nm = 1 + Math.floor(rnd() * 3);
  for (let k = 0; k < nm; k++) { const Dm = U(0.2, 1.2), v = U(0.4, 0.9), T = Math.max(0.7, Dm / v * 1.5), a = U(0, 2 * Math.PI); moves.push({ t0: t, T, Dm, ux: Math.sin(a), uy: Math.cos(a), yaw: U(-180, 180) }); total += Dm; t += T + U(1.2, 1.8); }
  const dur = t + 0.5;
  const prof = (m: typeof moves[number], tt: number) => { const u = Math.min(1, Math.max(0, (tt - m.t0) / m.T)); return { p: m.Dm * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5), a: tt >= m.t0 && tt <= m.t0 + m.T ? (m.Dm / (m.T * m.T)) * (60 * u - 180 * u * u + 120 * u ** 3) : 0 }; };
  const acc = (tt: number): [number, number] => { let x = 0, y = 0; for (const m of moves) { const q = prof(m, tt); x += q.a * m.ux; y += q.a * m.uy; } return [x, y]; };
  const pos = (tt: number): [number, number] => { let x = 0, y = 0; for (const m of moves) { const q = prof(m, tt); x += q.p * m.ux; y += q.p * m.uy; } return [x, y]; };
  const att = (tt: number): Ori => { let yaw = 0, env = 0; for (const m of moves) { const u = Math.min(1, Math.max(0, (tt - m.t0) / m.T)); yaw += m.yaw * (3 * u * u - 2 * u ** 3); env = Math.max(env, Math.max(0, Math.min(1, (tt - m.t0 + 0.3) / 0.4, (m.t0 + m.T + 0.4 - tt) / 0.4))); }
    return { alpha: yaw, beta: tilt + wob * Math.sin(tt * wf * 2) * env, gamma: gam + wob * Math.sin(tt * wf * 1.6 + 1) * env }; };
  if (process.env.CASE !== undefined && Number(process.env.CASE) !== i) continue;
  if (process.env.CASE !== undefined) { const marks: number[] = moves.map((m) => m.t0 + m.T + 1.0); PROBE = (tt, p) => { const k = marks.findIndex((q) => Math.abs(tt - q) < 0.009); if (k >= 0) { const [tx, ty] = pos(tt); console.log(`   after carry ${k + 1}: est ${p.x.toFixed(0)},${p.y.toFixed(0)}  truth ${(tx * 1000).toFixed(0)},${(ty * 1000).toFixed(0)}  err ${Math.hypot(p.x - tx * 1000, p.y - ty * 1000).toFixed(0)} mm  (carry: ${(moves[k].Dm * 100).toFixed(0)} cm in ${moves[k].T.toFixed(1)} s, yaw ${moves[k].yaw.toFixed(0)})`); } }; }
  if (process.env.DBG !== undefined) { const k = Number(process.env.DBG), mv = moves[k - 1]; const a0 = mv.t0 - 0.3, a1 = mv.t0 + mv.T + Number(process.env.POST ?? 0.8); let last = -1; const PR0 = PROBE; PROBE = (tt, p) => { if (tt >= a0 && tt <= a1 && Math.floor(tt * Number(process.env.RES ?? 10)) !== last) { last = Math.floor(tt * Number(process.env.RES ?? 10)); const d: any = (tracker as any).debug(); const [tx, ty] = pos(tt); const gt_ = R(att(tt)), gtv = [gt_[2][0], gt_[2][1], gt_[2][2]], gd = (tracker as any).gDev as number[] | null, gerr = gd ? Math.acos(Math.max(-1, Math.min(1, gd[0] * gtv[0] + gd[1] * gtv[1] + gd[2] * gtv[2]))) / D : NaN; const Mt = (tracker as any).M as number[] | null, Rt = R(att(tt)); let merr = NaN, myaw = NaN; if (Mt) { let tr = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) tr += Mt[i * 3 + j] * Rt[i][j]; merr = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / D; myaw = Math.atan2(Mt[1] * 0 + Mt[0], Mt[3]) / D - Math.atan2(Rt[0][1], Rt[1][1]) / D; } console.log(`   Merr=${merr.toFixed(1)} fb=${(tracker as any).fb ?? 0} q=${Math.round((tracker as any).calmMs)} gm=${((tracker as any).gyroMag as number).toFixed(1)} gerr=${gerr.toFixed(2)}deg t=${tt.toFixed(2)} est ${p.x.toFixed(0)},${p.y.toFixed(0)} truth ${(tx * 1000).toFixed(0)},${(ty * 1000).toFixed(0)} still=${Math.round((tracker as any).stillMs)} brk=${(tracker as any).braking} ema=${(tracker as any).emaMag.toFixed(2)} m=${Math.hypot((tracker as any).mE,(tracker as any).mN).toFixed(2)} stroke=${d.stroke} ign=${d.ignoring} speed=${(+d.speed).toFixed(2)} push=${JSON.stringify(d.push)} need=${JSON.stringify(d.pushNeeded)} gyro=${d.gyro} gbad=${d.gyroBad} noise=${JSON.stringify(d.noise)} world=${JSON.stringify(d.world)}`); } PR0?.(tt, p); }; }
  if (process.env.WHO) { let cur = (tracker as any).gDev; Object.defineProperty(tracker, "gDev", { configurable: true, get() { return cur; }, set(v) { if (cur && v && Math.acos(Math.max(-1, Math.min(1, cur[0] * v[0] + cur[1] * v[1] + cur[2] * v[2]))) / D > Number(process.env.WHO)) console.log("   gDev jump", (Math.acos(Math.max(-1, Math.min(1, cur[0] * v[0] + cur[1] * v[1] + cur[2] * v[2]))) / D).toFixed(2), "deg at T=", T.toFixed(2), new Error().stack!.split("\n").slice(2, 4).join(" | ").replace(/\s+/g, " ")); cur = v; } }); }
  HZ = hz; DT = 1000 / HZ; DROP = drop; NOISE = noise; GYRO = gyro as "ok" | "none";
  const r = await runScn({ name: "fuzz", lin, lag, dur, acc, truth: pos, att });
  const gb = (tracker as any).gyroBad as boolean, [fx, fy] = pos(dur), fe = Math.hypot(r.fin.x - fx * 1000, r.fin.y - fy * 1000), allow = Math.max(100, 0.12 * total * 1000), bad = fe > allow || r.maxErr > Math.max(250, 0.35 * total * 1000);
  const tags = [lin ? "linear" : "gravity", `${hz}Hz`, drop > 0 ? "dropouts" : "no-dropouts", tilt > 30 ? "tilted>30" : "tilted<30", gyro === "none" ? "no-gyro" : "gyro", nm > 1 ? "chained" : "single", lag > 0.08 ? "lag>80ms" : "lag<80ms", noise > 1.5 ? "noisy" : "quiet"];
  tags.forEach((g) => bump(g, bad));
  if (bad) fails2.push({ i, why: `${gb ? "GYROBAD " : ""}${tags.join(" ")} | ${nm} carry(ies) ${(total * 100).toFixed(0)} cm total, yaw ${moves.map((m) => m.yaw.toFixed(0)).join("/")}, wobble ${wob.toFixed(0)}, tilt ${tilt.toFixed(0)}, lag ${(lag * 1000).toFixed(0)} ms | end error ${fe.toFixed(0)} mm (allowed ${allow.toFixed(0)}), worst ${r.maxErr.toFixed(0)} mm` });
}
HZ = 60; DT = 1000 / HZ; DROP = 0; NOISE = 1; GYRO = "ok";
console.log(`\nFUZZ: ${N - fails2.length}/${N} carries ended where the phone ended`);
for (const [k, v] of Object.entries(stats)) console.log(`  ${k.padEnd(14)} ${v.n - v.bad}/${v.n}`);
for (const f of fails2.filter((f) => !process.env.ONLY || f.why.includes(process.env.ONLY)).slice(0, Number(process.env.SHOW ?? 12))) console.log("  FAIL #" + f.i + " " + f.why);
const rate = (N - fails2.length) / N, need = Number(process.env.NEED || 0.8), lin = stats["linear"], linRate = lin ? (lin.n - lin.bad) / lin.n : 1, linNeed = Number(process.env.LINNEED || 0.95);
const okAll = rate >= need, okLin = linRate >= linNeed;
console.log(`\nall phones ${(rate * 100).toFixed(0)}% (need ${(need * 100).toFixed(0)}%) | gravity-removed (linear) sensor ${(linRate * 100).toFixed(0)}% (need ${(linNeed * 100).toFixed(0)}%)`);
console.log(okAll && okLin ? "fuzz passed" : "fuzz FAILED"); process.exit(okAll && okLin ? 0 : 1);
