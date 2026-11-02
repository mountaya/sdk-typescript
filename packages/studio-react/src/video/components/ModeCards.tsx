import { Radio, Stack, Text } from "@mantine/core";
import { useMemo } from "react";

import type { CameraMode } from "@mountaya/elements/camera";
import type { UiGlyph } from "@mountaya/elements/icons";
import { cameraModeSchema } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { RadioOptionCard } from "../../panels/components/RadioOptionCard.js";
import { changeTo } from "../rules/changeTo.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["video"] as const;

/**
 * VideoModeDescriptor is what this application adds to a published camera mode: the `icon`
 * glyph the card wears, and `orgOnly` for the AI Director entry the wizard reveals only to a
 * viewer granted `video-organization-modes`, mirroring the tool layer's gate on switching to
 * director mode.
 *
 * It carries neither the mode's name nor its wording. The names are `cameraModeSchema`'s, and
 * the wording lives in the published copy bundle under each mode's own key, so both are read
 * rather than restated.
 */
interface VideoModeDescriptor {
  glyph: UiGlyph;
  orgOnly: boolean;
}

/**
 * videoModeChrome pairs each published camera mode with the glyph and gate this wizard draws
 * it with.
 *
 * A `Record` keyed by `CameraMode` rather than a list of rows, and that is the whole point: a
 * mode added to the schema is a COMPILE error here until it is given a glyph, where a hand-kept
 * array would simply not render it and nothing would say so. The card order is the schema's
 * too, read from `cameraModeSchema.options` below: a second ordering is a second thing to keep
 * in step, and the schema already decided.
 */
const videoModeChrome: Record<CameraMode, VideoModeDescriptor> = {
  chase: { glyph: "camera-mode-chase", orgOnly: false },
  cinematic: { glyph: "camera-mode-cinematic", orgOnly: false },
  director: { glyph: "camera-mode-director", orgOnly: true },
  drone: { glyph: "camera-mode-drone", orgOnly: false },
  helicopter: { glyph: "camera-mode-helicopter", orgOnly: false },
  overview: { glyph: "camera-mode-overview", orgOnly: false },
  smart: { glyph: "camera-mode-smart", orgOnly: false },
};

/** The modes the cards render, in the published schema's order, each with its chrome. */
const VIDEO_MODES: readonly (VideoModeDescriptor & { mode: CameraMode })[] =
  cameraModeSchema.options.map((mode) => ({ ...videoModeChrome[mode], mode }));

/**
 * ModeCardsProps carry the plan's current camera mode so the group highlights
 * the active card, and an optional `disabled` flag the wizard sets while the AI
 * director drives the camera so a user cannot switch styles mid-flight. The mode
 * is the only authoritative value the cards read; the change handler dispatches
 * through the bus, so the cards hold no state.
 */
interface ModeCardsProps {
  disabled?: boolean | undefined;
  mode: CameraMode;
}

/**
 * ModeCards is the camera-mode chooser on the wizard's Camera step: the preset
 * modes as a column of cards (one option per row, each carrying its own icon,
 * title and description, so every style reads without selecting it) and, for a
 * viewer granted `video-organization-modes`, the AI Director as one more card
 * beneath, matching the tool layer's gate on switching to director mode. Everything
 * is one Radio.Group: picking any card dispatches studio.video.mode.set through the
 * bus, the same mutation surface a director agent uses, which regenerates
 * (preset) or seeds (director) the shared Camera Plan; the group never writes the
 * store directly. That viewer also sees a dimmed hint that the picked
 * style can be refined with the assistant below. The plan's `mode` is the
 * controlled value, so a mode change driven by the assistant reflects here live.
 */
export const ModeCards = ({ disabled, mode }: ModeCardsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The AI Director is one of the organization modes, an entitlement of its own beside the
  // export itself: the host grants the two independently, and the card reads the one it needs.
  const withOrgModes = useStudioEntitlement("video-organization-modes");

  // The group reports a string; it is read back as the mode it names.
  const onChange = useMemo(
    () =>
      changeTo(cameraModeSchema.options, (next) => {
        void dispatch("studio.video.mode.set", { mode: next });
      }),
    [dispatch],
  );

  const presets = VIDEO_MODES.filter((entry) => !entry.orgOnly);
  // A viewer granted the organization modes may pick the AI Director card; any other sees only
  // the preset modes. The entitlement is the whole condition: a hard-coded `false` beside it
  // hides the card from every viewer, which makes the mode unreachable rather than gated.
  const director = withOrgModes ? VIDEO_MODES.find((entry) => entry.orgOnly) : undefined;

  return (
    <Stack gap="xxs">
      {/* The heading carries the shared section-label treatment every studio
          panel group uses, so the chooser reads like the other rail sections. */}
      <Text variant="section-label">{words.video.mode.groupLabel}</Text>
      <Radio.Group aria-label={words.video.mode.groupLabel} onChange={onChange} value={mode}>
        <Stack gap="xs">
          {presets.map((entry) => (
            <RadioOptionCard
              checked={entry.mode === mode}
              description={words.video.mode[entry.mode].description}
              disabled={disabled}
              glyph={entry.glyph}
              key={entry.mode}
              title={words.video.mode[entry.mode].title}
              value={entry.mode}
            />
          ))}
          {director ? (
            <RadioOptionCard
              checked={director.mode === mode}
              description={words.video.mode[director.mode].description}
              disabled={disabled}
              glyph={director.glyph}
              title={words.video.mode[director.mode].title}
              value={director.mode}
            />
          ) : null}
        </Stack>
        {director ? (
          <Text c="dimmed" mt="xs" size="xs">
            {words.video.mode.directorHint}
          </Text>
        ) : null}
      </Radio.Group>
    </Stack>
  );
};
