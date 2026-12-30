/**
 * Yard geometry. One place defines where every slot is in real-world metres, so the simulator, the
 * placement detector and the 3D scene cannot disagree.
 *
 * Yard frame: X east, Y north, Z up (metres). Origin = south-west corner of the fence.
 * three.js frame used by the web app: (x, y, z) -> (X, Z, -Y)  (see `toScene`).
 *
 * A block is BAYS 20-ft cells long (X) x ROWS wide (Y) x TIERS high (Z). A 20 ft box takes one cell,
 * a 40 ft box takes two neighbouring cells in the same row and tier.
 * Addresses use ISO-style labels: bay 1,3,5.. for 20 ft, 2,4,6.. for 40 ft; row 1..ROWS (south to north); tier 1..TIERS.
 */
import type { Category, SizeFt, SlotAddr, Vec3 } from "./types";

export const BOX = { L20: 6.058, L40: 12.192, W: 2.438, H: 2.591 } as const;
export const BAY_PITCH = 6.5;
export const ROW_PITCH = 2.9;
export const TIER_PITCH = 2.6;
export const BAYS = 16;
export const ROWS = 6;
export const TIERS = 4;

export const YARD = { W: 286, D: 165 } as const;
export const GATE = { x: 143, y: 0 } as const;
export const SPINE_X = 143;
export const TRUCK_DECK_Z = 1.4; // top of the trailer deck
export const TRUCK_LEN = 16;

/** RTG geometry. The spreader underside Z is what every sensor and every rule below talks about. */
export const CRANE = {
  trolleyZ: 17.5, // trolley rail height, rope length = trolleyZ - spreaderZ
  clearZ: 14.0, // spreader underside while travelling with a box (box bottom clears a full stack)
  minZ: 0.0,
  maxZ: 16.5,
  spanBelow: 9, // trolley can reach this far south of the block (truck lane side)
  spanAbove: 1.5,
} as const;

export interface BlockDef { id: string; col: number; rowIdx: number; x0: number; y0: number; category: Category; craneId: string }

const COLS_X = [22, 160];
const ROWS_Y = [34, 78, 122];
const CATS: Category[] = ["import", "import", "export", "export", "empty", "reefer"];
export const BLOCKS: BlockDef[] = "ABCDEF".split("").map((id, k) => ({
  id,
  col: k % 2,
  rowIdx: Math.floor(k / 2),
  x0: COLS_X[k % 2],
  y0: ROWS_Y[Math.floor(k / 2)],
  category: CATS[k],
  craneId: `RTG-${id}`,
}));
export const BLOCK_BY_ID: Record<string, BlockDef> = Object.fromEntries(BLOCKS.map((b) => [b.id, b]));
export const BLOCK_W = BAYS * BAY_PITCH;
export const BLOCK_D = ROWS * ROW_PITCH;

export const blockOfCrane = (craneId: string): BlockDef => {
  const b = BLOCKS.find((x) => x.craneId === craneId);
  if (!b) throw new Error(`Unknown crane ${craneId}`);
  return b;
};

/** Y of the truck lane centre for a block (south side). */
export const laneY = (b: BlockDef): number => b.y0 - 4.5;
export const blockCentre = (b: BlockDef): Vec3 => ({ x: b.x0 + BLOCK_W / 2, y: b.y0 + BLOCK_D / 2, z: 0 });

/** Gantry (X) and trolley (Y) travel limits for the crane of a block. */
export const craneLimits = (b: BlockDef) => ({
  x: [b.x0 + 3, b.x0 + BLOCK_W - 3] as [number, number],
  y: [b.y0 - CRANE.spanBelow, b.y0 + BLOCK_D + CRANE.spanAbove] as [number, number],
});
export const craneHome = (b: BlockDef): Vec3 => ({ x: b.x0 + BLOCK_W / 2, y: laneY(b), z: CRANE.clearZ });

// ---------- cells and slots ----------
export interface Cell { block: string; i: number; r: number; t: number } // 0-based
export const cellKey = (c: Cell): string => `${c.block}:${c.i}:${c.r}:${c.t}`;
export const colKey = (c: { block: string; i: number; r: number }): string => `${c.block}:${c.i}:${c.r}`;
export const spanOf = (size: SizeFt): number => (size === 40 ? 2 : 1);
export const lengthOf = (size: SizeFt): number => (size === 40 ? BOX.L40 : BOX.L20);

export const bayLabel = (i: number, size: SizeFt): number => (size === 20 ? 2 * i + 1 : 2 * i + 2);
export const firstIndexOfBay = (bay: number, size: SizeFt): number => (size === 20 ? (bay - 1) / 2 : (bay - 2) / 2);

export function addrFromCell(block: string, i: number, r: number, t: number, size: SizeFt): SlotAddr {
  return { block, bay: bayLabel(i, size), row: r + 1, tier: t + 1 };
}

export function cellsOf(a: SlotAddr, size: SizeFt): Cell[] {
  const i0 = firstIndexOfBay(a.bay, size);
  const out: Cell[] = [];
  for (let k = 0; k < spanOf(size); k++) out.push({ block: a.block, i: i0 + k, r: a.row - 1, t: a.tier - 1 });
  return out;
}

export function isAddrInBounds(a: SlotAddr, size: SizeFt): boolean {
  if (!BLOCK_BY_ID[a.block]) return false;
  const i0 = firstIndexOfBay(a.bay, size);
  if (!Number.isInteger(i0) || i0 < 0 || i0 + spanOf(size) > BAYS) return false;
  return a.row >= 1 && a.row <= ROWS && a.tier >= 1 && a.tier <= TIERS;
}

/** Centre of the box (not the cell) in yard metres. */
export function slotCenter(a: SlotAddr, size: SizeFt): Vec3 {
  const b = BLOCK_BY_ID[a.block];
  const i0 = firstIndexOfBay(a.bay, size);
  return {
    x: b.x0 + (i0 + spanOf(size) / 2) * BAY_PITCH,
    y: b.y0 + (a.row - 0.5) * ROW_PITCH,
    z: (a.tier - 1) * TIER_PITCH + BOX.H / 2,
  };
}
/** Z of the top face of a box standing on `tier` (1-based). The spreader underside equals this while it holds the box. */
export const slotTopZ = (tier: number): number => (tier - 1) * TIER_PITCH + BOX.H;
export const truckTopZ = (): number => TRUCK_DECK_Z + BOX.H;

export const slotString = (a: SlotAddr): string => `${a.block}-${String(a.bay).padStart(2, "0")}-${String(a.row).padStart(2, "0")}-${a.tier}`;
export function parseSlot(s: string): SlotAddr | null {
  const m = /^([A-Z])-?(\d{1,2})-?(\d{1,2})-?(\d)$/i.exec(s.trim());
  if (!m) return null;
  return { block: m[1].toUpperCase(), bay: +m[2], row: +m[3], tier: +m[4] };
}

export interface Snap { addr: SlotAddr; dx: number; dy: number; dz: number; dist: number }

/**
 * Map a measured spreader position to the slot a box of `size` was set down in.
 * (x, y) = box centre, zTop = top face of the box (= spreader underside while it is still on the box).
 * Returns the nearest slot plus the residual to that slot's ideal position; null when outside every block.
 */
export function snapToSlot(x: number, y: number, zTop: number, size: SizeFt): Snap | null {
  for (const b of BLOCKS) {
    if (x < b.x0 - 2 || x > b.x0 + BLOCK_W + 2 || y < b.y0 - 1.5 || y > b.y0 + BLOCK_D + 1.5) continue;
    const span = spanOf(size);
    const i0 = Math.round((x - b.x0) / BAY_PITCH - span / 2);
    const r = Math.round((y - b.y0) / ROW_PITCH + 0.5);
    const tier = Math.round((zTop - BOX.H) / TIER_PITCH) + 1;
    if (i0 < 0 || i0 + span > BAYS || r < 1 || r > ROWS || tier < 1 || tier > TIERS) return null;
    const addr: SlotAddr = { block: b.id, bay: bayLabel(i0, size), row: r, tier };
    const c = slotCenter(addr, size);
    const dx = x - c.x, dy = y - c.y, dz = zTop - slotTopZ(tier);
    return { addr, dx, dy, dz, dist: Math.hypot(dx, dy, dz) };
  }
  return null;
}

export function blockAt(x: number, y: number, margin = 0): BlockDef | null {
  return BLOCKS.find((b) => x >= b.x0 - margin && x <= b.x0 + BLOCK_W + margin && y >= b.y0 - margin && y <= b.y0 + BLOCK_D + margin) ?? null;
}

/** Which block's lane / crane serves this position (used for truck routing and crane choice). */
export function nearestBlockByX(x: number, y: number): BlockDef {
  let best = BLOCKS[0], bd = Infinity;
  for (const b of BLOCKS) {
    const d = Math.hypot(Math.max(b.x0 - x, 0, x - (b.x0 + BLOCK_W)), Math.max(b.y0 - y, 0, y - (b.y0 + BLOCK_D)));
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

/** three.js scene position for a yard position. */
export const toScene = (p: Vec3): [number, number, number] => [p.x, p.z, -p.y];

// ---------- shipping lines (colour + owner code) ----------
export const LINES: Array<{ code: string; name: string; color: string }> = [
  { code: "MSK", name: "Maersk", color: "#5aa0d6" },
  { code: "MSC", name: "MSC", color: "#d9a520" },
  { code: "CMA", name: "CMA CGM", color: "#2b4d9b" },
  { code: "HLC", name: "Hapag-Lloyd", color: "#e8751a" },
  { code: "ONE", name: "Ocean Network Express", color: "#d83a8a" },
  { code: "EGL", name: "Evergreen", color: "#3f9a5a" },
  { code: "COS", name: "COSCO", color: "#3573b8" },
  { code: "YML", name: "Yang Ming", color: "#e1c13a" },
];
export const lineColor = (code: string): string => LINES.find((l) => l.code === code)?.color ?? "#8a8f98";
