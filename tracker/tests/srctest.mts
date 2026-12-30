let vt = 0; (globalThis as any).performance = { now: () => vt };
(globalThis as any).setInterval = () => 0; (globalThis as any).setTimeout = () => 0;
const sensors: Record<string, any> = {};
const mk = (name: string) => class { x = 0; y = 0; z = 0; h: any = {}; constructor() { sensors[name] = this; } addEventListener(n: string, f: any) { this.h[n] = f; } start() {} stop() {} };
const win: any = { isSecureContext: true, DeviceMotionEvent: function () {}, addEventListener() {}, removeEventListener() {}, Accelerometer: mk("acc"), LinearAccelerationSensor: mk("lin"), Gyroscope: mk("gyro") };
(globalThis as any).window = win; Object.defineProperty(globalThis, "navigator", { value: { permissions: { query: () => Promise.reject() } }, configurable: true });
const { manager } = await import("../src/sensors/sensorManager");
const got: string[] = []; manager.onSample((s) => { if (s.k === "acc") got.push(s.kind); });
await manager.start();
const fire = (n: string, z: number) => { const s = sensors[n]; s.x = 0; s.y = 0; s.z = z; s.h.reading(); };
fire("acc", 9.8); fire("acc", 9.8);          // gravity-included source wins the race first
fire("lin", 0.01); fire("lin", 0.02);        // gravity-removed source arrives -> must take over
fire("acc", 9.8);                            // and the gravity-included one must now be ignored
console.log(got.join(" | "));
const ok = got.join("|") === ["gravity included","gravity included","gravity removed","gravity removed"].join("|");
console.log(ok ? "PASS: gravity-removed source takes over and sources are not mixed" : "FAIL"); process.exit(ok ? 0 : 1);
