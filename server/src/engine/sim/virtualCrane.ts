import { CRANE, G, blockOfCrane, craneLimits, type SensorMsg, type Vec3 } from "@shared";
import { gauss } from "../clock";
import { defaultCalibration, type Calibration } from "../fusion/estimator";

export interface SimFaults {
  uwbOutlierProb: number; uwbDropProb: number; uwbSigma: number;
  rfidMissProb: number; rfidCrossReadProb: number;
  encoderSlip: number; // fraction of travelled distance that the wheel encoders fail to count
  uwbOffline: boolean; encoderOffline: boolean;
}
export const defaultFaults = (): SimFaults => ({ uwbOutlierProb: 0.02, uwbDropProb: 0.03, uwbSigma: 0.08, rfidMissProb: 0.1, rfidCrossReadProb: 0.03, encoderSlip: 0.002, uwbOffline: false, encoderOffline: false });

const AXIS = {
  gantry: { vmax: 2.2, a: 0.45 },
  trolley: { vmax: 1.4, a: 0.35 },
  hoistUp: { vmax: 0.9, a: 0.5 },
  hoistUpLoaded: { vmax: 0.6, a: 0.4 },
  hoistDown: { vmax: 0.9, a: 0.5 },
  landing: { vmax: 0.15 }, // creep speed for the last metre
};

function axisStep(pos: number, vel: number, target: number, vmax: number, a: number, dt: number): [number, number] {
  const err = target - pos;
  if (Math.abs(err) < 1e-3 && Math.abs(vel) < 0.02) return [target, 0];
  const vDes = Math.sign(err) * Math.min(vmax, Math.sqrt(2 * a * Math.abs(err)));
  const dv = Math.max(-a * dt, Math.min(a * dt, vDes - vel));
  const v = vel + dv;
  return [pos + v * dt, v];
}

/**
 * The "virtual hardware": a physical RTG with real dynamics (acceleration limits, pendulum swing, wheel slip, landing on
 * a floor) and the same sensors an ESP32 node would carry. It knows nothing about containers or the yard model; it only
 * emits raw sensor messages, which go through exactly the same ingest path as messages from real devices.
 */
export class VirtualCrane {
  readonly dev: string;
  readonly cal: Calibration;
  readonly lim: ReturnType<typeof craneLimits>;
  // true physical state
  gx: number; ty: number; z: number;
  vgx = 0; vty = 0; vz = 0;
  ox = 0; oy = 0; ovx = 0; ovy = 0; // swing offset of the spreader from the trolley (m)
  aBobX = 0; aBobY = 0;
  locked = false; landed = false; loadKg = 0;
  // commanded
  target: Vec3;
  floorZ: number | null = null;
  // sensor error state
  private slipX = 0; private slipY = 0;
  private accBiasX = 0.03; private accBiasY = -0.02;
  private tick = 0;
  private prevVgx = 0; private prevVty = 0;
  active = false; // operator is working -> high sensor rates
  private lastLocked = false; private lastLanded = false;
  private impactPending = false;
  private nextHb = 0;
  travelled = 0;
  private lastSent: { locked: boolean; landed: boolean; t: number } = { locked: false, landed: false, t: -1 };

  constructor(public readonly craneId: string, private rnd: () => number, public faults: SimFaults) {
    this.dev = `esp32-${craneId.toLowerCase()}`;
    this.cal = defaultCalibration(craneId);
    const b = blockOfCrane(craneId);
    this.lim = craneLimits(b);
    this.gx = this.cal.gantry.zeroX; this.ty = this.cal.trolley.zeroY; this.z = CRANE.clearZ;
    this.target = { x: this.gx, y: this.ty, z: this.z };
  }

  get spreader(): Vec3 { return { x: this.gx + this.ox, y: this.ty + this.oy, z: this.z }; }
  get swing(): number { return Math.hypot(this.ox, this.oy); }
  get speedXY(): number { return Math.hypot(this.vgx, this.vty); }
  get settled(): boolean { return this.speedXY < 0.02 && Math.abs(this.vz) < 0.02 && this.swing < 0.035 && Math.hypot(this.ovx, this.ovy) < 0.03; }
  atXY(tol = 0.015): boolean { return Math.abs(this.gx - this.target.x) < tol && Math.abs(this.ty - this.target.y) < tol; }

  /** Physics step (dt seconds). */
  step(dt: number): void {
    const t = this.target;
    const px = this.gx, py = this.ty;
    [this.gx, this.vgx] = axisStep(this.gx, this.vgx, Math.max(this.lim.x[0], Math.min(this.lim.x[1], t.x)), AXIS.gantry.vmax, AXIS.gantry.a, dt);
    [this.ty, this.vty] = axisStep(this.ty, this.vty, Math.max(this.lim.y[0], Math.min(this.lim.y[1], t.y)), AXIS.trolley.vmax, AXIS.trolley.a, dt);
    const dx = this.gx - px, dy = this.ty - py;
    this.travelled += Math.abs(dx) + Math.abs(dy);
    this.slipX += dx * this.faults.encoderSlip; this.slipY += dy * this.faults.encoderSlip * 0.5; // wheels slip: encoder counts a bit less than the true travel

    const up = t.z > this.z;
    const nearFloor = this.floorZ !== null && this.z - this.floorZ < 1.2 && !up;
    const hv = up ? (this.locked ? AXIS.hoistUpLoaded : AXIS.hoistUp) : AXIS.hoistDown;
    const vmaxZ = nearFloor ? AXIS.landing.vmax : hv.vmax;
    let tz = Math.max(CRANE.minZ, Math.min(CRANE.maxZ, t.z));
    if (this.floorZ !== null) tz = Math.max(tz, this.floorZ);
    [this.z, this.vz] = axisStep(this.z, this.vz, tz, vmaxZ, hv.a, dt);
    if (this.floorZ !== null && this.z <= this.floorZ + 1e-4) {
      if (!this.landed && this.vz < -0.01) this.impactPending = true;
      this.z = this.floorZ; this.vz = Math.max(0, this.vz);
    }
    const wasLanded = this.landed;
    this.landed = this.floorZ !== null && this.z - this.floorZ < 0.012;
    void wasLanded;

    // pendulum: offset o of the bob from the trolley; bob acceleration a_b = -(g/L) o - c o'
    const L = Math.max(1.0, this.cal.trolleyZ - this.z);
    if (this.landed) {
      this.ox = 0; this.oy = 0; this.ovx = 0; this.ovy = 0; this.aBobX = 0; this.aBobY = 0;
    } else {
      const c = 0.3;
      const atX = (this.vgx - this.prevVgx) / dt, atY = (this.vty - this.prevVty) / dt;
      this.aBobX = -(G / L) * this.ox - c * this.ovx;
      this.aBobY = -(G / L) * this.oy - c * this.ovy;
      this.ovx += (this.aBobX - atX) * dt; this.ovy += (this.aBobY - atY) * dt;
      this.ox += this.ovx * dt; this.oy += this.ovy * dt;
    }
    this.prevVgx = this.vgx; this.prevVty = this.vty;
    this.tick++;
  }

  /** Raw encoder counts the firmware would report. */
  private encoderCounts() {
    const gx = this.gx - this.slipX;
    const ty = this.ty - this.slipY;
    return {
      gantry: Math.round((gx - this.cal.gantry.zeroX) / this.cal.gantry.mPerTick),
      trolley: Math.round((ty - this.cal.trolley.zeroY) / this.cal.trolley.mPerTick),
      hoist: Math.round((this.cal.trolleyZ - this.z - this.cal.hoist.ropeZero) / this.cal.hoist.mPerTick),
    };
  }

  /** Sensor messages for this physics step (call once per step with the current yard time). */
  emit(t: number, out: (m: SensorMsg) => void): void {
    const r = this.rnd;
    const base = { v: 1 as const, dev: this.dev, crane: this.craneId, ts: t };
    const hi = this.active || this.speedXY > 0.02 || Math.abs(this.vz) > 0.02 || this.swing > 0.03;
    const every = (n: number) => this.tick % n === 0;

    if (!this.faults.encoderOffline && (hi ? every(1) : every(20))) out({ ...base, type: "encoder", ...this.encoderCounts() });
    if (hi ? every(1) : every(10)) {
      const spike = this.impactPending ? 12 : 0;
      this.impactPending = false;
      out({
        ...base, type: "imu",
        ax: this.aBobX + this.accBiasX + gauss(r) * 0.06, ay: this.aBobY + this.accBiasY + gauss(r) * 0.06,
        az: G + spike + gauss(r) * 0.05, gx: gauss(r) * 0.01, gy: gauss(r) * 0.01, gz: gauss(r) * 0.01,
      });
    }
    if (hi ? every(2) : every(10)) {
      out({ ...base, type: "hoist", z: this.z + gauss(r) * 0.015, loadKg: this.locked ? this.loadKg + 9000 + gauss(r) * 60 : gauss(r) * 40 });
    }
    if (!this.faults.uwbOffline && (hi ? every(2) : every(10)) && r() > this.faults.uwbDropProb) {
      const s = this.spreader;
      let x = s.x + gauss(r) * this.faults.uwbSigma, y = s.y + gauss(r) * this.faults.uwbSigma, q = 0.85 + gauss(r) * 0.05;
      if (r() < this.faults.uwbOutlierProb) {
        const ang = r() * Math.PI * 2, d = 1.5 + r() * 2.5;
        x += Math.cos(ang) * d; y += Math.sin(ang) * d; q = 0.3 + r() * 0.2;
      }
      out({ ...base, type: "uwb", entity: "crane", id: this.craneId, x, y, z: s.z, quality: Math.max(0.05, Math.min(1, q)) });
    }
    const changed = this.locked !== this.lastLocked || this.landed !== this.lastLanded;
    if (changed || t - this.lastSent.t > 1000) {
      out({ ...base, type: "spreader", locked: this.locked, landed: this.landed, sizeFt: 20 });
      this.lastSent = { locked: this.locked, landed: this.landed, t };
      this.lastLocked = this.locked; this.lastLanded = this.landed;
    }
    if (t >= this.nextHb) { out({ ...base, type: "heartbeat", fw: "sim-0.1", battery: 100, rssi: -50 }); this.nextHb = t + 5000; }
  }
}
