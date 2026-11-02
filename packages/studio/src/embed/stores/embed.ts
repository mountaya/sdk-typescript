import type { StateCreator } from "zustand/vanilla";

import type { ShareLinkTarget } from "../../share/rules/link.js";

/**
 * EmbedSliceState is the open embed-wizard slot.
 */
export interface EmbedSliceState {
  /**
   * embed is the resource the open embed wizard authors its snippet for, an itinerary or a
   * collection as a share link names it, or null while the wizard is closed. The wizard's
   * config form is local to the surface, so this slot stays a minimal pointer. Set only
   * through the tool bus, as every other slot of the UI store is.
   */
  embed: ShareLinkTarget | null;
}

/**
 * EmbedSliceActions is the whole-slot setter that drives the embed wizard,
 * reached only through the tool bus.
 */
export interface EmbedSliceActions {
  /**
   * setEmbed opens the embed wizard with the given target, or closes it when
   * passed null. It is the whole-slot setter `studio.embed.open` and `studio.embed.close`
   * drive; the wizard has no narrower fields in the store (its config lives in the
   * surface's local form), so this is the slice's only action.
   */
  setEmbed: (embed: ShareLinkTarget | null) => void;
}

/**
 * embedInitialState seeds the embed wizard slot closed.
 */
export const embedInitialState: EmbedSliceState = {
  embed: null,
};

/**
 * createEmbedSlice builds the embed-wizard action. The single whole-slot setter
 * opens the wizard for a target or closes it, mirroring the video export slice's
 * open/close shape without the wizard-progress fields the embed surface keeps in its
 * own local form.
 */
export const createEmbedSlice: StateCreator<
  EmbedSliceState & EmbedSliceActions,
  [],
  [],
  EmbedSliceActions
> = (set) => ({
  setEmbed: (embed) => set({ embed }),
});

/**
 * selectEmbed is the open embed wizard's target, or null when the wizard is closed.
 * The mount-guard selector an embed surface reads to decide whether to render at
 * all: narrow, so the guard re-renders only when the wizard opens, closes or changes
 * target, mirroring {@link selectVideoExport}.
 */
export const selectEmbed = (state: EmbedSliceState): ShareLinkTarget | null => state.embed;
