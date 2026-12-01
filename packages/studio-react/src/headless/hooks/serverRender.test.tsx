// @vitest-environment node

import type { FunctionComponent } from "react";
import { renderToString } from "react-dom/server";
import { expect, test } from "vite-plus/test";

import { createStaticViewer, createUiStore, type UiStore } from "@mountaya/studio";

import { usePluginSlot } from "./usePluginSlot.js";
import { useStoreSlice } from "./useStoreSlice.js";
import { useStudioStore } from "./useStudioStore.js";
import { useStudioViewerEntitlement } from "./useStudioViewerEntitlement.js";
import { useStudioViewerItineraryLimit } from "./useStudioViewerItineraryLimit.js";
import { useStudioViewerPreferences } from "./useStudioViewerPreferences.js";
import { useStudioViewerUnits } from "./useStudioViewerUnits.js";
import { useStudioViewerUserId } from "./useStudioViewerUserId.js";

/**
 * The hooks here that read an external store, rendered the way a server renders them:
 * `renderToString` in a runtime with no document, where nothing subscribes and no effect runs.
 *
 * A module marked `"use client"` still renders on the server first, and React's server renderer
 * reads an external store through the server snapshot alone. A hook that hands it none throws
 * "Missing getServerSnapshot" there and nowhere else, so no case that renders into a document can
 * see it. Node rather than happy-dom because it is the runtime a server renders in: a module that
 * reached for `document` or `window` while importing or rendering fails here as it would there.
 */

/**
 * A viewer whose every answer differs from the absent one, so a readout shows which it read. The
 * seam is the host's on the server as in the browser, so a host that knows its viewer there
 * renders what it knows rather than an anonymous reader.
 */
const viewer = createStaticViewer({
  getItineraryLimit: () => 3,
  getPreferences: () => ({ length: "imperial" }),
  getUserId: () => "user-1",
  hasEntitlement: (entitlement) => entitlement === "video-export",
});

const Entitlement = () => (
  <output>{`${useStudioViewerEntitlement(viewer, "video-export")}`}</output>
);
const ItineraryLimit = () => (
  <output>{useStudioViewerItineraryLimit(viewer, null) ?? "none"}</output>
);
const UserId = () => <output>{useStudioViewerUserId(viewer) ?? "anon"}</output>;
const Preferences = () => <output>{useStudioViewerPreferences(viewer)?.length ?? "none"}</output>;
const Units = () => <output>{useStudioViewerUnits(viewer).length}</output>;

test.each<[string, FunctionComponent, string]>([
  ["useStudioViewerEntitlement", Entitlement, "true"],
  ["useStudioViewerItineraryLimit", ItineraryLimit, "3"],
  ["useStudioViewerUserId", UserId, "user-1"],
  ["useStudioViewerPreferences", Preferences, "imperial"],
  ["useStudioViewerUnits", Units, "imperial"],
])(
  "%s renders on the server with the answer the host's viewer gives there",
  (_name, Readout, shown) => {
    expect(renderToString(<Readout />)).toContain(`<output>${shown}</output>`);
  },
);

test("the store readers and the plugin slot render on the server from the state they are handed", () => {
  const store = createUiStore();
  const selectDriving = (state: UiStore): boolean => state.agentDriving;
  const Readout = () => {
    const driving = useStoreSlice(store, selectDriving);
    const detached = useStudioStore<UiStore, string>(null, () => "store", "fallback");
    const items = usePluginSlot("segment.menu", { itineraryId: "itin-1", segmentId: "seg-1" });

    return <output>{`${driving}/${detached}/${items.length}`}</output>;
  };

  expect(renderToString(<Readout />)).toContain("<output>false/fallback/0</output>");
});
