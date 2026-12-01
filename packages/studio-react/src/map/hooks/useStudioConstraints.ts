import type { RefObject } from "react";
import { useEffect, useRef } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import type { StudioCameraConstraints, StudioConstraintResolver } from "@mountaya/studio";

/**
 * AppliedConstraints is what this hook last told a map, with the map it told.
 *
 * `constraints` is null while the map holds no box of this hook's: before a first answer, and
 * after a null answer released one.
 */
interface AppliedConstraints {
  readonly client: MapClient;
  readonly constraints: StudioCameraConstraints | null;
}

/** sameConstraints reads whether two answers state one zoom range and one box. */
const sameConstraints = (left: StudioCameraConstraints, right: StudioCameraConstraints): boolean =>
  left.minZoom === right.minZoom &&
  left.maxZoom === right.maxZoom &&
  (left.maxBounds === null || right.maxBounds === null
    ? left.maxBounds === right.maxBounds
    : left.maxBounds.every((edge, index) => edge === right.maxBounds?.[index]));

/**
 * raiseRefusal hands an answer the map refused to the runtime as an uncaught error, on a
 * microtask.
 *
 * The answer is the host's, so its refusal is a defect of the program that wrote the resolver.
 * Thrown where the map is told, it would leave through React's commit and unmount the studio, or
 * through the map's own event. Dropped, it would hide the defect.
 */
const raiseRefusal = (refusal: unknown): void => {
  queueMicrotask(() => {
    throw refusal;
  });
};

/**
 * tellMap asks `resolver` for the camera's centre and hands `client` what changed since
 * `applied`, the record of what it was last told. It never throws for what the map answers.
 *
 * The record is written before the map is told. An answer the map refuses (a box with no area, a
 * zoom window the renderer cannot hold) is then raised once ({@link raiseRefusal}), by the mount
 * or the settle that brought it, and not again by every settle after it.
 */
const tellMap = (
  applied: RefObject<AppliedConstraints | null>,
  client: MapClient,
  resolver: StudioConstraintResolver | undefined,
): void => {
  const held = applied.current?.client === client ? applied.current.constraints : null;
  const answer = resolver?.(client.getViewport().center) ?? null;
  applied.current = { client, constraints: answer };

  try {
    if (answer === null) {
      if (held !== null && held.maxBounds !== null) {
        client.setConstraints({ maxBounds: null });
      }

      return;
    }

    if (held === null || !sameConstraints(held, answer)) {
      client.setConstraints(answer);
    }
  } catch (refusal) {
    raiseRefusal(refusal);
  }
};

/**
 * useStudioConstraints applies a host's camera constraints to the map: an effective zoom range
 * and a max-bounds box, for where the camera sits.
 *
 * It APPLIES rules rather than fetching them. Where they come from (which organization owns
 * the surface, which endpoint serves its safety settings, how a geofence is spelled on the
 * wire) is the host's, and none of it is in the published contract. Handing the hook a
 * resolver keeps that whole question on the host's side of the seam and leaves this the one
 * thing it can usefully be: the place the map is told.
 *
 * The resolver is a function of the camera's centre, so it is asked when the map mounts, when
 * the resolver is replaced, and again each time the camera settles after a move: a camera that
 * comes to rest in another region is told that region's box. A camera that is moving is asked
 * nothing and told nothing, since a box applied under a gesture would snap the view the reader
 * is dragging. The settle is the map's own, `MapClient.onViewportSettle`: the end of a move,
 * whatever began it, and no frame is counted here.
 *
 * An answer is handed to the map when it differs from the last one handed over, so a resolver
 * written inline costs a call per render and no write. A null answer after an applied one
 * releases the box, which is what `null` means on `StudioConstraintResolver`: unconstrained.
 * The zoom range of the last answer stays, since a null answer states none to put in its place.
 *
 * An answer the map refuses (a box with no area, a zoom window the renderer cannot hold) leaves
 * the studio mounted and the map as it was: the refusal reaches the program as an uncaught error
 * on a microtask, once, and the next settle is asked as any other.
 *
 * With no resolver answer it applies nothing and the map stays unconstrained, which is the
 * right reading of "the settings have not arrived yet". With no RESOLVER at all it does the
 * same and says the same thing about a host that has no safety rules to state: an absence
 * a consumer should not have to spell as a function returning null.
 *
 * @param client The map to tell, or null while none is mounted.
 * @param resolveConstraints The host's rules for a camera centre, or none.
 */
export const useStudioConstraints = (
  client: MapClient | null,
  resolveConstraints?: StudioConstraintResolver,
): void => {
  // The resolver as of the last render, for the settle below to ask without subscribing again.
  const resolverRef = useLatestRef(resolveConstraints);

  const appliedRef = useRef<AppliedConstraints | null>(null);

  // On mount, on another map, and on another resolver.
  useEffect(() => {
    if (client) {
      tellMap(appliedRef, client, resolveConstraints);
    }
  }, [client, resolveConstraints]);

  // On each settle, which the map reports once as a move ends.
  useEffect(() => {
    if (!client) {
      return;
    }

    return client.onViewportSettle(() => {
      tellMap(appliedRef, client, resolverRef.current);
    });
  }, [client, resolverRef]);
};
