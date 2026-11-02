import type { UnitFormatOptions } from "@mountaya/elements/profile";
import { inertViewer, type StudioToolContext } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";
import { useStudioViewerUnits } from "./useStudioViewerUnits.js";

/**
 * useStudioUnits is `useStudioViewerUnits` over the viewer already in context.
 *
 * The zero-argument form exists for the same reason `useCapability` has one: every surface that
 * renders a measurement needs this, and threading the viewer through each of them is the
 * boilerplate the context was put there to remove. The explicit form stays for a caller holding
 * a viewer that is not the mounted studio's: a preview of someone else's session, a test.
 *
 * Outside a provider it answers the DEFAULTS rather than throwing, unlike its entitlement
 * sibling, and the difference is what each question means when nobody has answered it. "May
 * this viewer do X" has no safe default (refusing silently would gate a surface on a guess),
 * while "in what units" does, and metric-and-degrees is the same answer an anonymous embed
 * gets. A row a consumer renders in their own list, outside the studio subtree, should show a
 * distance rather than crash their page.
 */
export const useStudioUnits = (): UnitFormatOptions =>
  useStudioViewerUnits(useStudioDispatchSlice<StudioToolContext>().context?.viewer ?? inertViewer);
