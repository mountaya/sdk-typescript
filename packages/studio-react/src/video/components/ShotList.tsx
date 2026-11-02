import {
  ActionIcon,
  Button,
  Group,
  Menu,
  Popover,
  SegmentedControl,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { type CSSProperties, memo, useCallback } from "react";

import { type CameraPlan, type CameraShot, planDurationMs } from "@mountaya/elements/camera";
import {
  convertDuration,
  convertProportion,
  DEGREES_PER_TURN,
  MILLISECONDS_PER_SECOND,
} from "@mountaya/elements/units";
import {
  cameraBearingModeSchema,
  cameraShotBaseSchema,
  DEFAULT_HOLD_MS,
  DEFAULT_SHOT_PITCH_DEG,
  DEFAULT_SHOT_ZOOM,
  type StudioVideoShotSetInput,
} from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { PlanNumberField } from "./PlanNumberField.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["video"] as const;

/** A shot's zoom reads to one place, and a whole one reads as a whole number rather than `13.0`. */
const zoomDigits: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };

/**
 * shotFields is the schema `studio.video.shot.set` holds a shot to.
 *
 * Every field of the editor reads its bounds off it, so a field and the tool it writes through
 * hold one declaration of each bound, and no field sends the tool a value it would refuse.
 */
const shotFields = cameraShotBaseSchema.shape;

/**
 * boundsOf reads the two bounds a schema states for a field, in the unit the field shows.
 *
 * `toField` converts from the unit the plan holds (a ratio, milliseconds) to the field's own (a
 * percent, seconds). A side the schema leaves open is no bound, which a field takes as undefined.
 */
const boundsOf = (
  field: { readonly maxValue: number | null; readonly minValue: number | null },
  toField: (value: number) => number = (value) => value,
): { readonly max: number | undefined; readonly min: number | undefined } => {
  const bound = (value: number | null): number | undefined =>
    value !== null && Number.isFinite(value) ? toField(value) : undefined;

  return { max: bound(field.maxValue), min: bound(field.minValue) };
};

/** The position's bounds, in the percent its field shows where the plan holds a ratio. */
const positionBounds = boundsOf(shotFields.at, (ratio) =>
  convertProportion(ratio, "ratio", "percent"),
);
const zoomBounds = boundsOf(shotFields.zoom);
const pitchBounds = boundsOf(shotFields.pitchDeg);

/** The hold's bounds, in the seconds its field shows where the plan holds milliseconds. */
const holdBounds = boundsOf(shotFields.holdMs, (milliseconds) =>
  convertDuration(milliseconds, "millisecond", "second"),
);
const speedBounds = boundsOf(shotFields.speedScale);

/**
 * rowButtonStyle lets the row's summary button grow to fill the row beside the
 * trailing icon pair and keeps its text from wrapping. Hoisted for a stable
 * reference; Mantine has no flex-grow prop on UnstyledButton.
 */
const rowButtonStyle = {
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} satisfies CSSProperties;

/**
 * ShotRowProps carry one keyframe (`shot`) with its `index` in the sorted list,
 * the plan's `totalMs` (mapping the shot's progress onto the transport
 * clock), and the `directing` flag that disables the row while the agent drives.
 */
interface ShotRowProps {
  directing?: boolean | undefined;
  index: number;
  shot: CameraShot;
  /**
   * The plan's whole length in milliseconds, its holds included (`planDurationMs`): the length
   * the transport reads a fraction of, so a row and the transport state one clock for one
   * fraction.
   */
  totalMs: number;
}

/** ShotEditorProps are the shot an editor shows and the one way it writes a field. */
interface ShotEditorProps {
  /** Writes the fields given over the shot, and no other. */
  readonly onChange: (changes: Omit<StudioVideoShotSetInput, "id">) => void;
  readonly shot: CameraShot;
}

/**
 * ShotEditor is the per-field editor a row opens: the shot's position, zoom, pitch, heading,
 * hold and approach speed, each written alone.
 */
const ShotEditor = ({ onChange, shot }: ShotEditorProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="xs" w={240}>
      {/* Every bound below is the shot schema's, and a field refuses a keystroke that
          takes it past one, so the tool is never sent a value it would refuse.

          The plan holds a shot's position as a fraction of the flight; the field reads and
          writes it in percent, shown rounded to a whole one. */}
      <PlanNumberField
        clampBehavior="strict"
        label={words.video.shots.at}
        max={positionBounds.max}
        min={positionBounds.min}
        onSend={(value) => onChange({ at: convertProportion(value, "percent", "ratio") })}
        size="xs"
        step={1}
        suffix="%"
        value={Math.round(convertProportion(shot.at, "ratio", "percent"))}
      />
      <PlanNumberField
        clampBehavior="strict"
        label={words.video.shots.zoom}
        max={zoomBounds.max}
        min={zoomBounds.min}
        onSend={(value) => onChange({ zoom: value })}
        size="xs"
        step={0.5}
        value={shot.zoom}
      />
      <PlanNumberField
        clampBehavior="strict"
        label={words.video.shots.pitch}
        max={pitchBounds.max}
        min={pitchBounds.min}
        onSend={(value) => onChange({ pitchDeg: value })}
        size="xs"
        step={1}
        suffix="°"
        value={Math.round(shot.pitchDeg)}
      />
      <Stack gap={0}>
        <Text component="label" fz="xs">
          {words.video.shots.bearingLabel}
        </Text>
        <SegmentedControl
          data={cameraBearingModeSchema.options.map((mode) => ({
            label: words.video.shots.bearing[mode],
            value: mode,
          }))}
          onChange={(value) => onChange({ bearingMode: cameraBearingModeSchema.parse(value) })}
          value={shot.bearingMode}
        />
      </Stack>
      {/* One full turn bounds the heading here and in the plan's schema, and the field
          refuses a value past it rather than sending the tool one it would refuse. */}
      {shot.bearingMode === "value" ? (
        <PlanNumberField
          clampBehavior="strict"
          label={words.video.shots.bearingDeg}
          max={DEGREES_PER_TURN}
          min={0}
          onSend={(value) => onChange({ bearingDeg: value })}
          size="xs"
          step={5}
          suffix="°"
          value={Math.round(shot.bearingDeg ?? 0)}
        />
      ) : null}
      {/* The plan holds a shot for milliseconds, and the field reads and writes seconds. */}
      <PlanNumberField
        clampBehavior="strict"
        decimalScale={1}
        label={words.video.shots.hold}
        max={holdBounds.max}
        min={holdBounds.min}
        onSend={(value) => onChange({ holdMs: value * MILLISECONDS_PER_SECOND })}
        size="xs"
        step={0.5}
        suffix=" s"
        value={shot.holdMs / MILLISECONDS_PER_SECOND}
      />
      {/* The speed's floor is above zero, and a reader reaches it by typing a zero first.
          So the field refuses a keystroke past its ceiling as the others do, lets a value
          under its floor stand while it is being typed, and sends nothing until the value
          is one the schema accepts. It clamps nothing as the reader leaves: a value held
          back is dropped there, never sent as the floor. */}
      <PlanNumberField
        clampBehavior="none"
        decimalScale={1}
        floor={speedBounds.min}
        isAllowed={({ floatValue }) =>
          floatValue === undefined || speedBounds.max === undefined || floatValue <= speedBounds.max
        }
        label={words.video.shots.speed}
        max={speedBounds.max}
        min={speedBounds.min}
        onSend={(value) => onChange({ speedScale: value })}
        size="xs"
        step={0.1}
        suffix="×"
        value={shot.speedScale}
      />
    </Stack>
  );
};

/**
 * ShotRowBase is one keyframe in the director's shot list: the row body (a button:
 * clicking it seeks the preview to the shot's progress so the author sees exactly
 * that framing), a compact summary (clock position, zoom, pitch, bearing mode, and
 * the dwell when the shot holds), an edit Popover of per-field controls, and a
 * remove action. Every commit dispatches through the bus with ONLY the changed
 * field (`studio.video.shot.set` merges it over the shot, never restating its
 * siblings, the same partial-edit contract the director agent uses), remove
 * dispatches `studio.video.shot.remove`, and the seek rides
 * `studio.video.preview.seek`. The row holds no shot state; the plan in the store
 * is the single source of truth and the live preview refresh replays edits
 * immediately.
 */
const ShotRowBase = ({ directing, index, shot, totalMs }: ShotRowProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { formatClock, formatNumber } = useStudioFormatters();
  const { dispatch } = useStudioDispatch();

  const onSeek = useCallback(() => {
    void dispatch("studio.video.preview.seek", { fraction: shot.at });
  }, [dispatch, shot.at]);

  const onRemove = useCallback(() => {
    void dispatch("studio.video.shot.remove", { id: shot.id });
  }, [dispatch, shot.id]);

  // One editable field at a time: the tool merges the single present field over
  // the shot, so a nudge never resets its siblings.
  const setField = useCallback(
    (changes: Omit<StudioVideoShotSetInput, "id">) => {
      void dispatch("studio.video.shot.set", { id: shot.id, ...changes });
    },
    [dispatch, shot.id],
  );

  const summary = [
    // Through the seam rather than `toFixed`, for the decimal mark: a zoom of 13.5 reads `z13,5`
    // in French, beside a hold whose seconds the copy bundle already writes that way. The
    // trailing `.0` is dropped by asking for it back rather than by stripping a string: a
    // regex over `13,0` would miss the comma and leave it.
    `z${formatNumber(shot.zoom, zoomDigits)}`,
    `${Math.round(shot.pitchDeg)}°`,
    words.video.shots.bearing[shot.bearingMode],
    shot.holdMs > 0 ? words.video.shots.holdSummary(shot.holdMs / MILLISECONDS_PER_SECOND) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <Group gap="xs" wrap="nowrap">
      {/* mantine:exempt (see rowButtonStyle): the summary button flexes to fill the
          row beside the trailing icons; Mantine has no flex-grow prop here. */}
      <UnstyledButton
        aria-label={words.video.shots.jumpTo(index + 1)}
        disabled={directing}
        fz="xs"
        onClick={onSeek}
        style={rowButtonStyle}
      >
        <Text component="span" fw={600} fz="xs">
          {`${index + 1} · ${formatClock(shot.at * totalMs)}`}
        </Text>
        <Text c="dimmed" component="span" fz="xs" ml="xs">
          {summary}
        </Text>
      </UnstyledButton>

      <Popover position="bottom-end" shadow="md" trapFocus withinPortal>
        <Popover.Target>
          <ActionIcon
            aria-label={words.video.shots.editShot(index + 1)}
            disabled={directing}
            variant="default"
          >
            <Glyph name="action-configure" size={iconSizes.sm} />
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown>
          <ShotEditor onChange={setField} shot={shot} />
        </Popover.Dropdown>
      </Popover>

      <ActionIcon
        aria-label={words.video.shots.remove(index + 1)}
        disabled={directing}
        onClick={onRemove}
        variant="default"
      >
        <Glyph name="action-delete" size={iconSizes.sm} />
      </ActionIcon>
    </Group>
  );
};

// One row per shot of a video plan, re-rendered on every tick of the
// director's progress, which is many times a second while a plan is playing.
const ShotRow = memo(ShotRowBase);

/**
 * ShotListProps carry the director-mode Camera Plan whose shots the list edits and
 * the `directing` flag that disables every control while the director agent drives
 * the camera; the human resumes editing when the run settles.
 */
interface ShotListProps {
  directing?: boolean | undefined;
  plan: CameraPlan;
}

/**
 * ShotList is the director mode's hand-editing surface on the Camera step: the
 * plan's keyframes as compact rows (each editable and removable through the same
 * studio.video.shot.* verbs the director agent calls: one shared Camera Plan, one
 * mutation surface) plus the add affordances: "Add shot at playhead" inserts a
 * keyframe at the preview's current fraction, and the trailing menu adds a hold
 * beat or an orbit there. The playhead fraction is read at click time off the
 * store (never as reactive state, so the list does not re-render per preview
 * frame). The list renders only in director mode; a preset's generated shots are
 * an implementation detail the presets own.
 */
export const ShotList = ({ directing, plan }: ShotListProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();
  const totalMs = planDurationMs(plan);

  // The preview's current fraction, read at dispatch time: an idle transport adds
  // at the route start, a paused/playing one at the playhead.
  const playheadFraction = useCallback((): number => {
    const status = uiStore.getState().videoExport?.status;

    return status && status.kind !== "idle" ? status.fraction : 0;
  }, [uiStore]);

  const onAddShot = useCallback(() => {
    void dispatch("studio.video.shot.add", {
      at: playheadFraction(),
      pitchDeg: DEFAULT_SHOT_PITCH_DEG,
      zoom: DEFAULT_SHOT_ZOOM,
    });
  }, [dispatch, playheadFraction]);

  const onAddHold = useCallback(() => {
    void dispatch("studio.video.shot.addHold", {
      at: playheadFraction(),
      holdMs: DEFAULT_HOLD_MS,
      pitchDeg: DEFAULT_SHOT_PITCH_DEG,
      zoom: DEFAULT_SHOT_ZOOM,
    });
  }, [dispatch, playheadFraction]);

  const onAddOrbit = useCallback(() => {
    // turns / clockwise / dwellMs take the orbit schema's defaults (1 turn,
    // clockwise, 4 s), so the dispatch carries only the point and the framing.
    void dispatch("studio.video.orbit", {
      at: playheadFraction(),
      pitchDeg: DEFAULT_SHOT_PITCH_DEG,
      zoom: DEFAULT_SHOT_ZOOM,
    });
  }, [dispatch, playheadFraction]);

  return (
    <Stack gap="xs" mt="md">
      <Text variant="section-label">{words.video.shots.title}</Text>

      {plan.shots.length === 0 ? (
        <Text c="dimmed" size="xs">
          {words.video.shots.empty}
        </Text>
      ) : (
        <Stack gap="xxs">
          {plan.shots.map((shot, index) => (
            <ShotRow
              directing={directing}
              index={index}
              key={shot.id}
              shot={shot}
              totalMs={totalMs}
            />
          ))}
        </Stack>
      )}

      <Group gap="xs">
        <Button
          disabled={directing}
          leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
          onClick={onAddShot}
          variant="default"
        >
          {words.video.shots.add}
        </Button>
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon
              aria-label={words.video.shots.more}
              disabled={directing}
              size="lg"
              variant="default"
            >
              <Glyph name="more" size={iconSizes.sm} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              fz="xs"
              leftSection={<Glyph name="shot-hold" size={iconSizes.sm} />}
              onClick={onAddHold}
            >
              {words.video.shots.addHold}
            </Menu.Item>
            <Menu.Item
              fz="xs"
              leftSection={<Glyph name="shot-orbit" size={iconSizes.sm} />}
              onClick={onAddOrbit}
            >
              {words.video.shots.addOrbit}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Stack>
  );
};
