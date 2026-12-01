import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  type CollectionsSliceActions,
  type CollectionsSliceState,
  collectionsInitialState,
  createCollectionsSlice,
  exportTargetSchema,
} from "./collections.js";

/**
 * The collections slice composed on its own. See the note in `collab.test.ts`: the slice's
 * contract is pinned here, its composition into Mountaya's studio store where that store is
 * built.
 */
const createUiStore = () =>
  createStore<CollectionsSliceActions & CollectionsSliceState>()((...args) => ({
    ...collectionsInitialState,
    ...createCollectionsSlice(...args),
  }));

/** editing is the collection the edit dialog binds to, seed metadata included. */
const editing = { description: "", id: "col-1", isPrivate: true, name: "Weekend rides" };

test("the collection slots hold no share sheet: a collection's is the share slot's", () => {
  expect("collectionToShare" in createUiStore().getState()).toBe(false);
  expect("setCollectionToShare" in createUiStore().getState()).toBe(false);
});

test("the edit and manage slots are independent", () => {
  const ui = createUiStore();

  // Two collection dialogs, two slots. They are separate because the collection row can raise
  // either, and closing one must not take the other down with it.
  ui.getState().setCollectionToEdit(editing);
  ui.getState().setCollectionsTarget({ entity: "itinerary", entityId: "itin-1" });

  ui.getState().setCollectionToEdit(null);

  expect(ui.getState().collectionToEdit).toBeNull();
  expect(ui.getState().collectionsTarget).toEqual({ entity: "itinerary", entityId: "itin-1" });
});

test("the active collection and the export target start empty", () => {
  const state = createUiStore().getState();

  expect(state.activeCollectionId).toBeNull();
  expect(state.exportTarget).toBeNull();
});

test("setActiveCollectionId points the surface at a collection, replaces it, and clears it on null", () => {
  const store = createUiStore();

  store.getState().setActiveCollectionId("col-1");
  expect(store.getState().activeCollectionId).toBe("col-1");

  store.getState().setActiveCollectionId("col-2");
  expect(store.getState().activeCollectionId).toBe("col-2");

  store.getState().setActiveCollectionId(null);
  expect(store.getState().activeCollectionId).toBeNull();
});

test("setExportTarget opens the export on a whole itinerary or on one segment, and closes it on null", () => {
  const store = createUiStore();
  const whole = { itineraryId: "itin-1", segmentId: null };
  const one = { itineraryId: "itin-1", segmentId: "seg-a" };

  store.getState().setExportTarget(whole);
  expect(store.getState().exportTarget).toBe(whole);

  store.getState().setExportTarget(one);
  expect(store.getState().exportTarget).toBe(one);

  store.getState().setExportTarget(null);
  expect(store.getState().exportTarget).toBeNull();
});

test("the active collection and the export target are slots of their own", () => {
  const store = createUiStore();
  store.getState().setCollectionToEdit(editing);

  store.getState().setActiveCollectionId("col-1");
  store.getState().setExportTarget({ itineraryId: "itin-1", segmentId: null });

  expect(store.getState().collectionToEdit).toBe(editing);
  expect(store.getState().collectionsTarget).toBeNull();

  store.getState().setExportTarget(null);

  expect(store.getState().activeCollectionId).toBe("col-1");
});

test("exportTargetSchema takes an itinerary with a segment or with null, and refuses one that names neither", () => {
  expect(exportTargetSchema.safeParse({ itineraryId: "itin-1", segmentId: null }).success).toBe(
    true,
  );
  expect(exportTargetSchema.safeParse({ itineraryId: "itin-1", segmentId: "seg-a" }).success).toBe(
    true,
  );
  // The segment is stated, as a null for the whole itinerary: an absent member is refused.
  expect(exportTargetSchema.safeParse({ itineraryId: "itin-1" }).success).toBe(false);
  expect(exportTargetSchema.safeParse({ segmentId: "seg-a" }).success).toBe(false);
  expect(exportTargetSchema.safeParse({ itineraryId: 7, segmentId: null }).success).toBe(false);
});
