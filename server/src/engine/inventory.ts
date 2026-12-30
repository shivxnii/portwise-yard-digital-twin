import {
  BAYS, BLOCKS, BLOCK_BY_ID, ROWS, TIERS, cellKey, cellsOf, colKey, isAddrInBounds, slotString, spanOf,
  type Cell, type Container, type ContainerEvent, type Location, type SizeFt, type SlotAddr,
} from "@shared";
import { normalizeContainerId } from "@shared";

export interface PlaceCheck { ok: boolean; reason?: string }

/**
 * The yard's state, derived purely from the event log: `apply(event)` is the only way anything changes.
 * Replaying the same events always rebuilds the same inventory (this is what happens on restart).
 */
export class Inventory {
  readonly containers = new Map<string, Container>();
  readonly byTag = new Map<string, string>();
  /** cellKey -> container id for every occupied cell. */
  readonly grid = new Map<string, string>();
  readonly history = new Map<string, ContainerEvent[]>();
  /** Cells promised to a job (planned destination). Block the whole stack column for other plans. */
  readonly reservations = new Map<string, string>();
  lastEventId = 0;

  apply(e: ContainerEvent): void {
    this.lastEventId = Math.max(this.lastEventId, e.id);
    const hist = this.history.get(e.containerId) ?? [];
    hist.push(e);
    this.history.set(e.containerId, hist);

    if (e.type === "registered" && e.container) {
      const c: Container = { ...e.container, updatedAt: e.ts };
      this.containers.set(c.id, c);
      this.byTag.set(c.tag.toUpperCase(), c.id);
      return;
    }
    const c = this.containers.get(e.containerId);
    if (!c) return;
    c.updatedAt = e.ts;

    switch (e.type) {
      case "gate_in":
        c.status = "on_truck";
        c.location = e.to ?? { kind: "gate" };
        c.arrivedAt = e.ts;
        break;
      case "assigned":
        c.planned = e.to && e.to.kind === "slot" ? { block: e.to.block, bay: e.to.bay, row: e.to.row, tier: e.to.tier } : null;
        break;
      case "picked":
        this.vacate(c);
        c.status = "on_crane";
        c.location = e.to ?? { kind: "crane", craneId: e.craneId ?? "?" };
        break;
      case "placed": {
        const to = e.to!;
        this.vacate(c);
        c.location = to;
        if (to.kind === "slot") {
          for (const cell of cellsOf(to, c.sizeFt)) this.grid.set(cellKey(cell), c.id);
          c.status = "in_yard";
          c.planned = null;
        } else if (to.kind === "truck") c.status = "on_truck";
        else c.status = "in_yard"; // ground
        break;
      }
      case "gate_out":
        this.vacate(c);
        c.status = "departed";
        c.location = { kind: "out" };
        break;
      case "corrected":
        if (e.to) {
          this.vacate(c);
          c.location = e.to;
          if (e.to.kind === "slot") {
            for (const cell of cellsOf(e.to, c.sizeFt)) this.grid.set(cellKey(cell), c.id);
            c.status = "in_yard";
          }
        }
        break;
      default:
        break;
    }
  }

  private vacate(c: Container): void {
    if (c.location.kind === "slot") {
      for (const cell of cellsOf(c.location, c.sizeFt)) {
        if (this.grid.get(cellKey(cell)) === c.id) this.grid.delete(cellKey(cell));
      }
    }
  }

  get(id: string): Container | undefined { return this.containers.get(normalizeContainerId(id)); }
  byTagOrId(q: string): Container | undefined {
    const n = normalizeContainerId(q);
    return this.containers.get(n) ?? this.containers.get(this.byTag.get(n) ?? "");
  }

  at(cell: Cell): string | undefined { return this.grid.get(cellKey(cell)); }

  /** Number of occupied tiers (contiguous from the ground) in a stack column. */
  height(block: string, i: number, r: number): number {
    let h = 0;
    while (h < TIERS && this.grid.has(cellKey({ block, i, r, t: h }))) h++;
    return h;
  }

  /** Free and fully supported, and not blocked by a reservation anywhere in the stack column. */
  canPlace(size: SizeFt, a: SlotAddr, ignoreId?: string, ignoreReservation?: string): PlaceCheck {
    if (!isAddrInBounds(a, size)) return { ok: false, reason: "outside the block" };
    for (const cell of cellsOf(a, size)) {
      const occ = this.grid.get(cellKey(cell));
      if (occ && occ !== ignoreId) return { ok: false, reason: `${slotString(a)} is occupied by ${occ}` };
      if (cell.t > 0) {
        const below = this.grid.get(cellKey({ ...cell, t: cell.t - 1 }));
        if (!below || below === ignoreId) return { ok: false, reason: `nothing underneath ${slotString(a)}` };
      }
      const resv = this.reservations.get(cellKey(cell));
      if (resv && resv !== ignoreReservation) return { ok: false, reason: `reserved by ${resv}` };
    }
    return { ok: true };
  }

  /**
   * Everything that has to move before `c` can be lifted out: boxes above its footprint, and (transitively) boxes
   * above *those* boxes, e.g. a 40 ft box sitting on `c` also carries whatever is stacked on its other half.
   * Highest tier first, which is a valid order to take them off.
   */
  blockersOf(c: Container): Container[] {
    if (c.location.kind !== "slot") return [];
    const out = new Map<string, Container>();
    const queue: Container[] = [c];
    while (queue.length) {
      const cur = queue.pop()!;
      if (cur.location.kind !== "slot") continue;
      for (const cell of cellsOf(cur.location, cur.sizeFt)) {
        for (let t = cell.t + 1; t < TIERS; t++) {
          const id = this.grid.get(cellKey({ ...cell, t }));
          if (id && id !== c.id && !out.has(id)) { const x = this.containers.get(id)!; out.set(id, x); queue.push(x); }
        }
      }
    }
    const tier = (x: Container) => (x.location.kind === "slot" ? x.location.tier : 0);
    return [...out.values()].sort((a, b) => tier(b) - tier(a));
  }

  /** The container whose top face is exposed at a column (topmost). */
  topAt(block: string, i: number, r: number): Container | undefined {
    const h = this.height(block, i, r);
    return h ? this.containers.get(this.grid.get(cellKey({ block, i, r, t: h - 1 }))!) : undefined;
  }

  reserve(cells: Cell[], jobId: string): void { for (const c of cells) this.reservations.set(cellKey(c), jobId); }
  release(jobId: string): void { for (const [k, v] of this.reservations) if (v === jobId) this.reservations.delete(k); }
  reservedColumns(): Set<string> {
    const s = new Set<string>();
    for (const k of this.reservations.keys()) { const [b, i, r] = k.split(":"); s.add(`${b}:${i}:${r}`); }
    return s;
  }

  /** Free-text search: exact id/tag first, then partial matches on id, tag, line, cargo. */
  search(q: string, limit = 25): Container[] {
    const s = normalizeContainerId(q);
    if (!s) return [];
    const exact = this.byTagOrId(s);
    const out: Container[] = exact ? [exact] : [];
    if (s.length >= 3) {
      for (const c of this.containers.values()) {
        if (out.length >= limit) break;
        if (c === exact) continue;
        if (c.status === "departed" && out.length >= 5) continue;
        if (c.id.includes(s) || c.tag.toUpperCase().includes(s) || c.line === s) out.push(c);
      }
    }
    return out;
  }

  occupiedCells(): number { return this.grid.size; }
  totalCells(): number { return BLOCKS.length * BAYS * ROWS * TIERS; }
  blockStats(blockId: string): { cells: number; teu: number; boxes: number } {
    let cells = 0, boxes = 0, teu = 0;
    for (const c of this.containers.values()) {
      if (c.location.kind === "slot" && c.location.block === blockId) { boxes++; teu += spanOf(c.sizeFt); cells += spanOf(c.sizeFt); }
    }
    return { cells, teu, boxes };
  }
  /** Sanity check used in tests: no two containers share a cell, every box is supported. */
  validate(): string[] {
    const problems: string[] = [];
    const seen = new Map<string, string>();
    for (const c of this.containers.values()) {
      if (c.location.kind !== "slot") continue;
      for (const cell of cellsOf(c.location, c.sizeFt)) {
        const k = cellKey(cell);
        if (seen.has(k)) problems.push(`cell ${k} used by ${seen.get(k)} and ${c.id}`);
        seen.set(k, c.id);
        if (cell.t > 0 && !this.grid.has(cellKey({ ...cell, t: cell.t - 1 }))) problems.push(`${c.id} floats at ${k}`);
      }
    }
    for (const [k, id] of this.grid) if (seen.get(k) !== id) problems.push(`grid cell ${k} -> ${id} has no matching container`);
    return problems;
  }
}

export const locationText = (l: Location | undefined): string => {
  if (!l) return "unknown";
  switch (l.kind) {
    case "slot": return slotString(l);
    case "truck": return `truck ${l.truckId}`;
    case "crane": return `crane ${l.craneId}`;
    case "gate": return "gate";
    case "ground": return `ground (${l.x.toFixed(1)}, ${l.y.toFixed(1)})`;
    case "out": return "left the yard";
    default: return "expected";
  }
};
export { BLOCK_BY_ID, colKey };
