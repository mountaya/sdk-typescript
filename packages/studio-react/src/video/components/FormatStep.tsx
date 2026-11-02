import {
  Anchor,
  Group,
  Input,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  ThemeIcon,
} from "@mantine/core";
import { type CSSProperties, useCallback, useMemo } from "react";

import {
  bitrateForOutput,
  type CameraOutput,
  type CameraPlan,
  type RouteGeometry,
  routeLengthMeters,
  suggestVideoLengthMs,
  type VideoPreset,
  type VideoPresetTemplate,
  videoPresets,
} from "@mountaya/elements/camera";
import type { UiGlyph } from "@mountaya/elements/icons";
import { convertDuration, MILLISECONDS_PER_SECOND } from "@mountaya/elements/units";
import { cameraPlanSchema } from "@mountaya/studio";
import {
  ASPECT_OPTIONS,
  FORMAT_OPTIONS,
  FPS_OPTIONS,
  QUALITY_OPTIONS,
  RESOLUTION_OPTIONS,
} from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { RadioOptionCard } from "../../panels/components/RadioOptionCard.js";
import { changeTo } from "../rules/changeTo.js";
import { PlanNumberField } from "./PlanNumberField.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["video"] as const;

/**
 * GLYPH_BOX_SIZE is the square ThemeIcon-styled box the aspect glyph sits in,
 * matching the card affordance the icon ThemeIcon would otherwise occupy so the
 * ready-made and Custom cards align on the same left gutter.
 */
const GLYPH_BOX_SIZE = 34;

/**
 * FRAME_MAX_DIM is the length of the frame's LONGEST side. Scaling the long side
 * (rather than fixing the height) keeps every shape inside the box: a fixed
 * 20 px-high 16:9 frame would run 35.5 px wide and burst the 34 px box, so the
 * wide landscape frame renders 22 × 12.4 while the tall vertical renders
 * 12.4 × 22: mirrored shapes at mirrored sizes.
 */
const FRAME_MAX_DIM = 22;

/**
 * innerFrameBaseStyle is the static part of the inner aspect frame: an outline
 * in the current text colour, rounded to the xxs radius. The per-glyph width and
 * height are merged in at render: they are the only fields that vary by aspect.
 */
const innerFrameBaseStyle: CSSProperties = {
  border: "1.5px solid currentColor",
  borderRadius: "var(--mantine-radius-xxs)",
};

/**
 * frameDimensions sizes the mini frame from its `w:h` aspect label so the longest
 * side is FRAME_MAX_DIM and the other follows the ratio, so every aspect fits the
 * glyph box with the same visual weight. Falls back to a square on a malformed
 * label (unreachable through the aspect enum; keeps the division safe).
 */
const frameDimensions = (aspect: CameraOutput["aspect"]): { height: number; width: number } => {
  const [w, h] = aspect.split(":").map(Number);
  if (!w || !h) {
    return { height: FRAME_MAX_DIM, width: FRAME_MAX_DIM };
  }

  const scale = FRAME_MAX_DIM / Math.max(w, h);

  return { height: h * scale, width: w * scale };
};

/**
 * AspectGlyphProps carry the frame `aspect` the glyph draws and the `checked` flag
 * that picks the ThemeIcon variant, so the glyph reads as filled when its card is
 * the selected preset and light otherwise: the same affordance the icon ThemeIcon
 * shows on the Custom card.
 */
interface AspectGlyphProps {
  aspect: CameraOutput["aspect"];
  checked: boolean;
}

/**
 * AspectGlyph renders a miniature aspect-true frame inside a ThemeIcon-styled box,
 * the media a ready-made preset card shows in place of an icon: a small outlined
 * rectangle whose shape matches the preset's frame (a tall 9:16, a wide 16:9, a
 * square 1:1) so the card communicates the framing at a glance rather than through
 * a generic glyph. Presentational: the parent card owns selection; this only
 * mirrors the checked affordance.
 */
const AspectGlyph = ({ aspect, checked }: AspectGlyphProps) => {
  const frameStyle: CSSProperties = {
    ...innerFrameBaseStyle,
    ...frameDimensions(aspect),
  };

  return (
    <ThemeIcon size={GLYPH_BOX_SIZE} variant={checked ? "filled" : "light"}>
      {/* mantine:exempt (see innerFrameBaseStyle): the mini frame is a bare
          outlined box whose per-aspect pixel dimensions are computed, not themed. */}
      <div style={frameStyle} />
    </ThemeIcon>
  );
};

/**
 * lengthBounds are the length field's two bounds in the seconds it shows, read off the schema
 * `studio.video.duration.set` holds a plan's `targetDurationMs` to, which is in milliseconds.
 *
 * One declaration of each bound, for the field and for the tool it writes through, so the field
 * never sends a length the tool refuses. A side the schema leaves open is no bound.
 */
const lengthBounds = ((field: {
  readonly maxValue: number | null;
  readonly minValue: number | null;
}) => {
  const seconds = (value: number | null): number | undefined =>
    value !== null && Number.isFinite(value)
      ? convertDuration(value, "millisecond", "second")
      : undefined;

  return { max: seconds(field.maxValue), min: seconds(field.minValue) };
})(cameraPlanSchema.shape.targetDurationMs.unwrap());

/** LENGTH_STEP_SECONDS is the stepper's granularity (whole 5 s increments). */
const LENGTH_STEP_SECONDS = 5;

/** The values the Custom matrix's labelled lists hold, which their controls report back as strings. */
const FORMAT_VALUES = FORMAT_OPTIONS.map((option) => option.value);
const FPS_VALUES = FPS_OPTIONS.map((option) => option.value);
const QUALITY_VALUES = QUALITY_OPTIONS.map((option) => option.value);

/**
 * PresetDescriptor is one entry in the static format table the preset cards render
 * from: the `preset` the card selects, its `icon` glyph (the platform association,
 * and the Custom card's leading affordance), the locale keys for its title +
 * description, an optional `template` the spec line and the mini aspect glyph read
 * (a ready-made preset's fixed recipe; Custom carries none), and `orgOnly` marking
 * the Custom card the wizard reveals only to a viewer granted `video-organization-modes`
 * (mirroring the tool layer's gate on the custom output.set).
 */
interface PresetDescriptor {
  glyph: UiGlyph;
  orgOnly: boolean;
  preset: VideoPreset;
  template: VideoPresetTemplate | null;
}

/**
 * PRESET_DESCRIPTORS is the ordered format table the cards render from, hoisted so one static
 * array drives the group rather than the component building it on every render. Vertical,
 * Widescreen and Square are the ready-made platform presets (their template feeds the spec line
 * and the aspect glyph) and are offered to every viewer the export opens for; Custom needs the
 * `video-organization-modes` entitlement (`orgOnly`) and reveals the advanced matrix. The title and
 * description fields hold keys under the studio's `video.format.preset` namespace, resolved at
 * render, which keeps the table data-only and translatable. The `icon` names each preset's
 * platform and is the leading affordance the Custom card shows; a ready-made card renders the
 * aspect glyph as `media` instead, which the card prefers over the icon.
 */
const PRESET_DESCRIPTORS: readonly PresetDescriptor[] = [
  {
    glyph: "frame-vertical",
    orgOnly: false,
    preset: "vertical",
    template: videoPresets.vertical,
  },
  {
    glyph: "frame-widescreen",
    orgOnly: false,
    preset: "widescreen",
    template: videoPresets.widescreen,
  },
  {
    glyph: "frame-square",
    orgOnly: false,
    preset: "square",
    template: videoPresets.square,
  },
  {
    glyph: "frame-custom",
    orgOnly: true,
    preset: "custom",
    template: null,
  },
];

/** The presets the cards offer, which the radio group reports back as strings. */
const PRESET_VALUES = PRESET_DESCRIPTORS.map((entry) => entry.preset);

/**
 * suggestedSeconds returns the suggested flight length in whole seconds for the
 * wizard's route, or null when no route has loaded yet (the itinerary detail is
 * still resolving). It runs the route's length through the shared
 * suggestVideoLengthMs heuristic, so the length control's "Suggested" affordance
 * proposes the same duration the rest of the pipeline would.
 */
const suggestedSeconds = (route: RouteGeometry | null): number | null => {
  if (!route) {
    return null;
  }

  return Math.round(suggestVideoLengthMs(routeLengthMeters(route.line)) / MILLISECONDS_PER_SECOND);
};

/**
 * FormatStepProps carry the plan so the step reflects the chosen preset, the
 * encoder output, and the length, plus the wizard's route so the length control
 * can derive a suggested duration from it (null until the itinerary detail loads).
 * All authoritative values come off the plan; the step holds no state.
 */
interface FormatStepProps {
  plan: CameraPlan;
  route: RouteGeometry | null;
}

/**
 * PlanLengthField is the flight's length, in whole seconds: a field a reader types into or
 * steps, with the length the route suggests beneath it.
 *
 * Every change is `studio.video.duration.set` through the bus. The field's bounds are the
 * plan schema's ({@link lengthBounds}), and its floor is typed through: every first digit of a
 * length is under it, so a digit stands while it is typed and nothing is sent until the value is
 * one the tool takes. A value past the ceiling is refused as it is typed.
 */
const PlanLengthField = ({ plan, route }: FormatStepProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const lengthSeconds = Math.round(plan.targetDurationMs / MILLISECONDS_PER_SECOND);
  const suggestion = suggestedSeconds(route);

  const onLengthChange = useCallback(
    (seconds: number) => {
      void dispatch("studio.video.duration.set", {
        targetDurationMs: seconds * MILLISECONDS_PER_SECOND,
      });
    },
    [dispatch],
  );

  const onUseSuggested = useCallback(() => {
    if (suggestion !== null) {
      onLengthChange(suggestion);
    }
  }, [onLengthChange, suggestion]);

  return (
    <Stack gap="xxs">
      {/* The value reads right in the field (with its "s" suffix), so no separate chip is
          needed. The input's own label carries the field name, matching the suggest form's
          unit inputs. */}
      <PlanNumberField
        clampBehavior="none"
        floor={lengthBounds.min}
        isAllowed={({ floatValue }) =>
          floatValue === undefined ||
          lengthBounds.max === undefined ||
          floatValue <= lengthBounds.max
        }
        label={words.video.format.length.label}
        max={lengthBounds.max}
        min={lengthBounds.min}
        onSend={onLengthChange}
        startValue={suggestion ?? undefined}
        step={LENGTH_STEP_SECONDS}
        suffix={` ${words.video.format.length.unit}`}
        value={lengthSeconds}
      />
      {/* The route-derived suggestion as a "use" affordance, shown only when it
          differs from the current length; clicking it retimes the plan to that
          duration through the same bus tool. */}
      {suggestion !== null && suggestion !== lengthSeconds ? (
        <Anchor component="button" onClick={onUseSuggested} size="xs" type="button">
          {words.video.format.length.suggested(suggestion)}
        </Anchor>
      ) : null}
    </Stack>
  );
};

/**
 * FormatStep is the wizard's first step: it picks the video format and the flight
 * length. The format leads with presets: the ready-made platform templates
 * (Vertical 9:16, Widescreen 16:9, Square 1:1) shown to every viewer the wizard opens
 * for as Radio.Cards, and a Custom card shown only to a viewer granted
 * `video-organization-modes`, which expands the advanced encoder matrix (container,
 * resolution, frame rate, quality, aspect). Selecting a ready-made preset
 * dispatches studio.video.preset.set; selecting Custom flips into custom mode
 * through the organization-gated studio.video.output.set, and every matrix change dispatches
 * output.set with the full output, stamping the custom preset and the bitrate
 * derived from the resolution + fps + quality (shown read-only: the user never
 * types a raw Mbps). The length is a field in whole seconds (5 s steps, bounded as the plan
 * schema bounds it, "s" suffix) that dispatches studio.video.duration.set on each change,
 * with a "Suggested" affordance computed from the route's length beneath it; it is a
 * general control for every viewer, not part of the Custom block. Every mutation flows
 * through the bus, so a clicking user and the director
 * agent drive the same plan; the step holds no state, and the plan is the source of
 * truth.
 */
export const FormatStep = ({ plan, route }: FormatStepProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The Custom format card is one of the organization modes, on the same terms `ModeCards`
  // states for the AI Director: the export and the modes on top of it are two entitlements, and
  // a host grants either without the other. Read reactively, so a change while the wizard is
  // open reveals or hides the card live, mirroring the tool layer's gate on the custom
  // output.set.
  const withOrgModes = useStudioEntitlement("video-organization-modes");

  const output = plan.output;
  const custom = output.preset === "custom";

  // A viewer granted the organization modes may pick Custom; any other sees only the
  // ready-made presets, so the Custom entry is filtered out for them.
  const presets = useMemo(
    () =>
      withOrgModes ? PRESET_DESCRIPTORS : PRESET_DESCRIPTORS.filter((entry) => !entry.orgOnly),
    [withOrgModes],
  );

  // The bitrate is derived from the resolution + fps + quality, never typed, so it
  // is recomputed here for the read-out and stamped onto every custom output.set.
  const derivedBitrate = bitrateForOutput(output.resolution, output.fps, output.quality);

  // applyCustom merges a partial encoder change over the current output, stamps the
  // custom preset, and recomputes the derived bitrate so the encoder configuration
  // stays internally consistent. It is the one path the matrix controls (and the
  // Custom card selection) dispatch through, so the preset stamp + bitrate
  // derivation live in a single place rather than per control. The merged value is
  // the full CameraOutput the organization-gated output.set re-parses at the boundary.
  const applyCustom = useCallback(
    (change: Partial<CameraOutput>): void => {
      const next: CameraOutput = { ...output, ...change, preset: "custom" };
      void dispatch("studio.video.output.set", {
        ...next,
        bitrateMbps: bitrateForOutput(next.resolution, next.fps, next.quality),
      });
    },
    [dispatch, output],
  );

  const onPresetChange = useMemo(
    () =>
      changeTo(PRESET_VALUES, (preset) => {
        // A ready-made preset applies its template through preset.set, which the export entitlement
        // opens; Custom flips into the matrix through the organization-gated output.set, stamping
        // the custom preset and a bitrate derived from the current resolution/fps/quality so the
        // read-out is correct from the first frame.
        if (preset === "custom") {
          applyCustom({});

          return;
        }

        // `custom` returned above, so the ready-made presets alone reach here, which are
        // what preset.set accepts.
        void dispatch("studio.video.preset.set", { preset });
      }),
    [applyCustom, dispatch],
  );

  return (
    <Stack gap="lg">
      <Stack gap="xxs">
        {/* The heading is the shared section-label treatment every studio panel
            group uses, so the preset chooser reads like its sibling sections. */}
        <Text variant="section-label">{words.video.format.preset.groupLabel}</Text>
        <Radio.Group
          aria-label={words.video.format.preset.groupLabel}
          onChange={onPresetChange}
          value={output.preset}
        >
          <Stack>
            {presets.map((entry) => (
              <RadioOptionCard
                checked={entry.preset === output.preset}
                description={words.video.format.preset[entry.preset].description}
                glyph={entry.glyph}
                key={entry.preset}
                media={
                  entry.template ? (
                    <AspectGlyph
                      aspect={entry.template.aspect}
                      checked={entry.preset === output.preset}
                    />
                  ) : undefined
                }
                specs={
                  entry.template
                    ? words.video.format.preset.specs(
                        entry.template.resolution,
                        entry.template.aspect,
                        entry.template.fps,
                        entry.template.bitrateMbps,
                      )
                    : undefined
                }
                title={words.video.format.preset[entry.preset].title}
                value={entry.preset}
              />
            ))}
          </Stack>
        </Radio.Group>
      </Stack>

      {custom ? (
        <Stack gap="md">
          {/* Each matrix group is a labelled input: Input.Wrapper renders the same
              label treatment a TextInput/Select carries, the project idiom for a
              SegmentedControl with no label of its own. */}
          <Input.Wrapper label={words.video.format.matrix.formatLabel}>
            <SegmentedControl
              data={FORMAT_OPTIONS.map((option) => ({
                label: words.video.format.matrix[option.labelKey],
                value: option.value,
              }))}
              onChange={changeTo(FORMAT_VALUES, (format) => applyCustom({ format }))}
              value={output.format}
            />
          </Input.Wrapper>

          <Input.Wrapper label={words.video.format.matrix.resolutionLabel}>
            <SegmentedControl
              data={[...RESOLUTION_OPTIONS]}
              onChange={changeTo(RESOLUTION_OPTIONS, (resolution) => applyCustom({ resolution }))}
              value={output.resolution}
            />
          </Input.Wrapper>

          <Input.Wrapper label={words.video.format.matrix.fpsLabel}>
            <SegmentedControl
              data={FPS_OPTIONS.map((option) => ({
                label: words.video.format.matrix[option.labelKey],
                value: String(option.value),
              }))}
              onChange={changeTo(FPS_VALUES, (fps) => applyCustom({ fps }))}
              value={String(output.fps)}
            />
          </Input.Wrapper>

          <Input.Wrapper label={words.video.format.matrix.qualityLabel}>
            <SegmentedControl
              data={QUALITY_OPTIONS.map((option) => ({
                label: words.video.format.matrix[option.labelKey],
                value: option.value,
              }))}
              onChange={changeTo(QUALITY_VALUES, (quality) => applyCustom({ quality }))}
              value={output.quality}
            />
          </Input.Wrapper>

          <Input.Wrapper label={words.video.format.matrix.aspectLabel}>
            <SegmentedControl
              data={[...ASPECT_OPTIONS]}
              onChange={changeTo(ASPECT_OPTIONS, (aspect) => applyCustom({ aspect }))}
              value={output.aspect}
            />
          </Input.Wrapper>

          <Group justify="space-between">
            <Text c="dimmed">{words.video.format.matrix.bitrateLabel}</Text>
            <Text>{words.video.format.matrix.bitrateValue(derivedBitrate)}</Text>
          </Group>
        </Stack>
      ) : null}

      <PlanLengthField plan={plan} route={route} />
    </Stack>
  );
};
