import { BLOCK_BY_ID, CRANE, G, blockOfCrane, laneY, BLOCK_W, type SensorHealth, type Vec3 } from "@shared";

/** Per-crane sensor calibration: how encoder counts map to metres, and where count 0 is. */
export interface Calibration {
  gantry: { mPerTick: number; zeroX: number };
  trolley: { mPerTick: number; zeroY: number };
  hoist: { mPerTick: number; ropeZero: number };
  trolleyZ: number;
}

/** Default: counts are zero at the block's park position (centre of the block, truck lane, spreader at travel height). */
export function defaultCalibration(craneId: string): Calibration {
  const b = blockOfCrane(craneId);
  return {
    gantry: { mPerTick: 0.01, zeroX: b.x0 + BLOCK_W / 2 },
    trolley: { mPerTick: 0.005, zeroY: laneY(b) },
    hoist: { mPerTick: 0.005, ropeZero: CRANE.trolleyZ - CRANE.clearZ },
    trolleyZ: CRANE.trolleyZ,
  };
}
void BLOCK_BY_ID;

export interface PoseSample { t: number; x: number; y: number; z: number; speed: number }

const lp = (prev: number, x: number, alpha: number): number => prev + alpha * (x - prev);
const alphaFor = (dt: number, tau: number): number => 1 - Math.exp(-dt / tau);

/**
 * Fuses one crane's sensors into a spreader pose.
 *
 *  - Incremental encoders give a smooth, fast, high-resolution position that drifts (wheel slip, missed counts).
 *  - UWB gives an absolute but noisy position with occasional multipath outliers. It slowly corrects an
 *    encoder bias (complementary filter), after outlier gating, so the estimate is smooth *and* does not drift.
 *  - The spreader IMU measures the horizontal acceleration of the spreader. For a hanging load a_h = -g*tan(theta),
 *    so the swing offset from the trolley is  L*tan(theta) = -a_h * L / g, which is added on top of the trolley position.
 *  - Z comes from the absolute hoist sensor when present, otherwise from rope length (encoder) + a learnt bias.
 */
export class CraneEstimator {
  private encX = NaN; private encY = NaN; private rope = NaN;
  /** Last raw encoder counts, kept for the mapping check and calibration capture. */
  rawCounts: { gantry: number; trolley: number; hoist: number } | null = null;
  private biasX = 0; private biasY = 0; private biasZ = 0;
  private hasBias = false;
  private zAbs = NaN;
  swingX = 0; swingY = 0;
  private axBias = 0; private ayBias = 0;
  private axLp = 0; private ayLp = 0;
  private uwbX = NaN; private uwbY = NaN;
  private outliers: Array<{ rx: number; ry: number }> = [];
  uwbQuality = 0;
  loadKg = 0;
  lastEncAt = -Infinity; lastUwbAt = -Infinity; lastImuAt = -Infinity; lastHoistAt = -Infinity; lastMsgAt = -Infinity;
  impactAt = -Infinity;
  landed = false;
  stats = { uwbAccepted: 0, uwbRejected: 0, uwbResync: 0 };

  private lastPose: Vec3 | null = null;
  private lastSampleT = 0;
  vel: Vec3 = { x: 0, y: 0, z: 0 };
  readonly hist: PoseSample[] = [];

  constructor(public readonly craneId: string, public cal: Calibration = defaultCalibration(craneId)) {}

  onEncoder(m: { gantry: number; trolley: number; hoist: number }, t: number): void {
    const x = this.cal.gantry.zeroX + m.gantry * this.cal.gantry.mPerTick;
    const y = this.cal.trolley.zeroY + m.trolley * this.cal.trolley.mPerTick;
    this.rope = this.cal.hoist.ropeZero + m.hoist * this.cal.hoist.mPerTick;
    this.encX = x; this.encY = y;
    this.rawCounts = { gantry: m.gantry, trolley: m.trolley, hoist: m.hoist };
    this.lastEncAt = t; this.lastMsgAt = t;
  }

  onUwb(m: { x: number; y: number; quality?: number }, t: number): void {
    this.lastMsgAt = t;
    const q = m.quality ?? 0.8;
    this.uwbQuality = lp(this.uwbQuality || q, q, 0.2);
    if (!Number.isFinite(this.uwbX)) { this.uwbX = m.x; this.uwbY = m.y; } else { this.uwbX = lp(this.uwbX, m.x, 0.35); this.uwbY = lp(this.uwbY, m.y, 0.35); }
    this.lastUwbAt = t;
    if (!this.encFresh(t)) return;

    const px = this.encX + this.biasX + this.swingX, py = this.encY + this.biasY + this.swingY;
    const rx = m.x - px, ry = m.y - py;
    if (!this.hasBias) {
      if (Math.hypot(rx, ry) < 40) { this.biasX += rx; this.biasY += ry; this.hasBias = true; }
      return;
    }
    const r = Math.hypot(rx, ry);
    if (r > 1.0) {
      // Multipath outlier, unless it keeps happening in the same place (then the encoders are the ones that are wrong).
      this.outliers.push({ rx, ry });
      if (this.outliers.length > 6) this.outliers.shift();
      if (this.outliers.length >= 6) {
        const mx = this.outliers.reduce((s, o) => s + o.rx, 0) / 6, my = this.outliers.reduce((s, o) => s + o.ry, 0) / 6;
        if (this.outliers.every((o) => Math.hypot(o.rx - mx, o.ry - my) < 0.5)) {
          this.biasX += mx; this.biasY += my; this.outliers = []; this.stats.uwbResync++;
        }
      }
      this.stats.uwbRejected++;
      return;
    }
    this.outliers = [];
    const moving = Math.hypot(this.vel.x, this.vel.y) > 0.5;
    const k = 0.06 * Math.max(0.2, Math.min(1, q)) * (moving ? 0.3 : 1);
    this.biasX += k * rx; this.biasY += k * ry;
    this.stats.uwbAccepted++;
  }

  onImu(m: { ax: number; ay: number; az: number }, t: number): void {
    const dt = this.lastImuAt > 0 ? Math.min(0.5, (t - this.lastImuAt) / 1000) : 0.04;
    this.lastImuAt = t; this.lastMsgAt = t;
    const still = Math.hypot(this.vel.x, this.vel.y) < 0.05;
    if (this.landed && still) {
      // zero-velocity update: standing on a box, true horizontal acceleration is 0, so whatever we read is bias
      this.axBias = lp(this.axBias, m.ax, 0.01); this.ayBias = lp(this.ayBias, m.ay, 0.01);
    }
    const a = alphaFor(dt, 0.08);
    this.axLp = lp(this.axLp, m.ax - this.axBias, a);
    this.ayLp = lp(this.ayLp, m.ay - this.ayBias, a);
    const L = Math.max(1.5, this.cal.trolleyZ - this.z(t));
    const maxOff = 0.25 * L;
    const clamp = (v: number) => Math.max(-maxOff, Math.min(maxOff, v));
    this.swingX = this.landed ? 0 : clamp((-this.axLp * L) / G);
    this.swingY = this.landed ? 0 : clamp((-this.ayLp * L) / G);
    if (Math.abs(m.az - G) > 5) this.impactAt = t;
  }

  onHoist(m: { z: number; loadKg?: number }, t: number): void {
    this.zAbs = m.z; this.lastHoistAt = t; this.lastMsgAt = t;
    if (m.loadKg !== undefined) this.loadKg = m.loadKg;
    if (Number.isFinite(this.rope)) this.biasZ = lp(this.biasZ, m.z - (this.cal.trolleyZ - this.rope), 0.2);
  }

  /** Use a new calibration from now on. The learnt UWB bias belonged to the old one, so it is dropped and learnt again. */
  setCalibration(cal: Calibration): void {
    this.cal = cal;
    this.biasX = 0; this.biasY = 0; this.biasZ = 0; this.hasBias = false; this.outliers = [];
    if (this.rawCounts) this.onEncoder(this.rawCounts, this.lastEncAt);
  }

  /** Where each sensor puts the spreader right now, for checking that they agree. */
  diagnostics(t: number): {
    raw: { gantry: number; trolley: number; hoist: number } | null;
    encoder: { x: number; y: number; z: number } | null;
    uwb: { x: number; y: number; quality: number } | null;
    hoistZ: number | null;
    bias: { x: number; y: number; z: number };
    ageMs: { encoder: number | null; uwb: number | null; hoist: number | null };
  } {
    const age = (at: number) => (Number.isFinite(at) ? Math.max(0, t - at) : null);
    return {
      raw: this.rawCounts,
      encoder: Number.isFinite(this.encX) ? { x: this.encX, y: this.encY, z: this.cal.trolleyZ - this.rope } : null,
      uwb: Number.isFinite(this.uwbX) ? { x: this.uwbX, y: this.uwbY, quality: this.uwbQuality } : null,
      hoistZ: Number.isFinite(this.zAbs) ? this.zAbs : null,
      bias: { x: this.biasX, y: this.biasY, z: this.biasZ },
      ageMs: { encoder: age(this.lastEncAt), uwb: age(this.lastUwbAt), hoist: age(this.lastHoistAt) },
    };
  }

  setLanded(l: boolean): void { this.landed = l; if (l) { this.swingX = 0; this.swingY = 0; } }

  private encFresh(t: number): boolean { return t - this.lastEncAt < 1500 && Number.isFinite(this.encX); }
  private uwbFresh(t: number): boolean { return t - this.lastUwbAt < 1500; }
  private hoistFresh(t: number): boolean { return t - this.lastHoistAt < 1500; }

  z(t: number): number {
    if (this.hoistFresh(t)) return this.zAbs;
    if (Number.isFinite(this.rope)) return this.cal.trolleyZ - this.rope + this.biasZ;
    return CRANE.clearZ;
  }

  pose(t: number): Vec3 {
    let x: number, y: number;
    if (this.encFresh(t)) { x = this.encX + this.biasX + this.swingX; y = this.encY + this.biasY + this.swingY; }
    else if (this.uwbFresh(t)) { x = this.uwbX; y = this.uwbY; }
    else if (Number.isFinite(this.encX)) { x = this.encX + this.biasX; y = this.encY + this.biasY; }
    else if (Number.isFinite(this.uwbX)) { x = this.uwbX; y = this.uwbY; }
    else { x = 0; y = 0; }
    return { x, y, z: this.z(t) };
  }

  health(t: number): SensorHealth {
    const enc = this.encFresh(t), uwb = this.uwbFresh(t), hoist = this.hoistFresh(t), imu = t - this.lastImuAt < 1500;
    if (t - this.lastMsgAt > 5000) return "offline";
    return enc && uwb && hoist && imu ? "ok" : "degraded";
  }

  /** Call at a fixed rate (10 Hz): records the pose history and updates velocity. */
  sample(t: number): PoseSample {
    const p = this.pose(t);
    const dt = (t - this.lastSampleT) / 1000;
    if (this.lastPose && dt > 0 && dt < 2) {
      const a = alphaFor(dt, 0.15);
      this.vel = { x: lp(this.vel.x, (p.x - this.lastPose.x) / dt, a), y: lp(this.vel.y, (p.y - this.lastPose.y) / dt, a), z: lp(this.vel.z, (p.z - this.lastPose.z) / dt, a) };
    }
    this.lastPose = p; this.lastSampleT = t;
    const s: PoseSample = { t, x: p.x, y: p.y, z: p.z, speed: Math.hypot(this.vel.x, this.vel.y, this.vel.z) };
    this.hist.push(s);
    while (this.hist.length && t - this.hist[0].t > 6000) this.hist.shift();
    return s;
  }

  /** Mean pose over [t0, t1], only counting samples where the spreader was nearly still if possible. */
  meanPose(t0: number, t1: number, maxSpeed = 0.15): Vec3 & { n: number; spread: number } {
    let s = this.hist.filter((h) => h.t >= t0 && h.t <= t1 && h.speed <= maxSpeed);
    if (s.length < 2) s = this.hist.filter((h) => h.t >= t0 && h.t <= t1);
    if (!s.length) { const p = this.pose(t1); return { ...p, n: 0, spread: 0 }; }
    const mx = s.reduce((a, h) => a + h.x, 0) / s.length, my = s.reduce((a, h) => a + h.y, 0) / s.length, mz = s.reduce((a, h) => a + h.z, 0) / s.length;
    const spread = Math.sqrt(s.reduce((a, h) => a + (h.x - mx) ** 2 + (h.y - my) ** 2, 0) / s.length);
    return { x: mx, y: my, z: mz, n: s.length, spread };
  }
}
