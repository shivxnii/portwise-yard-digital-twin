import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface Fix { lat: number; lon: number; accuracy: number; speed: number | null; ts: number }
export interface Phone { id: string; name: string; sharing: boolean; lastSeenAt: number; last: Fix; trail: Array<[number, number]> }

const MAX_PHONES = 10;
const MAX_TRAIL = 2000;

/** Metres between two nearby points. */
function dist(a: [number, number], b: [number, number]): number {
  const k = Math.PI / 180;
  const x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k);
  return Math.hypot(x, (b[0] - a[0]) * k) * 6371000;
}

/** Phone positions live in memory only: nothing is written to disk, and a restart forgets them. */
export class PhoneStore {
  private phones = new Map<string, Phone>();

  update(id: string, name: string, fix: Fix, now = Date.now()): void {
    let p = this.phones.get(id);
    if (!p) {
      if (this.phones.size >= MAX_PHONES) this.phones.delete([...this.phones.values()].sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0].id);
      p = { id, name, sharing: true, lastSeenAt: now, last: fix, trail: [] };
      this.phones.set(id, p);
    }
    Object.assign(p, { name, sharing: true, lastSeenAt: now, last: fix });
    // GPS wobbles while standing still, so only real movement with a usable fix extends the path.
    const at: [number, number] = [fix.lat, fix.lon];
    const prev = p.trail[p.trail.length - 1];
    if (fix.accuracy <= 50 && (!prev || dist(prev, at) >= Math.max(3, fix.accuracy * 0.4))) {
      p.trail.push(at);
      if (p.trail.length > MAX_TRAIL) p.trail.shift();
    }
  }

  stop(id: string): void { const p = this.phones.get(id); if (p) p.sharing = false; }
  clear(): void { this.phones.clear(); }
  list(): Phone[] { return [...this.phones.values()]; }
}

/** Secret carried in the pairing link; kept on disk so the link survives a restart. */
export function pairingKey(dir: string): string {
  const file = path.join(dir, "phone-key");
  try { const k = fs.readFileSync(file, "utf8").trim(); if (k.length >= 16) return k; } catch { /* first run */ }
  const k = crypto.randomBytes(12).toString("hex");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, k, { mode: 0o600 });
  return k;
}
