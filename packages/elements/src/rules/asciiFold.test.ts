import { describe, expect, it } from "vite-plus/test";

import { foldAsciiCapitals } from "./asciiFold.js";

describe("foldAsciiCapitals", () => {
  it("writes the ASCII capitals small and keeps the rest as written", () => {
    expect(foldAsciiCapitals("#FA5252")).toBe("#fa5252");
    expect(foldAsciiCapitals("Parking-Lot_2")).toBe("parking-lot_2");
  });

  it("folds no capital outside ASCII", () => {
    // The Kelvin sign, a dotted capital I, a capital A with a diaeresis and a fullwidth F:
    // `toLowerCase` would read the first as a `k` and the last as a fullwidth `f`.
    expect(foldAsciiCapitals("PARKING")).toBe("parKing");
    expect(foldAsciiCapitals("İT")).toBe("İt");
    expect(foldAsciiCapitals("#ÄBC123")).toBe("#Äbc123");
    expect(foldAsciiCapitals("ＦR")).toBe("Ｆr");
  });
});
