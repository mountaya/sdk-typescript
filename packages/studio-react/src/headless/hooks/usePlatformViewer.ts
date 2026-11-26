import {
  type QueryClient,
  QueryClientContext,
  type QueryKey,
  skipToken,
  useQuery,
} from "@tanstack/react-query";
import { use, useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";

import { type Mountaya, type MountayaError, paginate } from "@mountaya/client";
import { type Membership, MountayaAdmin } from "@mountaya/client/admin";
import { mountayaKeys, useMountayaOrNull } from "@mountaya/client-react";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { useLatestRef } from "@mountaya/elements-react/headless";
import {
  createPlatformViewer,
  defaultStudioScope,
  type PlatformAnswerReader,
  type PlatformScopeAnswer,
  type StudioViewer,
} from "@mountaya/studio";

import { useStableMembers } from "./useStableMembers.js";

/** UsePlatformViewerOptions is what {@link usePlatformViewer} reads. */
export interface UsePlatformViewerOptions {
  /**
   * The client the memberships are read with. It reads the memberships of the user its session
   * token was minted for, who is the person `viewer` names: a publishable key beside a session
   * token your server minted with that person's `user_id`. A session minted without `user_id`
   * reads none, and the viewer holds nothing.
   *
   * Omitted, the client of the `MountayaProvider` above.
   */
  readonly client?: Mountaya | undefined;
  /**
   * Whether an id names the reader's own space rather than an organization, for a host that
   * spells its personal space with an organization id: the `isPersonalScope` of the roster it
   * hands `MountayaStudioHost`. Read when the viewer is asked, so a predicate written inline is
   * the same viewer at every render. Its answer for an id holds for the mount, or moves only in a
   * render that also changes `organizationId`, `personalSpace` or the memberships: nothing
   * subscribes to the predicate, so a change of its answer alone reaches a surface only when
   * something else renders it.
   *
   * @default Only an absent id, as `defaultStudioScope` of `@mountaya/studio` reads one.
   */
  readonly isPersonalScope?: ((organizationId: string | null | undefined) => boolean) | undefined;
  /**
   * The scope in view: the organization the studio is showing, or `null` for the reader's own
   * space. A change tells the studio's surfaces once the render that states it commits.
   *
   * It is the `organization_id` the studio's URL names, kept equal to it by the host: the viewer
   * answers what the person holds in this scope, and the studio's surfaces read the URL's scope
   * for everything else, so a studio showing one organization under a viewer answering for
   * another offers what neither scope holds.
   */
  readonly organizationId: string | null;
  /**
   * The answer for the reader's own space, which no operation of the public contract returns, or
   * `undefined` while the host has none. Left out, the personal space holds no feature and states
   * no ceiling, which is the reading for a publishable key: it never reaches the personal space.
   *
   * A value, as the host's read holds it: an answer written inline, or rebuilt at every render,
   * is the same answer while it states the same ceiling and the same features, and the studio's
   * surfaces are told once the render that changes it commits.
   */
  readonly personalSpace?: PlatformScopeAnswer | undefined;
  /**
   * The query cache the memberships are read on: the one handed to `MountayaStudioHost` as
   * `data.queryClient`, so the studio and its viewer read one cache.
   *
   * Omitted, the cache of the `QueryClientProvider` above.
   */
  readonly queryClient?: QueryClient | undefined;
  /**
   * The rest of the viewer, which the host answers itself: who the person is (the user the
   * session token was minted for, whose memberships are read), the units they read in, where a preference is kept, and the
   * subscription that tells their changes. `createMemoryViewer` of `@mountaya/studio` answers it
   * for a host that keeps preferences nowhere.
   *
   * Held by its members, like `data.viewer` on `MountayaStudioHost`.
   */
  readonly viewer: Pick<
    StudioViewer,
    "getPreferences" | "getUserId" | "setPreferences" | "subscribe"
  >;
}

/**
 * PlatformViewerState is what {@link usePlatformViewer} answers: the viewer, and where the read it
 * is built from stands.
 *
 * The viewer alone cannot say why it holds nothing. A read still in flight, a key whose
 * organization or scope does not reach the studio, and a server that failed all leave it holding
 * nothing, as an agreement that covers nothing does, so a host that tells its reader why reads
 * `status` and `error` rather than the viewer.
 */
export interface PlatformViewerState {
  /**
   * The read's last failure, as the client raised it: a 402 for an organization that does not hold
   * Embedded Studio, a 403 for a key without the `studio-embedded` scope, a 5xx where the API
   * failed. Null while nothing has failed.
   */
  readonly error: MountayaError | null;
  /**
   * Where the memberships read stands:
   *
   * - `"pending"`: no answer has landed yet, or nobody is signed in; the viewer holds nothing.
   * - `"error"`: the read failed, and `error` says how; the viewer holds the last answer that
   *   landed for this person, or nothing.
   * - `"success"`: the answer landed, and the viewer holds exactly what it lists.
   */
  readonly status: "error" | "pending" | "success";
  /**
   * The viewer to hand `MountayaStudioHost` as `data.viewer`. It keeps its identity while
   * `UsePlatformViewerOptions.viewer` states the same members, so the studio's context is built
   * once and its surfaces are told of each change through `subscribe`.
   */
  readonly viewer: StudioViewer;
}

/**
 * MEMBERSHIPS_PAGE is the page the memberships are read in: the largest one, so most people's
 * every membership arrives in one answer. Under a publishable key the answer is the one membership
 * of the key's organization.
 */
const MEMBERSHIPS_PAGE = 100;

/**
 * EVERY_PAGE_SEGMENT ends the key the walk of every page caches under, after the operation's own
 * key for the page it asks for. The walk holds the memberships, where a read of one page holds the
 * body, so the two are two entries under the operation's prefix rather than one holding two
 * shapes.
 */
const EVERY_PAGE_SEGMENT = "every page";

/**
 * membershipsRead reads every membership of the user the client's session token names, page after
 * page until one names no next cursor, an empty page that names one included: a person holding
 * more memberships than a page carries holds them all. It is keyed under the operation's own key,
 * so a host that invalidates `mountayaKeys.operation(scope, "rest", "getMyOrganizations")` drops
 * it, and the client's own retry is the one policy every page is read under.
 */
const membershipsRead = (client: Mountaya) => {
  const args = { query: { limit: MEMBERSHIPS_PAGE } };

  return {
    queryFn: async ({ signal }: { readonly signal: AbortSignal }): Promise<Membership[]> => {
      const memberships: Membership[] = [];
      const { users } = new MountayaAdmin(client);
      for await (const membership of paginate(users.getMyOrganizations, args, {
        pageSize: MEMBERSHIPS_PAGE,
        signal,
      })) {
        memberships.push(membership);
      }

      return memberships;
    },
    queryKey: [
      ...mountayaKeys.operation(
        client.transport.credentialScope,
        "rest",
        "getMyOrganizations",
        args,
      ),
      EVERY_PAGE_SEGMENT,
    ],
  };
};

/**
 * The entry no read is made under: nobody is signed in, so `skipToken` stands in for the read and
 * the entry holds nothing.
 */
const unreadMembershipsKey: QueryKey = ["@mountaya/studio-react", "platform viewer", "unread"];

/**
 * sameScopeAnswer reports whether two answers for the personal space state the same thing: both
 * absent, or one ceiling and one list of features in one order. A host that writes the answer
 * inline, or rebuilds it from what it read, hands another object at every render, and only a
 * change of what it states is a change worth telling the studio's surfaces of.
 */
const sameScopeAnswer = (
  previous: PlatformScopeAnswer | undefined,
  next: PlatformScopeAnswer | undefined,
): boolean => {
  if (previous === next) {
    return true;
  }

  if (previous === undefined || next === undefined) {
    return false;
  }

  return (
    Object.is(previous.itinerary_limit, next.itinerary_limit) &&
    previous.studio_entitlements.length === next.studio_entitlements.length &&
    previous.studio_entitlements.every(
      (entitlement, index) => next.studio_entitlements[index] === entitlement,
    )
  );
};

/** A value a render states, held for the viewer's readers until the render that changes it commits. */
interface CommittedAnswer<T> {
  /** Holds `next` and tells every reader's listener, when it states something else than is held. */
  readonly commit: (next: T) => void;
  /** The reader the viewer is built over. */
  readonly reader: PlatformAnswerReader<T>;
}

/**
 * createCommittedAnswer holds `initial` for a reader and tells its listeners at each commit that
 * changes it, as `same` reads a change. Every listener is told, and the first fault of a round
 * reaches the program as an uncaught error on a microtask, so one listener cannot leave the rest
 * of the studio stale.
 */
const createCommittedAnswer = <T>(
  initial: T,
  same: (previous: T, next: T) => boolean,
): CommittedAnswer<T> => {
  let committed = initial;
  const listeners = new Set<() => void>();

  return {
    commit: (next) => {
      if (same(committed, next)) {
        return;
      }

      committed = next;
      let fault: { readonly thrown: unknown } | undefined;
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch (thrown) {
          fault ??= { thrown };
        }
      }

      if (fault !== undefined) {
        const { thrown } = fault;
        queueMicrotask(() => {
          throw thrown;
        });
      }
    },
    reader: {
      read: () => committed,
      subscribe: (onChange) => {
        listeners.add(onChange);

        return () => {
          listeners.delete(onChange);
        };
      },
    },
  };
};

/**
 * useCommittedAnswer is a reader over `value` that answers what the last commit stated, and tells
 * its listeners in the commit that changes it, before the browser paints. Two values `same` reads
 * as one are no change, and the reader keeps answering the first.
 */
const useCommittedAnswer = <T>(
  value: T,
  same: (previous: T, next: T) => boolean = Object.is,
): PlatformAnswerReader<T> => {
  const [answer] = useState(() => createCommittedAnswer(value, same));

  useLayoutEffect(() => {
    answer.commit(value);
  }, [answer, value]);

  return answer.reader;
};

/**
 * usePlatformViewer is the viewer of a person whose memberships the client reads, ready for
 * `data.viewer` on `MountayaStudioHost`: what they may use of the studio, and how many
 * itineraries they may keep, as Mountaya answers it for each scope, with where the read stands.
 *
 * It reads `users.getMyOrganizations` of `MountayaAdmin`, the memberships of the user the session
 * token was minted for, while `viewer.getUserId()` names a person, and builds the viewer with
 * `createPlatformViewer` of `@mountaya/studio`, which decides none of it: a feature is held
 * exactly where the membership of the scope in view lists it in `studio_entitlements`. A
 * membership states no itinerary ceiling: the personal space's answer states one. A publishable
 * key carrying the `studio-embedded` scope reads the one membership the session's user holds in
 * the key's organization, so a licensee's studio shows what its agreement covers, narrowed by the
 * organization's safety rules as what the key is served is: `profile-insights` only where
 * `with_profile_analysis` is set, `map-pois` only where the overlay allowlist (`with_overlays`)
 * admits the points of interest, and `map-overlays` only where it admits another overlay. A
 * licensee whose studio draws no overlays checks those rules, not its agreement.
 *
 * Until the read lands, while nobody is signed in or the session is minted without `user_id`, and
 * where it is refused, the viewer holds no entitlement and states no ceiling, and its surfaces are
 * told when the answer arrives. Those states read alike on the viewer and apart on `status` and
 * `error`: a key refused with a 402 or a 403 is a configuration to fix, not an agreement that
 * covers nothing. The answer shows or withholds what the studio offers and authorizes nothing:
 * every request is still refused by its own rule.
 *
 * Every page of the memberships is read, so a person holding more than one page of them holds
 * them all. The read's entry is under the operation's key of `mountayaKeys` of
 * `@mountaya/client-react` (`mountayaKeys.operation(scope, "rest", "getMyOrganizations")`), so a
 * host that changes what a person holds, by accepting an invitation, invalidates that key and the
 * viewer follows. The client repeats a read refused for the quota or by a failing gateway itself,
 * and the hook repeats nothing on top of it: a 500 is reported as the read's `error`.
 *
 * @param options - The client, the query cache, the scope in view, the personal space's answer
 *   and the rest of the viewer.
 * @returns The viewer to hand `MountayaStudioHost` as `data.viewer`, and the read's status and
 *   error.
 * @throws {MountayaElementsError} While rendering, with no `client` and no `MountayaProvider`
 *   above, or with no `queryClient` and no `QueryClientProvider` above.
 * @example
 * ```tsx
 * import { QueryClient } from "@tanstack/react-query";
 * import { useState } from "react";
 *
 * import { Mountaya } from "@mountaya/client/browser";
 * import { createMemoryViewer } from "@mountaya/studio";
 * import { MountayaStudio, MountayaStudioHost, usePlatformViewer } from "@mountaya/studio-react";
 *
 * const ORGANIZATION_ID = "org_…";
 * const USER_ID = "user_…";
 *
 * // A token your server minted with postSession, its user_id set to USER_ID.
 * declare const sessionToken: string;
 *
 * const mountaya = new Mountaya({ credential: { publishableKey: "pk_…", sessionToken } });
 *
 * export const Studio = () => {
 *   const [queryClient] = useState(() => new QueryClient());
 *   const [person] = useState(() => createMemoryViewer({}, { getUserId: () => USER_ID }));
 *   const { error, viewer } = usePlatformViewer({
 *     client: mountaya,
 *     organizationId: ORGANIZATION_ID,
 *     queryClient,
 *     viewer: person,
 *   });
 *
 *   return (
 *     <>
 *       {error === null ? null : (
 *         <p role="alert">The studio cannot read what you may use: {error.message}</p>
 *       )}
 *       <MountayaStudioHost client={mountaya} data={{ queryClient, viewer }}>
 *         <MountayaStudio />
 *       </MountayaStudioHost>
 *     </>
 *   );
 * };
 * ```
 */
export const usePlatformViewer = ({
  client,
  isPersonalScope,
  organizationId,
  personalSpace,
  queryClient,
  viewer,
}: UsePlatformViewerOptions): PlatformViewerState => {
  // Probed rather than read through `useMountaya` and `useQueryClient`, so a host that states
  // both, as one above `MountayaStudioHost` commonly does, needs neither provider.
  const providedClient = useMountayaOrNull();
  const providedQueryClient = use(QueryClientContext);
  const reader = client ?? providedClient;
  const cache = queryClient ?? providedQueryClient;

  // A missing client or cache is a configuration error rather than a viewer that never settles:
  // the second would show a studio with every gated surface withheld and no reason given.
  if (reader === null) {
    throw new MountayaElementsError(
      "usePlatformViewer has no client to read the memberships with. Pass `client`, or mount a " +
        "<MountayaProvider client={yourClient}> above it.",
    );
  }

  if (cache === undefined) {
    throw new MountayaElementsError(
      "usePlatformViewer has no query cache to read the memberships on. Pass `queryClient`, the " +
        "one you hand MountayaStudioHost as `data.queryClient`, or mount a <QueryClientProvider> " +
        "above it.",
    );
  }

  const person = useStableMembers(viewer);
  const isPersonal = useLatestRef(isPersonalScope);

  // Through the members, so a viewer that is an instance keeps its `this`.
  const subscribePerson = useCallback(
    (onChange: () => void) => person.subscribe(onChange),
    [person],
  );
  const readUserId = useCallback(() => person.getUserId(), [person]);
  const userId = useSyncExternalStore(subscribePerson, readUserId, readUserId);

  // Whether the session names a user, read again each time the credential's scope moves: a
  // session minted without `user_id` is refused the read locally, so it is not asked. Whether the
  // scope is still pending is read the same way, since its first token can settle it without
  // moving it.
  const subscribeScope = useCallback(
    (onChange: () => void) => reader.transport.subscribeCredentialScope(onChange),
    [reader],
  );
  const readActsAsMember = useCallback(() => reader.transport.actsAsMember, [reader]);
  const actsAsMember = useSyncExternalStore(subscribeScope, readActsAsMember, readActsAsMember);
  const readPending = useCallback(() => reader.transport.credentialScopePending, [reader]);
  const pending = useSyncExternalStore(subscribeScope, readPending, readPending);

  // Not asked while the scope is pending either: the first token names the person the memberships
  // are read for, and the key with them, so a read sent before it would be read again under it.
  const read =
    userId === null || actsAsMember === false || pending ? null : membershipsRead(reader);
  const {
    data: memberships,
    error,
    status,
  } = useQuery<readonly Membership[], MountayaError>(
    {
      queryFn: read?.queryFn ?? skipToken,
      queryKey: read?.queryKey ?? unreadMembershipsKey,
      // The client already repeated what is worth repeating, the quota and a failing gateway:
      // a second policy on top would multiply its attempts, and a 500 is not repeated at all.
      retry: false,
    },
    cache,
  );

  const membershipsReader = useCommittedAnswer(memberships);
  const personalReader = useCommittedAnswer(personalSpace, sameScopeAnswer);
  const scopeReader = useCommittedAnswer(organizationId);

  const platformViewer = useMemo(
    () =>
      createPlatformViewer({
        isPersonalScope: (id) => (isPersonal.current ?? defaultStudioScope.isPersonalScope)(id),
        memberships: membershipsReader,
        personalSpace: personalReader,
        scope: scopeReader,
        viewer: person,
      }),
    [isPersonal, membershipsReader, person, personalReader, scopeReader],
  );

  return useMemo(
    () => ({ error, status, viewer: platformViewer }),
    [error, platformViewer, status],
  );
};
