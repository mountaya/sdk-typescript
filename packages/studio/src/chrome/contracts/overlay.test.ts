import { describe, expect, test } from "vite-plus/test";

import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";
import { overlayChromeToolContracts } from "./overlay.js";

/** A context with no map, which every case here is refused before reaching. */
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("the instant an overlay is read at", () => {
  const timestamp =
    overlayChromeToolContracts["studio.overlay.timestamp.set"].input.shape.timestamp;

  test.each(["2026-03-14T09:26:53.900Z", "2026-03-14T09:26:53Z", "2026-03-14T10:26:53+01:00"])(
    "an RFC 3339 instant is taken as written: %s",
    (instant) => {
      expect(timestamp.parse(instant)).toBe(instant);
    },
  );

  test("null is taken, and clears the pin", () => {
    expect(timestamp.parse(null)).toBeNull();
  });

  test.each([
    "tomorrow",
    "",
    "2026-03-14",
    "2026-03-14T09:26:53",
    "2026-02-30T00:00:00Z",
    "1773480413",
  ])("a string that names no instant is refused: %j", (instant) => {
    expect(timestamp.safeParse(instant).success).toBe(false);
  });

  test("a timestamp that names no instant never reaches the store", async () => {
    const bus = studioToolBus();
    const ctx = makeCtx();

    const result = await bus.dispatch(ctx, "studio.overlay.timestamp.set", {
      timestamp: "tomorrow",
    });

    expect(result).toMatchObject({ code: "invalid-input", ok: false });
    expect(ctx.ui.getState().overlayTimestamp).toBeNull();
  });
});

describe("what a model reads of the overlay verbs", () => {
  test.each(Object.entries(overlayChromeToolContracts))(
    "the description of %s holds no em dash",
    (_name, contract) => {
      expect(contract.description).not.toContain("\u{2014}");
    },
  );
});
