import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * requireData resolves the client a Data API tool reads through, returning a structured
 * failure (rather than throwing) when the seam is absent: a render-free context, or a surface
 * the host wired without persistence. It is the shared guard every Data-API tool opens with: a
 * present `client` field on success, a {@link ToolFailure} on absence, so the caller
 * narrows on `"ok" in resolved` and forwards the failure unchanged. A refusal fits the answer
 * of every verb, whatever data that verb states.
 *
 * There is ONE client, not two. A Data API arriving on its own field beside the REST one is two
 * credential mappings and two retry policies for a single dispatch that writes over REST and then
 * re-reads what it wrote. `client.data` is the same client's second surface, so a tool that
 * persists and analyses does both under one credential.
 */
export const requireData = (
  ctx: StudioToolContext,
): { client: NonNullable<StudioToolContext["api"]>["client"] } | ToolFailure => {
  const client = ctx.api?.client;
  if (!client) {
    return { code: "no-api", error: "no data-api seam", ok: false };
  }

  return { client };
};
