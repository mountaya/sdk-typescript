import type { ToolFailure } from "../../bus/rules/types.js";
import { resolveActivity } from "../../itinerary/rules/activity.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { hasUuidShape } from "../rules/uuid.js";

/**
 * resolveActivityId turns whatever an agent or a UI surface supplies for an
 * activity into the catalog UUID every downstream consumer expects, or into a
 * failing result naming what would have worked.
 *
 * The three vocabularies exist for real reasons and a caller cannot be expected
 * to know which one a given tool wants: the catalog keys on UUIDs, the REST API
 * speaks lowercase slugs ("professional-trail"), and the Data API speaks
 * SCREAMING enum values ("PROFESSIONAL_TRAIL"), which is what a model reads off
 * an itinerary, a directions schema, or the suggestions operation. Accepting all
 * three here is what stops a caller writing a value that looks accepted and only
 * surfaces three tool calls later, in a different tool, as "the selected
 * activity is not in the catalog".
 *
 * A failure lists the REST slugs the live catalog actually holds. That matters
 * more than the failure itself: there is no tool that enumerates activities, so
 * an error that only says "unknown" leaves a model with nothing to try next.
 */
export const resolveActivityId = (
  ctx: StudioToolContext,
  activityId: string,
): { id: string } | { failure: ToolFailure } => {
  const categories = ctx.api?.cache.get({ kind: "activities" });

  // A cold catalog cache cannot map anything, and refusing outright would break the
  // case that never needed it: a caller handing over a real catalog id it got from
  // somewhere else. So an id-shaped value passes through unvalidated, while a slug (the
  // form that NEEDS the catalog) fails with the reason rather than being stored as a
  // value nothing resolves.
  // The shape is the one case the catalog cannot settle, and hasUuidShape is where it is written.
  if (!categories?.length) {
    if (hasUuidShape(activityId)) {
      return { id: activityId };
    }

    return {
      failure: {
        code: "conflict",
        error: `activity: "${activityId}" is a slug and the activity catalog is not loaded yet, so it cannot be resolved to an id`,
        ok: false,
      },
    };
  }

  const children = categories.flatMap((category) => category.children);

  // A UUID from the catalog is the canonical form and passes straight through.
  const byId = children.find((child) => child.id === activityId);
  if (byId) {
    return { id: byId.id };
  }

  // Otherwise read it as a slug in either vocabulary. resolveActivity folds
  // the Data-API enum onto the REST slug the catalog carries.
  const slug = resolveActivity(activityId);
  const bySlug = slug ? children.find((child) => child.slug === slug) : undefined;
  if (bySlug) {
    return { id: bySlug.id };
  }

  return {
    failure: {
      code: "invalid-input",
      error: `activity: "${activityId}" is not in the catalog. Use one of: ${children
        .map((child) => child.slug)
        .sort()
        .join(", ")}`,
      ok: false,
    },
  };
};
