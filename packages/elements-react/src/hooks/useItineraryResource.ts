import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  type ItineraryResource,
  ItineraryResourceEngine,
  type ItinerarySource,
} from "@mountaya/elements/data";

import { useMountayaClient } from "../headless/providers/MountayaElementsProvider.js";

// Declared by `@mountaya/elements/data` beside the engine that answers it, and published from
// `./elements` through this module, beside the hook that returns it.
export type { ItineraryResource } from "@mountaya/elements/data";

/** The resource with no id: nothing asked, nothing resolving, nothing failed. */
const idleResource: ItineraryResource = {
  characteristics: null,
  error: null,
  geojson: null,
  resolving: false,
  segments: null,
  waypoints: null,
};

/**
 * The resource for a question (an id, a surface or a client) the engine has not been asked yet:
 * resolving, with every projection null.
 */
const resolvingResource: ItineraryResource = { ...idleResource, resolving: true };

/**
 * Question is what the engine was last asked: the id, the surface and the client it reads the
 * itinerary through.
 */
interface Question {
  readonly itineraryId: string | undefined;
  readonly source: ItinerarySource | null;
  readonly surface: "published" | undefined;
}

/** UseItineraryResourceOptions is what {@link useItineraryResource} resolves, and through what. */
export interface UseItineraryResourceOptions {
  /** The itinerary to resolve. Omitted, the hook is idle and asks nothing. */
  readonly itineraryId?: string | undefined;
  /** Reads the published snapshot rather than the draft. */
  readonly surface?: "published" | undefined;
  /** Overrides the provider's client, for a tree that holds more than one. */
  readonly client?: ItinerarySource | null | undefined;
  /** Called with every error the resource reports, once per failed question. */
  readonly onError?: ((error: Error) => void) | undefined;
}

/**
 * useItineraryResource resolves an itinerary by id, through the client on the provider.
 *
 * The machine is `ItineraryResourceEngine` from `@mountaya/elements/data`: one request per
 * client, id and surface however many elements ask, shared through one cache, a failure never
 * cached, and an answer for an id the element moved on from never landing. This binding does only
 * what React must: hold the engine for the component's life, hand it the options, and re-render
 * when its snapshot changes.
 *
 * Deliberately not TanStack Query. This package's own entry states the reason for the whole
 * package: data binding is `@mountaya/client-react`'s, and a second provider that also knew how
 * to fetch would be the third data layer in one tree. A caller who wants a query client already
 * has one, and passes `segments` instead.
 *
 * **`Resource`, not `useItinerary`.** The shorter name is what an application's own query hook
 * over its itineraries is called, and a published hook that shadows it hands two things one word
 * in a file that can import both. The suffix also says what this returns: not the itinerary, but
 * the projections plus the states around them.
 *
 * The states are all the caller's to handle, and none of them throws. No id is idle, from the
 * render that drops it on; an id with no client is an error reported through the snapshot and
 * `onError`, because a developer who forgot the provider's `client` needs to see that rather than a
 * blank page. `configure` runs after every render with no dependency list, because the engine is
 * what knows which change is a new question, so an inline `onError` asks nothing again. Being an
 * effect, it reaches the engine a commit after the render that carries a new id, surface or
 * client, so the binding answers that render itself: it reads as resolving, and so does every
 * render after it until the new itinerary lands, never as the previous one. Nothing is disposed on
 * unmount: unsubscribing parks the engine, which is the teardown that survives StrictMode. The
 * snapshot is read on the server too, as the server snapshot, where nothing subscribes, so an
 * element with an id renders its loading state there and asks nothing.
 */
export const useItineraryResource = ({
  itineraryId,
  surface,
  client,
  onError,
}: UseItineraryResourceOptions): ItineraryResource => {
  const fromContext = useMountayaClient();
  const source = client === undefined ? fromContext : client;

  const [engine] = useState(
    () => new ItineraryResourceEngine({ itineraryId, onError, source, surface }),
  );
  // The question the engine was last asked, written by the effect that asks it.
  const configured = useRef<Question>({ itineraryId, source, surface });

  // Both arguments are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is handed, so a fresh closure per render would park and resume on every one, and
  // the subscription is the engine's lifecycle.
  const getSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const resource = useSyncExternalStore(
    useCallback((listener: () => void) => engine.subscribe(listener), [engine]),
    getSnapshot,
    getSnapshot,
  );

  useEffect(() => {
    engine.configure({ itineraryId, onError, source, surface });
    configured.current = { itineraryId, source, surface };
  });

  // No id needs no engine to answer it, and one object answers it on every render. A question the
  // engine has not heard yet reads as resolving: until the effect above asks it, the engine's
  // snapshot still holds the answer to the question before it.
  if (itineraryId === undefined) {
    return idleResource;
  }

  const asked = configured.current;
  const heard =
    asked.itineraryId === itineraryId && asked.surface === surface && asked.source === source;

  return heard ? resource : resolvingResource;
};
