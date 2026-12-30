// Replays synthetic phone sensor streams through the REAL sensorManager + tracker (browser APIs shimmed, virtual clock).
type Fn = () => void;
let vt = 0;
const timers: { at: number; fn: Fn; id: number; every?: number }[] = []; let tid = 1;
(globalThis as any).performance = { now: () => vt };
(globalThis as any).setTimeout = (fn: Fn, ms = 0) => { const id = tid++; timers.push({ at: vt + ms, fn, id }); return id; };
(globalThis as any).setInterval = (fn: Fn, ms = 0) => { const id = tid++; timers.push({ at: vt + ms, fn, id, every: ms }); return id; };
(globalThis as any).clearTimeout = (id: number) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
(globalThis as any).clearInterval = (globalThis as any).clearTimeout;
const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
const lis: Record<string, ((e: any) => void)[]> = {};
const win: any = { isSecureContext: true, DeviceMotionEvent: function () {}, addEventListener: (n: string, f: any) => { (lis[n] ||= []).push(f); }, removeEventListener: () => {} };
(globalThis as any).window = win;
Object.defineProperty(globalThis, "navigator", { value: { permissions: { query: () => Promise.reject() } }, configurable: true });
const tick = async (dt: number) => {
  vt += dt;
  for (let i = 0; i < timers.length; i++) { const t = timers[i]; if (t.at <= vt) { if (t.every) t.at += t.every; else { timers.splice(i, 1); i--; } t.fn(); } }
  await new Promise((r) => setImmediate(r));
};

const { manager } = await import("../src/sensors/sensorManager");
const { tracker } = await import("../src/tracking/tracker");

// ---- phone model -------------------------------------------------------------------------------------------------------------
const rnd = (() => { let s = 12345; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
export interface Opt { hz: number; noise: number; bias: [number, number]; quant: number; hasLinear: boolean; }
let cur: Opt;
export interface Ori { alpha: number; beta: number; gamma: number }
let ORI: Ori = { alpha: 0, beta: 0, gamma: 0 };
const D = Math.PI / 180;
/** device->earth matrix (W3C Z-X'-Y'') */
function R(o: Ori) { const cA = Math.cos(o.alpha * D), sA = Math.sin(o.alpha * D), cB = Math.cos(o.beta * D), sB = Math.sin(o.beta * D), cG = Math.cos(o.gamma * D), sG = Math.sin(o.gamma * D);
  return [[cA * cG - sA * sB * sG, -cB * sA, cG * sA * sB + cA * sG], [cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB], [-cB * sG, sB, cB * cG]]; }
/** truth: linear acceleration in the FLOOR-aligned world (E = floor +X, N = floor +Y, U up), yaw rate; the phone attitude is ORI. */
function hdg0Of(o: Ori) { const m = R(o), top = [m[0][1], m[1][1]], fwd = [-m[0][2], -m[1][2]], h = Math.hypot(top[0], top[1]) >= 0.5 * Math.hypot(fwd[0], fwd[1]) ? top : fwd; return Math.atan2(h[0], h[1]); }
let H0 = 0;
function emit(fX: number, fY: number, wU: number, yawRate: number, _t: number) {
  // floor-frame truth -> earth frame: the floor +Y is the direction the phone faced at calibration (heading H0), so rotate clockwise by H0
  const wE = fX * Math.cos(H0) + fY * Math.sin(H0), wN = -fX * Math.sin(H0) + fY * Math.cos(H0);
  const m = R(ORI), w = [wE, wN, wU], dev = [0, 1, 2].map((j) => m[0][j] * w[0] + m[1][j] * w[1] + m[2][j] * w[2]); // R^T w
  const g = [m[2][0], m[2][1], m[2][2]];
  const q = (v: number) => (cur.quant ? Math.round(v / cur.quant) * cur.quant : v);
  const n = dev.map((v, i) => v + (i < 2 ? cur.bias[i] : 0) + gauss() * cur.noise);
  const ev: any = {
    accelerationIncludingGravity: { x: q(n[0] + 9.81 * g[0]), y: q(n[1] + 9.81 * g[1]), z: q(n[2] + 9.81 * g[2]) },
    acceleration: cur.hasLinear ? { x: q(n[0]), y: q(n[1]), z: q(n[2]) } : null,
    rotationRate: { alpha: yawRate + gauss() * 0.3, beta: gauss() * 0.3, gamma: gauss() * 0.3 }, interval: 1000 / cur.hz
  };
  (lis["devicemotion"] || []).forEach((f) => f(ev));
  (lis["deviceorientation"] || []).forEach((f) => f({ alpha: ORI.alpha + gauss() * 0.1, beta: ORI.beta + gauss() * 0.1, gamma: ORI.gamma + gauss() * 0.1, absolute: false }));
}
export async function run(opt: Opt, mode: "walking" | "sliding", accelFn: (t: number) => [number, number, number], dur: number, label: string, ori: Ori = { alpha: 0, beta: 0, gamma: 0 }) {
  cur = opt; ORI = ori; H0 = hdg0Of(ori);
  for (const k of Object.keys(lis)) lis[k].length = 0;
  manager.stop(); (manager as any).running = false; (manager as any).S = undefined;
  await manager.start();
  tracker.recalibrate(); tracker.setStart({ x: 600, y: 600 }); tracker.setStartHeading(0); tracker.setMode(mode);
  const dt = 1000 / opt.hz;
  // calibrate while still
  const p = tracker.calibrate();
  for (let t = 0; t < 2300; t += dt) { emit(0, 0, 0, 0, 0); await tick(dt); }
  await p;
  tracker.startTracking();
  const s0 = tracker.getSnapshot();
  if (s0.status !== "tracking") { console.log(label, "-> could not start:", s0.status, s0.msg); return; }
  let t = 0, peak = 0;
  for (let n = 0; t < dur * 1000; t += dt, n++) { const [ax, ay, az] = accelFn(t / 1000); emit(ax, ay, az, 0, 0); await tick(dt); if (process.env.TRACE && n % 6 === 0) { const q: any = tracker as any, st = tracker.getSnapshot(); console.log(`t=${(t/1000).toFixed(2)} a=(${ax.toFixed(2)},${ay.toFixed(2)}) v=(${q.vx.toFixed(0)},${q.vy.toFixed(0)}) pos=(${(st.pos!.x-600).toFixed(0)},${(st.pos!.y-600).toFixed(0)}) still=${q.stillMs.toFixed(0)} ema=${q.emaMag.toFixed(3)} brk=${q.braking} noise=${q.noiseSd.toFixed(3)}`); } }
  for (let k = 0; k < 120; k++) { emit(0, 0, 0, 0, 0); await tick(dt); } // settle 2 s
  const s = tracker.getSnapshot();
  console.log(`${label.padEnd(66)} -> moved dx=${(s.pos!.x - 600).toFixed(0)} dy=${(s.pos!.y - 600).toFixed(0)} mm   steps=${s.steps}${s.clamped ? "  (held at floor edge)" : ""}  pos=(${s.pos!.x.toFixed(0)},${s.pos!.y.toFixed(0)}) heading=${s.heading?.toFixed(0)}`);
}

// ---- motion profiles ---------------------------------------------------------------------------------------------------------
/** minimum-jerk displacement D (m) in T seconds starting at t0, along direction (ux,uy): returns acceleration profile */
const minJerk = (D: number, T: number, t0: number, ux: number, uy: number) => (t: number): [number, number, number] => {
  const s = (t - t0) / T; if (s < 0 || s > 1) return [0, 0, 0];
  const a = (D / (T * T)) * (60 * s - 180 * s * s + 120 * s ** 3);
  return [a * ux, a * uy, 0];
};
const walkBounce = (t: number): [number, number, number] => [0.3 * Math.sin(2 * Math.PI * 1 * t), 0.4 * Math.sin(2 * Math.PI * 1 * t), 2.2 * Math.sin(2 * Math.PI * 2 * t)];
const good: Opt = { hz: 60, noise: 0.03, bias: [0.04, -0.03], quant: 0, hasLinear: true };
const gravOnly: Opt = { hz: 60, noise: 0.03, bias: [0.04, -0.03], quant: 0, hasLinear: false };
const poor: Opt = { hz: 50, noise: 0.08, bias: [0.12, -0.10], quant: 0.05, hasLinear: true };
const coarse: Opt = { hz: 60, noise: 0.03, bias: [0.04, -0.03], quant: 0.1, hasLinear: true };
const sum = (...fs: ((t: number) => [number, number, number])[]) => (t: number): [number, number, number] => fs.reduce((a, f) => { const v = f(t); return [a[0] + v[0], a[1] + v[1], a[2] + v[2]] as [number, number, number]; }, [0, 0, 0] as [number, number, number]);
const only = process.argv[2];
const T: [string, Opt, "walking" | "sliding", (t: number) => [number, number, number], number, Ori?][] = [
  ["slide 25cm/0.6s +Y, linear accel present", good, "sliding", minJerk(0.25, 0.6, 0.5, 0, 1), 2],
  ["slide 25cm/0.6s +Y, gravity-included only", gravOnly, "sliding", minJerk(0.25, 0.6, 0.5, 0, 1), 2],
  ["slide 25cm/0.6s +Y, 0.1 m/s² quantised readings", coarse, "sliding", minJerk(0.25, 0.6, 0.5, 0, 1), 2],
  ["slide 25cm/1.5s +X (slower)", good, "sliding", minJerk(0.25, 1.5, 0.5, 1, 0), 3],
  ["slide 25cm/3s +X (slow)", good, "sliding", minJerk(0.25, 3, 0.5, 1, 0), 4],
  ["hand-move 60cm/2s +Y (typical 'move phone around')", good, "sliding", minJerk(0.6, 2, 0.5, 0, 1), 3],
  ["WALKING mode, hand-move 60cm/2s (no steps)", good, "walking", minJerk(0.6, 2, 0.5, 0, 1), 3],
  ["WALKING mode, real walking 6 steps (gravity removed)", good, "walking", walkBounce, 6],
  ["WALKING mode, real walking 6 steps (gravity-included only)", gravOnly, "walking", walkBounce, 6],
  ["stationary 10 s sliding (drift check)", good, "sliding", () => [0, 0, 0], 10],
  ["HELD TILTED 45°, 25cm/0.6s +Y, linear accel", good, "sliding", minJerk(0.25, 0.6, 0.5, 0, 1), 2, { alpha: 0, beta: 45, gamma: 0 }],
  ["HELD TILTED 45°, 25cm/0.6s +Y, gravity-included only", gravOnly, "sliding", minJerk(0.25, 0.6, 0.5, 0, 1), 2, { alpha: 0, beta: 45, gamma: 0 }],
  ["HELD UPRIGHT 80°, 25cm/0.6s +X, linear accel", good, "sliding", minJerk(0.25, 0.6, 0.5, 1, 0), 2, { alpha: 0, beta: 80, gamma: 0 }],
  ["tilted 30° + rolled 20° + compass turned 120°, 40cm/0.8s diagonal", good, "sliding", minJerk(0.4, 0.8, 0.5, 0.7071, 0.7071), 2.5, { alpha: 120, beta: 30, gamma: 20 }],
  ["tilted 45°, gravity-included, stationary 10 s (drift check)", gravOnly, "sliding", () => [0, 0, 0], 10, { alpha: 0, beta: 45, gamma: 0 }],
  ["POOR phone (noise 0.08, bias 0.12, 50 Hz): 25cm/0.6s +Y", poor, "sliding", minJerk(0.25, 0.6, 0.5, 0, 1), 2],
  ["POOR phone: 40cm/1.2s +X", poor, "sliding", minJerk(0.4, 1.2, 0.5, 1, 0), 3],
  ["POOR phone: stationary 10 s (must stay put)", poor, "sliding", () => [0, 0, 0], 10],
  ["slide 10cm/0.5s +Y (small)", good, "sliding", minJerk(0.10, 0.5, 0.5, 0, 1), 2],
  ["slide 5cm/0.4s +X (tiny)", good, "sliding", minJerk(0.05, 0.4, 0.5, 1, 0), 2],
  ["SQUARE 20cm sides with 0.6 s pauses: must return to start (0,0)", good, "sliding", sum(minJerk(0.2, 0.6, 0.5, 1, 0), minJerk(0.2, 0.6, 1.7, 0, 1), minJerk(0.2, 0.6, 2.9, -1, 0), minJerk(0.2, 0.6, 4.1, 0, -1)), 6],
  ["OUT-AND-BACK 30cm, no pause between (ends at start)", good, "sliding", sum(minJerk(0.3, 0.7, 0.5, 0, 1), minJerk(0.3, 0.7, 1.2, 0, -1)), 3.5],
  ["zig-zag: +X 30cm, +Y 20cm, -X 10cm (expect +200,+200)", good, "sliding", sum(minJerk(0.3, 0.7, 0.5, 1, 0), minJerk(0.2, 0.6, 1.8, 0, 1), minJerk(0.1, 0.5, 3.0, -1, 0)), 5],
  ["push 1.2 m +Y (walls): marker must stay on the map", good, "sliding", minJerk(1.2, 1.6, 0.5, 0, 1), 3.5],
];
for (const [l, o, m, f, d, ori] of T) if (!only || l.includes(only)) await run(o, m, f, d, l, ori);
process.exit(0);
