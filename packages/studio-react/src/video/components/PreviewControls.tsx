import { ActionIcon, Group, Slider, Text } from "@mantine/core";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { type CameraPlan, planDurationMs } from "@mountaya/elements/camera";
import { selectVideoExportStatus, type VideoExportStatus } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["video"] as const;

/** SCRUB_STEPS is the scrubber's resolution: the 0..1 progress mapped onto this many integer ticks. */
const SCRUB_STEPS = 1000;

/**
 * scrubStyle lets the scrubber grow to fill the row beside the fixed play/stop
 * buttons, readout, and loop toggle; Mantine has no flex-grow prop. Hoisted so the
 * object is shared rather than rebuilt on every rAF frame during preview playback.
 */
const scrubStyle = { flex: 1 } satisfies CSSProperties;

/**
 * readoutStyle keeps the mm:ss / mm:ss readout on tabular numerals so the width
 * does not jitter as digits change, and stops it wrapping beside the slider;
 * Mantine has no font-variant-numeric or white-space prop. Hoisted so the object
 * is shared rather than rebuilt on every rAF frame during preview playback.
 */
const readoutStyle = {
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
} satisfies CSSProperties;

/**
 * progressOf reads how far along the flight the preview's camera is, off the wizard status: the
 * fraction a flight in the air states (`previewing`) and the one a seek parked on (`parked`), or
 * 0 for a status that states neither (idle, recording). The scrubber's thumb and the readout
 * track it, so a flight advances them and a scrub leaves them on the frame the camera rests on.
 */
const progressOf = (status: VideoExportStatus | null): number =>
  status?.kind === "previewing" || status?.kind === "parked" ? status.fraction : 0;

/**
 * PreviewControlsProps carry the plan so the controls can map the scrubber
 * fraction onto the flight's wall-clock readout (and, on a director plan, its
 * shots onto the scrubber's tick marks), plus an optional `disabled` flag the
 * wizard sets while the AI director drives the camera so a user cannot scrub or
 * play the preview mid-flight. Only the duration + shots are read; the live
 * progress comes from the wizard status selector.
 */
interface PreviewControlsProps {
  disabled?: boolean | undefined;
  plan: CameraPlan;
}

/**
 * PreviewControls is the transport beneath the preview surface: a play/pause
 * toggle, a stop/reset-to-0 button, a scrub slider, an `mm:ss / mm:ss` readout,
 * and an optional loop toggle. Every camera action dispatches a
 * studio.video.preview.* tool through the bus: play resumes the rAF flight,
 * pause stops it in place, stop resets to frame 0, and a scrub commits the chosen
 * fraction so the wizard map jumps to that pose. A scrub leaves the status `parked`: the
 * button offers Play, the thumb stays on the parked frame, and Play flies on from it. While a
 * drag is in flight the thumb follows the cursor from local drag state (a human-speed gesture,
 * so it is not a per-frame concern) and only the released value (onChangeEnd) dispatches a
 * seek; once the drag ends the thumb tracks the live preview fraction from the
 * status selector again. Loop is local component state (not a
 * plan/store field): when it is on and the flight reaches the end (the status
 * leaves `previewing` from the whole of the flight), the control re-dispatches
 * preview.start so the flight replays from the beginning. A pause and a stop leave
 * `previewing` from wherever the camera was, and replay nothing. A seek parked on the last frame
 * states `parked`, which no flight states, and replays nothing either.
 */
export const PreviewControls = ({ disabled, plan }: PreviewControlsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { formatClock } = useStudioFormatters();
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();

  const status = useUiStore(selectVideoExportStatus);
  const playing = status?.kind === "previewing";
  const fraction = progressOf(status);

  // Loop is a transport-local affordance, not a plan field: it changes how the
  // surface replays, not the recorded output, so it stays component state rather
  // than crossing the bus into the shared plan.
  const [loop, setLoop] = useState(false);

  // The mid-drag scrub value is held locally so the thumb follows the cursor while
  // the user drags (notably while paused, when there is no live fraction pushing
  // the thumb). It is null when no drag is in flight, so the thumb falls back to
  // the live preview fraction; only the released value dispatches a seek.
  const [dragValue, setDragValue] = useState<number | null>(null);

  const onPlayPause = useCallback(() => {
    void dispatch(playing ? "studio.video.preview.pause" : "studio.video.preview.play", {});
  }, [dispatch, playing]);

  const onStop = useCallback(() => {
    void dispatch("studio.video.preview.stop", {});
  }, [dispatch]);

  const onScrub = useCallback((value: number) => {
    setDragValue(value);
  }, []);

  const onScrubCommit = useCallback(
    (value: number) => {
      void dispatch("studio.video.preview.seek", { fraction: value / SCRUB_STEPS });
      setDragValue(null);
    },
    [dispatch],
  );

  const onToggleLoop = useCallback(() => {
    setLoop((current) => !current);
  }, []);

  // On a director plan the authored keyframes surface as unlabelled tick marks on
  // the scrubber, so the shot rhythm reads at a glance and a click near a mark
  // seeks to that framing. Preset plans keep a clean track: their generated
  // keyframes are an implementation detail.
  const shotMarks = useMemo(
    () =>
      plan.mode === "director"
        ? plan.shots.map((shot) => ({ value: Math.round(shot.at * SCRUB_STEPS) }))
        : undefined,
    [plan],
  );

  // The readout maps the scrubber onto the flight's full wall-clock (the target
  // duration plus every hold), which is what the rehearsal paces and the exported
  // file lasts. Memoized because the fraction re-renders the transport per frame.
  const totalMs = useMemo(() => planDurationMs(plan), [plan]);

  // Re-start the flight from the beginning when looping is on and the preview just
  // finished. The disabled guard keeps the loop from fighting the AI director while it
  // drives the camera.
  //
  // A flight that ran to its end states its last frame, the whole of the flight, and then
  // lands on idle. A pause and a stop land on idle too, from wherever the camera was, and so
  // does a pause or a stop over a camera a seek parked, the last frame included: the reader who
  // asked for one of those asked for no replay. A park states `parked` and never `previewing`,
  // so the end of a flight is `previewing` at the whole followed by idle and nothing else. It
  // is read off the store's own changes, one by one: the two writes arrive back to back, and a
  // render between them is not promised.
  useEffect(() => {
    if (!loop || disabled) {
      return;
    }

    return uiStore.subscribe((state, previous) => {
      const before = previous.videoExport?.status;
      const after = state.videoExport?.status;
      const flown = before?.kind === "previewing" && before.fraction >= 1;
      if (flown && after?.kind === "idle") {
        void dispatch("studio.video.preview.start", {});
      }
    });
  }, [dispatch, disabled, loop, uiStore]);

  return (
    <Group gap="sm">
      <ActionIcon
        aria-keyshortcuts="Space"
        aria-label={playing ? words.video.preview.pause : words.video.preview.play}
        disabled={disabled}
        onClick={onPlayPause}
      >
        {playing ? (
          <Glyph name="media-pause" size={iconSizes.sm} />
        ) : (
          <Glyph name="media-play" size={iconSizes.sm} />
        )}
      </ActionIcon>
      <ActionIcon aria-label={words.video.preview.stop} disabled={disabled} onClick={onStop}>
        <Glyph name="media-stop" size={iconSizes.sm} />
      </ActionIcon>
      <Slider
        aria-label={words.video.preview.scrub}
        disabled={disabled}
        label={null}
        marks={shotMarks}
        max={SCRUB_STEPS}
        min={0}
        onChange={onScrub}
        onChangeEnd={onScrubCommit}
        style={scrubStyle}
        value={dragValue ?? Math.round(fraction * SCRUB_STEPS)}
      />
      {/* The readout crowds the transport in the narrowest studios; the scrubber
          position still carries the progress there. */}
      <Text c="dimmed" className={"mtya-studio-visible-from-xs"} size="xs" style={readoutStyle}>
        {`${formatClock(fraction * totalMs)} / ${formatClock(totalMs)}`}
      </Text>
      <ActionIcon
        aria-label={words.video.preview.loop}
        aria-pressed={loop}
        disabled={disabled}
        onClick={onToggleLoop}
        variant={loop ? "filled" : "default"}
      >
        <Glyph name="media-loop" size={iconSizes.sm} />
      </ActionIcon>
    </Group>
  );
};
