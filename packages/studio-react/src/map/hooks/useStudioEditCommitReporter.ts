import { useCallback } from "react";

import type { ToolResult } from "@mountaya/studio";

import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { editCommitKept } from "../rules/editKeyboard.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * EditCommitReporter is what an authoring family hands the editing keyboard as its
 * `onCommitResult`: it is told the answer of every commit the keyboard dispatched.
 */
type EditCommitReporter = (result: ToolResult) => void;

/**
 * useStudioEditCommitReporter answers the reporter of a commit the editing keyboard dispatched,
 * so that Enter says what the sidebar's Save says.
 *
 * - **A commit that landed and left its edit open** (`editCommitKept`: the draft changed while
 *   the write was out) raises `editing.changedWhileSaving` on the shared alert, at `warning`:
 *   what was sent is saved, and one more save keeps the change.
 * - **A refused commit** raises the failure alert under `failed`, the sentence that names the
 *   save. A family that states none hands null, and its refused press stays silent.
 * - **A commit that closed its edit** raises nothing: the edit leaving the screen is the answer.
 *
 * The alert goes out through `studio.alert.show` on the bus, as every other one does.
 *
 * @param failed The sentence naming the save that failed, or null for a family with none.
 */
export const useStudioEditCommitReporter = (failed: string | null): EditCommitReporter => {
  const { bus, context } = useStudioMapEditSeams();
  const reportFailure = useStudioFailureAlert();
  const { editing } = useStudioScopedStrings(SECTIONS);

  return useCallback(
    (result: ToolResult): void => {
      if (editCommitKept(result)) {
        void bus.dispatch(context, "studio.alert.show", {
          level: "warning",
          message: editing.changedWhileSaving,
        });

        return;
      }

      if (failed !== null) {
        reportFailure(result, failed);
      }
    },
    [bus, context, editing, failed, reportFailure],
  );
};
