import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { MountayaForbiddenError } from "@mountaya/client";

import { makeApiCtx, makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { type FakeStudioBus, fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import { collectionToolContracts } from "./collection.js";

/**
 * What a collections verb ANSWERS, held where it is stated: beside the contract.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The create is dispatched as well, through the checking bus, which refuses an answer that
 * leaves its schema.
 */

// The create binds the REST adapter at module load, so that module is stubbed and the handler
// under it runs as it ships.
const restSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(async () => undefined),
  createCollection: vi.fn(async () => ({ id: "col-new", organization_id: "org-1" })),
}));

vi.mock("../handlers/restCollections.js", async () => {
  const actual = await vi.importActual<typeof import("../handlers/restCollections.js")>(
    "../handlers/restCollections.js",
  );

  return {
    ...actual,
    addItineraryToCollection: restSpies.addItineraryToCollection,
    createCollection: restSpies.createCollection,
  };
});

beforeEach(() => {
  restSpies.addItineraryToCollection.mockClear();
  restSpies.createCollection.mockClear();
});

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the collections topic states a contract for. */
type CollectionsVerb = keyof typeof collectionToolContracts;

/** The verb of the topic that answers data: the create. */
type CollectionsDataVerb = "studio.collection.create";

describe("what the create answers", () => {
  it("types the new collection's id and the failed attach, always there", () => {
    type Created = Awaited<ReturnType<typeof typedBus.dispatch<"studio.collection.create">>>;

    expect(
      holds<Same<Created, ToolResult<{ collectionId: string; failedCollectionIds: string[] }>>>(
        true,
      ),
    ).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type CreatedData = StudioToolOutputs["studio.collection.create"];

    expect(holds<"collectionId" extends keyof CreatedData ? true : false>(true)).toBe(true);
    expect(holds<"id" extends keyof CreatedData ? true : false>(false)).toBe(false);
    expect(holds<"collection" extends keyof CreatedData ? true : false>(false)).toBe(false);
    // The failed attach is always there, as every create verb states it.
    expect(holds<Same<CreatedData["failedCollectionIds"], string[]>>(true)).toBe(true);
  });

  it("lets a reader take the id after `ok` with no narrowing of its own", async () => {
    const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

    const created = await studioToolBus().dispatch(ctx, "studio.collection.create", {
      isPrivate: true,
      name: "Winter routes",
    });

    // The read compiles only where `data` is a required member typed by its verb.
    const collectionId: string = created.ok ? created.data.collectionId : "";
    const failed: string[] = created.ok ? created.data.failedCollectionIds : [];

    expect(collectionId).toBe("col-new");
    expect(failed).toEqual([]);
    expect(created.ok ? created.data : null).toEqual({
      collectionId: "col-new",
      failedCollectionIds: [],
    });
  });

  it("names the collection under the failed attach when the itinerary was refused", async () => {
    restSpies.addItineraryToCollection.mockRejectedValueOnce(
      new MountayaForbiddenError("postCollectionItineraries: 403", 403, [
        { message: "A personal collection takes no organization's itinerary." },
      ]),
    );
    const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

    const created = await studioToolBus().dispatch(ctx, "studio.collection.create", {
      isPrivate: true,
      itineraryId: "itin-1",
      name: "Winter routes",
    });

    expect(created.ok ? created.data : null).toEqual({
      collectionId: "col-new",
      failedCollectionIds: ["col-new"],
    });
  });
});

describe("what every other collections verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[Exclude<CollectionsVerb, CollectionsDataVerb>];
    type Deleted = Awaited<ReturnType<typeof typedBus.dispatch<"studio.collection.delete">>>;

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Deleted, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const silent = Object.entries(collectionToolContracts).filter(
      ([name]) => name !== "studio.collection.create",
    );

    // The control: a walk over no verb would pass.
    expect(silent.length).toBeGreaterThan(1);
    for (const [name, contract] of silent) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }

    expect(collectionToolContracts["studio.collection.create"].output).not.toBe(toolNoDataSchema);
  });

  it("answers a summary and nothing to read", async () => {
    const opened = await studioToolBus().dispatch(
      makeCtx(["authenticated"]),
      "studio.collection.createOpen",
      {},
    );

    // `opened.data` is typed `undefined`: the assignment compiles only where the verb says so.
    const data: undefined = opened.ok ? opened.data : undefined;

    expect(opened.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
