import { expect, test } from "vite-plus/test";

import { studioToolContracts } from "../contracts/studioTools.js";
import { createStudioHandlers } from "./handlerRegistry.js";

/**
 * The default handlers against the contracts, name by name.
 *
 * A contract with no default handler is a verb the manifest describes and the bus then answers
 * `unknown-tool` for, and a handler under a name no contract states is one no dispatch reaches.
 * The registry's type holds both for a module the compiler reads. This holds them for the map a
 * studio is handed at runtime.
 */

test("createStudioHandlers answers a default for every verb the contracts state, and for no other name", () => {
  const stated = Object.keys(studioToolContracts).sort();
  const answered = Object.keys(createStudioHandlers()).sort();

  // The control: an empty table on both sides would agree with itself.
  expect(stated.length).toBeGreaterThan(100);
  expect(answered).toEqual(stated);
});

test("every default is a handler, or a definition that holds one", () => {
  const unusable = Object.entries(createStudioHandlers())
    .filter(
      ([, entry]) =>
        typeof entry !== "function" &&
        !(typeof entry === "object" && entry !== null && typeof entry.handler === "function"),
    )
    .map(([name]) => name);

  expect(unusable).toEqual([]);
});
