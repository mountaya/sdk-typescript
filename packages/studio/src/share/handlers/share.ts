import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireShareableScope } from "./shareScope.js";

/**
 * open opens the share-link modal for an itinerary or a collection: it seeds the share slot with
 * the `{ kind, id }` target, which is all the store holds. Opening creates no link: the modal
 * reads the link the resource holds, and creates, resets and disables it only when its reader
 * asks, each through its own `studio.shareLink` verb, keeping the token in its own state. Unlike
 * the embed wizard, sharing needs no entitlement. It does need the edit grant, which reading,
 * creating, resetting and disabling a link all take: a write role in the organization that owns
 * the resource. The modal reads that grant and reads the link only for a reader who holds it, and
 * the API refuses each request to anyone else, so this verb asks only about scope.
 *
 * What it does gate is SCOPE. A share link belongs to an organization, so a personal itinerary
 * or collection can hold none, and a link such a resource still stores resolves to nothing:
 * there is nothing a visitor could reach, so the modal never opens for one. Where this gate
 * cannot see the organization it lets the modal open, and the modal asks the draft itself: for a
 * personal resource it reads and creates nothing and says why. A UX and agent-containment gate,
 * not the security boundary; the API refuses the create itself.
 */
export const open: StudioToolDefinition<"studio.share.open"> = {
  handler: (ctx, input) => {
    const personal = requireShareableScope(ctx, input);
    if (personal) {
      return personal;
    }

    ctx.ui.getState().setShare({ id: input.id, kind: input.kind });

    return {
      ok: true,
      summary: `Opened the share-link modal for ${input.kind} ${input.id}.`,
    };
  },
};

/**
 * close closes the share-link modal by clearing the share slot. Ungated like open,
 * so a non-member has the same close path.
 */
export const close: StudioToolDefinition<"studio.share.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setShare(null);

    return { ok: true, summary: "Closed the share-link modal." };
  },
};
