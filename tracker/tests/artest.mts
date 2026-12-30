// Tests the AR path: pose maths, then the real arStore + tracker driven by a fake WebXR session (DOM / WebGL stubbed).
let vt = 0;
(globalThis as any).performance = { now: () => vt };
const tm: any[] = []; let id = 1;
(globalThis as any).setTimeout = (fn: any, ms = 0) => { tm.push({ at: vt + ms, fn, id: id++ }); return id; };
(globalThis as any).setInterval = (fn: any, ms = 0) => { tm.push({ at: vt + ms, fn, id: id++, every: ms }); return id; };
(globalThis as any).clearInterval = () => {};
const fireTimers = () => { for (const t of tm) if (t.at <= vt) { if (t.every) t.at += t.every; else t.at = Infinity; t.fn(); } };
const store: any = {}; (globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
const el = (): any => { const o: any = { style: {}, children: [], addEventListener() {}, append(...c: any[]) { this.children.push(...c); }, appendChild(c: any) { this.children.push(c); }, getContext: () => ({ clearRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {} }) }; return o; };
const glStub: any = { FRAMEBUFFER: 1, COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, bindFramebuffer() {}, clearColor() {}, clear() {} };
(globalThis as any).document = { createElement: (t: string) => { const e = el(); if (t === "canvas") e.getContext = (k: string) => (k === "webgl" ? glStub : el().getContext()); return e; }, body: el() };
let sessionEnd: any = null, frameCb: any = null;
const session: any = { addEventListener: (n: string, f: any) => { if (n === "end") sessionEnd = f; }, updateRenderState: async () => {}, requestReferenceSpace: async () => ({}), requestAnimationFrame: (cb: any) => { frameCb = cb; }, renderState: { baseLayer: { framebuffer: null } }, end() { sessionEnd?.(); } };
const lis: any = {}; const win: any = { isSecureContext: true, addEventListener(n: string, f: any) { (lis[n] ||= []).push(f); }, removeEventListener() {}, XRWebGLLayer: class {}, setInterval: (f: any, ms: number) => { tm.push({ at: vt + ms, fn: f, id: id++, every: ms }); return id; }, clearInterval() {}, DeviceMotionEvent: function () {} };
(globalThis as any).window = win;
Object.defineProperty(globalThis, "navigator", { value: { xr: { isSessionSupported: async () => true, requestSession: async () => session }, permissions: { query: () => Promise.reject() } }, configurable: true });

const P = "../src/";
const { headingOf, ArFloorMapper } = await import(P + "ar/pose");
const { arStore } = await import(P + "ar/xr");
const { tracker } = await import(P + "tracking/tracker");
const { manager } = await import(P + "sensors/sensorManager");

let fails = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const mul = (a: any, b: any) => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
const qX = (deg: number) => ({ x: Math.sin((deg * Math.PI) / 360), y: 0, z: 0, w: Math.cos((deg * Math.PI) / 360) });
const qY = (deg: number) => ({ x: 0, y: Math.sin((deg * Math.PI) / 360), z: 0, w: Math.cos((deg * Math.PI) / 360) });
const flat = qX(-90);                  // phone flat, screen up, top edge pointing to XR -Z
const upright = qX(0);                 // phone upright, camera looking along -Z
ok(Math.abs(headingOf(flat)) < 1e-6, "flat phone, top edge forward -> heading 0");
ok(Math.abs(headingOf(upright)) < 1e-6, "upright phone, camera forward -> heading 0 (no jump between flat and upright)");
ok(Math.abs(headingOf(mul(qY(-90), flat)) - 90) < 1e-6, "turn 90° clockwise (seen from above) -> heading 90");
ok(Math.abs(headingOf(mul(qY(90), upright)) - 270) < 1e-6, "turn 90° counter-clockwise -> heading 270");
const m = new ArFloorMapper(); m.zero({ x: 5, y: 1.2, z: 3 }, flat, { x: 600, y: 600 }, 0);
let r = m.map({ x: 5, y: 1.2, z: 3 - 0.3 }, flat); ok(Math.abs(r.pos.x - 600) < 1e-6 && Math.abs(r.pos.y - 900) < 1e-6, `0.30 m forward (-Z) -> floor +Y 300 mm (got ${r.pos.x.toFixed(1)}, ${r.pos.y.toFixed(1)})`);
r = m.map({ x: 5.2, y: 1.2, z: 3 }, flat); ok(Math.abs(r.pos.x - 800) < 1e-6 && Math.abs(r.pos.y - 600) < 1e-6, "0.20 m to the right (+X) -> floor +X 200 mm");
const m2 = new ArFloorMapper(); m2.zero({ x: 0, y: 0, z: 0 }, mul(qY(-90), flat), { x: 600, y: 600 }, 0); // phone initially faced XR-east but the floor says it faces +Y
r = m2.map({ x: 0.3, y: 0, z: 0 }, mul(qY(-90), flat)); ok(Math.abs(r.pos.y - 900) < 1e-6 && Math.abs(r.pos.x - 600) < 1e-6 && Math.abs(r.heading) < 1e-6, "start-heading alignment: moving along the initial facing direction is +Y");

// ---- the real store + tracker with a fake WebXR session ----
await new Promise((r) => setImmediate(r));
ok(arStore.getSnapshot().status === "ready", "WebXR support detected (status ready)");
await arStore.start();
ok(arStore.getSnapshot().status === "running", "session started (status running)");
const pose = (x: number, y: number, z: number, q: any) => ({ session, getViewerPose: () => ({ emulatedPosition: false, transform: { position: { x, y, z }, orientation: q } }) });
const feed = (x: number, z: number, q: any = flat) => { vt += 60; fireTimers(); const f = frameCb; f(0, pose(x, 1.2, z, q)); };
feed(0, 0); // first pose = zero reference
// walk 0.5 m forward in 10 frames, then 0.3 m right
for (let i = 1; i <= 10; i++) feed(0, -0.05 * i);
for (let i = 1; i <= 6; i++) feed(0.05 * i, -0.5);
let t = tracker.getSnapshot();
ok(t.status === "tracking" && !!t.pos, "tracker is tracking from AR poses");
ok(Math.abs(t.pos!.x - 900) < 2 && Math.abs(t.pos!.y - 1100) < 2, `0.5 m forward + 0.3 m right -> floor (900, 1100)  got (${t.pos!.x.toFixed(0)}, ${t.pos!.y.toFixed(0)})`);
ok(Math.abs(t.distance - 800) < 5, `path length ~800 mm (got ${t.distance.toFixed(0)})`);
// IMU samples must be ignored while AR is fresh: shake the phone hard through the real sensorManager and check the AR position is untouched
const before = { ...t.pos! };
await manager.start();
for (let i = 0; i < 40; i++) { vt += 16; (lis["devicemotion"] || []).forEach((f: any) => f({ acceleration: { x: 0, y: 6 * Math.sin(i / 3), z: 0 }, accelerationIncludingGravity: { x: 0, y: 6 * Math.sin(i / 3), z: 9.8 }, rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 16 })); }
t = tracker.getSnapshot();
ok(Math.hypot(t.pos!.x - before.x, t.pos!.y - before.y) < 1e-9, "IMU shaking is ignored while ARCore drives the position");
// zero here
arStore.zero(); feed(0.3, -0.5); t = tracker.getSnapshot();
ok(Math.abs(t.pos!.x - 600) < 2 && Math.abs(t.pos!.y - 600) < 2, `Zero here puts the phone back on the start point (got ${t.pos!.x.toFixed(0)}, ${t.pos!.y.toFixed(0)})`);
// tracking lost: null pose keeps last position
const keep = { ...tracker.getSnapshot().pos! };
vt += 60; fireTimers(); frameCb(0, { session, getViewerPose: () => null });
ok(Math.hypot(tracker.getSnapshot().pos!.x - keep.x, tracker.getSnapshot().pos!.y - keep.y) < 1e-9, "null pose (tracking lost) holds the last position");
vt += 1000; fireTimers();
ok(arStore.getSnapshot().lost === true, "lost flag set after 700 ms without a pose");
feed(0.3, -0.5); ok(arStore.getSnapshot().lost === false, "lost flag cleared when poses return");
arStore.stop(); ok(arStore.getSnapshot().status === "ready" && tracker.getSnapshot().status === "paused", "Stop AR ends the session cleanly");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED"); process.exit(fails ? 1 : 0);
