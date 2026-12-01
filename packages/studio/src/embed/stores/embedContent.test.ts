import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  createEmbedContentSlice,
  type EmbedContentSliceActions,
  type EmbedContentSliceState,
  embedContentInitialState,
  selectEmbedContent,
} from "./embedContent.js";

/**
 * The embed-content slot composed on its own. See the note in `collab.test.ts`: the slice's
 * contract is pinned here, its composition into Mountaya's studio store where that store is
 * built.
 */
const createUiStore = () =>
  createStore<EmbedContentSliceActions & EmbedContentSliceState>()((...args) => ({
    ...embedContentInitialState,
    ...createEmbedContentSlice(...args),
  }));

test("the embed-content slot starts empty", () => {
  const store = createUiStore();

  expect(store.getState().embedContent).toBeNull();
  expect(selectEmbedContent(store.getState())).toBeNull();
});

test("setEmbedContent records the live content and clearing resets it", () => {
  const store = createUiStore();

  store.getState().setEmbedContent({ itineraryId: "itin-1", overrides: { terrain: "winter" } });
  expect(selectEmbedContent(store.getState())).toEqual({
    itineraryId: "itin-1",
    overrides: { terrain: "winter" },
  });

  store.getState().setEmbedContent(null);
  expect(selectEmbedContent(store.getState())).toBeNull();
});
