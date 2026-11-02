import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { unpublishZone as unpublishZoneRequest } from "./restZones.js";
import { settleZonePublication } from "./zonePublish.js";

/** unpublishWithoutApi is the refusal a context with no persistence seam is answered. */
const unpublishWithoutApi: ToolFailure = {
  code: "no-api",
  error: "unpublish zone: no persistence seam",
  ok: false,
};

/**
 * unpublishZone withdraws the zone's publication: the collection embeds and the collection share
 * links holding it stop serving it, and the draft the editor is reading is untouched. It is the
 * exact inverse of `studio.zone.publish` and reads as one (same cache moves), with the asymmetry
 * its itinerary twin carries.
 *
 * **It checks no locks, no open edit and no entitlement.** Publishing FREEZES the current content,
 * and a held lock is an edit that would be frozen half-finished. Withdrawal freezes nothing: it
 * removes the copy the public sees and leaves the draft where it was. And an organization withdraws
 * what it published whatever its agreement holds now, which is why the API never refuses it for a
 * product either.
 *
 * Destructive, so it asks first, and it confirms exactly as a delete does, behind a tick box
 * (`acknowledgeLabel`) that resets on every reopen: what withdrawal destroys is not the zone but
 * every collection embed and collection share link showing it, which go blank at once, a blast
 * radius invisible from the studio. A context with no api seam is refused before the prompt.
 *
 * Hidden from the LLM manifest, for the same reason its twin is: deciding what the public may no
 * longer see is an editorial act, and the decision stays the user's. ctx is the first positional
 * parameter.
 */
export const unpublishZone: StudioToolDefinition<"studio.zone.unpublish"> = {
  agentHidden: true,
  confirmation: {
    acknowledgeLabel: "confirm.unpublishZoneAcknowledge",
    confirmLabel: "confirm.unpublish",
    descriptionLabel: "confirm.unpublishZone.body",
    titleLabel: "confirm.unpublishZone.title",
  },
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return unpublishWithoutApi;
    }

    const api = ctx.api;
    const zone = await unpublishZoneRequest(api.client, input.zoneId);

    settleZonePublication(ctx, api.cache, zone);

    return { ok: true, summary: `Unpublished zone ${input.zoneId}.` };
  },
  precondition: (ctx) => (ctx.api ? null : unpublishWithoutApi),
  requiresConfirmation: true,
};
