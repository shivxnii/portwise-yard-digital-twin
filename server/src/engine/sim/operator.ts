import { CRANE, type Vec3 } from "@shared";
import type { VirtualCrane } from "./virtualCrane";

export interface Step { name: string; enter?: () => void; done: () => boolean; hold?: number }

export interface PlanInput {
  vc: VirtualCrane;
  pick: Vec3; // x,y = box centre, z = top face of the box being picked (spreader underside when landed)
  drop: Vec3;
  weightKg: number;
  onRfid: () => void;
  onLock: () => void;
  onUnlock: () => void;
}

/** Scripted crane driver: raise, travel, lower, lock, lift, travel, lower, unlock, raise. */
export function buildSteps(p: PlanInput): { steps: Step[]; tick: (dt: number) => void } {
  const { vc } = p;
  let timer = 0;
  const toClear = (name: string): Step => ({
    name, enter: () => { vc.floorZ = null; vc.target = { ...vc.target, z: CRANE.clearZ }; },
    done: () => vc.z >= CRANE.clearZ - 0.05,
  });
  const travel = (name: string, to: Vec3): Step => ({
    name, enter: () => { vc.target = { x: to.x, y: to.y, z: CRANE.clearZ }; }, done: () => vc.atXY(0.01) && vc.settled,
  });
  const lower = (name: string, z: number): Step => ({
    name, enter: () => { vc.floorZ = z; vc.target = { ...vc.target, z: z - 0.03 }; }, done: () => vc.landed,
  });
  const timed = (name: string, s: number, enter?: () => void): Step => ({ name, enter: () => { timer = s; enter?.(); }, done: () => timer <= 0, hold: s });
  const steps: Step[] = [
    toClear("raise"),
    travel("travel-pick", p.pick),
    lower("lower-pick", p.pick.z),
    timed("dwell-pick", 1.2, () => p.onRfid()),
    timed("lock", 1.0, () => { vc.locked = true; vc.loadKg = p.weightKg; p.onLock(); }),
    toClear("lift"),
    travel("travel-drop", p.drop),
    lower("lower-drop", p.drop.z),
    timed("dwell-drop", 1.2),
    timed("unlock", 1.0, () => { p.onUnlock(); vc.locked = false; vc.loadKg = 0; }),
    toClear("raise-end"),
  ];
  return { steps, tick: (dt: number) => { if (timer > 0) timer -= dt; } };
}

export class CraneOperator {
  private idx = -1;
  private entered = false;
  finished = false;
  private steps: Step[];
  private tick: (dt: number) => void;
  constructor(public readonly jobId: string, plan: { steps: Step[]; tick: (dt: number) => void }) { this.steps = plan.steps; this.tick = plan.tick; }
  get step(): string { return this.steps[this.idx]?.name ?? "start"; }
  update(dt: number): void {
    if (this.finished) return;
    this.tick(dt);
    if (this.idx < 0) { this.idx = 0; this.entered = false; }
    const s = this.steps[this.idx];
    if (!this.entered) { s.enter?.(); this.entered = true; return; }
    if (s.done()) {
      this.idx++; this.entered = false;
      if (this.idx >= this.steps.length) this.finished = true;
    }
  }
}
