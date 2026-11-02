import { useCallback } from "react";

import type { ToolResult } from "@mountaya/studio";
import { failureAlertFor } from "@mountaya/studio/strings";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioDispatch } from "./useStudioDispatch.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["failure"] as const;

/**
 * StudioFailureReporter raises the studio's shared alert for a refused dispatch, naming the
 * action that failed and appending the reason. A successful result is a no-op, so a call site
 * can hand it every result rather than branching first.
 */
export type StudioFailureReporter = (result: ToolResult, action: string) => void;

/**
 * useStudioFailureAlert is how a studio surface reports a dispatch that came back refused.
 *
 * Menus close on click, gutters have no error slot, and the sidenav footer commits and moves
 * on; none of them can hold a message, so the map alert is where an async refusal has to land,
 * and this is the single place that decides what it says. {@link failureAlertFor} holds that
 * decision; this binds it to the studio's own dispatch.
 *
 * It takes no argument: the bus and the context are read through the provider, so a row three
 * levels down, or a map hook, reports a failure without anything being threaded to it.
 *
 * The alert goes out through `studio.alert.show` like every other mutation, so the reporter
 * never writes the ui store itself.
 *
 * It reads its dispatcher through this package's own module graph rather than through the
 * barrel, which matters to a test harness: a stand-in hung on `@mountaya/studio-react/headless`
 * replaces `useStudioDispatch` for the SURFACE and not for this hook, so a suite that stubs the
 * barrel and asserts on the alert should drive a real bus through `StudioProvider` instead.
 *
 * @returns The {@link StudioFailureReporter}, one function for the caller's life.
 *
 * @example
 * ```tsx
 * declare const itineraryId: string;
 * declare const segmentId: string;
 *
 * const { dispatch } = useStudioDispatch();
 * const reportFailure = useStudioFailureAlert();
 *
 * const remove = async () => {
 *   const result = await dispatch("studio.itinerary.segment.remove", { itineraryId, segmentId });
 *   reportFailure(result, "Couldn't delete this segment");
 * };
 * ```
 */
export const useStudioFailureAlert = (): StudioFailureReporter => {
  const { dispatch } = useStudioDispatch();
  const { failure } = useStudioScopedStrings(SECTIONS);

  return useCallback(
    (result: ToolResult, action: string): void => {
      const alert = failureAlertFor(result, action, failure);
      if (alert !== null) {
        void dispatch("studio.alert.show", alert);
      }
    },
    [dispatch, failure],
  );
};
