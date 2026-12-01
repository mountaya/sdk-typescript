// @vitest-environment happy-dom

import { join } from "node:path";

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { PeerNameResolver } from "@mountaya/elements/collab";
import type { MapClient } from "@mountaya/elements/editor";
import {
  createStaticViewer,
  createUiStore,
  inertStudioUrlSeam,
  type StudioConstraintResolver,
  type StudioUrlSeam,
  type ToolBusContext,
} from "@mountaya/studio";

import { moduleAt } from "../../../test/moduleReader.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import type { PeerDraftSink } from "./useStudioMapEditSeams.js";

/**
 * `useStudioMapBindings` is the one call that binds a map to a studio the way `MountayaStudio`
 * does. What each binding draws is its own suite's; what this suite holds is the WIRING: a host
 * that calls this hook alone mounts every binding, each handed the client and the answer the
 * studio itself hands it, with the host's seams as the fallbacks the props table states.
 *
 * Every binding is replaced by a recorder, so a binding the hook forgets is a recorder that was
 * never called, and an argument it hands wrong is a recorder called with another value.
 */
const calls = vi.hoisted(() => new Map<string, unknown[][]>());
const sequence = vi.hoisted((): string[] => []);

const recorder = (name: string) =>
  vi.fn((...args: unknown[]) => {
    calls.set(name, [...(calls.get(name) ?? []), args]);
    sequence.push(name);
  });

vi.mock("./useStudioConstraints.js", () => ({
  useStudioConstraints: recorder("useStudioConstraints"),
}));
vi.mock("./useStudioContextMenu.js", () => ({
  useStudioContextMenu: recorder("useStudioContextMenu"),
}));
vi.mock("./useStudioEnrichment.js", () => ({
  useStudioEnrichment: recorder("useStudioEnrichment"),
}));
vi.mock("./useStudioItinerarySelection.js", () => ({
  useStudioItinerarySelection: recorder("useStudioItinerarySelection"),
}));
vi.mock("./useStudioMapSync.js", () => ({ useStudioMapSync: recorder("useStudioMapSync") }));
vi.mock("./useStudioLayersScope.js", () => ({
  useStudioLayersScope: recorder("useStudioLayersScope"),
}));
vi.mock("./useStudioOverlay.js", () => ({ useStudioOverlay: recorder("useStudioOverlay") }));
vi.mock("./useStudioOverlayWithdrawal.js", () => ({
  useStudioOverlayWithdrawal: recorder("useStudioOverlayWithdrawal"),
}));
vi.mock("./useStudioPeerDrafts.js", () => ({
  useStudioPeerDrafts: recorder("useStudioPeerDrafts"),
}));
vi.mock("./useStudioPoiLayers.js", () => ({ useStudioPoiLayers: recorder("useStudioPoiLayers") }));
vi.mock("./useStudioPreviewSync.js", () => ({
  useStudioPreviewSync: recorder("useStudioPreviewSync"),
}));
vi.mock("./useStudioSegmentEditing.js", () => ({
  useStudioSegmentEditing: recorder("useStudioSegmentEditing"),
}));
vi.mock("./useStudioSegmentViaPrompt.js", () => ({
  useStudioSegmentViaPrompt: recorder("useStudioSegmentViaPrompt"),
}));
vi.mock("./useStudioSplitPicking.js", () => ({
  useStudioSplitPicking: recorder("useStudioSplitPicking"),
}));
vi.mock("./useStudioSuggestionPicking.js", () => ({
  useStudioSuggestionPicking: recorder("useStudioSuggestionPicking"),
}));
vi.mock("./useStudioTimestamp.js", () => ({ useStudioTimestamp: recorder("useStudioTimestamp") }));
vi.mock("./useStudioUrlState.js", () => ({ useStudioUrlState: recorder("useStudioUrlState") }));
vi.mock("./useStudioWaypointEditing.js", () => ({
  useStudioWaypointEditing: recorder("useStudioWaypointEditing"),
}));
vi.mock("./useStudioZoneEditing.js", () => ({
  useStudioZoneEditing: recorder("useStudioZoneEditing"),
}));
vi.mock("./useStudioZoneOriginPicking.js", () => ({
  useStudioZoneOriginPicking: recorder("useStudioZoneOriginPicking"),
}));
vi.mock("./useStudioZoneSelection.js", () => ({
  useStudioZoneSelection: recorder("useStudioZoneSelection"),
}));
vi.mock("./useTileLayers.js", () => ({ useTileLayers: recorder("useTileLayers") }));
vi.mock("@mountaya/elements-react/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react/editor")>()),
  useMapLanguage: recorder("useMapLanguage"),
}));

const { useStudioMapBindings } = await import("./useStudioMapBindings.js");

/** Every binding `MountayaStudio` mounts on its map, each of which takes the client first. */
const CLIENT_BINDINGS = [
  "useMapLanguage",
  "useStudioConstraints",
  "useStudioContextMenu",
  "useStudioEnrichment",
  "useStudioItinerarySelection",
  "useStudioMapSync",
  "useStudioOverlay",
  "useStudioPeerDrafts",
  "useStudioPoiLayers",
  "useStudioPreviewSync",
  "useStudioSegmentEditing",
  "useStudioSegmentViaPrompt",
  "useStudioSplitPicking",
  "useStudioSuggestionPicking",
  "useStudioTimestamp",
  "useStudioWaypointEditing",
  "useStudioZoneEditing",
  "useStudioZoneOriginPicking",
  "useStudioZoneSelection",
  "useTileLayers",
] as const;

const client = { id: "map" } as unknown as MapClient;
const hostSeam: StudioUrlSeam = { ...inertStudioUrlSeam };
const viewer = createStaticViewer({ getPreferences: () => ({ language: "fr" }) });
const hostPeerNames: PeerNameResolver = (userId) => `peer ${userId}`;

/** The last arguments a binding was called with, which is what the hook handed it this render. */
const lastCall = (name: string): unknown[] => {
  const recorded = calls.get(name);
  if (recorded === undefined) {
    throw new Error(`${name} was never called`);
  }

  return recorded.at(-1) ?? [];
};

/**
 * A studio provider stating the host's answers a binding reads: the DEM, the url seam, the
 * viewer whose language labels the map, and the directory that names a collaborator.
 */
const wrapper = ({ children }: { children: ReactNode }) => (
  <StudioProvider
    assets={{ demUrl: "https://dem.test/{z}/{x}/{y}.png" }}
    behavior={{ resolvePeerName: () => hostPeerNames }}
    data={{
      context: { capabilities: new Set<string>(), url: hostSeam, viewer } as ToolBusContext,
      store: createUiStore(),
    }}
  >
    {children}
  </StudioProvider>
);

beforeEach(() => {
  calls.clear();
  sequence.length = 0;
});

afterEach(() => {
  cleanup();
});

test("a host that calls it alone mounts every binding the studio mounts, on its client", () => {
  renderHook(() => useStudioMapBindings(client), { wrapper });

  for (const name of CLIENT_BINDINGS) {
    expect(lastCall(name)[0], name).toBe(client);
  }
  expect(calls.has("useStudioUrlState")).toBe(true);
  // The two bindings that read the map off the provider and the viewer off the context take no
  // client: they are mounted all the same.
  expect(calls.has("useStudioLayersScope")).toBe(true);
  expect(calls.has("useStudioOverlayWithdrawal")).toBe(true);
});

test("with no options, each seam falls back to the host's answer", () => {
  renderHook(() => useStudioMapBindings(client), { wrapper });

  expect(lastCall("useStudioMapSync")[1]).toBe("https://dem.test/{z}/{x}/{y}.png");
  expect(lastCall("useStudioUrlState")[0]).toBe(hostSeam);
  expect(lastCall("useStudioConstraints")[1]).toBeUndefined();
  expect(lastCall("useStudioSegmentEditing")[1]).toBeNull();
  expect(lastCall("useStudioZoneEditing")[1]).toBeNull();
});

test("a stated option wins over the host's seam", () => {
  const constraints: StudioConstraintResolver = () => null;
  const url: StudioUrlSeam = { ...inertStudioUrlSeam };
  const collabEngine: PeerDraftSink = { setDraft: () => {} } as unknown as PeerDraftSink;
  const zoneCollabEngine: PeerDraftSink = { setDraft: () => {} } as unknown as PeerDraftSink;

  renderHook(
    () =>
      useStudioMapBindings(client, {
        collabEngine,
        constraints,
        demTilesUrl: "https://own.test/dem.json",
        url,
        zoneCollabEngine,
      }),
    { wrapper },
  );

  expect(lastCall("useStudioMapSync")[1]).toBe("https://own.test/dem.json");
  expect(lastCall("useStudioUrlState")[0]).toBe(url);
  expect(lastCall("useStudioConstraints")[1]).toBe(constraints);
  expect(lastCall("useStudioSegmentEditing")[1]).toBe(collabEngine);
  expect(lastCall("useStudioZoneEditing")[1]).toBe(zoneCollabEngine);
});

test("the label language is the viewer's, and a collaborator is named by the host's directory", () => {
  renderHook(() => useStudioMapBindings(client), { wrapper });

  expect(lastCall("useMapLanguage")[1]).toBe("fr");
  expect(lastCall("useStudioPeerDrafts")[1]).toBe(hostPeerNames);
});

test("the split pick is handed no pin, so it wears the pin of the scheme the studio states", () => {
  renderHook(() => useStudioMapBindings(client), { wrapper });

  expect(lastCall("useStudioSplitPicking")).toEqual([client]);
});

test("the preview glyphs keep one identity across renders", () => {
  const { rerender } = renderHook(() => useStudioMapBindings(client), { wrapper });
  const firstGlyphs = lastCall("useStudioPreviewSync")[1];

  rerender();

  expect(lastCall("useStudioPreviewSync")[1]).toBe(firstGlyphs);
});

test("the bindings mount in one fixed order, so their effects run in it", () => {
  renderHook(() => useStudioMapBindings(client), { wrapper });

  expect(sequence).toEqual([
    "useStudioMapSync",
    "useStudioPreviewSync",
    "useMapLanguage",
    "useStudioContextMenu",
    "useStudioConstraints",
    "useStudioLayersScope",
    "useTileLayers",
    "useStudioOverlay",
    "useStudioOverlayWithdrawal",
    "useStudioItinerarySelection",
    "useStudioZoneSelection",
    "useStudioSegmentEditing",
    "useStudioSegmentViaPrompt",
    "useStudioWaypointEditing",
    "useStudioZoneEditing",
    "useStudioPeerDrafts",
    "useStudioSplitPicking",
    "useStudioSuggestionPicking",
    "useStudioZoneOriginPicking",
    "useStudioEnrichment",
    "useStudioPoiLayers",
    "useStudioTimestamp",
    "useStudioUrlState",
  ]);
});

test("the assembled studio binds its map through this hook and through no binding of its own", () => {
  // Read through the parser, so a binding the studio imported beside this hook is seen whatever
  // the import's spelling: a binding the studio mounts outside the hook is one the hook misses.
  const studio = moduleAt(join(import.meta.dirname, "../../studio/components/MountayaStudio.tsx"));
  const imported = studio.statements.filter(({ form }) => form === "import");

  expect(
    imported
      .map(({ specifier }) => specifier)
      .filter(
        (specifier) =>
          specifier.startsWith("../../map/hooks/") &&
          specifier !== "../../map/hooks/useStudioMapBindings.js",
      ),
  ).toEqual([]);
  expect(imported.flatMap(({ names }) => names)).toContain("useStudioMapBindings");
  expect(imported.flatMap(({ names }) => names)).not.toContain("useMapLanguage");
});
