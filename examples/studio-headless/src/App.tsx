import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";

import {
  MountayaProvider,
  useItinerary,
  useMountaya,
  useSessionToken,
} from "@mountaya/client-react";
import { Mountaya } from "@mountaya/client/browser";
import {
  createStaticViewer,
  createUiStore,
  persistedItineraryView,
  restStudioPersistence,
  type StudioToolContext,
} from "@mountaya/studio";
import { MountayaStudioProvider, useStudioCache } from "@mountaya/studio-react/headless";
import { createStudioToolBus } from "@mountaya/studio/handlers";
import { browserSaveFile } from "@mountaya/studio/seams";

import { SegmentList } from "./SegmentList.js";

const PUBLISHABLE_KEY = "pk_…";
const USER_ID = "user_…";
const ITINERARY_ID = "itin_…";

const queryClient = new QueryClient();

/**
 * Mints the session token the draft is read and written under.
 *
 * Minting takes the secret key, so your server does it: this endpoint calls `POST /v1/sessions`
 * with `{ publishable_key, surface: "studio-embedded", user_id }` and returns the
 * `{ token, expires_at, user_id }` it receives. `surface` is the studio's own, the only one a
 * `studio-embedded` write accepts. `user_id` is the member your own sign-in vouches for, read from
 * your server's session and never from the request, and it is USER_ID: every write acts as the
 * user the token names. An answer that is not a success rejects, so the hook reports it and asks
 * again.
 */
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

/**
 * The wiring `MountayaStudioHost` does for you, done by hand.
 *
 * This is the cost of the headless entry and the reason the assembled host exists: a store, a
 * bus with the studio's own handlers registered on it, and the context the bus dispatches with.
 * The context is typed as what it is, so a member a handler reads and this literal leaves out
 * is a compile error here and not a throw inside a dispatch.
 *
 * `capabilities` is the one thing a real application derives and does not state: a viewer's
 * grants come from their membership, and a surface that hard-codes `editor` renders controls the
 * server refuses. `saveFile` is the page's own download, because this application runs in one;
 * a host with no document names `inertStudioSaveFile` or a save of its own.
 */
const Wired = ({ children }: { readonly children: ReactNode }) => {
  const mountaya = useMountaya();
  // The studio's cache seam, over the query cache this application reads through and under the
  // provider's credential. A handler names the resource it wrote and never a key: a rename that
  // invalidates `{ kind: "itinerary", id }` marks the entry `useItinerary` reads stale, and a
  // delete evicts the entry of what it deleted.
  const cache = useStudioCache(queryClient);
  const { bus, context, store } = useMemo(() => {
    const uiStore = createUiStore();
    // No `playbook`. It is the model-facing tool description the co-pilot reads, it is
    // optional, and this application has no co-pilot: passing it would pull
    // `@mountaya/studio/agent` into a bundle that renders a list of segments.
    const created = createStudioToolBus();

    const ctx: StudioToolContext = {
      // Where a handler writes, and what it makes stale afterwards: the API itself, through the
      // client the list reads with, and the cache the list reads from.
      api: {
        cache,
        client: mountaya,
        persistence: restStudioPersistence(mountaya),
      },
      // The bus's dispatch surface and nothing else of it, as the host hands it: a handler or a
      // plugin chains into another verb through it and can take none off.
      bus: created.dispatcher,
      capabilities: new Set(["authenticated", "editor"]),
      // The bus asks before a verb that destroys something runs, and refuses it where there is
      // nobody to ask. The one such verb this page dispatches is the delete, and the question
      // is this application's to word.
      confirm: async () => window.confirm("Delete this segment?"),
      map: null,
      saveFile: browserSaveFile,
      ui: uiStore,
      // The reader of this studio, as far as a handler asks: who they are, and nothing they are
      // entitled to beyond it. A host with accounts answers the other questions from its own.
      viewer: createStaticViewer({ getUserId: () => USER_ID }),
    };

    return { bus: created, context: ctx, store: uiStore };
  }, [cache, mountaya]);

  return (
    <MountayaStudioProvider client={mountaya} data={{ bus, context, store }}>
      {children}
    </MountayaStudioProvider>
  );
};

/** The itinerary, folded into the view shape the list reads. */
const Segments = () => {
  const { data } = useItinerary(ITINERARY_ID);

  if (data === undefined) {
    return <p>Loading…</p>;
  }

  return (
    <SegmentList
      itineraryId={ITINERARY_ID}
      segments={persistedItineraryView(data).source.segments}
    />
  );
};

/**
 * The application: one client for its life, built over `session`.
 *
 * The session names the member its writes act as, since a publishable key belongs to an
 * organization and the client refuses a write under a token minted without `user_id`. A request
 * made before the first token waits for it, so the list's first read is the draft's, and a refresh
 * rebuilds nothing.
 */
export const App = () => {
  const { session } = useSessionToken({ mint: mintSession });
  const [mountaya] = useState(
    () =>
      new Mountaya({
        credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <MountayaProvider client={mountaya}>
        <Wired>
          <Segments />
        </Wired>
      </MountayaProvider>
    </QueryClientProvider>
  );
};
