import { expect, test } from "vite-plus/test";
import { z } from "zod";

import type { MapClient } from "@mountaya/elements/editor";

import { holds, type Same } from "../../../test/typeProbes.js";
import { ToolBus } from "../../bus/rules/bus.js";
import type { TabSurface, ToolCapability } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import type { StudioCapability } from "./capabilities.js";
import { layerToolContext, type StudioToolContext } from "./context.js";
import { createStaticViewer } from "./viewer.js";

/**
 * fakeMapClient stands in for a MapClient: the layering only ever hands the client back
 * through ctx.map, so an opaque object proves the seam resolves without needing a real map.
 */
const fakeMapClient = (): MapClient => ({}) as MapClient;

/** fakeTabSurface stands in for a TabSurface, compared by identity only. */
const fakeTabSurface = (): TabSurface => ({}) as TabSurface;

/**
 * lateBoundContext builds a studio context whose map seam is late-bound to a mutable local:
 * the exact shape a host hands every surface, where ctx.map reads the client at ACCESS time so
 * a context built before the map mounts still sees it once it does.
 *
 * Written out here rather than taken from a host, which would need a React render, a query
 * client and a provider to produce one object: what the layering is being tested against is the
 * GETTER, and a literal states it in three lines.
 */
const lateBoundContext = (): {
  ctx: StudioToolContext;
  setClient: (client: MapClient | null) => void;
} => {
  let client: MapClient | null = null;
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    get map() {
      return client;
    },
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: createStaticViewer(),
  };

  return {
    ctx,
    setClient: (next) => {
      client = next;
    },
  };
};

test("a layered context reads the base's late-bound seam at call time", () => {
  const { ctx, setClient } = lateBoundContext();

  // Layered while the map is still unmounted, which is the real ordering: a provider that
  // layers a context wraps the map, so every context it builds predates a client.
  const layered = layerToolContext(ctx, { origin: "agent" });

  expect(layered.map).toBeNull();

  const mounted = fakeMapClient();
  setClient(mounted);

  // The seam was never captured, so the SAME layered object now reads the live client: this
  // is what keeps an agent map verb from failing with "no map is currently mounted" for the
  // life of the session.
  expect(layered.map).toBe(mounted);

  setClient(null);
  expect(layered.map).toBeNull();
});

test("an override wins over the base's own seam", () => {
  const inherited = fakeTabSurface();
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    map: null,
    saveFile: inertStudioSaveFile,
    get tabs() {
      return inherited;
    },
    ui: createUiStore(),
    viewer: createStaticViewer(),
  };

  const explicit = fakeTabSurface();
  const layered = layerToolContext(ctx, { tabs: explicit });

  // The override shadows the base's getter for that one key, and leaves the base itself
  // untouched: layering is not a mutation of the context it layers over.
  expect(layered.tabs).toBe(explicit);
  expect(ctx.tabs).toBe(inherited);
});

test("layering carries the overrides through as own properties", () => {
  const { ctx } = lateBoundContext();

  const layered = layerToolContext(ctx, { origin: "agent" });

  expect(layered.origin).toBe("agent");
  // Unoverridden required seams still resolve, so a handler reading ctx.ui or
  // ctx.capabilities off a layered context sees exactly what the base carries.
  expect(layered.ui).toBe(ctx.ui);
  expect(layered.capabilities).toBe(ctx.capabilities);
});

test("a plain spread of the same context freezes the seam layering keeps live", () => {
  const { ctx, setClient } = lateBoundContext();

  // The companion negative: the construction this helper exists to replace. `{ ...ctx }`
  // invokes every late-bound getter once, here while the map is still null, and stores the
  // result as a plain value.
  const flattened: StudioToolContext = { ...ctx, origin: "agent" };
  const layered = layerToolContext(ctx, { origin: "agent" });

  const mounted = fakeMapClient();
  setClient(mounted);

  expect(flattened.map).toBeNull();
  expect(layered.map).toBe(mounted);
  expect(ctx.map).toBe(mounted);
});

test("a layered context enumerates only its overrides", () => {
  const { ctx } = lateBoundContext();

  const layered = layerToolContext(ctx, { origin: "agent" });

  // The documented cost of the prototype chain: key enumeration sees the override layer
  // alone, while a named read resolves through it. Nothing enumerates a tool context, but a
  // future caller that wants to must walk the chain rather than assume a flat object.
  expect(Object.keys(layered)).toEqual(["origin"]);
  expect("ui" in layered).toBe(true);
  expect(layered.ui).toBe(ctx.ui);
});

test("a context holds every grant a host states, a capability of its own beside the studio's", async () => {
  // A host grants what its own tools are gated on through the same set, so the set is typed by
  // the open vocabulary the bus gates on, and a host hands it over with no cast.
  holds<Same<StudioToolContext["capabilities"], ReadonlySet<ToolCapability>>>(true);

  const grants: ReadonlySet<ToolCapability> = new Set(["editor", "acme.reviewer"]);
  const ctx: StudioToolContext = {
    capabilities: grants,
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: createStaticViewer(),
  };
  const bus = new ToolBus<StudioToolContext>();
  bus.register({
    capability: "acme.reviewer",
    description: "Approves the itinerary on the host's side.",
    handler: () => ({ ok: true, summary: "approved" }),
    input: z.object({}),
    name: "acme.review.approve",
  });
  bus.register({
    capability: "acme.publisher",
    description: "Publishes the itinerary on the host's side.",
    handler: () => ({ ok: true, summary: "published" }),
    input: z.object({}),
    name: "acme.review.publish",
  });

  await expect(bus.dispatchUnsafe(ctx, "acme.review.approve", {})).resolves.toMatchObject({
    ok: true,
  });
  await expect(bus.dispatchUnsafe(ctx, "acme.review.publish", {})).resolves.toMatchObject({
    code: "capability-denied",
    ok: false,
  });
});
