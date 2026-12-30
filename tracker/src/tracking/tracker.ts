import { manager, Sample } from "../sensors/sensorManager";
import { Config, Pt, gridSize } from "./grid";

/*
 * POSITIONING ENGINE (reads only the real samples published by sensors/sensorManager.ts)
 *
 * Heading H is in degrees, clockwise from the floor's +Y axis:  X += d*sin(H),  Y += d*cos(H).
 * The starting position and starting heading are DECLARED by the user. An IMU cannot discover an absolute location.
 *
 * Heading   : gyroscope yaw rate (about the phone's Z axis) is integrated, then pulled gently toward the
 *             orientation-sensor yaw (alpha) and, weakly, toward the compass. Only used while the phone is held roughly flat.
 * Movement  : "walking" mode detects steps from the accelerometer and advances the position one step at a time.
 *             "sliding" mode never changes the position automatically, because step detection does not measure sliding.
 * Uncertainty: a simple model (step-length error + heading bias). It is a planning figure, NOT a measured accuracy.
 *
 * All step parameters below are untested starting values. Replace this class with a camera/AprilTag estimator later
 * by keeping the same TState fields and methods.
 */

export type Status = "not-calibrated" | "ready" | "tracking" | "paused";
export type MoveMode = "walking" | "sliding";
export interface ReturnCheck { dx: number; dy: number; dist: number; steps: number; at: string }
export interface TState {
  cfg: Config; cols: number; rows: number;
  start: Pt; startHeading: number;
  status: Status; busy: boolean; msg: string;
  pos: Pt | null; heading: number | null; headingSrc: string; compassUsed: boolean;
  trail: Pt[]; steps: number; distance: number; sigma: number | null;
  mode: MoveMode; stepLen: number; clamped: boolean; returnCheck: ReturnCheck | null;
  /** Camera height above the floor (mm) from the last vision update, and whether vision is currently driving the position. */
  z: number | null; visionOk: boolean; speed: number;
  /** Distance scale for sensors-only movement (1 = as measured). Set from a known distance with fixScale(). */
  scale: number; moving: boolean;
  /** The last finished sensors-only stroke: how far, which way it was shown going, and which way the phone was pointing. Used to check/fix directions. */
  lastStroke: StrokeInfo | null;
  /** Direction calibration of this phone's accelerometer axes ("none" = factory axes). */
  axis: { rot: number; mirror: boolean; level: "none" | "forward" | "full"; inverted: boolean };
}
export interface StrokeInfo { id: number; lenMm: number; shownDeg: number; headingDeg: number | null; devDeg: number; peak: number; dx: number; dy: number }

export const FLOOR: Config = { roomL: 1200, roomB: 1200, tileL: 600, tileB: 600 };
const STEP_THRESHOLD = 0.75;   // m/s²; starting threshold for typical phone-carried walking
const STEP_RELEASE_THRESHOLD = 0.25; // hysteresis prevents duplicate steps from one impact
const STEP_MIN_GAP_MS = 320;
const REF_AMPLITUDE = 3;      // m/s² peak-to-valley that maps to the nominal step length
const START_SIGMA = 50;       // mm, tolerance of placing the phone on the declared start point
const MAX_TRAIL = 5000;
const SLIDE_LEAK = 0;         // 1/s velocity damping in sliding mode. A leak makes the stop-phase integral too small, so velocity does not return to zero after a move and the phone keeps 'drifting' backwards; zero-velocity updates now do the drift control instead
const ROT_DPS = 720;          // deg/s: gyroscope rate above which acceleration is ignored for a moment. Only a wild flick: a real wrist turns 100-500 deg/s while carrying a phone and that must keep moving the marker.
const ORI_GATE_DPS = 100;     // deg/s of orientation-sensor turning that pauses movement on a phone with no usable gyroscope and a gravity-included accelerometer
const ROT_HOLD_MS = 100;      // keep ignoring acceleration this long after an extreme flick
const LULL_MS = 350;          // ms without acceleration before speed starts to fade
const LULL_LEAK = 2;          // 1/s: speed with no acceleration behind it fades (a hand-held phone does not glide at constant speed)
const PROCESS_NOISE = 40;     // mm per sqrt(second): how fast the IMU-only estimate loses certainty (used only when fusing with a camera)
const REF_KEY = "imu-tracker.ref.v1";
const loadRef = (): Pt => { try { const o = JSON.parse(localStorage.getItem(REF_KEY) || "null"); if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) return { x: o.x, y: o.y }; } catch { /* ignore */ } return { x: 600, y: 600 }; }; // default: the + where the four tiles meet
const SCALE_KEY = "imu-tracker.scale.v1";
const loadScale = (): number => { try { const v = Number(localStorage.getItem(SCALE_KEY)); if (Number.isFinite(v) && v >= 0.3 && v <= 3) return v; } catch { /* ignore */ } return 1; };
const AXIS_KEY = "imu-tracker.axis.v1";
const loadAxis = (): TState["axis"] => { try { const o = JSON.parse(localStorage.getItem(AXIS_KEY) || "null"); if (o && Number.isFinite(o.rot)) return { rot: o.rot, mirror: !!o.mirror, level: o.level === "full" ? "full" : "forward", inverted: false }; } catch { /* ignore */ } return { rot: 0, mirror: false, level: "none", inverted: false }; };
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const wrap360 = (d: number) => ((d % 360) + 360) % 360;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const D2R = Math.PI / 180;
/** Gravity-aligned phone attitude (W3C deviceorientation Z-X'-Y'' angles, degrees): rows of the device->earth matrix we need. */
const upDev = (beta: number, gamma: number): [number, number, number] => { const b = beta * D2R, g = gamma * D2R; return [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)]; };
/** Earth East/North components of a device-frame vector. */
const toEN = (v: [number, number, number], alpha: number, beta: number, gamma: number): [number, number] => {
  const cA = Math.cos(alpha * D2R), sA = Math.sin(alpha * D2R), cB = Math.cos(beta * D2R), sB = Math.sin(beta * D2R), cG = Math.cos(gamma * D2R), sG = Math.sin(gamma * D2R);
  return [(cA * cG - sA * sB * sG) * v[0] + -cB * sA * v[1] + (cG * sA * sB + cA * sG) * v[2], (cG * sA + cA * sB * sG) * v[0] + cA * cB * v[1] + (sA * sG - cA * cG * sB) * v[2]];
};
/** Device->earth rotation (rows East, North, Up) from the orientation sensor angles. M * v gives the East/North/Up components of a device-frame vector v. */
const matOri = (alpha: number, beta: number, gamma: number): number[] => {
  const cA = Math.cos(alpha * D2R), sA = Math.sin(alpha * D2R), cB = Math.cos(beta * D2R), sB = Math.sin(beta * D2R), cG = Math.cos(gamma * D2R), sG = Math.sin(gamma * D2R);
  return [cA * cG - sA * sB * sG, -cB * sA, cG * sA * sB + cA * sG, cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB, -cB * sG, sB, cB * cG];
};
/** M * exp([w]x dt): the attitude after the phone turned by the gyroscope rate w (rad/s, device axes) for dt seconds. Exact (Rodrigues), no lag. */
const turnMat = (M: number[], w: [number, number, number], dt: number): number[] => {
  const n = Math.hypot(w[0], w[1], w[2]), th = n * dt; if (n < 1e-9 || th < 1e-9) return M;
  const kx = w[0] / n, ky = w[1] / n, kz = w[2] / n, c = Math.cos(th), s = Math.sin(th), v = 1 - c;
  const R = [c + kx * kx * v, kx * ky * v - kz * s, kx * kz * v + ky * s, ky * kx * v + kz * s, c + ky * ky * v, ky * kz * v - kx * s, kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v];
  const o = new Array(9); for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) o[r * 3 + q] = M[r * 3] * R[q] + M[r * 3 + 1] * R[3 + q] + M[r * 3 + 2] * R[6 + q];
  return o;
};
const orthonorm = (M: number[]): number[] => {
  const nz = (a: number[]) => { const m = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / m, a[1] / m, a[2] / m]; };
  const r0 = nz(M.slice(0, 3)), d = r0[0] * M[3] + r0[1] * M[4] + r0[2] * M[5], r1 = nz([M[3] - d * r0[0], M[4] - d * r0[1], M[5] - d * r0[2]]);
  return [...r0, ...r1, r0[1] * r1[2] - r0[2] * r1[1], r0[2] * r1[0] - r0[0] * r1[2], r0[0] * r1[1] - r0[1] * r1[0]];
};
const mulT = (A: number[], B: number[]): number[] => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) o[r * 3 + q] = A[r] * B[q] + A[3 + r] * B[3 + q] + A[6 + r] * B[6 + q]; return o; }; // A^T * B
/** Rotation vector (axis * angle, radians) of a rotation matrix. */
const rotVec = (R: number[]): number[] => { const th = Math.acos(clamp((R[0] + R[4] + R[8] - 1) / 2, -1, 1)), sn = Math.sin(th); if (th < 1e-6 || sn < 1e-6) return [0, 0, 0]; const k = th / (2 * sn); return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k]; };
const matAngle = (A: number[], B: number[]) => Math.acos(clamp((A.reduce((t, v, i) => t + v * B[i], 0) - 1) / 2, -1, 1)) / D2R;
/**
 * Compass-style heading of the phone from its attitude, 0 = the direction the phone faced at alpha 0, clockwise. Phone flat: its top edge.
 * Phone held upright: the direction the back camera faces. The two agree while the phone tips up from flat, so there is no jump.
 */
const headingFromOri = (alpha: number, beta: number, gamma: number): number => {
  const top = toEN([0, 1, 0], alpha, beta, gamma), fwd = toEN([0, 0, -1], alpha, beta, gamma), h = Math.hypot(top[0], top[1]) >= 0.5 * Math.hypot(fwd[0], fwd[1]) ? top : fwd; // top edge until the phone is clearly upright (a rolled, tilted phone must not turn the reference towards the camera axis)
  return wrap360(Math.atan2(h[0], h[1]) / D2R);
};
const MARGIN = 800; // vision may place the phone outside the 2x2 floor (then the map says "outside the floor")

class Tracker {
  private st: TState;
  private listeners = new Set<() => void>();
  private a0: number | null = null; private c0: number | null = null; private h0 = 0; private H = 0;
  private be = 0; private ga = 0; private al: number | null = null;
  /** Attitude kept by the gyroscope (no lag) and only gently pulled to the orientation sensor while the phone is not turning fast. gyroBad: the gyroscope disagreed with the orientation sensor, so it is not trusted. */
  private M: number[] | null = null; private Mp: number[] | null = null; private attHist: { t: number; Mo: number[]; Mp: number[] }[] = []; private badMs = 0; private gyroBad = false; private devEma = 0; private oriT = 0; attDev = 0;
  private lastG = 0; private lastEmit = 0; private sigmaT = 0;
  private visionAt = 0; private vx = 0; private vy = 0; private lastA = 0; private stillMs = 0; private gyroMag = 0; private biasX = 0; private biasY = 0; private biasInit = false; private noiseSd = 0.05; private emaMag = 0; private braking = false; private arAt = 0; private arLast: Pt | null = null; private hdg0: number | null = null; private raw: Pt | null = null;
  private buf: { t: number; dt: number; aE: number; aN: number; x0: number; y0: number }[] = []; private strokeActive = false; private strokeT0 = 0; private strokeRaw0: Pt = { x: 0, y: 0 }; private strokeDist0 = 0; private mE = 0; private mN = 0; private rotUntil = 0; private lullMs = 0; private oriHist: { t: number; a: number; b: number; g: number }[] = []; private oriRate = 0; private accSign = 1; private gDev: [number, number, number] | null = null; private gyroT = 0; private wDev: [number, number, number] = [0, 0, 0]; private rawA: [number, number, number] = [0, 0, 0]; private strokeId = 0; private lastDev: [number, number] = [0, 0]; private accGrav = false; private biasZ = 0; private calmMs = 0; private wPrev: [number, number, number] | null = null;
  private base = 0; private baseInit = false; private sm = 0; private above = false; private lastStep = 0; private wMax = -1e9; private wMin = 1e9;

  constructor() {
    const { cols, rows } = gridSize(FLOOR);
    this.st = {
      cfg: FLOOR, cols, rows, start: loadRef(), startHeading: 0, status: "not-calibrated", busy: false,
      msg: "Not calibrated. Position is unknown until you calibrate.", pos: null, heading: null, headingSrc: "–", compassUsed: false,
      trail: [], steps: 0, distance: 0, sigma: null, mode: "sliding", stepLen: 600, clamped: false, returnCheck: null, z: null, visionOk: false, speed: 0, scale: loadScale(), moving: false, lastStroke: null, axis: loadAxis()
    };
    manager.onSample((s) => this.onSample(s));
  }
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getSnapshot = () => this.st;
  private set(p: Partial<TState>) { this.st = { ...this.st, ...p }; this.listeners.forEach((l) => l()); }

  /* ---- setup ---- */
  setStart(p: Pt) {
    if (this.st.status === "tracking") return;
    const { roomL, roomB } = this.st.cfg;
    const q = { x: Math.round(clamp(p.x, 0, roomL)), y: Math.round(clamp(p.y, 0, roomB)) };
    try { localStorage.setItem(REF_KEY, JSON.stringify(q)); } catch { /* ignore */ }
    this.set({ start: q });
  }
  setStartHeading(deg: number) { if (this.st.status !== "tracking") this.set({ startHeading: wrap360(Number.isFinite(deg) ? deg : 0) }); }
  setStepLen(mm: number) { if (mm > 0) this.set({ stepLen: mm }); }
  setMode(m: MoveMode) {
    this.set({ mode: m, sigma: m === "walking" && this.st.status !== "not-calibrated" ? this.st.sigma ?? START_SIGMA : null,
      msg: m === "sliding" ? "Sliding mode: acceleration is integrated with gravity filtering, velocity leak and stationary resets. This is drift-prone; camera/visual fixes are required for reliable distance." : this.st.msg });
  }

  /** Current gravity-aligned heading from the orientation sensor, or null if the phone never reported an orientation. */
  private curHdg(): number | null { return this.al === null ? null : headingFromOri(this.al, this.be, this.ga); }
  private worldMode() { return this.hdg0 !== null && this.al !== null; }

  /* ---- calibration ---- */
  private flat() { return Math.abs(this.be) < 50 && Math.abs(this.ga) < 50; }

  async calibrate() {
    if (!manager.isRunning()) { this.set({ msg: "Start the sensors first." }); return; }
    this.set({ busy: true, status: "not-calibrated", msg: "Hold the phone still and flat on the start point, top edge facing the chosen heading. Reading for 2 s…" });
    const d = await manager.collect(2000);
    if (d.acc.length < 5) { this.set({ busy: false, msg: `Not enough live accelerometer readings (${d.acc.length}). Calibration was not completed.` }); return; }
    const spread = sd(d.acc.map((v) => Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0)));
    if (spread > 0.5) { this.set({ busy: false, msg: `The phone moved during calibration (variation ${spread.toFixed(2)} m/s²). Hold it still and try again.` }); return; }
    // Orientation is optional and the phone does NOT have to be flat any more: acceleration is rotated into the horizontal plane with the
    // orientation sensor. Without an orientation sensor the phone has to stay flat and the heading stays at the start direction.
    const o = d.ori.length >= 3 ? d.ori[d.ori.length - 1] : null;
    if (o && o[0] !== null && o[1] !== null && o[2] !== null) {
      const tilt = d.ori.slice(-60).filter((q) => q[1] !== null && q[2] !== null), be = mean(tilt.map((q) => q[1] as number)), ga = mean(tilt.map((q) => q[2] as number)); // tilt averaged over the still window: one noisy reading must not become the bias
      this.a0 = o[0]; this.al = o[0]; this.be = be; this.ga = ga; this.hdg0 = headingFromOri(o[0], be, ga); this.M = matOri(o[0], be, ga); this.gyroBad = false; this.devEma = 0;
    }
    else { this.a0 = null; this.al = null; this.be = 0; this.ga = 0; this.hdg0 = null; this.M = null; }
    // Resting reading (sensor bias, plus any gravity the tilt model does not cancel) and noise level, learned from the 2 s still window.
    const gk = this.accGrav ? 9.80665 : 0;
    // Some phones/browsers report the accelerometer with the opposite sign (gravity-included z reads -9.8 when flat, face up). With a gravity-included
    // source and a known tilt this is detectable, and every reading is then multiplied by -1 so that directions are not mirrored.
    this.accSign = 1; // decided afresh at every calibration (a stale value from an earlier source would mirror everything)
    if (this.accGrav && this.hdg0 !== null) { const upO = upDev(this.be, this.ga), dotG = [0, 1, 2].reduce((a, i) => a + mean(d.acc.map((v) => v[i] ?? 0)) * upO[i], 0); if (Math.abs(dotG) > 5) this.accSign = dotG < 0 ? -1 : 1; }
    this.set({ axis: { ...this.st.axis, inverted: this.accSign === -1 } });
    // Gravity direction in the phone's own axes, measured while still. From here on it is carried along by the gyroscope (see onGyro), so a late
    // orientation sensor can not turn gravity into fake movement while the phone is carried and turned.
    const mv = [0, 1, 2].map((i) => mean(d.acc.map((v) => this.accSign * (v[i] ?? 0)))), mm = Math.hypot(mv[0], mv[1], mv[2]);
    this.gDev = this.accGrav && mm > 5 ? [mv[0] / mm, mv[1] / mm, mv[2] / mm] : null;
    const up = this.gDev ?? upDev(this.be, this.ga);
    const col = (i: number) => d.acc.map((v) => this.accSign * (v[i] ?? 0) - gk * up[i]);
    this.biasX = mean(col(0)); this.biasY = mean(col(1)); this.biasZ = mean(col(2)); this.biasInit = true;
    this.noiseSd = clamp(Math.hypot(sd(col(0)), sd(col(1)), sd(col(2))), 0.01, 0.5); this.emaMag = 0;
    this.vx = 0; this.vy = 0; this.lastA = 0; this.stillMs = 0;
    this.buf = []; this.strokeActive = false; this.mE = 0; this.mN = 0;
    this.c0 = d.cmp.length ? (d.cmp[d.cmp.length - 1][0] as number) : null;
    this.h0 = this.st.startHeading; this.H = this.h0; this.lastG = 0;
    this.set({
      busy: false, status: "ready", pos: { ...this.st.start }, heading: this.h0, headingSrc: "calibrated", compassUsed: false,
      trail: [{ ...this.st.start }], steps: 0, distance: 0, sigma: this.st.mode === "walking" ? START_SIGMA : null, clamped: false, returnCheck: null,
      msg: `Calibrated at X ${this.st.start.x}, Y ${this.st.start.y} mm facing ${this.h0.toFixed(0)}°. ` + (this.hdg0 === null ? "No orientation sensor: keep the phone flat; heading stays at the start direction." : "Orientation sensor locked: the phone can be held flat or tilted.")
    });
  }
  recalibrate() { this.M = null; this.Mp = null; this.attHist = []; this.badMs = 0; this.gyroBad = false; this.vx = 0; this.vy = 0; this.buf = []; this.strokeActive = false; this.set({ z: null, visionOk: false, speed: 0, status: "not-calibrated", pos: null, heading: null, trail: [], steps: 0, distance: 0, sigma: null, returnCheck: null, msg: "Choose a start point and heading, place the phone there, then calibrate." }); }

  /* ---- tracking control ---- */
  startTracking() {
    if (this.st.status !== "ready") return;
    this.baseInit = false; this.sm = 0; this.above = false; this.lastStep = 0; this.wMax = -1e9; this.wMin = 1e9;
    this.set({ status: "tracking", msg: this.st.mode === "walking" ? "Tracking. Carry the phone flat in front of you and walk." : "Tracking in sliding mode: slide the phone; acceleration is integrated and corrected whenever it is still." });
  }
  /** "I am here": the person puts the phone's dot on the map by hand (also used by orientation-only mode). Speed is cleared and tracking continues from there. */
  placeAt(p: Pt) {
    if (this.st.status === "not-calibrated") return;
    const { roomL, roomB } = this.st.cfg, q = { x: clamp(p.x, 0, roomL), y: clamp(p.y, 0, roomB) };
    this.buf = []; this.strokeActive = false; this.vx = 0; this.vy = 0; this.raw = { ...q };
    this.set({ pos: q, trail: [...this.st.trail, q].slice(-MAX_TRAIL), clamped: false });
  }
  pause() { if (this.st.status === "tracking") this.set({ status: "paused", msg: "Paused. Steps are ignored." }); }
  resume() { if (this.st.status === "paused") { this.baseInit = false; this.set({ status: "tracking", msg: "Tracking resumed." }); } }
  resetPosition() {
    if (this.st.status === "not-calibrated") return;
    const s = this.st.start; this.buf = []; this.strokeActive = false; this.vx = 0; this.vy = 0; this.raw = null;
    const ch = this.curHdg(); this.H = this.worldMode() && ch !== null ? wrap360(this.h0 + wrap180(ch - (this.hdg0 as number))) : this.a0 !== null && this.al !== null && this.flat() ? wrap360(this.h0 + wrap180(this.a0 - this.al)) : this.h0;
    this.set({ status: "ready", pos: { ...s }, trail: [{ ...s }], steps: 0, distance: 0, sigma: this.st.mode === "walking" ? START_SIGMA : null, clamped: false, returnCheck: null, heading: this.H, msg: "Position reset to the calibration start point. Press Start Tracking to continue." });
  }
  clearTrail() { this.set({ trail: this.st.pos ? [{ ...this.st.pos }] : [] }); }
  setManual(p: Pt) {
    if (this.st.status === "not-calibrated") return;
    const q = { x: Math.round(clamp(p.x, 0, this.st.cfg.roomL)), y: Math.round(clamp(p.y, 0, this.st.cfg.roomB)) };
    this.set({ pos: q, trail: [...this.st.trail, q].slice(-MAX_TRAIL), sigma: null, clamped: false, msg: "Position placed manually." });
  }
  /**
   * Absolute position observation from the camera (a registered marker or manually selected tile corners).
   * If the engine has no position yet it is initialised from the camera. Otherwise the fix is blended in proportion to the two
   * uncertainties (a 2-D Kalman-style gain), and the camera heading pulls the IMU heading. The IMU orientation reference (h0) is shifted by
   * the same amount, so the correction is not undone by the orientation sensor on the next sample.
   */
  applyExternalFix(f: { pos: Pt; sigma: number; heading: number | null }): { kind: "init" | "blend" | "reacquire"; gain: number; innovation: number } {
    const st = this.st, { roomL, roomB } = st.cfg;
    const q = { x: clamp(f.pos.x, 0, roomL), y: clamp(f.pos.y, 0, roomB) };
    if (st.status === "not-calibrated" && !st.busy) {
      this.a0 = this.al; this.hdg0 = this.curHdg(); this.c0 = null; this.h0 = f.heading ?? st.startHeading; this.H = this.h0; this.lastG = 0;
      this.baseInit = false; this.sm = 0; this.above = false; this.wMax = -1e9; this.wMin = 1e9; this.sigmaT = performance.now();
      this.set({ status: "tracking", pos: q, heading: this.H, headingSrc: "camera fix", compassUsed: false, trail: [q], steps: 0, distance: 0, sigma: f.sigma, clamped: false, returnCheck: null,
        msg: `Initialised from a camera fix at X ${q.x.toFixed(0)}, Y ${q.y.toFixed(0)} mm. IMU steps now continue from here.` });
      return { kind: "init", gain: 1, innovation: 0 };
    }
    if (!st.pos) return { kind: "blend", gain: 0, innovation: 0 };
    // Without a camera fix the IMU estimate becomes less certain with time even when no step is detected (sliding, missed steps).
    const now = performance.now(), dt = Math.min(30, Math.max(0, (now - this.sigmaT) / 1000)); this.sigmaT = now;
    const sT = Math.sqrt((st.sigma ?? 150) ** 2 + PROCESS_NOISE ** 2 * dt);
    const innovation = Math.hypot(q.x - st.pos.x, q.y - st.pos.y);
    if (f.heading !== null) { const d = 0.5 * wrap180(f.heading - this.H); this.H = wrap360(this.H + d); this.h0 = wrap360(this.h0 + d); }
    // Gate: if IMU and camera disagree by more than 3 combined standard deviations, the IMU estimate is not credible; take the camera.
    if (innovation > 3 * Math.sqrt(sT * sT + f.sigma * f.sigma)) {
      this.set({ pos: q, trail: [...st.trail, q].slice(-MAX_TRAIL), sigma: f.sigma, clamped: false, heading: this.H, headingSrc: f.heading !== null ? "IMU corrected by camera" : st.headingSrc });
      return { kind: "reacquire", gain: 1, innovation };
    }
    const gain = (sT * sT) / (sT * sT + f.sigma * f.sigma);
    const p = { x: st.pos.x + gain * (q.x - st.pos.x), y: st.pos.y + gain * (q.y - st.pos.y) };
    this.set({ pos: p, trail: [...st.trail, p].slice(-MAX_TRAIL), sigma: Math.sqrt((sT * sT * f.sigma * f.sigma) / (sT * sT + f.sigma * f.sigma)), clamped: false, heading: this.H, headingSrc: f.heading !== null ? "IMU corrected by camera" : st.headingSrc });
    return { kind: "blend", gain, innovation };
  }
  /**
   * VISION UPDATE (hybrid mode). Every camera fix, including optical-flow ones, drives the position directly. The IMU only fills the
   * gaps (camera lost / covered / off), so there is no more "hybrid does not move while sliding".
   * Jitter is smoothed, but a big disagreement snaps to the camera. The camera heading is also pushed into the IMU heading, so the
   * gyroscope keeps the SAME floor frame as the camera while the camera is working.
   */
  visionUpdate(f: { pos: Pt; sigma: number; heading: number | null; z: number }) {
    const st = this.st, now = performance.now();
    if (st.status === "paused") return;
    const q = { x: clamp(f.pos.x, -MARGIN, st.cfg.roomL + MARGIN), y: clamp(f.pos.y, -MARGIN, st.cfg.roomB + MARGIN) };
    this.visionAt = now; this.vx = 0; this.vy = 0;
    if (st.status === "not-calibrated" && !st.busy || !st.pos) {
      this.a0 = this.al; this.hdg0 = this.curHdg(); this.c0 = null; this.h0 = f.heading ?? st.startHeading; this.H = this.h0; this.lastG = 0;
      this.baseInit = false; this.sm = 0; this.above = false; this.wMax = -1e9; this.wMin = 1e9; this.sigmaT = now;
      this.set({ status: "tracking", pos: q, heading: this.H, headingSrc: "camera", compassUsed: false, trail: [q], steps: 0, distance: 0, sigma: f.sigma, clamped: false, returnCheck: null, z: f.z, visionOk: true,
        msg: `Following the camera: X ${q.x.toFixed(0)}, Y ${q.y.toFixed(0)} mm. The IMU takes over only if the camera loses the floor.` });
      return;
    }
    const d = Math.hypot(q.x - st.pos.x, q.y - st.pos.y), a = d > 150 ? 1 : 0.65;
    const p = { x: st.pos.x + a * (q.x - st.pos.x), y: st.pos.y + a * (q.y - st.pos.y) };
    let heading = st.heading;
    if (f.heading !== null) { const dh = wrap180(f.heading - this.H) * (Math.abs(wrap180(f.heading - this.H)) > 40 ? 1 : 0.5); this.H = wrap360(this.H + dh); this.h0 = wrap360(this.h0 + dh); heading = this.H; }
    const tr = st.trail, last = tr[tr.length - 1], moved = !last || Math.hypot(last.x - p.x, last.y - p.y) > 5;
    this.set({ pos: p, heading, headingSrc: f.heading !== null ? "camera + gyroscope" : st.headingSrc, trail: moved ? [...tr, p].slice(-MAX_TRAIL) : tr, sigma: f.sigma, clamped: false, z: st.z === null ? f.z : st.z + 0.4 * (f.z - st.z), visionOk: true, speed: 0 });
  }
  /** Called by the fusion layer when the camera has / has not got a usable fix. While vision is OK, IMU motion increments are ignored. */
  setVisionOk(ok: boolean) {
    if (this.st.visionOk === ok) return; // the fusion layer calls this every 200 ms; zeroing the velocity on EVERY call kept IMU sliding from ever building up speed, so the map never moved
    this.set({ visionOk: ok, msg: ok ? this.st.msg : "Camera lost the floor: the IMU continues from the last camera position until it is found again." });
    if (!ok) { this.vx = 0; this.vy = 0; }
  }

  /**
   * POSE FROM ARCORE (WebXR, see ar/xr.ts): visual-inertial odometry done by the phone's AR engine. It is authoritative while it is running:
   * the IMU step / slide code below is skipped (arFresh) so the same motion is never counted twice.
   */
  arUpdate(f: { pos: Pt; heading: number | null; z: number | null }) {
    const st = this.st, now = performance.now();
    const q = { x: clamp(f.pos.x, 0, st.cfg.roomL), y: clamp(f.pos.y, 0, st.cfg.roomB) }, edge = q.x !== f.pos.x || q.y !== f.pos.y; // the marker stays on the floor map
    const first = !st.pos || this.arLast === null;
    const step = this.arLast ? Math.hypot(q.x - this.arLast.x, q.y - this.arLast.y) : 0, dtS = this.arAt ? Math.max(0.001, (now - this.arAt) / 1000) : 0;
    this.arAt = now; this.arLast = q;
    if (f.heading !== null) this.H = f.heading;
    const tr = first ? [q] : st.trail, last = tr[tr.length - 1], moved = !last || Math.hypot(last.x - q.x, last.y - q.y) > 5;
    const dist = first ? 0 : st.distance + step;
    this.set({
      status: "tracking", pos: q, heading: f.heading ?? st.heading, headingSrc: "ARCore (WebXR)", compassUsed: false,
      trail: moved && !first ? [...tr, q].slice(-MAX_TRAIL) : tr, distance: dist, steps: first ? 0 : st.steps, z: f.z, visionOk: false,
      speed: dtS ? step / dtS : 0, sigma: 30 + 0.02 * dist, clamped: edge, returnCheck: first ? null : st.returnCheck,
      msg: "ARCore (WebXR) is driving the position. Drift is about 1–2% of the distance walked; the uncertainty shown is a model, not a measurement."
    });
  }
  /** "Zero here" in AR mode: the position returns to the declared start point and the trail restarts. */
  arReset() { const s = this.st.start; this.arLast = null; this.set({ pos: { ...s }, trail: [{ ...s }], distance: 0, returnCheck: null, sigma: 30 }); }
  arStop() { this.arAt = 0; this.arLast = null; if (this.st.status === "tracking") this.set({ status: "paused", msg: "AR session ended. Position kept; press Start AR tracking to continue (the floor frame restarts at the start point)." }); }
  private arFresh() { return this.arAt > 0 && performance.now() - this.arAt < 800; }

  recordReturnCheck() {
    const { pos, start, steps } = this.st;
    if (!pos || this.st.status === "not-calibrated") return;
    const dx = pos.x - start.x, dy = pos.y - start.y;
    this.set({ returnCheck: { dx, dy, dist: Math.hypot(dx, dy), steps, at: new Date().toLocaleTimeString() } });
  }

  /* ---- sensor input ---- */
  private onSample(s: Sample) {
    if (this.arFresh()) { if (s.k === "ori") this.trackAttitude(s); return; } // ARCore owns position and heading while it is running
    if (this.st.status === "not-calibrated" && !this.st.busy) { if (s.k === "ori") this.trackAttitude(s); return; }
    if (s.k === "ori") this.onOri(s);
    else if (s.k === "gyro") this.onGyro(s);
    else if (s.k === "cmp") this.onCmp(s);
    else if (s.k === "acc") this.onAcc(this.accSign === 1 ? s : { ...s, v: s.v.map((c) => (c === null ? null : c * this.accSign)) as Sample["v"] });
  }
  /** Turning rate seen by the orientation sensor itself (works even when no gyroscope is available). Measured over >= 100 ms so per-sample jitter does not look like turning. */
  private noteOri(s: Sample) {
    const a = s.v[0] as number, b = s.v[1] ?? 0, g = s.v[2] ?? 0, h = this.oriHist; h.push({ t: s.t, a, b, g }); while (h.length && s.t - h[0].t > 600) h.shift();
    let ref: (typeof h)[number] | null = null; for (let i = h.length - 1; i >= 0; i--) if (s.t - h[i].t >= 100) { ref = h[i]; break; }
    if (!ref) return; const dt = (s.t - ref.t) / 1000;
    this.oriRate = Math.hypot(wrap180(a - ref.a) * Math.cos(b * D2R), b - ref.b, g - ref.g) / dt;
    if (this.accGrav && (this.gyroBad || !this.gyroLive(s.t)) && this.oriRate > ORI_GATE_DPS) this.rotUntil = s.t + 150; // last resort, only for a phone with gravity in its accelerometer and no usable gyroscope: gravity cannot be tracked through a fast turn
  }
  /** Pull the gyroscope attitude M toward the (late) orientation sensor, only while the phone turns slowly, so the lag cannot rotate the acceleration the wrong way during a fast carry. */
  private fuseAtt(t: number) {
    const Mo = matOri(this.al as number, this.be, this.ga), dt = Math.min(0.1, Math.max(0, (t - this.oriT) / 1000)); this.oriT = t;
    if (!this.M || this.gyroBad || !this.gyroLive(t)) { this.M = Mo; this.Mp = Mo; this.attHist = []; return; }
    const Mp = (this.Mp ??= Mo), h = this.attHist; h.push({ t, Mo, Mp }); while (h.length && t - h[0].t > 700) h.shift();
    // Is the gyroscope telling the same story as the orientation sensor? Compare the rotation each saw over the last 250 ms or more (increments, so the sensor's lag does not matter).
    let ref: (typeof h)[number] | null = null; for (let i = h.length - 1; i >= 0; i--) if (t - h[i].t >= 250) { ref = h[i]; break; }
    if (ref) {
      const vo = rotVec(mulT(ref.Mo, Mo)), vg = rotVec(mulT(ref.Mp, Mp)), no = Math.hypot(vo[0], vo[1], vo[2]), ng = Math.hypot(vg[0], vg[1], vg[2]), th = no / D2R;
      // Only the DIRECTION and rough size of the turn are compared, so the orientation sensor being late (which shifts and stretches it a little) is not mistaken for a broken gyroscope.
      if (th > 10 && th < 70) { const cos = (vo[0] * vg[0] + vo[1] * vg[1] + vo[2] * vg[2]) / (no * (ng || 1)); this.badMs = cos < 0.2 || ng < 0.35 * no || ng > 3 * no ? this.badMs + dt * 1000 : 0; if (this.badMs > 200) {
        this.gyroBad = true; this.M = Mo; this.Mp = Mo; this.attHist = []; return; } } // missing axes, wrong sign or wrong unit: use the orientation sensor alone
    }
    if (this.gyroMag < 25) {   // turning slowly: pull the attitude onto the orientation sensor (its lag does not matter at this speed)
      const err = matAngle(this.M, Mo); this.attDev = err; this.devEma += 0.02 * (err - this.devEma);
      if (this.devEma > 15) { this.gyroBad = true; this.M = Mo; this.Mp = Mo; this.attHist = []; return; }
      const k = dt / (0.5 + dt), M = this.M; this.M = orthonorm(M.map((v, i) => v + k * (Mo[i] - v)));
    }
  }
  /** True while a gyroscope is delivering and it agrees with the orientation sensor. */
  private gyroLive(t: number) { return t - this.gyroT < 300; }
  private trackAttitude(s: Sample) { this.al = s.v[0]; this.be = s.v[1] ?? 0; this.ga = s.v[2] ?? 0; }
  private emitHeading(t: number, src: string) {
    if (t - this.lastEmit < 100) return;
    this.lastEmit = t; this.set({ heading: this.H, headingSrc: src });
  }
  private onOri(s: Sample) {
    if (s.v[0] === null) return;
    this.noteOri(s); this.al = s.v[0]; this.be = s.v[1] ?? 0; this.ga = s.v[2] ?? 0; this.fuseAtt(s.t);
    if (this.st.status === "not-calibrated") return;
    if (this.worldMode()) { // gravity-aligned heading: valid for any way of holding the phone
      const ch = this.curHdg(); if (ch !== null) this.H = wrap360(this.h0 + wrap180(ch - (this.hdg0 as number)));
      this.emitHeading(s.t, "orientation sensor (any tilt)"); return;
    }
    if (this.a0 === null) return;
    if (!this.flat()) { this.emitHeading(s.t, "held (phone not flat)"); return; }
    const ho = this.h0 + wrap180(this.a0 - s.v[0]); // alpha grows counter-clockwise; heading grows clockwise
    this.H = wrap360(this.H + 0.03 * wrap180(ho - this.H));
    this.emitHeading(s.t, this.c0 !== null ? "gyroscope + orientation + compass" : "gyroscope + orientation");
  }
  private onGyro(s: Sample) {
    { const k = manager.unit("gyro") === "rad/s" ? 57.29578 : 1; this.gyroMag = Math.hypot(s.v[0] ?? 0, s.v[1] ?? 0, s.v[2] ?? 0) * k; }
    if (!this.gyroBad && this.gyroMag > ROT_DPS) this.rotUntil = s.t + ROT_HOLD_MS;
    { const gt = (s.t - this.gyroT) / 1000; this.gyroT = s.t;
      if (this.M && !this.gyroBad && gt > 0 && gt < 0.2 && s.v[0] !== null && s.v[1] !== null && s.v[2] !== null) { const u0 = manager.unit("gyro") === "rad/s" ? 1 : D2R; const pw = this.wPrev, w0: [number, number, number] = pw && gt < 0.2 ? [(s.v[0] * u0 + pw[0]) / 2, (s.v[1] * u0 + pw[1]) / 2, (s.v[2] * u0 + pw[2]) / 2] : [s.v[0] * u0, s.v[1] * u0, s.v[2] * u0]; this.M = turnMat(this.M, w0, gt); if (this.Mp) this.Mp = turnMat(this.Mp, w0, gt); } // trapezoid rule (rate changes within a sample step); the phone turned, so gravity moved in the phone's axes: g' = g - w x g dt
      if (this.gDev && gt > 0 && gt < 0.2 && s.v[0] !== null && s.v[1] !== null && s.v[2] !== null) {
        const u = manager.unit("gyro") === "rad/s" ? 1 : D2R; this.wDev = [s.v[0] * u, s.v[1] * u, s.v[2] * u]; // rad/s
        const pw = this.wPrev, wa: [number, number, number] = pw ? [(this.wDev[0] + pw[0]) / 2, (this.wDev[1] + pw[1]) / 2, (this.wDev[2] + pw[2]) / 2] : this.wDev;
        const [wx, wy, wz] = wa, w = Math.hypot(wx, wy, wz), th = w * gt, [gx, gy, gz] = this.gDev;
        if (w > 1e-6) { // exact rotation of the gravity vector by -w*dt about the turning axis (Rodrigues): first-order steps would lose ~0.5 % of a fast turn
          const kx = wx / w, ky = wy / w, kz = wz / w, c = Math.cos(th), sn = Math.sin(th), d = (kx * gx + ky * gy + kz * gz) * (1 - c);
          const nx = gx * c - (ky * gz - kz * gy) * sn + kx * d, ny = gy * c - (kz * gx - kx * gz) * sn + ky * d, nz = gz * c - (kx * gy - ky * gx) * sn + kz * d, m = Math.hypot(nx, ny, nz) || 1;
          this.gDev = [nx / m, ny / m, nz / m];
        }
      } }
    this.wPrev = s.v[0] !== null && s.v[1] !== null && s.v[2] !== null ? (() => { const u = manager.unit("gyro") === "rad/s" ? 1 : D2R; return [s.v[0] * u, s.v[1] * u, s.v[2] * u] as [number, number, number]; })() : null;
    if (this.st.status === "not-calibrated" || s.v[2] === null) return;
    const dt = (s.t - this.lastG) / 1000; this.lastG = s.t;
    if (dt <= 0 || dt > 0.2 || !this.flat() || this.worldMode()) return;
    const dps = manager.unit("gyro") === "rad/s" ? s.v[2] * 57.29578 : s.v[2]; // rate about the phone's Z axis, counter-clockwise positive
    this.H = wrap360(this.H - dps * dt);
  }
  private onCmp(s: Sample) {
    if (this.c0 === null || s.v[0] === null || this.st.status === "not-calibrated" || !this.flat()) return;
    const hc = this.h0 + wrap180(s.v[0] - this.c0);
    const diff = wrap180(hc - this.H);
    if (Math.abs(diff) < 30) { this.H = wrap360(this.H + 0.01 * diff); if (!this.st.compassUsed) this.set({ compassUsed: true }); } // large disagreements are treated as magnetic disturbance
  }
  /**
   * SENSORS-ONLY MOVEMENT (hand-moved or slid phone), stroke by stroke.
   *  - Acceleration is made horizontal with the orientation sensor, gravity and the resting reading are removed.
   *  - A STROKE is a movement between two stillnesses. Its start is found from a short-window mean (so slow, gentle moves are caught, not only
   *    fast ones) and the samples from just before the detection are replayed, so the beginning of the push is not lost.
   *  - While the stroke runs the marker follows a live double integration.
   *  - When the phone is still again the stroke is RE-COMPUTED from its stored samples with the known fact that velocity must be zero at both
   *    ends: the leftover end velocity (sensor bias, integration error) is removed linearly over the stroke. This standard correction removes
   *    most of the distance error that plain integration leaves, and the marker snaps to the refined end point.
   * Still, an accelerometer cannot measure position over long or continuous movement: drift is bounded per stroke, not eliminated.
   */
  private onSlide(s: Sample) {
    const st = this.st; if (!st.pos) return;
    let dx = s.v[0] ?? 0, dy = s.v[1] ?? 0, dz = s.v[2] ?? 0; // device frame, m/s²
    const dt = Math.min(0.1, Math.max(0, (s.t - this.lastA) / 1000)); this.lastA = s.t; if (dt <= 0) return;
    this.rawA = [dx, dy, dz];
    if (this.accGrav) { // remove gravity along the direction carried by the gyroscope (falls back to the orientation sensor until it is known)
      const gyOk = !!this.gDev && !this.gyroBad && this.gyroLive(s.t);
      let u: number[];
      if (gyOk) { const g0 = this.gDev as number[], tg = Math.min(0.05, Math.max(0, (s.t - this.gyroT) / 1000)), [wx, wy, wz] = this.wDev; // gravity as of THIS sample: carry it on from the last gyro reading
        u = [g0[0] - (wy * g0[2] - wz * g0[1]) * tg, g0[1] - (wz * g0[0] - wx * g0[2]) * tg, g0[2] - (wx * g0[1] - wy * g0[0]) * tg]; }
      else { const M = this.M; u = M ? [M[6], M[7], M[8]] : upDev(this.be, this.ga); this.gDev = [u[0], u[1], u[2]]; } // no usable gyroscope: gravity direction from the orientation sensor
      dx -= 9.80665 * u[0]; dy -= 9.80665 * u[1]; dz -= 9.80665 * u[2];
    }
    if (!this.biasInit) { this.biasX = dx; this.biasY = dy; this.biasZ = dz; this.biasInit = true; }
    const x0 = dx - this.biasX, y0 = dy - this.biasY, rz = dz - this.biasZ;
    const ax = this.st.axis, rT = ax.rot * D2R, rx = (ax.mirror ? -1 : 1) * (x0 * Math.cos(rT) + y0 * Math.sin(rT)), ry = -x0 * Math.sin(rT) + y0 * Math.cos(rT); // calibrated axes
    let aE: number, aN: number;
    if (this.worldMode()) {
      const M = this.M, [e, n] = M ? [M[0] * rx + M[1] * ry + M[2] * rz, M[3] * rx + M[4] * ry + M[5] * rz] : toEN([rx, ry, rz], this.al as number, this.be, this.ga), f = (this.h0 - (this.hdg0 as number)) * D2R;
      aE = e * Math.cos(f) + n * Math.sin(f); aN = -e * Math.sin(f) + n * Math.cos(f);
    } else { const th = this.H * D2R; aE = ry * Math.sin(th) + rx * Math.cos(th); aN = ry * Math.cos(th) - rx * Math.sin(th); }
    if (s.t < this.rotUntil) { // phone is being turned: tilt reading is late, acceleration is unreliable. Keep the marker where it is and let any speed die out.
      this.buf.push({ t: s.t, dt, aE: 0, aN: 0, x0: 0, y0: 0 }); if (this.buf.length > 1800) this.buf.shift();
      this.emaMag *= 0.6; this.mE *= 0.6; this.mN *= 0.6;
      if (this.strokeActive) this.liveStep(0, 0, dt, 8);
      return;
    }
    this.buf.push({ t: s.t, dt, aE, aN, x0, y0 }); if (this.buf.length > 1800) this.buf.shift();
    const am = dt / (0.25 + dt); this.mE += am * (aE - this.mE); this.mN += am * (aN - this.mN);
    this.emaMag += 0.25 * (Math.hypot(rx, ry, rz) - this.emaMag);
    const noiseAxis = this.noiseSd / Math.sqrt(3);
    if (this.accGrav && this.gDev) { // gravity-included sensor: a small leftover tilt error looks like a steady push, keeps a "stroke" alive and makes the speed creep up while the phone sits still.
      // If the gyroscope is quiet AND the push stays tiny for a good while (a real push never does: it is stronger, or it ends), the measured direction is the truth: re-anchor gravity on it.
      this.calmMs = this.gyroMag < 6 && Math.hypot(this.mE, this.mN) < 0.3 ? this.calmMs + dt * 1000 : 0;
      if (this.strokeActive && this.calmMs > (this.braking ? 500 : 800)) this.pullGravity(dt, 0.5);
    }
    const moving = this.emaMag > Math.max(0.08, 3 * this.noiseSd) || Math.hypot(this.mE, this.mN) > (this.strokeActive && Math.hypot(this.vx, this.vy) < 40 ? Math.max(0.12, 1.4 * noiseAxis) : Math.max(0.04, 1.4 * noiseAxis)); // while the speed is nearly zero the slow mean may not keep a finished push alive
    if (moving) {
      this.stillMs = 0;
      if (!this.strokeActive) this.beginStroke(s.t); else this.liveStep(aE, aN, dt);
      if (this.strokeActive && s.t - this.strokeT0 > 12000) this.endStroke(s.t, 0); // never keep one stroke open forever
      return;
    }
    this.stillMs += dt * 1000;
    if (this.strokeActive) {
      this.liveStep(aE, aN, dt);
      const speedNow = Math.hypot(this.vx, this.vy), need = speedNow < 60 ? 350 : this.braking ? 300 : 1200; // a lull at the speed peak is not a stop
      if (this.stillMs > need) this.endStroke(s.t, this.stillMs);
    } else if (this.stillMs > 250) {
      this.vx = 0; this.vy = 0;
      if (this.gyroMag < 4 && this.stillMs > 1000 && this.accGrav && this.gDev) this.pullGravity(dt, 6); // after a long rest the measured direction is the truth: pull the gyro-carried one onto it, slowly (cancels gyro drift; must not follow the first push of a move)
      if (this.gyroMag < 4) { const k = dt / (0.8 + dt); this.biasX += k * x0; this.biasY += k * y0; this.biasZ += k * rz; } // slow re-learning of the resting reading, only while still and not turning
      if (st.speed || st.moving) this.set({ speed: 0, moving: false });
    }
  }
  /** What the movement engine sees right now (for the on-screen Movement check). Not reactive: read it on a timer. */
  debug() {
    const now = performance.now(), st = this.st;
    return {
      status: st.status, mode: st.mode, accKind: this.accGrav ? "gravity included" : "gravity removed", accSign: this.accSign, accNow: [...this.rawA], push: this.emaMag, pushNeeded: Math.max(0.08, 3 * this.noiseSd), noise: this.noiseSd,
      gyro: this.gyroMag, gyroLive: this.gyroLive(now), gyroBad: this.gyroBad, oriRate: this.oriRate, ignoring: now < this.rotUntil, stroke: this.strokeActive, speed: Math.hypot(this.vx, this.vy), world: this.worldMode(),
      tilt: [this.be, this.ga], scale: st.scale, last: st.lastStroke ? { cm: st.lastStroke.lenMm / 10, peak: st.lastStroke.peak } : null,
    };
  }
  /** Current position WITHOUT the floor clamp (the map marker is clamped, the estimate underneath is not). Used when registering corners and measurement points. */
  where(): Pt | null { return this.st.pos ? { ...this.curRaw() } : null; }
  private curRaw(): Pt { const st = this.st, { roomL, roomB } = st.cfg, p = st.pos as Pt; return this.raw && Math.abs(clamp(this.raw.x, 0, roomL) - p.x) < 1e-6 && Math.abs(clamp(this.raw.y, 0, roomB) - p.y) < 1e-6 ? this.raw : p; }
  private show(raw: Pt, extra: Partial<TState>) {
    const { roomL, roomB } = this.st.cfg; this.raw = { x: clamp(raw.x, -3000, roomL + 3000), y: clamp(raw.y, -3000, roomB + 3000) };
    const p = { x: clamp(this.raw.x, 0, roomL), y: clamp(this.raw.y, 0, roomB) }, tr = this.st.trail, last = tr[tr.length - 1], moved = !last || Math.hypot(last.x - p.x, last.y - p.y) > 5;
    this.set({ pos: p, trail: moved ? [...tr, p].slice(-MAX_TRAIL) : tr, clamped: p.x !== this.raw.x || p.y !== this.raw.y, ...extra });
  }
  /** Pull the gyro-carried gravity direction towards the measured acceleration direction with time constant `tau` seconds (only if the reading is close to 1 g). */
  private pullGravity(dt: number, tau: number) {
    if (!this.gDev) return;
    const ax = this.rawA[0] - this.biasX, ay = this.rawA[1] - this.biasY, az = this.rawA[2] - this.biasZ, m = Math.hypot(ax, ay, az), kk = dt / (tau + dt); // the learned resting bias is already taken off the reading later: do not count it twice
    if (m > 0 && Math.abs(m - 9.80665) < 0.8) { const nx = this.gDev[0] + kk * (ax / m - this.gDev[0]), ny = this.gDev[1] + kk * (ay / m - this.gDev[1]), nz = this.gDev[2] + kk * (az / m - this.gDev[2]), nm = Math.hypot(nx, ny, nz) || 1; this.gDev = [nx / nm, ny / nm, nz / nm]; }
  }
  private beginStroke(t: number) {
    this.strokeActive = true; this.braking = false; this.lullMs = 0; this.calmMs = 0; this.strokeT0 = t - 400; this.strokeRaw0 = { ...this.curRaw() }; this.strokeDist0 = this.st.distance;
    // replay the samples since just before the detection so the start of the push counts
    const k = this.st.scale; let vx = 0, vy = 0, px = this.strokeRaw0.x, py = this.strokeRaw0.y;
    for (const q of this.buf) if (q.t >= this.strokeT0) { vx += q.aE * 1000 * q.dt * k; vy += q.aN * 1000 * q.dt * k; px += vx * q.dt; py += vy * q.dt; }
    this.vx = vx; this.vy = vy;
    this.show({ x: px, y: py }, { moving: true, speed: Math.hypot(vx, vy), distance: this.strokeDist0 + Math.hypot(px - this.strokeRaw0.x, py - this.strokeRaw0.y) });
  }
  private liveStep(aE: number, aN: number, dt: number, extraLeak = 0) {
    const k = this.st.scale;
    this.vx += aE * 1000 * dt * k; this.vy += aN * 1000 * dt * k;
    this.lullMs = Math.hypot(this.mE, this.mN) < 0.08 ? this.lullMs + dt * 1000 : 0; // time with no push behind the speed (the short lull at the middle of a push is normal)
    const leak = extraLeak + (this.lullMs > LULL_MS ? LULL_LEAK : 0); // display only: the end of every stroke is recomputed exactly
    if (leak) { const f = Math.exp(-leak * dt); this.vx *= f; this.vy *= f; }
    const sp = Math.hypot(this.vx, this.vy); if (sp > 4000) { this.vx *= 4000 / sp; this.vy *= 4000 / sp; }
    { // braking = the SMOOTHED push clearly opposes the speed (single noisy samples must not count: they made a mid-carry lull look like a stop)
      const mm = Math.hypot(this.mE, this.mN), thr = Math.max(0.15, 2.5 * this.noiseSd / Math.sqrt(3));
      if (sp > 20 && mm > thr) this.braking = this.mE * this.vx + this.mN * this.vy < 0;
      else if (sp > 20 && mm > thr * 1.5 && this.mE * this.vx + this.mN * this.vy > 0) this.braking = false; } // sticky: only a clear push along the speed cancels it
    const b = this.curRaw();
    this.show({ x: b.x + this.vx * dt, y: b.y + this.vy * dt }, { speed: sp, moving: true, distance: this.st.distance + Math.hypot(this.vx, this.vy) * dt, sigma: Math.sqrt((this.st.sigma ?? START_SIGMA) ** 2 + (PROCESS_NOISE * 2) ** 2 * dt) });
  }
  /** Phone is still again: recompute the stroke with zero velocity forced at both ends. `stillMs` = how long it has been still already. */
  private endStroke(t: number, stillMs: number) {
    const tEnd = t - stillMs, k = this.st.scale, S = this.buf.filter((q) => q.t >= this.strokeT0 && q.t <= tEnd);
    this.strokeActive = false; this.vx = 0; this.vy = 0; this.braking = false;
    if (S.length < 3) { this.show(this.strokeRaw0, { moving: false, speed: 0, distance: this.strokeDist0 }); return; }
    const vE: number[] = [], vN: number[] = []; let ux = 0, uy = 0;
    for (const q of S) { ux += q.aE * 1000 * q.dt * k; uy += q.aN * 1000 * q.dt * k; vE.push(ux); vN.push(uy); }
    const T = Math.max(1e-3, S[S.length - 1].t - S[0].t), ex = ux, ey = uy; // leftover end velocity = integration error
    let px = 0, py = 0, path = 0;
    S.forEach((q, i) => { const f = (q.t - S[0].t) / T, wx = vE[i] - ex * f, wy = vN[i] - ey * f; px += wx * q.dt; py += wy * q.dt; path += Math.hypot(wx, wy) * q.dt; });
    const tiny = Math.hypot(px, py) < 15; // sub-15 mm "movement" is noise: stay exactly where we were
    if (!tiny) { // remember how this stroke looked, for the direction check / calibration
      let dvx = 0, dvy = 0, peak = 0; const half = S[0].t + T / 2;
      for (const q of S) { peak = Math.max(peak, Math.hypot(q.aE, q.aN)); if (q.t <= half) { dvx += q.x0 * q.dt; dvy += q.y0 * q.dt; } }
      this.lastDev = [dvx, dvy];
      const info: StrokeInfo = { id: ++this.strokeId, lenMm: Math.hypot(px, py), shownDeg: wrap360(Math.atan2(px, py) / D2R), headingDeg: this.st.heading, devDeg: wrap360(Math.atan2(dvx, dvy) / D2R), peak, dx: px, dy: py };
      this.set({ lastStroke: info });
    }
    const end = tiny ? this.strokeRaw0 : { x: this.strokeRaw0.x + px, y: this.strokeRaw0.y + py };
    this.show(end, { moving: false, speed: 0, distance: this.strokeDist0 + (tiny ? 0 : path), msg: tiny ? this.st.msg : "Stopped: the last move was recomputed with zero speed at both ends. Distances are estimates (accelerometer only)." });
  }
  /**
   * DIRECTION CALIBRATION. With the phone flat, push it straight FORWARD (the way its top edge points) and stop, then call learnForward();
   * then push it straight to the RIGHT and stop, and call learnRight(). The accelerometer's own x/y axes are compared with what they should
   * show, which fixes rotated, swapped, inverted or mirrored axes, whatever the cause.
   */
  learnForward(): boolean {
    const [x, y] = this.lastDev, m = Math.hypot(x, y);
    if (m < 0.05) { this.set({ msg: "No clear forward push was recorded. Push the phone straight forward about 25 cm, stop, then try again." }); return false; }
    const rot = -wrap180(Math.atan2(x, y) / D2R), axis = { rot, mirror: false, level: "forward" as const, inverted: this.accSign === -1 };
    this.saveAxis(axis); this.set({ axis, msg: `Forward direction learned (the phone's axes were turned by ${(-rot).toFixed(0)}°). Now push it straight to the RIGHT and press “Learn right”.` }); return true;
  }
  learnRight(): boolean {
    if (this.st.axis.level === "none") { this.set({ msg: "Learn the forward direction first." }); return false; }
    const [x, y] = this.lastDev, m = Math.hypot(x, y); if (m < 0.05) { this.set({ msg: "No clear sideways push was recorded. Push the phone straight to the right about 25 cm, stop, then try again." }); return false; }
    const r = this.st.axis.rot * D2R, rx = x * Math.cos(r) + y * Math.sin(r), ry = -x * Math.sin(r) + y * Math.cos(r);
    const axis = { ...this.st.axis, mirror: rx < 0, level: "full" as const }, off = Math.abs(ry) / Math.hypot(rx, ry) > 0.5;
    this.saveAxis(axis); this.set({ axis, msg: (rx < 0 ? "The sideways axis was mirrored; fixed. " : "Sideways axis is correct. ") + (off ? "Warning: that push was not at a right angle to the forward push, repeat both pushes more carefully." : "Directions are calibrated.") }); return !off;
  }
  resetAxes() { const axis = { rot: 0, mirror: false, level: "none" as const, inverted: this.accSign === -1 }; this.saveAxis(null); this.set({ axis, msg: "Direction calibration cleared." }); }
  private saveAxis(a: TState["axis"] | null) { try { if (a) localStorage.setItem(AXIS_KEY, JSON.stringify(a)); else localStorage.removeItem(AXIS_KEY); } catch { /* ignore */ } }
  /** Tell the tracker the real distance of the last move so later distances are scaled to this phone. */
  fixScale(realMm: number, shownMm: number) {
    if (!(realMm > 0) || !(shownMm > 20)) { this.set({ msg: "Move the phone a clear distance first (more than 2 cm), then enter the real distance." }); return; }
    const k = clamp(this.st.scale * (realMm / shownMm), 0.3, 3);
    try { localStorage.setItem(SCALE_KEY, String(k)); } catch { /* ignore */ }
    this.set({ scale: k, msg: `Distance scale set to ${k.toFixed(2)} (real ${(realMm / 10).toFixed(1)} cm vs shown ${(shownMm / 10).toFixed(1)} cm). It applies to the next moves.` });
  }
  resetScale() { try { localStorage.removeItem(SCALE_KEY); } catch { /* ignore */ } this.set({ scale: 1, msg: "Distance scale reset to 1.00." }); }

  private onAcc(s: Sample) {
    const st = this.st;
    this.accGrav = s.kind.includes("gravity included");

    // In hybrid mode, do not double-apply movement while a fresh camera pose
    // is actively correcting the same position.
    if (st.visionOk && performance.now() - this.visionAt < 800) return;

    // Sliding mode is intentionally separate: accelerometer integration is
    // only a short-term estimate and will drift without camera corrections.
    if (st.status === "tracking" && st.mode === "sliding" && st.pos) {
      this.onSlide(s);
      return;
    }

    if (st.status !== "tracking" || st.mode !== "walking" || !st.pos) return;

    // Reject incomplete or invalid samples rather than turning null into zero.
    const [x, y, z] = s.v;
    if (![x, y, z].every((v) => typeof v === "number" && Number.isFinite(v))) return;

    // Signed VERTICAL acceleration (the accelerometer vector projected on the gravity direction given by the orientation sensor).
    // The earlier |a| magnitude was rectified when the phone reports gravity-removed values, which doubled the signal frequency and made the
    // 320 ms minimum step gap skip every other peak (6 s of walking counted 4 steps instead of ~12).
    const rb = (this.be * Math.PI) / 180, rg = (this.ga * Math.PI) / 180;
    const vertical = (x as number) * -Math.cos(rb) * Math.sin(rg) + (y as number) * Math.sin(rb) + (z as number) * Math.cos(rb) * Math.cos(rg);
    const magnitude = Number.isFinite(vertical) ? vertical : Math.hypot(x as number, y as number, z as number);

    // Initialise the slow baseline on the first sample after calibration/start.
    if (!this.baseInit) {
      this.base = magnitude;
      this.baseInit = true;
      this.sm = 0;
      this.above = false;
      this.wMax = -1e9;
      this.wMin = 1e9;
      return;
    }

    // Remove gravity/constant acceleration offset and smooth high-frequency noise.
    // The coefficient is sample-based and works with typical 30–100 Hz phone data.
    this.base += 0.02 * (magnitude - this.base);
    const dynamic = magnitude - this.base;
    this.sm += 0.30 * (dynamic - this.sm);

    this.wMax = Math.max(this.wMax, this.sm);
    this.wMin = Math.min(this.wMin, this.sm);

    // Hysteresis: a step is armed again only after the signal falls below
    // the release threshold. This avoids counting one impact multiple times.
    if (this.above && this.sm <= STEP_RELEASE_THRESHOLD) this.above = false;

    const crossed = !this.above && this.sm >= STEP_THRESHOLD;
    const intervalOk = s.t - this.lastStep >= STEP_MIN_GAP_MS;
    if (!crossed || !intervalOk) return;

    this.above = true;
    const previousStep = this.lastStep;
    this.lastStep = s.t;

    const amplitude = Math.max(0.5, this.wMax - this.wMin);
    this.wMax = -1e9;
    this.wMin = 1e9;

    // Step length is a user-calibrated nominal stride with a deliberately
    // narrow amplitude adjustment; this remains dead reckoning, not ground truth.
    const L = st.stepLen * clamp(
      Math.pow(amplitude / REF_AMPLITUDE, 0.25),
      0.7,
      1.3
    );

    const headingRad = (this.H * Math.PI) / 180;
    const nx = st.pos.x + L * Math.sin(headingRad);
    const ny = st.pos.y + L * Math.cos(headingRad);
    const p = {
      x: clamp(nx, 0, st.cfg.roomL),
      y: clamp(ny, 0, st.cfg.roomB)
    };

    const sigma = Math.sqrt(
      (st.sigma ?? START_SIGMA) ** 2 + (0.15 * L) ** 2
    ) + 0.05 * L;

    this.sigmaT = performance.now();
    this.set({
      pos: p,
      trail: [...st.trail, p].slice(-MAX_TRAIL),
      steps: st.steps + 1,
      distance: st.distance + L,
      sigma,
      clamped: p.x !== nx || p.y !== ny,
      heading: this.H,
      speed: previousStep > 0 ? L / ((s.t - previousStep) / 1000) : 0
    });
  }
}

export const tracker = new Tracker();
