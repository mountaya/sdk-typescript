import type { RequestParameters } from "maplibre-gl";
import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import type { TransformedRequest } from "../../auth/rules/transformRequest.js";
import { createTransformRequest } from "../../auth/rules/transformRequest.js";
import type { CameraConstraints } from "../../compose/rules/mapOptions.js";
import type { MapClient, MapConstraints, MapViewportChange, TileRequest } from "./mapClient.js";

describe("TileRequest", () => {
  test("is handed to the renderer as it is, and to a MountayaMap's transformRequest", () => {
    // The reason `credentials` names two values and not three: a request typed with `"omit"`
    // is refused by the renderer's own signature, at the consumer's call site.
    expectTypeOf<TileRequest>().toExtend<RequestParameters>();
    expectTypeOf<TileRequest>().toExtend<TransformedRequest>();
    expectTypeOf<"omit">().not.toExtend<NonNullable<RequestParameters["credentials"]>>();
    expectTypeOf<NonNullable<TileRequest["credentials"]>>().toEqualTypeOf<
      NonNullable<TransformedRequest["credentials"]>
    >();
  });

  test("a request the package's own transform claims without the cookie flag carries omit, under that type", () => {
    const claimed: TileRequest = createTransformRequest({ publishableKey: "pk_test" })(
      "https://tiles.mountaya.com/v1/tiles/1/2/3",
    );

    expect(claimed.credentials).toBe("omit");
  });
});

describe("MapConstraints", () => {
  test("releases each bound with null, as the map's own constraints do", () => {
    expectTypeOf<null>().toExtend<MapConstraints["maxBounds"]>();
    expectTypeOf<null>().toExtend<MapConstraints["maxZoom"]>();
    expectTypeOf<null>().toExtend<MapConstraints["minZoom"]>();
    expectTypeOf<null>().toExtend<NonNullable<CameraConstraints["zoom"]>["max"]>();
    expectTypeOf<null>().toExtend<NonNullable<CameraConstraints["zoom"]>["min"]>();
  });
});

describe("MapClient.onViewportSettle", () => {
  test("hands the readout onViewportChange hands, and answers an unsubscribe", () => {
    expectTypeOf<MapClient["onViewportSettle"]>().toEqualTypeOf<MapClient["onViewportChange"]>();
    expectTypeOf<MapClient["onViewportSettle"]>().toEqualTypeOf<
      (cb: (viewport: MapViewportChange) => void) => () => void
    >();
  });
});

describe("MapClient.waitForCategoryOverlay", () => {
  test("takes the overlay's slug and a signal that may be left out, and answers whether the overlay is drawn", () => {
    expectTypeOf<MapClient["waitForCategoryOverlay"]>().toEqualTypeOf<
      (slug: string, options?: { signal?: AbortSignal | undefined }) => Promise<boolean>
    >();
    expectTypeOf<MapClient["waitForCategoryOverlay"]>().toBeCallableWith("slope");
    expectTypeOf<MapClient["waitForCategoryOverlay"]>().toBeCallableWith("slope", {
      signal: undefined,
    });
  });
});
