import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolContext } from "./context.js";

/**
 * StudioWriteResource names a resource a studio creates or reshapes in a scope: a collection,
 * an itinerary or a zone. It is what {@link StudioScopeSeam.writeRefusal} is asked about.
 */
export type StudioWriteResource = "collection" | "itinerary" | "zone";

/**
 * StudioWriteRefusal is why a scope refuses a write, as {@link StudioScopeSeam.writeRefusal}
 * answers it:
 *
 * - `personal`: the reader's own space holds no such resource, as it holds no zone.
 * - `agreement`: the organization's agreement does not include what the write needs, such as
 *   Map Studio.
 */
export type StudioWriteRefusal = "agreement" | "personal";

/**
 * StudioScopeSeam answers whether an organization id means "the reader's own" rather than a
 * real organization, whether a scope takes a write, and where the reader holds a write role.
 *
 * A tool that must refuse a PERSONAL resource needs to know what personal means, and nothing
 * else on {@link StudioToolContext} says it: this package cannot see a host's root-organization
 * id, which is why `collections/handlers/collections.ts` evicts both listings rather than
 * choosing one.
 *
 * A PREDICATE rather than the id, for the same reason the React roster publishes one: personal
 * scope has more than one spelling. The API says `null`, since a personal resource belongs to no
 * organization; a form that has not picked one yet holds `undefined`, and a host whose own data
 * names a shared root organization spells it with that UUID. All three compile wherever one is
 * expected, and picking the wrong one produces a gate that never fires. One predicate collapses
 * them, and the host that knows which spellings it uses is the one answering.
 *
 * Its members are deliberately the SAME ones `StudioOrganizations` already declares in
 * `@mountaya/studio-react`, so that roster satisfies this seam structurally and a host wires
 * nothing new.
 */
export interface StudioScopeSeam {
  isPersonalScope(organizationId: string | null | undefined): boolean;
  /**
   * writable names the organizations in which the reader holds a write role (an owner, an admin
   * or a contributor), as `writableOrgIds`.
   *
   * The verbs that change the open itinerary refuse a reader who holds no write role in the
   * organization that owns it with `forbidden`, before anything is sent, and a personal
   * itinerary to anyone but its author, as `canEditOwnedResource` answers both. A host
   * answers it from the reader's memberships, each of which `getMyOrganizations` answers with the
   * reader's role.
   *
   * Left out, no role is asked and the API decides, which is the reading for a consumer whose
   * every reader may write.
   */
  writable?:
    | {
        /** Every organization id the reader holds a write role in. */
        readonly writableOrgIds: ReadonlySet<string>;
      }
    | undefined;
  /**
   * writeRefusal answers why the scope `organizationId` names refuses a write of `resource`,
   * or null where it takes it.
   *
   * The handlers that create or reshape a resource ask it before they write anything, and the
   * pickers that offer a scope ask it before they offer one, so the reader never fills a form
   * for a write the API refuses. A host answers it from the products each organization holds,
   * which every membership `getMyOrganizations` answers carries as `organization_capabilities`.
   * An organization the host does not know answers null: the API decides it.
   *
   * Left out, every scope takes every write, which is the reading for a consumer whose every
   * scope may write.
   *
   * @param resource - The resource the write creates or reshapes.
   * @param organizationId - The scope it is written in, in any spelling
   *   {@link isPersonalScope} reads.
   */
  writeRefusal?:
    | ((
        resource: StudioWriteResource,
        organizationId: string | null | undefined,
      ) => StudioWriteRefusal | null)
    | undefined;
}

/**
 * The scope a studio mounted without a host binding reads.
 *
 * Only an ABSENT id is personal, which is the correct defined absence: a consumer whose product
 * has no shared root organization has nothing to compare against, and every real id they hold
 * is a real organization. A default that treated an unknown id as personal would refuse the
 * publishing verbs for every consumer who never wired this seam. It refuses no write either.
 */
export const defaultStudioScope: StudioScopeSeam = {
  isPersonalScope: (organizationId) => organizationId === null || organizationId === undefined,
};

/** What a write of each resource is called in a refusal. */
const writeResourceNames: Readonly<Record<StudioWriteResource, string>> = {
  collection: "a collection",
  itinerary: "an itinerary",
  zone: "a zone",
};

/**
 * requireWritableScope refuses a write of `resource` into the scope `organizationId` names,
 * returning the refusal to return or `null` to continue: the host's
 * {@link StudioScopeSeam.writeRefusal} answers, through the context's `scope`.
 *
 * - `personal` answers `forbidden`: the reader's own space holds no such resource, and nothing
 *   is missing from an agreement, only an organization to write it in.
 * - `agreement` answers `upgrade-required`: the organization's agreement does not include what
 *   the write needs.
 *
 * A context whose scope states no `writeRefusal`, or none at all, refuses nothing. Like every
 * gate of this kind it is a UX and agent-containment gate and NOT the security boundary: the API
 * refuses the same write on the same fact.
 *
 * @param ctx - The context of the verb that writes.
 * @param resource - The resource the verb creates or reshapes.
 * @param organizationId - The scope it writes in: an organization, or the reader's own space in
 *   any spelling the host's predicate reads.
 */
export const requireWritableScope = (
  ctx: Pick<StudioToolContext, "scope">,
  resource: StudioWriteResource,
  organizationId: string | null | undefined,
): ToolFailure | null => {
  const refusal = ctx.scope?.writeRefusal?.(resource, organizationId) ?? null;
  const name = writeResourceNames[resource];

  switch (refusal) {
    case "personal":
      return {
        code: "forbidden",
        error: `the personal space holds no ${resource}: write ${name} in an organization whose agreement includes Map Studio`,
        ok: false,
      };
    case "agreement":
      return {
        code: "upgrade-required",
        error: `not part of the organization's agreement: writing ${name} needs an organization whose agreement includes Map Studio`,
        ok: false,
      };
    default:
      return null;
  }
};

/**
 * activeStudioScope answers the organization whose scope the studio is in, as its URL names it
 * (`organization_id`), or null for the reader's own space.
 *
 * The scope the sidenav lists, the overlays the map draws and the manifest a handler reads all
 * follow it. The reader's own space has one spelling here, null, whatever the URL holds for it:
 * an id the host's predicate reads as personal folds down, as an absent one does. A context with
 * no URL seam is in the reader's own space.
 */
export const activeStudioScope = (ctx: Pick<StudioToolContext, "scope" | "url">): string | null => {
  const named = ctx.url?.read().organization_id;
  const { isPersonalScope } = ctx.scope ?? defaultStudioScope;

  return named === undefined || named === "" || isPersonalScope(named) ? null : named;
};

/**
 * isPublishableScope answers whether a resource's owning organization can produce PUBLISHED
 * OUTPUT: a publication, and everything that hangs off one (the embed, the video export, the
 * share link and the file download).
 *
 * One rule, not one per verb and not one per resource. A personal resource belongs to no
 * organization, and an organization is what a published itinerary belongs to under its
 * agreement, so a personal resource produces none of those things. The API refuses each of them
 * on that same fact; this rule is how a surface avoids offering what the API refuses.
 *
 * `isPersonalScope` is the host's predicate, {@link StudioScopeSeam.isPersonalScope}, rather than
 * the root organization's id, for the reason that seam gives: personal scope has more than one
 * spelling, and the host that knows its spellings is the one that answers.
 *
 * Two absences answer `false`, and both are deliberate:
 *
 * - `undefined`, an owner the caller cannot name yet. This rule decides what a surface OFFERS,
 *   and a surface whose record is still loading offers nothing it might have to withdraw. The
 *   tool handlers behind the publishing verbs read the same `undefined` the other way: they
 *   refuse only a resource KNOWN to be personal, because refusing on a cache the session never
 *   warmed would break a legitimate publish, and the API stays the answer that is total.
 * - The empty string. A predicate comparing against `null`, `undefined` and a root id matches
 *   none of them for `""`, so the predicate alone would read `""` as a real organization, and
 *   `""` is what a surface holds while the record carrying `organization_id` is in flight.
 *
 * @param organizationId - The resource's owning organization, as its record or surface holds it.
 * @param isPersonalScope - The host's predicate for the reader's own scope.
 */
export const isPublishableScope = (
  organizationId: string | null | undefined,
  isPersonalScope: (organizationId: string | null | undefined) => boolean,
): boolean => Boolean(organizationId) && !isPersonalScope(organizationId);
