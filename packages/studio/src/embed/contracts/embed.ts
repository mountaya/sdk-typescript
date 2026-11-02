/**
 * The embed wizard: configuring what an iframe of this resource shows.
 *
 * One namespace per module, assembled in `studioToolContracts` (`bus/contracts/studioTools.ts`).
 * The split is not filing: a namespace is the unit a consumer adopts and the unit a reviewer
 * reads, and a single table of every verb in the studio is neither.
 *
 * Two audiences share the namespace and the capabilities say which is which. `open` and `close`
 * belong to the author composing a snippet, inside the studio. `setContent` belongs to the
 * embedded studio itself, driven by the host page's postMessage bridge, and is therefore the one
 * verb here an anonymous iframe visitor's page can reach.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import { shareLinkTargetSchema } from "../../share/rules/link.js";
import { embedSetContentInput } from "../rules/bridgeMessages.js";

/** studioEmbedCloseInput takes no fields: closing the wizard clears its slot. */
const studioEmbedCloseInput = z.object({});

/** Every `studio.embed` verb a consumer can drive, keyed by the name the bus dispatches. */
export const embedToolContracts = {
  "studio.embed.close": {
    capability: "authenticated",
    description: "Close the embed-in-website wizard.",
    input: studioEmbedCloseInput,
    output: toolNoDataSchema,
  },
  "studio.embed.open": {
    capability: "authenticated",
    description:
      "Open the embed-in-website wizard for an itinerary or a collection (`kind` and `id`), to author a copy-paste iframe snippet of the embedded studio. Refused for a personal itinerary or collection: only an organization's content can be embedded. Returns `upgrade-required` where the organization's agreement does not include Map Publishing, which serves every embed.",
    // The target a share link takes, so one shape names the resource for both: the wizard reads
    // everything else it needs (the organization's default props, the publishable key, the live
    // config) from server state and its own local form.
    input: shareLinkTargetSchema,
    output: toolNoDataSchema,
  },
  "studio.embed.setContent": {
    capability: "embedding",
    description:
      "Set the embedded studio's live content from a host postMessage: switch to an itinerary by id, or to the base map alone with a null id, and fold in any display overrides the command carries (terrain, overlay/terrain allowlists, control toggles). Overrides accumulate, so an omitted field leaves the current value unchanged; the surface re-clamps the result to the organization's safety rules.",
    input: embedSetContentInput,
    output: toolNoDataSchema,
  },
} as const;
