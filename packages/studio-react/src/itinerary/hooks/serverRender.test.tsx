// @vitest-environment node

import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";
import type { StudioToolContext } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useItineraryPace } from "./useItineraryPace.js";

/**
 * The pace readout rendered the way a server renders it: `renderToString` in a runtime with no
 * document, where nothing subscribes and no effect runs.
 *
 * React's server renderer reads an external store through the server snapshot alone, so a
 * binding that hands it none throws "Missing getServerSnapshot" there and nowhere else. Node
 * rather than happy-dom because it is the runtime a server renders in.
 */

test("useItineraryPace renders on the server with no answer, and asks the platform nothing", () => {
  const getItineraryPace = vi.fn();
  const client = { studio: { itineraries: { getItineraryPace } } } as unknown as Mountaya;
  const context = { api: { client }, capabilities: new Set() } as unknown as StudioToolContext;
  const Readout = () => (
    <output>{useItineraryPace("itin-1", 4.5)?.durationSeconds ?? "authored"}</output>
  );

  expect(
    renderToString(
      <StudioProvider data={{ context }}>
        <Readout />
      </StudioProvider>,
    ),
  ).toContain("<output>authored</output>");
  expect(getItineraryPace).not.toHaveBeenCalled();
});
