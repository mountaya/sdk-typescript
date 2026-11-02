import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import {
  disableCollectionShareLink,
  fetchCollectionShareLink,
  mintCollectionShareLink,
  rotateCollectionShareLink,
} from "../../collections/handlers/restCollections.js";
import type { StudioApi, StudioToolDefinition } from "../../viewer/rules/context.js";
import { issuedShareTokenSchema } from "../contracts/shareLink.js";
import type { ShareLinkRead } from "../engines/shareLink.js";
import { tokenlessAnswerRefusal } from "../rules/shareLink.js";
import { requireShareableScope } from "./shareScope.js";

/**
 * shareLinkFetchers resolves a target's KIND to the endpoints that own its link: the read and
 * every write, so each tool below is one verb across both resources rather than a pair of
 * near-identical tools. The two sets are interchangeable by construction (the same (api, id)
 * call, the same `{ share_token }` answer), which is what giving the grant a KIND buys, where
 * forking the credential vocabulary would not.
 *
 * Keeping the two side by side in one record is deliberate: an id lands on a path
 * through a single indexed read, so a rotate can never reach the other resource's
 * endpoint the way two hand-written branches eventually do.
 *
 * Each entry takes the whole {@link StudioApi} rather than a client, which keeps the two
 * sets one shape: an itinerary's link is read and written through `api.persistence` and a
 * collection's through `api.client`. Threading the client would force the table apart at
 * exactly the point it exists to hold together: a share link is the same verb whichever
 * resource carries it, and only the itinerary half has a seam in front of it.
 */
const shareLinkFetchers = {
  collection: {
    disable: (api: StudioApi, id: string) => disableCollectionShareLink(api.client, id),
    mint: (api: StudioApi, id: string) => mintCollectionShareLink(api.client, id),
    read: (api: StudioApi, id: string) => fetchCollectionShareLink(api.client, id),
    rotate: (api: StudioApi, id: string) => rotateCollectionShareLink(api.client, id),
  },
  itinerary: {
    disable: (api: StudioApi, id: string) => api.persistence.disableItineraryShareLink(id),
    mint: (api: StudioApi, id: string) => api.persistence.mintItineraryShareLink(id),
    read: (api: StudioApi, id: string) => api.persistence.fetchItineraryShareLink(id),
    rotate: (api: StudioApi, id: string) => api.persistence.rotateItineraryShareLink(id),
  },
};

/**
 * readShareLink reads the target's share link without setting one, and answers its token, or
 * null where none is set. It is what a share surface asks when it opens, so opening one hands
 * nothing out: creating a link is the reader's own act, `studio.shareLink.mint`.
 *
 * A read and no verb of the bus: nothing changes, so nothing is dispatched, confirmed or
 * reported, and the token it answers enters no transcript. It reads through the seams the verbs
 * write through, an itinerary's link through `api.persistence` and a collection's through
 * `api.client`.
 *
 * It never rejects. A refusal is answered, classified as a handler's throw is: reading a link
 * takes the edit grant creating one takes, so a viewer without it meets `forbidden`, and a local
 * session, which holds no link, meets `no-api`. A context with no api answers `no-api` too, and a
 * link the seam handed over with no token answers the `internal` refusal a mint answers for one.
 *
 * It asks nothing about scope: a surface asks it only for a resource an organization owns, and
 * the API answers for any other whatever it holds.
 *
 * @param context The tool context whose api the link is read through.
 * @param target The resource whose link is read.
 */
export const readShareLink: ShareLinkRead = async (context, target) => {
  if (!context.api) {
    return { code: "no-api", error: "read share link: no persistence seam", ok: false };
  }

  try {
    const link = await shareLinkFetchers[target.kind].read(context.api, target.id);
    if (link === null) {
      return { ok: true, token: null };
    }

    const issued = issuedShareTokenSchema.safeParse({ shareToken: link.share_token });

    return issued.success
      ? { ok: true, token: issued.data.shareToken }
      : tokenlessAnswerRefusal("read");
  } catch (error) {
    return failureFromThrown(error);
  }
};

/**
 * mintShareLink gets-or-creates the target's share link and answers with its token: the
 * reader's Create in a share surface, which reads the link when it opens and creates one only
 * when asked. The mint is idempotent, so a second Create, or one sent after the link was made
 * elsewhere, returns the link that stands rather than retiring a URL the user already sent.
 *
 * Nothing is invalidated after the write, and nothing is read again: the surface that asked
 * takes the token from this answer. It deliberately never rides a resource schema (a resource
 * GET is reachable with the bare publishable key in every embed snippet, so putting a durable
 * read credential there would publish it).
 *
 * Hidden from the LLM manifest. The result is a DURABLE READ CREDENTIAL, and the agent
 * transport forwards `result.data` on the tool-result signal, so a minted token would land
 * verbatim in the model's transcript. Persisting, so it needs the api seam. ctx is the
 * first positional parameter.
 */
export const mintShareLink: StudioToolDefinition<"studio.shareLink.mint"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "mint share link: no persistence seam", ok: false };
    }

    // Both kinds: a share link belongs to an organization, so a personal itinerary or
    // collection gets none. Gated here as well as on `studio.share.open` because this is the
    // verb that actually mints. The dialog is one way in, and the bus the agent dispatches
    // through is another. A UX and agent-containment gate: the API refuses the mint itself.
    const personal = requireShareableScope(ctx, input);
    if (personal) {
      return personal;
    }

    const share = await shareLinkFetchers[input.kind].mint(ctx.api, input.id);
    const issued = issuedShareTokenSchema.safeParse({ shareToken: share.share_token });
    if (!issued.success) {
      return tokenlessAnswerRefusal("mint");
    }

    // The token rides `data` alone, never the summary: the summary is the
    // human/LLM-readable line, and a credential has no business in one.
    return {
      data: issued.data,
      ok: true,
      summary: `Minted the share link for ${input.kind} ${input.id}.`,
    };
  },
};

/**
 * rotateShareLink retires the target's current share token and answers with a fresh
 * one, so a link that leaked stops authorizing reads the moment the owner resets it.
 *
 * It confirms first, in the destructive tone: every URL already handed out breaks, and
 * the people holding them are not in the room to be asked. There is no acknowledge
 * checkbox: the reset is recoverable in the sense that a new link can be sent, and
 * the checkbox is reserved for permanent data loss and shown-once secrets.
 *
 * Rotating needs a write role on the target, as minting does. The API refuses a caller
 * without one, which the client throws as a MountayaForbiddenError and the bus classifies
 * as `forbidden`, so a capability that went stale between the render and the click
 * surfaces as a refusal with the API's own sentence, not a generic failure. Nothing is
 * invalidated or read again: the surface that asked takes the fresh token from this answer.
 *
 * Hidden from the LLM manifest, for the same reason studio.itinerary.publish is:
 * rotating is outward-facing. It breaks access for people outside this session who
 * cannot be consulted, so the decision stays a person's. It also answers with a
 * durable read credential, which must not enter a transcript. Persisting, so it needs
 * the api seam. ctx is the first positional parameter.
 */
export const rotateShareLink: StudioToolDefinition<"studio.shareLink.rotate"> = {
  agentHidden: true,
  confirmation: {
    confirmLabel: "share.rotateConfirm.confirm",
    descriptionLabel: "share.rotateConfirm.body",
    titleLabel: "share.rotateConfirm.title",
    tone: "destructive",
  },
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "rotate share link: no persistence seam", ok: false };
    }

    // A rotation MINTS: clearing the old token is only its first half. So a personal
    // resource is refused here exactly as the mint refuses it, or this would be the way
    // around that gate.
    const personal = requireShareableScope(ctx, input);
    if (personal) {
      return personal;
    }

    const share = await shareLinkFetchers[input.kind].rotate(ctx.api, input.id);
    const issued = issuedShareTokenSchema.safeParse({ shareToken: share.share_token });
    if (!issued.success) {
      return tokenlessAnswerRefusal("rotate");
    }

    return {
      data: issued.data,
      ok: true,
      summary: `Reset the share link for ${input.kind} ${input.id}.`,
    };
  },
  requiresConfirmation: true,
};

/**
 * disableShareLink revokes the target's share link outright: the token is cleared and
 * every URL carrying it stops resolving. Unlike a rotate it hands nothing back, since
 * there is no successor link, so the surface that raised it closes.
 *
 * It confirms in the destructive tone and, like the rotate, carries no acknowledge
 * checkbox: disabling is recoverable by minting again, which is precisely the case the
 * checkbox is NOT for.
 *
 * It needs a write role on the target, as the rotate does, and a refusal arrives as
 * `forbidden`. Nothing is invalidated or read again: the surface that asked holds no link once
 * it settles.
 *
 * Unlike the mint and the rotate it is never scope-gated. It mints nothing, and it is how an
 * owner clears a link a personal itinerary or collection still holds.
 *
 * Hidden from the LLM manifest: revoking is outward-facing, and it is the one verb
 * here whose effect on people outside the session cannot be undone by re-running it.
 * Persisting, so it needs the api seam. ctx is the first positional parameter.
 */
export const disableShareLink: StudioToolDefinition<"studio.shareLink.disable"> = {
  agentHidden: true,
  confirmation: {
    confirmLabel: "share.disableConfirm.confirm",
    descriptionLabel: "share.disableConfirm.body",
    titleLabel: "share.disableConfirm.title",
    tone: "destructive",
  },
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "disable share link: no persistence seam", ok: false };
    }

    await shareLinkFetchers[input.kind].disable(ctx.api, input.id);

    return { ok: true, summary: `Disabled the share link for ${input.kind} ${input.id}.` };
  },
  requiresConfirmation: true,
};
