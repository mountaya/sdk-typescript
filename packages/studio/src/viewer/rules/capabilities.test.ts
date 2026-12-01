import { expect, test } from "vite-plus/test";

import { toolCapabilitySchema } from "../../bus/rules/types.js";
import { studioCapabilitySchema } from "./capabilities.js";

test("the studio's vocabulary is closed and contains the bus's own", () => {
  // Two vocabularies, both right. `toolCapabilitySchema` is the two words a tool BUS can mean on
  // its own behalf and its union stays open; this one is a PRODUCT's model, so it is finite.
  // Containment is the relationship between them: a tool gated on `editor` has to mean the
  // same thing to the bus and to the studio, or the gate is two gates.
  expect([...studioCapabilitySchema.options].sort()).toEqual([
    "authenticated",
    "editor",
    "embedding",
    "share",
  ]);

  for (const capability of toolCapabilitySchema.options) {
    expect(studioCapabilitySchema.options).toContain(capability);
  }
});

test("a capability outside the vocabulary is refused rather than narrowed", () => {
  // The gate is a `Set.has` over strings and never narrows, so a typo has to fail at the
  // schema. `"editr"` reaching a registration silently means the tool is unreachable.
  expect(studioCapabilitySchema.safeParse("editr").success).toBe(false);
  expect(studioCapabilitySchema.safeParse("embedding").success).toBe(true);
});
