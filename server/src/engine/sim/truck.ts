import { gauss } from "../clock";
import type { SensorMsg, Vec2 } from "@shared";

export type TruckMode = "inbound" | "outbound" | "shuttle";

/** A yard tractor+trailer following a polyline, carrying a UWB tag (optional in real life). */
export class TruckAgent {
  x: number; y: number; heading = Math.PI / 2;
  speed = 0;
  path: Vec2[] = [];
  /** True when the current path is finished. */
  arrived = true;
  /** Lane (block id) the truck is parked in, or null. */
  laneBlock: string | null = null;
  carrying: string | null = null;
  private tick = 0;
  vmax = 6.5;
  constructor(public readonly id: string, start: Vec2, public readonly mode: TruckMode) { this.x = start.x; this.y = start.y; }

  goTo(path: Vec2[]): void {
    this.path = path.filter((p, i) => i === 0 || Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) > 0.01);
    this.arrived = this.path.length === 0;
  }

  step(dt: number): void {
    if (!this.path.length) { this.speed = 0; this.arrived = true; return; }
    let budget = this.vmax * dt;
    this.speed = this.vmax;
    while (budget > 0 && this.path.length) {
      const p = this.path[0];
      const dx = p.x - this.x, dy = p.y - this.y, d = Math.hypot(dx, dy);
      if (d < 1e-6) { this.path.shift(); continue; }
      this.heading = Math.atan2(dy, dx);
      if (d <= budget) { this.x = p.x; this.y = p.y; budget -= d; this.path.shift(); }
      else { this.x += (dx / d) * budget; this.y += (dy / d) * budget; budget = 0; }
    }
    if (!this.path.length) { this.arrived = true; this.speed = 0; }
  }

  emit(t: number, rnd: () => number, out: (m: SensorMsg) => void): void {
    this.tick++;
    if (this.speed > 0 ? this.tick % 4 !== 0 : this.tick % 20 !== 0) return;
    out({ v: 1, dev: `uwb-${this.id.toLowerCase()}`, ts: t, type: "uwb", entity: "truck", id: this.id, x: this.x + gauss(rnd) * 0.12, y: this.y + gauss(rnd) * 0.12, quality: 0.8 });
  }
}
