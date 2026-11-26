import { ActionIcon, Stack, Text, Tooltip } from "@mantine/core";

import {
  type EmbedConfig,
  type EmbedConfigFieldKey,
  type EmbedElement,
  type EmbedSafetyRules,
  type EmbedSectionId,
  embedElementSectionFields,
  embedSectionChanges,
  isEmbedTableElement,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { SectionHead } from "../../sections/components/SectionHead.js";
import type { EmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { type DefaultView, DefaultViewControl } from "./DefaultViewControl.js";
import { type EmbedConfigPatch, EmbedFieldControl } from "./EmbedFieldControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "embed", "preferences"] as const;

/** EmbedSectionResetProps carry what a section's reset says, and whether it has anything to do. */
interface EmbedSectionResetProps {
  /** What the reset returns the section to, on the tooltip's second line. */
  readonly description: string;
  /** Whether the section already stands at what the reset returns it to. */
  readonly disabled: boolean;
  readonly onClick: () => void;
  /** The reset's name: the tooltip's first line, and the button's accessible name. */
  readonly title: string;
}

/**
 * EmbedSectionReset is the one act a section's heading ends on: returning what the section
 * holds to its defaults.
 *
 * Its tooltip follows the studio's two-line pattern, a bold title naming the act over a dimmed
 * line spelling out what it returns to, so every section's reset reads as the same control. It
 * is disabled while the section already stands at its defaults: there is nothing to return to,
 * and a live reset that changes nothing teaches nothing.
 */
export const EmbedSectionReset = ({
  description,
  disabled,
  onClick,
  title,
}: EmbedSectionResetProps) => (
  <Tooltip
    label={
      <Stack gap="xxs">
        <Text c="white" fw={600} size="xs">
          {title}
        </Text>
        <Text c="dimmed" size="xs">
          {description}
        </Text>
      </Stack>
    }
    position="bottom-end"
    withinPortal
  >
    <ActionIcon
      aria-label={title}
      c="dimmed"
      disabled={disabled}
      onClick={onClick}
      variant="subtle"
    >
      <Glyph name="action-reset" size={iconSizes.sm} />
    </ActionIcon>
  </Tooltip>
);

/**
 * assignField writes one field's value into a patch under its own key: the key's type ties the
 * value to it, so the patch only ever names a real field with a value of that field's type.
 */
const assignField = <TKey extends EmbedConfigFieldKey>(
  patch: EmbedConfigPatch,
  key: TKey,
  value: EmbedConfig[TKey],
): void => {
  patch[key] = value;
};

/**
 * EmbedConfigFormProps drive one group of the embed's configuration: the group, the element
 * whose section it is, the live config the controls read and patch, the resolved organization
 * defaults the reset returns to (and the changed count compares against), the resolved terrain
 * and overlay options the layer controls render from, and the patch callback the per-field
 * controls report through.
 *
 * The form owns no config state itself: the wizard holds the single source of truth and
 * threads it down, so the reset and the live preview both read one config. The iframe size is
 * not a form control: it ships as a fixed default and reads as width/height attributes in the
 * copyable snippet, where a publisher tunes it.
 */
interface EmbedConfigFormProps {
  config: EmbedConfig;
  defaults: EmbedConfig;
  /** The element whose section this is, which decides the fields the group shows. */
  element: EmbedElement;
  layerOptions: EmbedLayerOptions;
  onPatch: (patch: EmbedConfigPatch) => void;
  safetyRules: EmbedSafetyRules | undefined;
  section: Exclude<EmbedSectionId, "collection">;
}

/**
 * EmbedConfigForm is one section of an embed's configuration: its heading, then the fields the
 * open element reads of that group, each drawn through EmbedFieldControl in serializer order.
 *
 * The heading says what the section is and, in one sentence, what it changes, and ends on the
 * section's reset, which returns only this section's fields to the organization's defaults and
 * disables itself when the section already equals them. The section-to-field grouping lives in
 * `@mountaya/studio` (asserted to partition the descriptors exactly), and which of a group's
 * fields an element reads is decided there too, so a descriptor added there surfaces in the
 * right section of the right element without restating the layout here.
 */
export const EmbedConfigForm = ({
  config,
  defaults,
  element,
  layerOptions,
  onPatch,
  safetyRules,
  section,
}: EmbedConfigFormProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const fields = embedElementSectionFields(element, section);
  const changes = embedSectionChanges(element, section, config, defaults);

  // The reset patch: each field the element reads of this section, at its organization
  // default. Applying it resets this section alone, and leaves a field another element reads
  // of the same group where it stands.
  const reset = () => {
    const patch: EmbedConfigPatch = {};
    for (const field of fields) {
      assignField(patch, field.key, defaults[field.key]);
    }

    onPatch(patch);
  };

  return (
    <Stack gap="lg">
      <SectionHead
        action={
          <EmbedSectionReset
            description={words.embed.reset.section.description}
            disabled={changes === 0}
            onClick={reset}
            title={words.embed.reset.section.title}
          />
        }
        description={
          section === "appearance" && isEmbedTableElement(element)
            ? words.embed.sectionHelp.appearanceTable
            : words.embed.sectionHelp[section]
        }
        title={words.embed.sections[section]}
      />
      <Stack gap="sm">
        {fields.map((field) => (
          <EmbedFieldControl
            config={config}
            field={field}
            key={field.key}
            layerOptions={layerOptions}
            onPatch={onPatch}
            safetyRules={safetyRules}
          />
        ))}
      </Stack>
    </Stack>
  );
};

/**
 * EmbedDefaultViewSectionProps drive the default-view section: the captured view (or all-null),
 * the capture that reads the live preview's camera, and the reset that clears the view.
 */
interface EmbedDefaultViewSectionProps {
  /** defaultView is the captured per-embed default camera (all-null = no default). */
  defaultView: DefaultView;
  /**
   * onCaptureCamera reads the live preview camera and writes the captured view into the
   * wizard (or leaves it unchanged when the preview is not ready); the default-view
   * control awaits it and shows progress while it is in flight.
   */
  onCaptureCamera: () => Promise<void>;
  /** onDefaultViewReset clears the default view (the plain fit-to-route). */
  onDefaultViewReset: () => void;
}

/**
 * EmbedDefaultViewSection is the map's default-view section: its heading, then the capture.
 *
 * It is not an EmbedConfigField group: it carries the per-embed camera (center, zoom, bearing
 * and pitch) the snippet builder threads separately, so it draws a capture button and read-only
 * readouts rather than a descriptor's control. Its heading ends on the reset that clears the
 * captured camera back to the plain fit, disabled while no view is captured.
 */
export const EmbedDefaultViewSection = ({
  defaultView,
  onCaptureCamera,
  onDefaultViewReset,
}: EmbedDefaultViewSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The default view is "at default" when no channel is captured (the embed opens on the
  // plain fit-to-route), so the reset disables itself exactly then.
  const atDefault =
    defaultView.zoom === null &&
    defaultView.bearing === null &&
    defaultView.pitch === null &&
    defaultView.center === null;

  return (
    <Stack gap="lg">
      <SectionHead
        action={
          <EmbedSectionReset
            description={words.embed.reset.defaultView.description}
            disabled={atDefault}
            onClick={onDefaultViewReset}
            title={words.embed.reset.defaultView.title}
          />
        }
        description={words.embed.defaultView.help}
        title={words.embed.sections.defaultView}
      />
      <DefaultViewControl onCapture={onCaptureCamera} view={defaultView} />
    </Stack>
  );
};
