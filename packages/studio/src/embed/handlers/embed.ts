import type { ToolFailure } from "../../bus/rules/types.js";
import { requirePublishEntitlement } from "../../itinerary/handlers/publicationScope.js";
import { isKnownPersonalTarget } from "../../share/handlers/shareScope.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { type SwitchOverrides, switchOverridesSchema } from "../rules/bridgeMessages.js";

/**
 * requireEmbed refuses a viewer without the `embed` entitlement, else answers null. Embedding an
 * itinerary in a third-party site issues a publishable key scoped to an organization, so the
 * open and close verbs run this gate first, and refuse with {@link entitlementWithheld}.
 *
 * The gate asks the viewer seam for the entitlement, the same answer the menu entry reads, so
 * who may embed is the host's table to keep.
 */
const requireEmbed = (ctx: StudioToolContext): ToolFailure | null =>
  ctx.viewer.hasEntitlement("embed") ? null : entitlementWithheld("embed");

/**
 * open opens the embed wizard for an itinerary or a collection: it seeds the embed slot with that
 * one pointer, which is all the store holds. The wizard authors its display config in its own
 * form and reads the organization's default props and publishable key from server state.
 *
 * Its gates stand before it. A viewer without the `embed` entitlement, or without `publish`, is
 * refused with `upgrade-required` ({@link requireEmbed}, then {@link requirePublishEntitlement}):
 * an embed serves what Map Publishing publishes, so a studio offers no way into one where the
 * organization's agreement does not include it. A target the session knows to be PERSONAL is
 * refused with `forbidden`, since an embed's publishable key belongs to an organization: the same
 * reading the share sheet's gate makes ({@link isKnownPersonalTarget}), and the same refusal the
 * menu states by offering no embed entry. A target whose organization the session does not know
 * opens, and the server is the boundary. Every gate holds for the co-pilot, which dispatches
 * through this bus.
 */
export const open: StudioToolDefinition<"studio.embed.open"> = {
  handler: (ctx, input) => {
    const gate = requireEmbed(ctx) ?? requirePublishEntitlement(ctx);
    if (gate) {
      return gate;
    }

    if (isKnownPersonalTarget(ctx, input)) {
      const resources = input.kind === "collection" ? "collections" : "itineraries";

      return {
        code: "forbidden",
        error: `this ${input.kind} is personal: only an organization's ${resources} can be embedded`,
        ok: false,
      };
    }

    ctx.ui.getState().setEmbed({ id: input.id, kind: input.kind });

    return { ok: true, summary: `Opened the embed wizard for ${input.kind} ${input.id}.` };
  },
};

/**
 * close closes the embed wizard by clearing the embed slot. Gated on `embed` as open is (a viewer
 * without it has no wizard to close).
 */
export const close: StudioToolDefinition<"studio.embed.close"> = {
  handler: (ctx) => {
    const gate = requireEmbed(ctx);
    if (gate) {
      return gate;
    }

    ctx.ui.getState().setEmbed(null);

    return { ok: true, summary: "Closed the embed wizard." };
  },
};

/**
 * providedOverrides keeps the members of `overrides` a host stated: a member whose value is
 * undefined, and a list stated as null, is not provided.
 *
 * The parser keeps a key that is present with the value undefined, and so does the structured
 * clone a `postMessage` makes, so a host that builds its message from optional variables sends
 * such keys. Read through the schema again so the answer is typed by it and holds no such key.
 */
const providedOverrides = (overrides: SwitchOverrides): SwitchOverrides =>
  switchOverridesSchema.parse(
    Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined && value !== null),
    ),
  );

/**
 * mergeOverrides accumulates the display overrides a host newly provided onto the ones it sent
 * before, so a field that is not provided leaves the current value unchanged (the documented
 * `setItinerary` contract). Not provided is an omitted field, a field stated as undefined and a
 * list stated as null ({@link providedOverrides}): none of them clears what the host set.
 */
const mergeOverrides = (
  previous: SwitchOverrides | undefined,
  incoming: SwitchOverrides,
): SwitchOverrides => ({ ...previous, ...providedOverrides(incoming) });

/**
 * setContent sets the embedded studio's live content from a host `mountaya:setItinerary`
 * postMessage: it switches to the itinerary by id and accumulates the command's display
 * overrides into the embed-content store slot the surface reads. It is a read-only
 * DISPLAY verb: it only writes the UI store. The surface folds the slot over the resolved
 * config and clamps it again to the organization's safety rules, so this tool records intent
 * only and can never lift a capability past the organization's boundary. ctx is the first
 * positional parameter.
 *
 * A null id is a content too: the slot records it with the overrides the host set, and the
 * surface then shows the base map alone and releases the lock an itinerary's extent held, or,
 * on an embed of a collection, frames the collection again. The slot is never cleared here,
 * since an empty one stands for a host that has sent nothing.
 */
export const setContent: StudioToolDefinition<"studio.embed.setContent"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    const { itineraryId, ...incoming } = input;
    const previous = ctx.ui.getState().embedContent;
    const overrides = mergeOverrides(previous?.overrides, incoming);
    ctx.ui.getState().setEmbedContent({ itineraryId, overrides });

    return {
      ok: true,
      summary:
        itineraryId === null
          ? "Set the embedded studio to the base map alone, with no itinerary."
          : `Set the embedded studio to itinerary ${itineraryId}.`,
    };
  },
};
