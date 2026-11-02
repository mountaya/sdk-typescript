import { Alert, Button, Group, Progress, Stack, Text } from "@mantine/core";
import { useCallback } from "react";

import { convertProportion } from "@mountaya/elements/units";
import { selectVideoExportStatus } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["video"] as const;

/**
 * RecordOutcome is what the last record run came to, as the Review step shows it: nothing yet
 * (or a run the reader or the director cancelled), a finished recording, or a refusal with the
 * sentence that says why.
 */
export type RecordOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "idle" };

/**
 * RecordProgressBar is the live capture/encode progress bar, self-subscribing to the
 * wizard's recording status through a narrow selector so it re-renders only while a
 * recording runs: a preview flight's per-frame fraction (a `previewing` status changing
 * identity each frame) never touches it. It renders a compact live-status row (the phase
 * label beside a determinate bar that fills the remaining width) while a record is in
 * flight, and nothing otherwise. It is mounted in the wizard footer, left of the Record
 * button, so the progress sits with the action that starts it; the terminal outcome (the
 * download button on a finished run, the inline error on a failure) stays in the Review
 * body through RecordProgress. It holds no state; the progress is the store's
 * serializable recording status.
 */
export const RecordProgressBar = () => {
  const words = useStudioScopedStrings(SECTIONS);

  // Select the status only while a record runs, so a preview flight's per-frame fraction
  // ticks do not re-render this while it sits mounted in the footer. The selector returns
  // a stable null until a recording is in flight, and the live recording status while it
  // is.
  const recording = useUiStore((state) => {
    const status = selectVideoExportStatus(state);

    return status?.kind === "recording" ? status : null;
  });

  if (!recording) {
    return null;
  }

  return (
    <Group align="center" flex={1} gap="sm" role="status" wrap="nowrap">
      <Text c="dimmed" size="xs">
        {words.video.record.phase[recording.phase]}
      </Text>
      <Progress flex={1} value={convertProportion(recording.fraction, "ratio", "percent")} />
    </Group>
  );
};

/**
 * RecordProgressProps carry the record run's terminal outcome the Review step holds
 * (idle while not yet run, in flight or cancelled, done on a finished recording, error with its
 * sentence on a refusal). It switches between the download affordance and the inline error; the
 * live capture/encode progress is shown by RecordProgressBar in the footer, not here.
 */
interface RecordProgressProps {
  outcome: RecordOutcome;
}

/**
 * RecordProgress shows the recording's terminal result in the Review body. On a finished
 * run it lands a success alert carrying the download button, which dispatches
 * studio.video.download through the bus (the same path an agent download takes, saving
 * the already-encoded blob without re-encoding), and the footer's Record stays right there
 * for another take, so no "record again" affordance is repeated here. On a refusal it
 * shows the sentence that says why, the reason the record verb answered. The live capture/encode
 * progress lives in the footer (RecordProgressBar, left of Record), not here. It holds no
 * run state itself: the outcome is owned by the shell that dispatches the record (and
 * resets it the moment a plan or overlay change invalidates the encoded blob).
 */
export const RecordProgress = ({ outcome }: RecordProgressProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const onDownload = useCallback(() => {
    void dispatch("studio.video.download", {});
  }, [dispatch]);

  if (outcome.kind === "error") {
    return <ErrorAlert title={words.video.record.errorTitle}>{outcome.message}</ErrorAlert>;
  }

  if (outcome.kind === "done") {
    return (
      <Alert
        color="teal"
        icon={<Glyph name="success" size={iconSizes.md} />}
        title={words.video.record.doneTitle}
      >
        <Stack align="flex-start" gap="xs">
          <Text size="sm">{words.video.record.done}</Text>
          <Button leftSection={<Glyph name="download" size={iconSizes.sm} />} onClick={onDownload}>
            {words.video.record.download}
          </Button>
        </Stack>
      </Alert>
    );
  }

  return null;
};
