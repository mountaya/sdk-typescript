import { expectTypeOf, test } from "vite-plus/test";

import type { WaypointPoiCapture, WaypointPoiSeed } from "./types.js";

/** refuted compiles only when the probe it is handed reads `false`. */
const refuted = <T extends false>(_probe: T): void => {};

test("WaypointPoiSeed is declared once, member for member, for a schema to be held to", () => {
  // The shape is validated one package up, by a schema that states the same three members. A
  // schema can be held to an interface only when the interface can be named, so it is exported,
  // and stated here in full so a member added on this side alone does not compile.
  expectTypeOf<WaypointPoiSeed>().toEqualTypeOf<{
    category: string;
    name: string | null;
    sourceFeatureId: string | null;
  }>();
});

test("a capture is a seed, and a seed is no capture", () => {
  // An engine reads the category off a tile, so its capture holds the strict union. The seed a
  // store parses holds a plain string, which may come from an agent or from a tile whose
  // category set has moved ahead of the client's.
  expectTypeOf<WaypointPoiCapture>().toExtend<WaypointPoiSeed>();
  refuted<WaypointPoiSeed extends WaypointPoiCapture ? true : false>(false);
});
