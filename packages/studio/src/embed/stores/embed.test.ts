import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import type { ShareLinkTarget } from "../../share/rules/link.js";
import {
  createEmbedSlice,
  type EmbedSliceActions,
  type EmbedSliceState,
  embedInitialState,
  selectEmbed,
} from "./embed.js";

/** The embed slice composed alone: the slot the embed wizard is bound to. */
const embedStore = () =>
  createStore<EmbedSliceActions & EmbedSliceState>()((...args) => ({
    ...embedInitialState,
    ...createEmbedSlice(...args),
  }));

test("the embed wizard starts closed", () => {
  expect(selectEmbed(embedStore().getState())).toBeNull();
});

test("setEmbed binds the wizard to an itinerary, and selectEmbed answers the slot by reference", () => {
  const store = embedStore();
  const target: ShareLinkTarget = { id: "itin-1", kind: "itinerary" };

  store.getState().setEmbed(target);

  expect(selectEmbed(store.getState())).toBe(target);
  expect(selectEmbed(store.getState())).toBe(store.getState().embed);
});

test("a second target replaces the whole slot: a collection after an itinerary", () => {
  const store = embedStore();
  store.getState().setEmbed({ id: "itin-1", kind: "itinerary" });

  store.getState().setEmbed({ id: "col-1", kind: "collection" });

  expect(selectEmbed(store.getState())).toEqual({ id: "col-1", kind: "collection" });
});

test("a null closes the wizard", () => {
  const store = embedStore();
  store.getState().setEmbed({ id: "col-1", kind: "collection" });

  store.getState().setEmbed(null);

  expect(selectEmbed(store.getState())).toBeNull();
});
