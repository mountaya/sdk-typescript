import type { StudioApi, StudioToolContext } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";

/**
 * useStudioApi is the data seam the mounted studio was given.
 *
 * A surface reaches it rarely and should: the verbs write through the handlers, which already
 * hold it, so a component calling the client directly is usually a verb that has not been
 * written yet. What it is for is the read a handler has no business owning: a rating posted
 * beside a transcript, a probe a panel makes on its own behalf.
 *
 * @returns The studio's {@link StudioApi}, or `undefined` outside a provider rather than a
 * throw, so a surface rendered in a consumer's own list does not crash their page; the caller
 * decides what an absent client means, which for every present caller is "do nothing".
 */
export const useStudioApi = (): StudioApi | undefined =>
  useStudioDispatchSlice<StudioToolContext>().context?.api;
