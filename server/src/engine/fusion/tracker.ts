import type { CranePhase, Vec3 } from "@shared";
import type { CraneEstimator } from "./estimator";

export interface PickObs { containerId: string | null; via: "rfid" | "geometry" | "rfid+geometry" | "none"; confidence: number; pos: Vec3; ts: number; notes: string[] }
export interface PlaceObs { containerId: string; pos: Vec3; landed: boolean; spread: number; swing: number; uwbQuality: number; ts: number; notes: string[] }

export interface TrackerDeps {
  /** Geometry-based identification: which container is at this spreader position (top of a stack or on a truck)? */
  identify(pos: Vec3): { containerId: string; dist: number } | null;
  /** RFID tag -> container id (undefined if the tag is not in the pre-advice table). */
  lookupTag(tag: string): string | undefined;
  /** Where inventory currently thinks the container is: used to cross-check an RFID read against geometry. */
  isNear(containerId: string, pos: Vec3): boolean;
  onPick(o: PickObs): void;
  onPlace(o: PlaceObs): void;
  onAlert(sev: "info" | "warn" | "critical", code: string, msg: string, containerId?: string): void;
}

/**
 * Turns the fused pose + twist-lock/landing switches + spreader RFID into discrete yard events:
 * a rising `locked` edge while empty is a pick, a falling `locked` edge while loaded is a placement.
 */
export class CraneTracker {
  locked = false;
  landed = false;
  landedAt = -Infinity;
  carrying: string | null = null;
  phase: CranePhase = "offline";
  private lastRfid: { tag: string; t: number; rssi?: number } | null = null;
  private unlockedAt = -Infinity;
  sizeFt: 20 | 40 | null = null;

  constructor(public readonly craneId: string, private est: CraneEstimator, private deps: TrackerDeps) {}

  onRfid(tag: string, t: number, rssi?: number): void { this.lastRfid = { tag, t, rssi }; }

  onSpreader(m: { locked: boolean; landed: boolean; sizeFt?: 20 | 40 }, t: number): void {
    if (m.sizeFt) this.sizeFt = m.sizeFt;
    if (m.landed && !this.landed) this.landedAt = t;
    this.landed = m.landed;
    this.est.setLanded(m.landed);
    if (m.locked === this.locked) return;
    this.locked = m.locked;
    if (m.locked) this.handleLock(t); else this.handleUnlock(t);
  }

  private handleLock(t: number): void {
    if (this.carrying) {
      this.deps.onAlert("warn", "LOCK_WHILE_CARRYING", `${this.craneId}: twist-locks closed while the crane already holds ${this.carrying}`, this.carrying);
      return;
    }
    const pos = this.est.meanPose(t - 800, t);
    const notes: string[] = [];
    const rfidRecent = this.lastRfid && t - this.lastRfid.t < 8000 ? this.lastRfid : null;
    const byTag = rfidRecent ? this.deps.lookupTag(rfidRecent.tag) : undefined;
    const byGeo = this.deps.identify(pos);
    let id: string | null = null, via: PickObs["via"] = "none", conf = 0;

    if (byTag && this.deps.isNear(byTag, pos)) {
      id = byTag; via = byGeo?.containerId === byTag ? "rfid+geometry" : "rfid"; conf = via === "rfid+geometry" ? 0.99 : 0.9;
    } else if (byTag && byGeo) {
      // The tag says one box, geometry says another box is under the spreader: cross-read of a neighbour's tag.
      id = byGeo.containerId; via = "geometry"; conf = 0.75;
      notes.push(`RFID read ${byTag} but the spreader is on ${byGeo.containerId}; trusted geometry`);
      this.deps.onAlert("warn", "RFID_CROSS_READ", `${this.craneId}: RFID read ${byTag} but the spreader is over ${byGeo.containerId}`, byGeo.containerId);
    } else if (byGeo) {
      id = byGeo.containerId; via = "geometry"; conf = Math.max(0.5, 0.9 - byGeo.dist * 0.3);
      if (rfidRecent && !byTag) notes.push(`RFID tag ${rfidRecent.tag} is not in the pre-advice table`);
      if (!rfidRecent) notes.push("no RFID read at pickup");
    } else if (byTag) {
      id = byTag; via = "rfid"; conf = 0.6;
      notes.push("RFID only: inventory does not have this box near the spreader");
    }
    if (!id) this.deps.onAlert("critical", "PICK_UNIDENTIFIED", `${this.craneId}: locked onto something at (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}) but no container matches`);
    this.carrying = id;
    this.deps.onPick({ containerId: id, via, confidence: conf, pos, ts: t, notes });
  }

  private handleUnlock(t: number): void {
    this.unlockedAt = t;
    const id = this.carrying;
    if (!id) return;
    const pos = this.est.meanPose(t - 1200, t);
    const notes: string[] = [];
    const landedOk = this.landed || t - this.landedAt < 2000;
    if (!landedOk) notes.push("released without landing-pad contact");
    this.carrying = null;
    this.deps.onPlace({
      containerId: id, pos, landed: landedOk, spread: pos.spread,
      swing: Math.hypot(this.est.swingX, this.est.swingY), uwbQuality: this.est.uwbQuality, ts: t, notes,
    });
  }

  /** Restore carrying state after a restart. */
  restore(containerId: string | null, locked: boolean): void { this.carrying = containerId; this.locked = locked; }

  update(t: number): CranePhase {
    const h = this.est.health(t);
    if (h === "offline") return (this.phase = "offline");
    const v = this.est.vel;
    const vxy = Math.hypot(v.x, v.y);
    if (this.locked) {
      if (this.landed && Math.abs(v.z) < 0.05) this.phase = "landing";
      else if (v.z < -0.08) this.phase = "landing";
      else if (v.z > 0.08) this.phase = "lifting";
      else if (vxy > 0.2) this.phase = "transporting";
      else this.phase = "locked";
    } else {
      if (t - this.unlockedAt < 2500 && v.z >= -0.05) this.phase = "releasing";
      else if (v.z < -0.08) this.phase = "lowering";
      else if (vxy > 0.2 || Math.abs(v.z) > 0.08) this.phase = "travelling";
      else this.phase = "idle";
    }
    return this.phase;
  }
}
