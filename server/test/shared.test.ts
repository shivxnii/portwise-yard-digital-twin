import { describe, expect, it } from "vitest";
import {
  BAYS, BLOCKS, ROWS, TIERS, BOX, isValidContainerId, iso6346CheckDigit, makeContainerId, normalizeContainerId, slotCenter, slotTopZ, snapToSlot,
  cellsOf, addrFromCell, parseSlot, slotString, isAddrInBounds, type SizeFt,
} from "@shared";

describe("ISO 6346", () => {
  it("accepts the reference examples and rejects altered ones", () => {
    expect(iso6346CheckDigit("CSQU305438")).toBe(3);
    expect(isValidContainerId("CSQU3054383")).toBe(true);
    expect(isValidContainerId("csqu 305438-3")).toBe(true);
    expect(isValidContainerId("CSQU3054384")).toBe(false);
    expect(isValidContainerId("CSQU3054393")).toBe(false);
    expect(isValidContainerId("ABC1234567")).toBe(false);
  });
  it("generated numbers are always valid", () => {
    for (let i = 0; i < 500; i++) expect(isValidContainerId(makeContainerId("MSK", 100000 + i * 37))).toBe(true);
  });
  it("normalizes", () => expect(normalizeContainerId(" msku 123456-7 ")).toBe("MSKU1234567"));
});

describe("slot geometry", () => {
  it("slot centre snaps back to the same slot for every block/size/tier", () => {
    for (const b of BLOCKS) for (const size of [20, 40] as SizeFt[]) {
      for (let i = 0; i + (size === 40 ? 2 : 1) <= BAYS; i++) for (let r = 0; r < ROWS; r += 2) for (let t = 0; t < TIERS; t++) {
        const addr = addrFromCell(b.id, i, r, t, size);
        expect(isAddrInBounds(addr, size)).toBe(true);
        const c = slotCenter(addr, size);
        const s = snapToSlot(c.x, c.y, slotTopZ(t + 1), size)!;
        expect(s.addr).toEqual(addr);
        expect(s.dist).toBeLessThan(1e-9);
        expect(c.z).toBeCloseTo(t * 2.6 + BOX.H / 2, 6);
      }
    }
  });
  it("tolerates a placement error of +-0.4 m / +-0.2 m in z without changing slot", () => {
    const addr = { block: "C", bay: 9, row: 3, tier: 2 };
    const c = slotCenter(addr, 20);
    for (const [dx, dy, dz] of [[0.4, 0.4, 0.2], [-0.4, -0.4, -0.2], [0.3, -0.4, 0.15]]) {
      expect(snapToSlot(c.x + dx, c.y + dy, slotTopZ(2) + dz, 20)!.addr).toEqual(addr);
    }
    // a whole row away is a different slot
    expect(snapToSlot(c.x, c.y + 2.9, slotTopZ(2), 20)!.addr.row).toBe(4);
  });
  it("40 ft boxes cover two cells, odd/even bay labels follow ISO", () => {
    expect(cellsOf({ block: "A", bay: 2, row: 1, tier: 1 }, 40).map((c) => c.i)).toEqual([0, 1]);
    expect(cellsOf({ block: "A", bay: 3, row: 1, tier: 1 }, 20).map((c) => c.i)).toEqual([1]);
    expect(isAddrInBounds({ block: "A", bay: 32, row: 1, tier: 1 }, 40)).toBe(false);
    expect(isAddrInBounds({ block: "A", bay: 30, row: 1, tier: 1 }, 40)).toBe(true);
  });
  it("outside every block -> null", () => expect(snapToSlot(5, 5, 2.59, 20)).toBeNull());
  it("slot strings round-trip", () => expect(parseSlot(slotString({ block: "D", bay: 7, row: 5, tier: 3 }))).toEqual({ block: "D", bay: 7, row: 5, tier: 3 }));
});
