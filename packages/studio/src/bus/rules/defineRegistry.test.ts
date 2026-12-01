import { expect, test } from "vite-plus/test";

import { holds, refuted, type Same } from "../../../test/typeProbes.js";
import { defineRegistry } from "./defineRegistry.js";

/**
 * Taken is whether `defineRegistry` takes a registry of the shape `T`: its parameter requires
 * each value to carry its own key as its `name`.
 */
type Taken<T extends Record<string, { name: string }>> = T extends Parameters<
  typeof defineRegistry<T>
>[0]
  ? true
  : false;

test("defineRegistry answers the registry it was handed, by reference", () => {
  const act = { name: "probe.act" } as const;
  const registry = { "probe.act": act };

  const defined = defineRegistry(registry);

  expect(defined).toBe(registry);
  expect(defined["probe.act"]).toBe(act);
});

test("defineRegistry keeps each key and the tool under it as the literals they were written as", () => {
  const defined = defineRegistry({
    "probe.act": { input: "an act", name: "probe.act" },
    "probe.read": { name: "probe.read", output: 7 },
  });

  expect(holds<Same<keyof typeof defined, "probe.act" | "probe.read">>(true)).toBe(true);
  expect(holds<Same<(typeof defined)["probe.read"]["output"], number>>(true)).toBe(true);
  expect(Object.keys(defined)).toEqual(["probe.act", "probe.read"]);
});

test("a registry whose every key is its tool's name is taken, and one with a key that differs is not", () => {
  expect(holds<Taken<{ "probe.act": { name: "probe.act" } }>>(true)).toBe(true);
  expect(
    holds<Taken<{ "probe.act": { name: "probe.act" }; "probe.read": { name: "probe.read" } }>>(
      true,
    ),
  ).toBe(true);

  // A typo in the key or in the name is the same disagreement, refused where it is written.
  refuted<Taken<{ "probe.act": { name: "probe.acts" } }>>(false);
  refuted<Taken<{ "probe.act": { name: "probe.act" }; "probe.read": { name: "probe.act" } }>>(
    false,
  );
});
