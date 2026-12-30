import { describe, expect, it } from "vitest";
import { makeContainerId, type Container } from "@shared";
import { searchContainers } from "@/components/yard/SearchBox";

const mk = (owner: string, serial: number, over: Partial<Container> = {}): Container => ({
  id: makeContainerId(owner, serial), tag: `E2801160${serial.toString(16).padStart(8, "0")}`, sizeFt: 20, type: "GP", category: "import", line: owner, weightKg: 9000, cargo: "Textiles",
  status: "in_yard", location: { kind: "slot", block: "A", bay: 5, row: 3, tier: 2 }, updatedAt: 0, ...over,
});

describe("container search", () => {
  const a = mk("MSC", 123456), b = mk("MSC", 123457, { location: { kind: "slot", block: "B", bay: 9, row: 1, tier: 1 } }), gone = mk("MSC", 123458, { status: "departed", location: { kind: "out" } });
  const all = new Map([a, b, gone].map((c) => [c.id, c]));

  it("finds an exact ISO id typed with spaces, dashes and lower case", () => {
    const spaced = `${a.id.slice(0, 4)} ${a.id.slice(4, 10)} ${a.id.slice(10)}`.toLowerCase();
    expect(searchContainers(all, spaced)[0].id).toBe(a.id);
    expect(searchContainers(all, a.id.replace(/(....)(......)(.)/, "$1-$2-$3"))[0].id).toBe(a.id);
  });
  it("finds by RFID tag and by slot address", () => {
    expect(searchContainers(all, b.tag.toLowerCase())[0].id).toBe(b.id);
    expect(searchContainers(all, "a-05-03-2")[0].id).toBe(a.id);
  });
  it("ranks departed boxes below present ones and returns nothing for junk", () => {
    expect(searchContainers(all, "MSCU1234").map((c) => c.id).pop()).toBe(gone.id);
    expect(searchContainers(all, "zzzzzz")).toEqual([]);
    expect(searchContainers(all, "")).toEqual([]);
  });
});
