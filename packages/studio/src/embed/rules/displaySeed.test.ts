import { describe, expect, test, vi } from "vite-plus/test";

import { refuted } from "../../../test/typeProbes.js";
import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import {
  type DisplaySeedDispatch,
  displaySeedDispatches,
  type EmbedDisplaySeed,
} from "./displaySeed.js";

/**
 * The tool calls that bring a map from the display seed applied last to the next one. Each case
 * has a twin in `useEmbedDisplaySeed.test.tsx` in `@mountaya/studio-react`, which drives the same
 * decision through a recording bus from a component's effect.
 */

/** seed builds the part of an embed config the display seed applies. */
const seed = (
  terrain: string,
  terrainVariant: "dark" | "light",
  overlay: string | null,
  enrichments: string[] = [],
): EmbedDisplaySeed => ({ enrichments, overlay, terrain, terrainVariant });

describe("displaySeedDispatches", () => {
  test("the first seed applies the terrain and the overlay whatever they are", () => {
    expect(displaySeedDispatches(null, seed("topo", "light", null))).toEqual([
      { input: { terrain: "topo", variant: "light" }, name: "studio.terrain.set" },
      { input: { overlay: null }, name: "studio.overlay.set" },
    ]);
  });

  test("a seed applied again unchanged makes no call, so the reader's own choice stands", () => {
    // A share view never reconfigures its display: seeding the same config again on a re-render
    // would stomp the reader's own base map and overlay back to the configured ones.
    const config = seed("topo", "light", "slopes", ["hillshade"]);

    expect(displaySeedDispatches(config, { ...config, enrichments: ["hillshade"] })).toEqual([]);
  });

  test("a reconfigure applies every value it changed", () => {
    expect(
      displaySeedDispatches(seed("topo", "light", null), seed("satellite", "light", "slopes")),
    ).toEqual([
      { input: { terrain: "satellite", variant: "light" }, name: "studio.terrain.set" },
      { input: { overlay: "slopes" }, name: "studio.overlay.set" },
    ]);
  });

  test("a reconfigure applies only the value it changed", () => {
    expect(
      displaySeedDispatches(seed("topo", "light", null), seed("topo", "light", "weather")),
    ).toEqual([{ input: { overlay: "weather" }, name: "studio.overlay.set" }]);
    // The variant alone is a terrain change: the tint is part of the base map.
    expect(displaySeedDispatches(seed("topo", "light", null), seed("topo", "dark", null))).toEqual([
      { input: { terrain: "topo", variant: "dark" }, name: "studio.terrain.set" },
    ]);
  });

  test("switches every configured enrichment on at first, then only the difference", () => {
    expect(displaySeedDispatches(null, seed("topo", "light", null, ["hillshade"]))).toContainEqual({
      input: { enabled: true, overlay: "hillshade" },
      name: "studio.overlay.enrichment.set",
    });

    // A slug added is switched on, and the one already on is left alone.
    expect(
      displaySeedDispatches(
        seed("topo", "light", null, ["hillshade"]),
        seed("topo", "light", null, ["hillshade", "aspectslope"]),
      ),
    ).toEqual([
      { input: { enabled: true, overlay: "aspectslope" }, name: "studio.overlay.enrichment.set" },
    ]);

    // A slug dropped (the allowlist clamping a host's override, say) is switched off.
    expect(
      displaySeedDispatches(
        seed("topo", "light", null, ["hillshade", "aspectslope"]),
        seed("topo", "light", null, ["aspectslope"]),
      ),
    ).toEqual([
      { input: { enabled: false, overlay: "hillshade" }, name: "studio.overlay.enrichment.set" },
    ]);
  });

  test("each call is dispatched as it comes, through a bus that knows the studio's tools", async () => {
    const dispatch = vi.fn(
      async (_ctx: null, _name: string, _input: unknown): Promise<ToolResult> => ({
        ok: true,
        summary: "",
      }),
    );
    const bus: ToolBusDispatch<null, StudioToolInputs> = {
      dispatch,
      dispatchUnsafe: dispatch,
    };

    for (const call of displaySeedDispatches(
      null,
      seed("topo", "light", "slopes", ["hillshade"]),
    )) {
      await bus.dispatch(null, call.name, call.input);
    }

    expect(dispatch.mock.calls.map(([, name]) => name)).toEqual([
      "studio.terrain.set",
      "studio.overlay.set",
      "studio.overlay.enrichment.set",
    ]);
  });
});

test("a dispatch pairs each display tool with that tool's own input", () => {
  // The terrain verb handed the overlay verb's input is no dispatch a seed answers.
  refuted<
    {
      readonly input: { overlay: string };
      readonly name: "studio.terrain.set";
    } extends DisplaySeedDispatch
      ? true
      : false
  >(false);

  expect(displaySeedDispatches(null, seed("topo", "light", "slopes"))).toHaveLength(2);
});
