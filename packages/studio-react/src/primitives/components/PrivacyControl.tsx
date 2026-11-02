import { Group, Input, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { RequiredLabelWithHelp } from "./RequiredLabelWithHelp.js";
import { StudioSegmentedControl } from "./StudioSegmentedControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["privacy"] as const;

/**
 * PrivacyControlProps drive the shared private/public segmented control: the
 * resource it governs (which switches the explanation between the collection,
 * itinerary, and zone wording; the segment labels are the same "Private"/"Public"
 * for all), the current `value` (true = private), the `onChange` the consumer wires
 * to its own store/tool, and `disabled`, which freezes the whole control (an edit
 * dispatch in flight, or a reader who may not change it). The optional `caption`
 * switches the control into its compact form: when set, the resource explanation
 * moves out of the always-visible body and into the label's help tooltip, and the
 * caption renders as a dimmed line below the segments describing where the choice
 * persists. It is passed where Visibility is saved apart from the surface around it
 * (the embed wizard's per-snippet config, the zone form's Save); every other surface
 * omits it and shows the explanation inline. Controlled: the control holds no state
 * of its own, so each surface (the create forms' local state, the import/suggest
 * sessions, the active itinerary or zone in edit) owns the source of truth and this
 * only renders + reports flips.
 */
export interface PrivacyControlProps {
  readonly caption?: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly onChange: (isPrivate: boolean) => void;
  readonly resource: "collection" | "itinerary" | "zone";
  readonly value: boolean;
}

/**
 * PrivacyControl is the one private/public control the itinerary create/edit form, the import
 * shell, the suggest shell, the zone panel, and the embed wizard share, so each reads with the same
 * wording and chrome. It carries a "Visibility" label through an Input.Wrapper, so it reads with
 * the same dimmed/xs label treatment the rest of the form's inputs use. Below the label is the
 * shared StudioSegmentedControl (sized to match the form's other inputs) of two segments, Private
 * (the `visibility-private` padlock) and Public (the `visibility-public` globe), each laid out as
 * an icon beside its label in a centered, no-wrap Group; the label is a plain span so it inherits
 * the control's own label font rather than overriding it.
 *
 * A dimmed explanation switches with both the selected state and the resource. When a `caption` is
 * supplied (the embed wizard, the zone form), the control renders compact: that explanation moves
 * into the label's help tooltip and the caption states the persistence scope below the segments,
 * keeping a setting saved apart from its surface terse among the fields around it. Flipping a
 * segment reports the new boolean through `onChange`; the consumer owns persistence (a local state
 * set on create, a bus dispatch on edit/import/suggest, and behind an acknowledgement on the embed
 * wizard's and the zone form's visibility flips).
 */
export const PrivacyControl = ({
  caption,
  disabled,
  onChange,
  resource,
  value,
}: PrivacyControlProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The explanation switches on the resource AND the selected state.
  const explanation = words.privacy[resource][value ? "privateHint" : "publicHint"];

  // The compact form (the embed wizard passes a caption) relocates the explanation
  // into the label's help tooltip and shows the caption below; every other surface
  // keeps the explanation inline beneath the segments under the plain "Visibility"
  // label.
  const compact = caption !== undefined;

  return (
    <Input.Wrapper
      label={
        compact ? (
          <RequiredLabelWithHelp
            help={
              <Text c="white" size="xs">
                {explanation}
              </Text>
            }
            helpLabel={words.privacy.helpLabel}
            label={words.privacy.label}
          />
        ) : (
          words.privacy.label
        )
      }
      required
      withAsterisk={compact ? false : undefined}
    >
      <Stack gap="xxs">
        <StudioSegmentedControl
          data={[
            {
              label: (
                <Group justify="center">
                  <Glyph name="visibility-private" size={iconSizes.xs} />
                  <span>{words.privacy.private}</span>
                </Group>
              ),
              value: "private",
            },
            {
              label: (
                <Group justify="center">
                  <Glyph name="visibility-public" size={iconSizes.xs} />
                  <span>{words.privacy.public}</span>
                </Group>
              ),
              value: "public",
            },
          ]}
          disabled={disabled}
          onChange={(next) => onChange(next === "private")}
          value={value ? "private" : "public"}
        />

        <Text c="dimmed" size="xs">
          {compact ? caption : explanation}
        </Text>
      </Stack>
    </Input.Wrapper>
  );
};
