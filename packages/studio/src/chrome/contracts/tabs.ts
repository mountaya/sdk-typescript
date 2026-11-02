/**
 * The sidenav's tab surface: which one is showing, and moving between them.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 *
 * Search is a pseudo-tab: it is always present, never created and never closed, which is why
 * `create` and `open` name a kind rather than accepting an arbitrary one. Every other tab hosts
 * one co-pilot conversation and is addressed by the id the strip minted for it.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";

/** The tab a verb acts on: the search pseudo-tab's reserved id, or a co-pilot conversation's id. */
const tabRefInput = z.object({ tabId: z.string().min(1) });

/**
 * The only tab kind a caller can ask for.
 *
 * A single-member literal rather than a bare verb, so a call names the kind it opens, and the
 * same call stands on a strip that holds more than one kind.
 */
const copilotTabInput = z.object({ kind: z.literal("copilot") });

/** Every `studio.tabs` verb a consumer can drive, keyed by the name the bus dispatches. */
export const tabsToolContracts = {
  "studio.tabs.close": {
    capability: "authenticated",
    description: "Close a co-pilot tab. The Search tab cannot be closed.",
    input: tabRefInput,
    output: toolNoDataSchema,
  },
  "studio.tabs.create": {
    capability: "authenticated",
    description: "Open a new co-pilot tab and activate it.",
    input: copilotTabInput,
    // The id of the tab it opened is named in the summary alone.
    output: toolNoDataSchema,
  },
  "studio.tabs.open": {
    capability: "authenticated",
    description: "Reveal and focus the co-pilot, opening it if it is not yet open.",
    input: copilotTabInput,
    // The id of the tab it revealed is named in the summary alone.
    output: toolNoDataSchema,
  },
  "studio.tabs.switch": {
    capability: "authenticated",
    description: "Switch the studio's active tab (Search or a co-pilot conversation) by id.",
    input: tabRefInput,
    output: toolNoDataSchema,
  },
} as const;
