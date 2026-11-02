import { Button, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";

import {
  durationForSpeed,
  kilometersPerHourToDisplay,
  resolveSpeedKmh,
  speedUnitFor,
  splitDuration,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { isPaceUnit, SECONDS_PER_MINUTE } from "@mountaya/elements/units";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SpeedInput } from "../../primitives/components/SpeedInput.js";
import { useSpeedControlLabel } from "../../primitives/hooks/useSpeedControlLabel.js";
import { SegmentRowPopover } from "./SegmentRowPopover.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

/**
 * SegmentSpeedControlProps drive the speed popover: whether it is `opened`, the
 * `onClose` the consumer wires to its own popover state, the current `speed` in
 * km/h (null = follow the activity default), the `activityDefaultSpeed` in km/h the
 * input seeds from when the segment carries no own speed (null until the catalog
 * resolves), the segment `distanceMeters` the duration hint falls back to when no
 * base duration is known (null when the geometry carries no distance yet), the
 * optional `durationSeconds` (the segment's stored duration at its current speed),
 * which a persisted segment passes so the hint scales that exact figure
 * (`duration ∝ 1/speed`) to match the live profile, while a draft passes null
 * and keeps the distance/speed fallback, the `onChange` reporting the committed
 * km/h speed (null clears the override back to the activity default), and the
 * `children` (the row's menu trigger) rendered as a SIBLING of the popover anchor
 * inside the shared row-end wrapper. The control is fully controlled: the consumer
 * owns the open state so a menu item can open it.
 */
interface SegmentSpeedControlProps {
  activityDefaultSpeed: number | null;
  /**
   * How the pace is stated. Omitted, the reader's own units, read through `useStudioUnits()`.
   *
   * The same shape `<ItineraryProfile>` takes, on purpose: a profile in miles beside a speed
   * in km/h is not two choices, it is one surface contradicting itself. A host that holds the
   * reader's preferences passes them to both.
   */
  units?: UnitFormatOptions | undefined;
  children: React.ReactNode;
  distanceMeters: number | null;
  durationSeconds?: number | null | undefined;
  onChange: (speedKmh: number | null) => void;
  onClose: () => void;
  opened: boolean;
  speed: number | null;
}

/**
 * formatDurationHint renders an estimated travel duration (seconds) as a compact
 * "Hh Mmin" / "Mmin" string, using the localized hour/minute labels. The seconds
 * are resolved by the caller through durationForSpeed so a persisted segment scales
 * its stored duration (`duration ∝ 1/speed`) while a draft falls back to the
 * straight distance/speed estimate.
 *
 * The hours and minutes are splitDuration's, the split the profile states a duration
 * with: the total is rounded to whole minutes before it is split, so 7,170 s reads
 * "2 h" rather than "1 h 60 min", and a whole-hour duration drops its zero minutes as
 * formatDuration does. It returns null when there is no figure to state: null or
 * non-positive seconds (the activity default with no base, or a geometry with no
 * distance yet), and a duration that rounds to no minutes at all, which splitDuration
 * reports as zero hours and zero minutes. The caller drops the hint row.
 */
const formatDurationHint = (
  totalSeconds: number | null,
  hoursLabel: (count: number) => string,
  minutesLabel: (count: number) => string,
): string | null => {
  const split = splitDuration(totalSeconds);
  if (split === null || (split.hours === 0 && split.minutes === 0)) {
    return null;
  }

  const { hours, minutes } = split;
  if (hours > 0) {
    return minutes === 0 ? hoursLabel(hours) : `${hoursLabel(hours)} ${minutesLabel(minutes)}`;
  }

  return minutesLabel(minutes);
};

/**
 * SegmentSpeedControl is the speed editor the persisted segment row and the import
 * draft row both open from their `…` menu. It anchors a Popover under the row's menu
 * trigger holding the shared {@link SpeedInput} (the same control the segment group,
 * the reachability zone and the suggest form ask for a pace with), a "use activity
 * default" action that clears the speed to null, and a derived duration hint computed
 * from the segment distance and the entered speed.
 *
 * The field is the shared one rather than a NumberInput of its own, which is what
 * gives this popover the activity's actual pace as its placeholder and a stepper that
 * starts from that pace instead of from the floor. Speeds crossing in and out are
 * km/h, the wire unit; the display conversion is the shared control's business.
 *
 * The edited speed is held as a LOCAL draft so live in-edit feedback (the duration
 * hint) stays responsive without persisting per keystroke. It reports through
 * `onChange` AT MOST ONCE per open session (on the "Set speed" button or an
 * outside click), and only when the pending override differs from the value the
 * popover opened with, so a look-and-close (or an edit returned to the same shown
 * value) writes nothing. "Use activity default" is a terminal choice that commits
 * null (clear the override); an emptied field means the same thing, and the button
 * is the discoverable way to say it. The draft reseeds from the segment's own speed
 * each time the popover opens.
 *
 * Escape CANCELS: it closes without calling `onChange` and drops the draft. That is
 * the only way out that does not write, and it has to exist: Escape is the gesture
 * a user reaches for to abandon an edit, so treating it as a commit would make the
 * discard key the one that persists. An outside click still commits, which is the
 * inline-editor convention and the reason the two endings are separate.
 *
 * Both endings are owned by the shared SegmentRowPopover shell rather than by the
 * Menu the item lives in: a window-level Escape listener and a capture-phase
 * outside-pointer listener call back exactly once per open session. Its own
 * committedRef latch stays in place too, because the "Set speed" button commits
 * through the same path.
 */
export const SegmentSpeedControl = ({
  activityDefaultSpeed,
  children,
  distanceMeters,
  durationSeconds = null,
  onChange,
  onClose,
  opened,
  speed,
  units,
}: SegmentSpeedControlProps) => {
  const strings = useStudioScopedStrings(SECTIONS).segments;

  // An omitted `units` follows the READER, not a frozen metric default. Falling back to
  // `defaultUnits`, with no caller in this package passing the prop, would make the one
  // control a user sets a travel rate through the one control that ignores the units they
  // chose: km/h to an imperial reader, and a speed to a pace reader.
  //
  // `useStudioUnits` answers `defaultUnits` outside a provider rather than throwing, so a
  // consumer rendering this control standalone gets metric English rather than a crash.
  const studioUnits = useStudioUnits();
  const resolvedUnits = units ?? studioUnits;
  const speedUnit = speedUnitFor(resolvedUnits.length, resolvedUnits.pace);
  // The popover's own title, resolved through the same rule as the field inside it: a frame
  // reading "Speed" around a field reading "Pace" would contradict the field it holds.
  const label = useSpeedControlLabel(resolvedUnits.length, resolvedUnits.pace);

  // The pending override in km/h: the wire unit, which is also what the shared field
  // takes and reports, so nothing is converted here. null is the explicit "follow the
  // activity default", reached by emptying the field or by the button below, and it is
  // exactly what the field shows its activity-pace placeholder for. The draft is
  // reseeded each time the popover opens (the false→true edge below), so reopening
  // after a persisted change shows the saved value rather than a stale local edit.
  const [draft, setDraft] = useState<number | null>(speed);

  // openSpeedRef captures the value the popover opened with (the baseline the
  // commit's change check compares against), and committedRef makes the commit fire at
  // most once per open session no matter how many dismissal signals arrive.
  const openSpeedRef = useRef<number | null>(speed);
  const committedRef = useRef(false);

  // Reseed on the closed→open edge: derive-during-render rather than an effect, so
  // the input shows the current saved speed the moment the popover opens and the
  // commit baseline + latch reset for the fresh session.
  const [wasOpen, setWasOpen] = useState(opened);
  if (opened !== wasOpen) {
    setWasOpen(opened);
    if (opened) {
      setDraft(speed);
      openSpeedRef.current = speed;
      committedRef.current = false;
    }
  }

  // An empty field projects the hint from the activity default, which is the pace it
  // is standing in for, so the estimate stays on screen while the user has not typed.
  const enteredKmh = draft ?? activityDefaultSpeed;

  // Resolve the hint seconds the same way the live profile does: a persisted
  // segment scales its stored duration (passed as durationSeconds, taken at its
  // current resolved speed) by the entered speed; a draft passes no base, so the
  // straight distance/speed fallback inside durationForSpeed drives the hint.
  const hintSeconds = durationForSpeed({
    baseDurationSeconds: durationSeconds,
    baseSpeedKmh: resolveSpeedKmh(speed, activityDefaultSpeed),
    distanceMeters,
    targetSpeedKmh: enteredKmh,
  });

  const durationHint = formatDurationHint(
    hintSeconds,
    (count) => strings.durationHours(count),
    (count) => strings.durationMinutes(count),
  );

  // speedKey normalizes an override (km/h wire, null = follow the activity default)
  // into the reader's display unit at the granularity the input SHOWS, so the commit's
  // change check compares what the user sees: re-typing the same value (or a
  // km/h⇄mph round-trip) never fabricates a revision, while null stays distinct from
  // any number.
  //
  // The granularity is a function of the resolved unit, not a constant. A speed is typed
  // to a tenth and a pace to the second, and rounding a pace to 0.1 of a MINUTE is coarse
  // enough to swallow six seconds of real edit while fine enough that re-typing the same
  // clock can land on the other side of the boundary, so the same field would both
  // fabricate revisions and drop them.
  const speedKey = (kmh: number | null): number | null => {
    if (kmh === null) {
      return null;
    }

    const display = kilometersPerHourToDisplay(kmh, speedUnit);
    if (display === null) {
      return null;
    }

    // Whole seconds on a pace (60 steps per minute), tenths on a speed.
    const steps = isPaceUnit(speedUnit) ? SECONDS_PER_MINUTE : 10;

    return Math.round(display * steps) / steps;
  };

  // commitAndClose writes at most one revision, then closes. It latches through
  // committedRef so several dismissal signals for one edit still yield a single
  // write, and dispatches only when the pending override differs (in the reader's
  // display unit) from the value the popover opened with: a look-and-close, or an
  // edit returned to the same shown value, writes nothing. Committing KEEPS the
  // final draft; it never reverts.
  const commitAndClose = (next: number | null) => {
    if (committedRef.current) {
      return;
    }

    committedRef.current = true;
    if (speedKey(next) !== speedKey(openSpeedRef.current)) {
      onChange(next);
    }

    onClose();
  };

  // cancelAndClose is the Escape path: it drops the draft back to the value the
  // popover opened with and closes WITHOUT dispatching. It latches committedRef on
  // the way out so the close cannot then be read as a commit: the shell already
  // guarantees one ending per session, and this makes the control safe on its own
  // terms rather than only in that shell.
  const cancelAndClose = () => {
    if (committedRef.current) {
      return;
    }

    committedRef.current = true;
    setDraft(openSpeedRef.current);
    onClose();
  };

  // "Use activity default" is a terminal choice distinct from typing the default
  // number: it clears the override (null = follow the activity default) and commits,
  // so a segment that carried an explicit speed drops it in exactly one revision.
  const useDefault = () => commitAndClose(null);

  return (
    <SegmentRowPopover
      dropdown={
        <Stack>
          <SpeedInput
            defaultSpeedKmh={activityDefaultSpeed}
            kmh={draft}
            length={resolvedUnits.length}
            onChange={setDraft}
            pace={resolvedUnits.pace}
          />
          {durationHint ? (
            <Text c="dimmed" size="xs">
              {strings.durationHint(durationHint)}
            </Text>
          ) : null}
          {/* "Set speed" commits the typed draft and closes; it leads as the primary
              action with the activity-default reset below it. */}
          <Button onClick={() => commitAndClose(draft)}>{strings.speedSet}</Button>
          <Button onClick={useDefault} variant="subtle">
            {strings.speedUseDefault}
          </Button>
        </Stack>
      }
      label={label}
      onCancel={cancelAndClose}
      onDismiss={() => commitAndClose(draft)}
      opened={opened}
    >
      {children}
    </SegmentRowPopover>
  );
};
