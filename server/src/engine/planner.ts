import {
  BAYS, BLOCKS, GATE, ROWS, TIERS, addrFromCell, cellsOf, colKey, slotCenter, spanOf,
  type Container, type SlotAddr,
} from "@shared";
import type { Inventory } from "./inventory";

export interface PlanOpts {
  /** Only consider these blocks (relocation inside one block, or a forced target). */
  blocks?: string[];
  /** Columns that must not be used (the stack being dug out). */
  avoidCols?: Set<string>;
  /** Container currently being moved: its own cells are not counted as support. */
  moving?: string;
  strictCategory?: boolean;
}

/**
 * Chooses where a container should go. Lower score is better:
 *  - the block's category should match the box (+1000 otherwise)
 *  - avoid stacking a later-leaving box under an earlier-leaving one (that creates a rehandle later)
 *  - prefer low tiers, a short drive from the gate, 40 ft boxes aligned to even bays, emptier blocks
 */
export function planSlot(inv: Inventory, c: Container, opts: PlanOpts = {}): SlotAddr | null {
  const span = spanOf(c.sizeFt);
  const reserved = inv.reservedColumns();
  let best: { addr: SlotAddr; score: number } | null = null;
  const out = c.plannedOutAt ?? Number.MAX_SAFE_INTEGER;

  for (const b of BLOCKS) {
    if (opts.blocks && !opts.blocks.includes(b.id)) continue;
    const catPenalty = b.category === c.category ? 0 : opts.strictCategory ? Infinity : 1000;
    if (catPenalty === Infinity) continue;
    const fill = inv.blockStats(b.id).cells / (BAYS * ROWS * TIERS);
    for (let r = 0; r < ROWS; r++) {
      for (let i = 0; i + span <= BAYS; i++) {
        let ok = true, h = -1, under = Infinity;
        for (let k = 0; k < span && ok; k++) {
          const col = colKey({ block: b.id, i: i + k, r });
          if (reserved.has(col) || opts.avoidCols?.has(col)) { ok = false; break; }
          const hk = inv.height(b.id, i + k, r);
          if (h === -1) h = hk; else if (h !== hk) ok = false; // footprint must be flat
          if (hk > 0) {
            const below = inv.topAt(b.id, i + k, r);
            if (below && below.id === opts.moving) ok = false;
            under = Math.min(under, below?.plannedOutAt ?? Number.MAX_SAFE_INTEGER);
          }
        }
        if (!ok || h < 0 || h >= TIERS) continue;
        const addr = addrFromCell(b.id, i, r, h, c.sizeFt);
        if (!inv.canPlace(c.sizeFt, addr, opts.moving).ok) continue;
        const pos = slotCenter(addr, c.sizeFt);
        let score = catPenalty;
        score += Math.hypot(pos.x - GATE.x, pos.y - GATE.y) * 0.03;
        score += h * 4;
        if (c.sizeFt === 40 && i % 2 === 1) score += 8;
        if (under !== Infinity && under < out - 3600_000) score += 60;
        score += r * 0.6;
        score += fill * 6;
        if (!best || score < best.score) best = { addr, score };
      }
    }
  }
  return best?.addr ?? null;
}

export interface RetrievalPlan {
  blockers: Container[];
  rehandles: Array<{ container: Container; to: SlotAddr }>;
}

/**
 * To pull a box out of a stack every box above it has to move first. Destinations stay inside the same block
 * so one crane can do the whole job, and never inside the stack being dug out.
 */
export function planRetrieval(inv: Inventory, c: Container): RetrievalPlan | { error: string } {
  if (c.location.kind !== "slot") return { error: "container is not in a slot" };
  const blockers = inv.blockersOf(c);
  const avoid = new Set<string>();
  for (const cell of cellsOf(c.location, c.sizeFt)) avoid.add(colKey(cell));
  for (const bk of blockers) if (bk.location.kind === "slot") for (const cell of cellsOf(bk.location, bk.sizeFt)) avoid.add(colKey(cell));
  const rehandles: Array<{ container: Container; to: SlotAddr }> = [];
  const tmp = `plan-${c.id}`;
  try {
    for (const bk of blockers) {
      const to = planSlot(inv, bk, { blocks: [c.location.block], avoidCols: avoid, moving: bk.id });
      if (!to) return { error: `no free slot in block ${c.location.block} to move ${bk.id}` };
      rehandles.push({ container: bk, to });
      inv.reserve(cellsOf(to, bk.sizeFt), tmp);
    }
  } finally { inv.release(tmp); }
  return { blockers, rehandles };
}

export const craneForBlock = (block: string): string => `RTG-${block}`;
