/** Yard time. Advances by explicit steps so the simulator can run faster than real time; with speed 1 it tracks the wall clock. */
export class Clock {
  private t: number;
  speed = 1;
  constructor(start = Date.now()) { this.t = start; }
  now(): number { return this.t; }
  advance(dtRealMs: number): number { const d = dtRealMs * this.speed; this.t += d; return d; }
  /** For tests: jump to an exact time. */
  set(t: number): void { this.t = t; }
}

/** Small seeded RNG (mulberry32) so seeds and test runs are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gauss(r: () => number): number {
  let u = 0, v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
