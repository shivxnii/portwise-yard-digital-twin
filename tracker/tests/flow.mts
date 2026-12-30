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

const cvStub = () => ({ width: 0, height: 0, getContext: () => ({}), toBlob() {} });
(globalThis as any).document = { createElement: () => cvStub(), body: {} };

const { manager } = await import("../src/sensors/sensorManager");
const { tracker } = await import("../src/tracking/tracker");
const { refStore } = await import("../src/tracking/reference");
const { modeStore } = await import("../src/tracking/mode");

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

// The same sequence the "Start tracking (no camera)" button runs (QuickStart.tsx), no camera object is ever started.
const good: Opt = { hz: 60, noise: 0.03, bias: [0.04, -0.03], quant: 0, hasLinear: true };
let fails = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const minJerk = (D: number, T: number, t0: number, ux: number, uy: number) => (t: number): [number, number, number] => { const s = (t - t0) / T; if (s < 0 || s > 1) return [0, 0, 0]; const a = (D / (T * T)) * (60 * s - 180 * s * s + 120 * s ** 3); return [a * ux, a * uy, 0]; };
async function press(opt: Opt, ori: Ori | null, shakeFirstMs = 0) {
  cur = opt; ORI = ori ?? { alpha: 0, beta: 0, gamma: 0 }; H0 = hdg0Of(ORI);
  for (const k of Object.keys(lis)) lis[k].length = 0;
  (manager as any).running = false; (manager as any).S = undefined; await manager.start();
  if (!ori) { const orig = lis["deviceorientation"]; (lis as any).deviceorientation = []; void orig; }
  modeStore.set("imu"); tracker.setMode("sliding"); tracker.recalibrate(); tracker.setStart({ x: 600, y: 600 }); tracker.setStartHeading(0);
  const dt = 1000 / opt.hz; let t = 0;
  const p = refStore.setReference();
  for (; t < 2300; t += dt) { const sh = t < shakeFirstMs ? 2 * Math.sin(t / 40) : 0; emit(0, sh, 0, 0, 0); await tick(dt); }
  await p; return { dt };
}
async function moveAndRead(f: (t: number) => [number, number, number], dur: number, dt: number) {
  for (let t = 0; t < dur * 1000; t += dt) { const [a, b, c] = f(t / 1000); emit(a, b, c, 0, 0); await tick(dt); }
  for (let k = 0; k < 120; k++) { emit(0, 0, 0, 0, 0); await tick(dt); }
  return tracker.getSnapshot();
}
{ // 1. flat phone, normal start
  const { dt } = await press(good, { alpha: 0, beta: 0, gamma: 0 }); refStore.startTracking();
  let s = tracker.getSnapshot(); ok(s.status === "tracking", "Start tracking button -> status tracking (no camera started)");
  s = await moveAndRead(minJerk(0.25, 0.6, 0.5, 1, 0), 2, dt); ok(Math.abs(s.pos!.x - 850) < 25 && Math.abs(s.pos!.y - 600) < 25, `flat: 25 cm right -> X ${s.pos!.x.toFixed(0)} (want ~850)`);
}
{ // 2. phone held tilted at an arbitrary compass direction
  const { dt } = await press(good, { alpha: 200, beta: 50, gamma: -10 }); refStore.startTracking();
  const s = await moveAndRead(minJerk(0.3, 0.7, 0.5, 0, 1), 2, dt); ok(tracker.getSnapshot().status === "tracking" && Math.abs(s.pos!.y - 900) < 30 && Math.abs(s.pos!.x - 600) < 30, `tilted 50°, any compass direction: 30 cm forward -> (${s.pos!.x.toFixed(0)}, ${s.pos!.y.toFixed(0)}) want ~(600, 900)`);
}
{ // 3. phone with NO orientation sensor at all
  const { dt } = await press(good, null); refStore.startTracking();
  const s = await moveAndRead(minJerk(0.25, 0.6, 0.5, 0, 1), 2, dt); ok(tracker.getSnapshot().status === "tracking" && Math.abs(s.pos!.y - 850) < 30, `no orientation sensor, flat: 25 cm forward -> Y ${s.pos!.y.toFixed(0)} (want ~850)`);
}
{ // 4. phone still moving at the start -> first attempt refused ("moved"), retry works
  cur = good; ORI = { alpha: 0, beta: 0, gamma: 0 }; H0 = 0; for (const k of Object.keys(lis)) lis[k].length = 0;
  (manager as any).running = false; (manager as any).S = undefined; await manager.start(); modeStore.set("imu"); tracker.setMode("sliding"); tracker.recalibrate();
  const dt = 1000 / 60; const p = refStore.setReference(); for (let t = 0; t < 2300; t += dt) { emit(0, 3 * Math.sin(t / 40), 0, 0, 0); await tick(dt); } await p;
  ok(tracker.getSnapshot().status === "not-calibrated" && /moved/.test(tracker.getSnapshot().msg), "shaking while calibrating is refused with a clear message");
  const p2 = refStore.setReference(); for (let t = 0; t < 2300; t += dt) { emit(0, 0, 0, 0, 0); await tick(dt); } await p2; ok(tracker.getSnapshot().status === "ready", "second attempt (held still) calibrates");
}
{ // 5. marker never leaves the 1200 x 1200 floor
  const { dt } = await press(good, { alpha: 0, beta: 0, gamma: 0 }); refStore.startTracking();
  const s = await moveAndRead(minJerk(1.2, 1.6, 0.5, 1, 1), 3.5, dt); ok(s.pos!.x >= 0 && s.pos!.x <= 1200 && s.pos!.y >= 0 && s.pos!.y <= 1200 && s.clamped, `1.2 m diagonal push: marker held on the map at (${s.pos!.x.toFixed(0)}, ${s.pos!.y.toFixed(0)})`);
}
{ // 6. a phone whose accelerometer reads 20 % low: fit the scale from one known distance, then it is right
  const { dt } = await press(good, { alpha: 0, beta: 0, gamma: 0 }); refStore.startTracking();
  const weak = (f: (t: number) => [number, number, number]) => (t: number): [number, number, number] => { const v = f(t); return [v[0] * 0.8, v[1] * 0.8, v[2]]; };
  let s = await moveAndRead(weak(minJerk(0.3, 0.7, 0.5, 1, 0)), 2, dt); const shown = s.pos!.x - 600;
  ok(shown > 220 && shown < 260, `weak sensor reads ${shown.toFixed(0)} mm for a real 300 mm`);
  tracker.fixScale(300, shown); ok(Math.abs(tracker.getSnapshot().scale - 1.25) < 0.08, `fixScale -> scale ${tracker.getSnapshot().scale.toFixed(2)} (want ~1.25)`);
  refStore.resetToReference(); refStore.startTracking();
  s = await moveAndRead(weak(minJerk(0.3, 0.7, 0.5, 0, 1)), 2, dt); ok(Math.abs(s.pos!.y - 900) < 20, `next 300 mm move now reads ${(s.pos!.y - 600).toFixed(0)} mm`);
  tracker.resetScale();
}
{ // 7. the marker follows DURING the move (not only after it stops)
  const { dt } = await press(good, { alpha: 0, beta: 0, gamma: 0 }); refStore.startTracking();
  const f = minJerk(0.4, 1.0, 0.5, 0, 1); let mid = 0;
  for (let t = 0; t < 1500; t += dt) { const [a, b, c] = f(t / 1000); emit(a, b, c, 0, 0); await tick(dt); if (Math.abs(t - 1000) < dt) mid = tracker.getSnapshot().pos!.y - 600; }
  ok(mid > 120 && mid < 280, `halfway through a 400 mm move the marker is already at ${mid.toFixed(0)} mm (live, no waiting for the stop)`);
}
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED"); process.exit(fails ? 1 : 0);
