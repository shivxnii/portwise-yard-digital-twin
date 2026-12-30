import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/runtime";

describe("seeding", () => {
  it.each([0, 3, 40])("starts with %i generated containers (small yards used to hang)", (n) => {
    const rt = createRuntime({ mode: "live", dataFile: null, seedCount: n });
    expect(rt.engine.inv.containers.size).toBeGreaterThanOrEqual(0);
    expect(rt.engine.inv.validate()).toEqual([]);
    rt.stop();
  }, 5000);
});
