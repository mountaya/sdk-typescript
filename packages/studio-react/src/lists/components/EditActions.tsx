import { Box, Button, Tooltip } from "@mantine/core";
import { type ReactNode, useCallback, useRef, useState } from "react";

import type { ToolFailure, ToolResult } from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { type UseEditActionsOptions, useEditActions } from "../../headless/hooks/useEditActions.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

/**
 * EditActionsProps are {@link UseEditActionsOptions} plus what the surface says about the save.
 *
 * `agentLockHint` is the sentence explaining a run holding the workspace, and non-null is what
 * makes the Save inert while one is. `handedBack` is the carve-out: a run that OPENED an edit
 * and left it armed for the user to adjust has handed that entity over, and locking Save on it
 * is the one place the run lock would strand someone with a draft they can neither commit nor
 * discard. It is deliberately narrow (it names the entity a hand-off opened, not every entity
 * the run has touched), and the surface is what knows which.
 *
 * `onRefused` receives a commit the server turned down. A refused save leaves the session open
 * with the footer looking exactly as it did before the press, so reporting is what tells the
 * difference between "saved" and "refused"; where that report belongs on screen is the
 * surface's decision. A save that threw before it reached the bus, in `beforeSave` or in the
 * draft source, is handed on the same way, as an `internal` refusal that carries what was
 * thrown. Each press reports once at most: an `onRefused` that throws is not called again, and
 * what it threw reaches the runtime as an uncaught error.
 */
export interface EditActionsProps extends UseEditActionsOptions {
  readonly agentLockHint?: string | null | undefined;
  readonly handedBack?: boolean | undefined;
  readonly onRefused?: ((result: ToolResult) => void) | undefined;
}

/**
 * thrownSaveFailure is the refusal a save is reported as when it threw before it reached the
 * bus: the host's own `beforeSave`, or the draft source the handles are read off.
 *
 * @param reason What was thrown.
 */
const thrownSaveFailure = (reason: unknown): ToolFailure => ({
  code: "internal",
  error: `save edit: ${reason instanceof Error ? reason.message : String(reason)}`,
  ok: false,
});

/**
 * EditActions is the Save for whichever authoring session is open: a segment geometry edit or
 * a waypoint placement.
 *
 * One full-width button, because the mid-edit discard belongs to Escape and to whatever back
 * affordance the surface already has: a Cancel beside Save would be a third way to do what two
 * already do, and the one that is a button is the one a user presses by accident.
 *
 * **One commit per press, and none while one is out.** The button shows its commit in flight
 * and takes no press until that commit settles, so a double press never commits twice: a
 * from-scratch segment is created by its commit, and a second one would create it again.
 *
 * **It renders nothing when no session is open.** A surface that draws a frame around this
 * (a sticky bar, a divider) should read `useEditActions().family` and skip the frame too, or
 * it draws chrome with nothing in it.
 */
export const EditActions = ({
  agentLockHint = null,
  beforeSave,
  draftSource = null,
  handedBack = false,
  itineraryId = null,
  onRefused,
}: EditActionsProps): ReactNode => {
  const words = useStudioScopedStrings(SECTIONS);
  const agentDriving = useAgentDriving();
  const { canSave, family, save } = useEditActions({ beforeSave, draftSource, itineraryId });

  // The commit in flight, twice over: the ref refuses a second press at once, before any
  // render stands between two presses, and the state is what the button draws.
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);

  const press = useCallback(async () => {
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;
    setSaving(true);
    let result: ToolResult | null;
    try {
      result = await save();
    } catch (reason) {
      // The dispatch itself never rejects, so this is the host's `beforeSave` or its draft
      // source throwing. The button does not await the press: held here, the rejection is
      // reported as the refusal it is, where it would otherwise fail in silence.
      result = thrownSaveFailure(reason);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }

    if (result === null || result.ok) {
      return;
    }

    // Told once, and outside the try above: a reporter that throws is no save that threw. The
    // button awaits no press, so the reporter's fault is held here and handed to the runtime as
    // an uncaught error on a microtask, the way a handler called from a click surfaces. The
    // press ends with its latch released.
    try {
      onRefused?.(result);
    } catch (fault) {
      queueMicrotask(() => {
        throw fault;
      });
    }
  }, [onRefused, save]);

  if (family === null) {
    return null;
  }

  const runLocked = agentDriving && !handedBack;
  const label = family === "segment" ? words.segments.saveSegment : words.segments.saveWaypoint;

  const button = (
    <Button
      disabled={runLocked || !canSave}
      fullWidth
      loading={saving}
      onClick={() => void press()}
      size="sm"
    >
      {label}
      {/* The tooltip opens on hover alone, so the run's sentence also rides the name. */}
      {runLocked && agentLockHint !== null ? (
        <DisabledReason>{agentLockHint}</DisabledReason>
      ) : null}
    </Button>
  );

  if (!runLocked || agentLockHint === null) {
    return button;
  }

  // The Box shim restores the hover surface a disabled Button swallows.
  return (
    <Tooltip label={agentLockHint}>
      <Box>{button}</Box>
    </Tooltip>
  );
};
