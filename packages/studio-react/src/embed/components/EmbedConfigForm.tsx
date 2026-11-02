import { Accordion, ActionIcon, Group, Stack, Text, Tooltip } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";
import {
  EMBED_SECTION_ORDER,
  type EmbedConfig,
  type EmbedConfigFieldKey,
  type EmbedSafetyRules,
  type EmbedSectionId,
  embedSectionFieldKeys,
  sectionFields,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import type { EmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { type DefaultView, DefaultViewControl } from "./DefaultViewControl.js";
import { type EmbedConfigPatch, EmbedFieldControl } from "./EmbedFieldControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "embed", "preferences"] as const;

/**
 * sectionGlyphs pairs each config section with its glyph ROLE, so the accordion
 * controls read with a consistent icon-beside-label rhythm. Hoisted as a module
 * constant since the mapping never changes.
 */
const sectionGlyphs: Record<EmbedSectionId, UiGlyph> = {
  appearance: "appearance",
  collection: "folder",
  controls: "controls",
  layers: "layers",
  profile: "profile",
};

/**
 * ResetTooltipLabel is the two-line label every reset control shows, following the
 * studio's two-line tooltip pattern: a bold title naming the action and a dimmed
 * second line spelling out what it resets to (the organization's defaults, or the plain fit).
 * Hoisted so the section reset and the Default view reset render the identical shape.
 */
const ResetTooltipLabel = ({ description, title }: { description: string; title: string }) => (
  <Stack gap="xxs">
    <Text c="white" fw={600} size="xs">
      {title}
    </Text>
    <Text c="dimmed" size="xs">
      {description}
    </Text>
  </Stack>
);

/**
 * stringArrayKeys names the embed fields whose value is an order-insensitive set (the
 * overlay and terrain allowlists), so the section-at-defaults check compares their
 * contents rather than their order: a reordered but equal allowlist still counts as
 * unchanged. Every other field compares by strict equality.
 */
const stringArrayKeys: ReadonlySet<EmbedConfigFieldKey> = new Set<EmbedConfigFieldKey>([
  "withOverlays",
  "withTerrains",
]);

/**
 * sameContents reports whether two string arrays hold the same elements ignoring
 * order, the comparison the allowlist fields use so a reordered-but-equal list is
 * not treated as a change. Compares by length then a sorted element-wise walk.
 */
const sameContents = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) {
    return false;
  }

  const sortedA = [...a].sort();
  const sortedB = [...b].sort();

  return sortedA.every((value, index) => value === sortedB[index]);
};

/**
 * sectionAtDefaults reports whether every field a section owns already equals its
 * organization default, so the section's reset control can disable itself when there is
 * nothing to reset. The allowlist fields compare order-insensitively; every other
 * field compares by strict equality.
 */
const sectionAtDefaults = (
  section: EmbedSectionId,
  config: EmbedConfig,
  defaults: EmbedConfig,
): boolean => {
  for (const key of embedSectionFieldKeys[section]) {
    if (stringArrayKeys.has(key)) {
      if (!sameContents(config[key] as string[], defaults[key] as string[])) {
        return false;
      }
    } else if (config[key] !== defaults[key]) {
      return false;
    }
  }

  return true;
};

/**
 * sectionResetPatch builds the patch that returns a section's fields to their organization
 * defaults: each field the section owns, read from the resolved defaults. Applying
 * it through onPatch resets only that section, leaving every other section's
 * configured values untouched.
 */
const sectionResetPatch = (section: EmbedSectionId, defaults: EmbedConfig): EmbedConfigPatch => {
  const patch: EmbedConfigPatch = {};
  for (const key of embedSectionFieldKeys[section]) {
    assignField(patch, key, defaults[key]);
  }

  return patch;
};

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
 * EmbedConfigFormProps drive the grouped configuration rail: the live config the
 * controls read and patch, the resolved organization defaults each section's reset returns
 * to (and the disable check compares against), the captured default view with its
 * capture and its reset, the resolved terrain and overlay options the layer controls render
 * from, and the patch callback the per-field controls report through.
 *
 * The form owns no config state itself: the wizard holds the single source of truth and
 * threads it down, so the per-section reset and the live preview both read one config. The
 * iframe size is not a form control: it ships as a fixed default and reads as
 * width/height attributes in the copyable snippet, where a publisher tunes it.
 */
interface EmbedConfigFormProps {
  config: EmbedConfig;
  /** defaultView is the captured per-embed default camera (all-null = no default). */
  defaultView: DefaultView;
  defaults: EmbedConfig;
  layerOptions: EmbedLayerOptions;
  /**
   * onCaptureCamera reads the live preview camera and writes the captured view into the
   * wizard (or leaves it unchanged when the preview is not ready); the default-view
   * control awaits it and shows progress while it is in flight.
   */
  onCaptureCamera: () => Promise<void>;
  /** onDefaultViewReset clears the default view (the plain fit-to-route). */
  onDefaultViewReset: () => void;
  onPatch: (patch: EmbedConfigPatch) => void;
  safetyRules: EmbedSafetyRules | undefined;
}

/**
 * EmbedConfigForm is the grouped configuration body of the wizard rail: a
 * multiple-open Accordion whose sections cluster the EMBED_CONFIG_FIELDS into
 * Appearance, Map controls, Profile panel and Layers, in {@link EMBED_SECTION_ORDER}
 * (each rendering its descriptors through EmbedFieldControl in serializer order), plus a
 * Default view block for the per-embed camera. Every section starts collapsed, so the
 * rail opens compact and the publisher expands only what they want to change. Each
 * section carries a reset control beside its accordion header (an ActionIcon rendered as
 * a sibling of the Accordion.Control, never nested inside it) that returns only that
 * section's fields to the organization defaults and disables itself when the section already
 * equals its defaults; the Default view's reset clears the captured camera. The
 * section-to-field grouping lives in {@link embedSectionFieldKeys} and
 * {@link sectionFields} (asserted to partition the descriptors exactly), so a descriptor
 * added there surfaces in the right section without restating the layout here.
 */
export const EmbedConfigForm = ({
  config,
  defaultView,
  defaults,
  layerOptions,
  onCaptureCamera,
  onDefaultViewReset,
  onPatch,
  safetyRules,
}: EmbedConfigFormProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The default view is "at default" when no channel is captured (the embed opens on
  // the plain fit-to-route), so the reset disables itself exactly then, matching
  // emptyDefaultView's all-null shape.
  const defaultViewAtDefault =
    defaultView.zoom === null &&
    defaultView.bearing === null &&
    defaultView.pitch === null &&
    defaultView.center === null;

  // The Default view block is not an EmbedConfigField group: it carries the per-embed
  // camera (center/zoom/bearing/pitch) the snippet builder threads separately, so it
  // renders its own capture button + read-only readouts rather than partitioning a
  // descriptor. It sits right before Appearance in the rail (the per-embed presentation
  // block), so it is built here and woven into the section sequence below; its header
  // reset clears the captured camera back to the plain fit.
  const defaultViewItem = (
    <Accordion.Item key="defaultView" value="defaultView">
      <Group gap={0}>
        <Accordion.Control flex={1} icon={<Glyph name="default-view" size={iconSizes.xs} />}>
          {words.embed.sections.defaultView}
        </Accordion.Control>
        <Tooltip
          label={
            <ResetTooltipLabel
              description={words.embed.reset.defaultView.description}
              title={words.embed.reset.defaultView.title}
            />
          }
          position="right"
          withinPortal
        >
          <ActionIcon
            aria-label={words.embed.reset.defaultView.title}
            c="dimmed"
            disabled={defaultViewAtDefault}
            mr="xs"
            onClick={onDefaultViewReset}
            variant="subtle"
          >
            <Glyph name="action-reset" size={iconSizes.sm} />
          </ActionIcon>
        </Tooltip>
      </Group>
      <Accordion.Panel>
        <DefaultViewControl onCapture={onCaptureCamera} view={defaultView} />
      </Accordion.Panel>
    </Accordion.Item>
  );

  return (
    <Accordion chevronPosition="right" defaultValue={[]} multiple variant="separated">
      {EMBED_SECTION_ORDER.flatMap((section) => {
        const sectionGlyph = sectionGlyphs[section];
        const atDefaults = sectionAtDefaults(section, config, defaults);

        const sectionItem = (
          <Accordion.Item key={section} value={section}>
            <Group gap={0}>
              <Accordion.Control flex={1} icon={<Glyph name={sectionGlyph} size={iconSizes.xs} />}>
                {words.embed.sections[section]}
              </Accordion.Control>
              <Tooltip
                label={
                  <ResetTooltipLabel
                    description={words.embed.reset.section.description}
                    title={words.embed.reset.section.title}
                  />
                }
                position="right"
                withinPortal
              >
                <ActionIcon
                  aria-label={words.embed.reset.section.title}
                  c="dimmed"
                  disabled={atDefaults}
                  mr="xs"
                  onClick={() => onPatch(sectionResetPatch(section, defaults))}
                  variant="subtle"
                >
                  <Glyph name="action-reset" size={iconSizes.sm} />
                </ActionIcon>
              </Tooltip>
            </Group>
            <Accordion.Panel>
              <Stack gap="sm">
                {sectionFields(section).map((field) => (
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
            </Accordion.Panel>
          </Accordion.Item>
        );

        // Default view sits immediately before Appearance in the rail (the per-embed
        // presentation block), so emit it right before that section's item; every other
        // section emits on its own.
        return section === "appearance" ? [defaultViewItem, sectionItem] : [sectionItem];
      })}
    </Accordion>
  );
};
