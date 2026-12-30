import { LINES, makeContainerId, type BoxType, type Category, type Container, type SizeFt } from "@shared";

/** Deterministic EPC-style tag for a container number (stand-in for the pre-advice table that maps tags to containers). */
export function tagFor(id: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < id.length; i++) {
    h1 = Math.imul(h1 ^ id.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 + id.charCodeAt(i), 2246822519) >>> 0;
  }
  return ("E2801160" + h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).toUpperCase();
}

const CARGO: Record<Category, string[]> = {
  import: ["Electronics", "Auto parts", "Furniture", "Textiles", "Machinery", "Toys", "Ceramic tiles", "Steel coils"],
  export: ["Cotton yarn", "Rice (bagged)", "Pharma", "Spices", "Leather goods", "Granite slabs", "Engineering goods"],
  empty: ["Empty"],
  reefer: ["Frozen seafood", "Fruit", "Dairy", "Vaccines", "Frozen meat"],
};

export interface MakeOpts { category?: Category; sizeFt?: SizeFt; line?: string; now: number; plannedOutInMs?: number }

let serial = 100000;
export function nextSerial(): number { return serial++; }
export function resetSerial(n = 100000): void { serial = n; }

export function makeContainer(r: () => number, o: MakeOpts): Container {
  const cat: Category = o.category ?? (r() < 0.45 ? "import" : r() < 0.7 ? "export" : r() < 0.85 ? "empty" : "reefer");
  const line = o.line ?? LINES[Math.floor(r() * LINES.length)].code;
  const sizeFt: SizeFt = o.sizeFt ?? (cat === "reefer" ? (r() < 0.6 ? 40 : 20) : r() < 0.6 ? 20 : 40);
  const id = makeContainerId(line, nextSerial());
  const type: BoxType = cat === "reefer" ? "RF" : sizeFt === 40 && r() < 0.5 ? "HC" : "GP";
  const cargoList = CARGO[cat];
  const weightKg = cat === "empty" ? (sizeFt === 20 ? 2300 : 3800) : Math.round((sizeFt === 20 ? 6000 + r() * 18000 : 9000 + r() * 19000) / 10) * 10;
  return {
    id,
    tag: tagFor(id),
    sizeFt,
    type,
    category: cat,
    line,
    weightKg,
    cargo: cargoList[Math.floor(r() * cargoList.length)],
    status: "expected",
    location: { kind: "expected" },
    plannedOutAt: o.plannedOutInMs !== undefined ? Math.round(o.now + o.plannedOutInMs) : undefined,
    updatedAt: o.now,
  };
}
