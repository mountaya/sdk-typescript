import { describe, expect, test } from "vite-plus/test";

import { toWireErrorCode } from "./errorCodes.js";

describe("toWireErrorCode", () => {
  test("keeps a code the wire carries", () => {
    expect(toWireErrorCode("conflict")).toBe("conflict");
    expect(toWireErrorCode("invalid-input")).toBe("invalid-input");
    expect(toWireErrorCode("internal")).toBe("internal");
  });

  test("keeps a run its caller ended and what a device does not give, which the wire names", () => {
    // Read as `internal`, a model retries a recording its reader cancelled, or reports a fault
    // for a position the device does not give.
    expect(toWireErrorCode("canceled")).toBe("canceled");
    expect(toWireErrorCode("unavailable")).toBe("unavailable");
  });

  test("reports a code the wire does not know as internal", () => {
    expect(toWireErrorCode("off-line")).toBe("internal");
    expect(toWireErrorCode("")).toBe("internal");
  });

  test("leaves an unclassified failure with no code", () => {
    expect(toWireErrorCode(undefined)).toBeUndefined();
  });

  test.each(["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"])(
    "reads %s, a name every object inherits, as a code the wire does not know",
    (code) => {
      // Read off the table with `in`, such a name answers the inherited member: a function,
      // which JSON then drops from the posted result where the contract says `internal`.
      expect(toWireErrorCode(code)).toBe("internal");
    },
  );
});
