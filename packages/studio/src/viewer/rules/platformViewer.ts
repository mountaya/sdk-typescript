/**
 * The viewer a host builds from what Mountaya answers: what a person may use of the studio, and
 * how many itineraries they may keep, in each scope.
 *
 * The answer is the platform's and this module adds nothing to it. Mountaya resolves it from the
 * organization's agreement and the person's role, and a rule written here would be that paywall
 * shipped inside every host's product, drifting from the server that enforces it. So a feature
 * is held exactly when the answer for the scope in view lists it, and a ceiling is exactly the
 * number the answer states.
 */

// oxlint-disable-next-line no-unused-vars -- named by a {@link} below, which an editor follows.
import { defaultStudioScope, type StudioScopeSeam } from "./scope.js";
import type { StudioEntitlement, StudioViewer } from "./viewer.js";

/**
 * PlatformScopeAnswer is what Mountaya answers a person may use of the studio in one scope.
 *
 * Each membership `getMyOrganizations` of `@mountaya/client` returns carries one
 * (`Membership`), for the organization it is in. The reader's own space has an answer of the
 * same shape, which no operation of the public contract returns: a host that holds one hands it
 * to {@link createPlatformViewer} as `personalSpace`.
 */
export interface PlatformScopeAnswer {
  /**
   * How many itineraries the person may keep in the scope, or null where no ceiling applies.
   * Left out, the answer states no ceiling, as a membership never does: the platform's own
   * `limit-reached` refusal is how an organization's ceiling is met.
   */
  readonly itinerary_limit?: number | null | undefined;
  /**
   * The features the person may use in the scope.
   */
  readonly studio_entitlements: readonly StudioEntitlement[];
}

/**
 * PlatformMembership is one membership as `getMyOrganizations` answers it, read for what a
 * viewer needs: the organization it is in, and the answer for that scope. A `Membership` of
 * `@mountaya/client` is one as it is received.
 */
export interface PlatformMembership extends PlatformScopeAnswer {
  /** The organization the membership is in. */
  readonly organization_id: string;
}

/**
 * PlatformAnswerReader reads one answer a host holds: a function that reads it as it stands, and
 * a function that subscribes to its changes and returns the release.
 *
 * Read late, at every question, rather than captured: a membership read lands after the studio
 * mounts, and the scope in view moves while the session stays.
 */
export interface PlatformAnswerReader<T> {
  /** Reads the answer as it stands now. */
  readonly read: () => T;
  /**
   * Registers a listener told after the answer changes, and returns the function that removes
   * it. A reader whose answer never changes returns a release that does nothing.
   */
  readonly subscribe: (onChange: () => void) => () => void;
}

/** PlatformViewerOptions is what {@link createPlatformViewer} reads. */
export interface PlatformViewerOptions {
  /**
   * Whether an id names the reader's own space rather than an organization: the host's
   * {@link StudioScopeSeam.isPersonalScope}, for a host that spells its personal space with an
   * organization id. An absent id (`null` or `undefined`) and the empty string name it whatever
   * this answers.
   *
   * Asked at every question and subscribed to by nothing, so its answer for an id is fixed for
   * the life of the viewer, or moves only with something a reader here already tells of (the
   * memberships, the personal space, the scope in view or the host's viewer). A predicate that
   * comes to answer otherwise on its own, as one over an id a later read resolves would, changes
   * what the viewer answers with no listener told: build a new viewer when it does.
   *
   * @default Only an absent id, as {@link defaultStudioScope} reads one.
   */
  readonly isPersonalScope?: ((organizationId: string | null | undefined) => boolean) | undefined;
  /**
   * The person's memberships as `getMyOrganizations` answers them, or `undefined` while the
   * read has not landed. Every membership answers for its own organization; an invitation not
   * accepted yet is no membership, and holds nothing.
   */
  readonly memberships: PlatformAnswerReader<readonly PlatformMembership[] | undefined>;
  /**
   * The answer for the reader's own space, or `undefined` while it has not landed. Left out, the
   * personal space holds no feature and states no ceiling, which is the reading for a host whose
   * credential never reaches it, as a publishable key never does.
   */
  readonly personalSpace?: PlatformAnswerReader<PlatformScopeAnswer | undefined> | undefined;
  /**
   * The scope in view: the organization the studio is showing, or the reader's own space in any
   * spelling {@link isPersonalScope} reads, `null` and `undefined` among them. A studio's own
   * reading of it is the URL's `organization_id` (`activeStudioScope`).
   */
  readonly scope: PlatformAnswerReader<string | null | undefined>;
  /**
   * The rest of the viewer, which the host answers itself: who the person is, the units they
   * read in, where a preference is kept, and the subscription that tells their changes. Any
   * viewer is one, `createMemoryViewer` among them.
   */
  readonly viewer: Pick<
    StudioViewer,
    "getPreferences" | "getUserId" | "setPreferences" | "subscribe"
  >;
}

/**
 * createPlatformViewer builds the viewer of a person from what Mountaya answers for each of
 * their scopes, and decides none of it.
 *
 * - `hasEntitlement` is true exactly when the answer for the scope in view lists the
 *   entitlement. A scope with no answer holds nothing: memberships not landed yet, an
 *   organization the person is no member of, and the personal space a host states no answer
 *   for. Refusing what cannot yet be shown to be held is the safe direction to be wrong in.
 * - `getItineraryLimit` is the `itinerary_limit` of the scope it names, and null wherever that
 *   scope has no answer or its answer states none, so a ceiling not known yet holds nothing back.
 * - `getUserId`, `getPreferences` and `setPreferences` are the host's `viewer`.
 * - `subscribe` tells a listener when any of them may have changed: the host's viewer, the
 *   memberships, the personal space, and the scope in view when it names another scope. A scope
 *   reader that fires without the scope moving, as a URL does at every camera move, tells
 *   nobody.
 *
 * The answer shows or withholds what the studio offers and authorizes nothing: every request is
 * still refused by its own rule, so an answer read before a change of agreement only offers or
 * withholds a feature until the next read.
 *
 * @param options - Where each answer is read.
 * @returns The viewer to hand the studio's context, read late at every question.
 * @example
 * ```ts
 * declare const session: {
 *   readonly memberships: () => readonly Membership[] | undefined;
 *   readonly organizationInView: () => string | null;
 *   readonly subscribe: (onChange: () => void) => () => void;
 * };
 *
 * const viewer = createPlatformViewer({
 *   memberships: { read: session.memberships, subscribe: session.subscribe },
 *   scope: { read: session.organizationInView, subscribe: session.subscribe },
 *   viewer: createMemoryViewer({}, { getUserId: () => "user_…" }),
 * });
 * ```
 */
export const createPlatformViewer = ({
  isPersonalScope = defaultStudioScope.isPersonalScope,
  memberships,
  personalSpace,
  scope,
  viewer,
}: PlatformViewerOptions): StudioViewer => {
  // One spelling of a scope: null for the reader's own space, the organization's id otherwise.
  // The empty string is a record whose owner is still in flight, read as the personal space as
  // `activeStudioScope` reads it.
  const scopeOf = (organizationId: string | null | undefined): string | null =>
    organizationId === undefined || organizationId === "" || isPersonalScope(organizationId)
      ? null
      : organizationId;

  const answerFor = (organizationId: string | null): PlatformScopeAnswer | undefined =>
    organizationId === null
      ? personalSpace?.read()
      : memberships.read()?.find((membership) => membership.organization_id === organizationId);

  return {
    getItineraryLimit: (organizationId) =>
      answerFor(scopeOf(organizationId))?.itinerary_limit ?? null,
    getPreferences: () => viewer.getPreferences(),
    getUserId: () => viewer.getUserId(),
    hasEntitlement: (entitlement) =>
      answerFor(scopeOf(scope.read()))?.studio_entitlements.includes(entitlement) ?? false,
    setPreferences: (partial) => viewer.setPreferences(partial),
    subscribe: (onChange) => {
      // Each subscription holds the scope it last told about, so a scope reader that fires for
      // a change of something else (a URL's camera, its open itinerary) is no change here.
      let inView = scopeOf(scope.read());
      const releases = [
        viewer.subscribe(onChange),
        memberships.subscribe(onChange),
        personalSpace?.subscribe(onChange),
        scope.subscribe(() => {
          const next = scopeOf(scope.read());
          if (next !== inView) {
            inView = next;
            onChange();
          }
        }),
      ];

      return () => {
        for (const release of releases) {
          release?.();
        }
      };
    },
  };
};
