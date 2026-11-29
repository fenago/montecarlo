import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as ui from "./uiHelpers";
import * as sim from "./simulate";
import * as val from "./validate";

describe("uiHelpers (bundle-safe UI helpers)", () => {
  it("imports nothing at runtime (type-only imports from ./types)", () => {
    const src = readFileSync(fileURLToPath(new URL("./uiHelpers.ts", import.meta.url)), "utf8");
    const imports = [...src.matchAll(/^import\s+(type\s+)?[^;]*?from\s+"([^"]+)";/gms)].map((m) => ({ typeOnly: !!m[1], from: m[2] }));
    expect(imports.length).toBeGreaterThan(0);
    for (const i of imports) {
      expect(i.typeOnly).toBe(true);
      expect(i.from).toBe("./types");
    }
  });

  it("simulate.ts and validate.ts re-export the same objects", () => {
    expect(sim.MIN_TRIALS).toBe(ui.MIN_TRIALS);
    expect(sim.MAX_TRIALS).toBe(ui.MAX_TRIALS);
    expect(sim.STRESS_VERDICT).toBe(ui.STRESS_VERDICT);
    expect(sim.stressVerdict).toBe(ui.stressVerdict);
    expect(val.holdoutVerdict).toBe(ui.holdoutVerdict);
    expect(val.gradeModel).toBe(ui.gradeModel);
    expect(val.qualityDetails).toBe(ui.qualityDetails);
  });

  it("trial bounds are unchanged", () => {
    expect([ui.MIN_TRIALS, ui.MAX_TRIALS]).toEqual([100, 200_000]);
  });
});
