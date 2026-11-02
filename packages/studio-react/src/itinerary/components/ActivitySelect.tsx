import { Anchor, Group, Select, Stack, Text, Tooltip } from "@mantine/core";
import { useId, useMemo } from "react";

import type { ActivitySlug, CategoryActivities } from "@mountaya/client";
import { localizedName } from "@mountaya/elements/i18n";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import { FieldLabel } from "../../primitives/components/FieldLabel.js";
import { INPUT_LABEL_MARGIN_BOTTOM, iconSizes } from "../../rules/sizing.js";
import { useActivityGuide } from "../providers/ActivityGuideProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["itineraryForm"] as const;

/**
 * ActivitySelectProps drive the activity chooser. `categories` is the grouped catalog
 * the catalog query returns; `language` localizes every label; `value` is the selected
 * activity id (null before the user picks one on a fresh itinerary). `onChange` fires
 * with the chosen activity id. `locked` disables the control and shows the lock
 * affordance: it is set once an itinerary exists, because the activity drives routing
 * and recommendations and cannot change after creation. The guide link carries a
 * second, run-scoped lock of its own (see {@link ActivitySelect}).
 */
interface ActivitySelectProps {
  /**
   * Narrows the offered activities to those carrying a capability. A surface that
   * can only work with routed activities passes "directions", so an activity with
   * no routing profile is never offered, rather than being offered, chosen, and
   * then rejected by the backend. Omitted, every catalog activity is offered.
   */
  capability?: "directions" | undefined;
  categories: readonly CategoryActivities[];
  language: string;
  locked: boolean;
  onChange: (activityId: string | null) => void;
  value: string | null;
}

/**
 * ActivitySelect is the activity chooser: the outdoor activity types grouped by their
 * category, each label localized to the active language and prefixed with the same
 * tinted activity badge the itinerary list rows show. The activity is required and
 * editable only while creating (it feeds the create tool), because it determines the
 * routing engine and the recommendations the studio offers; once the itinerary exists
 * the control is disabled and shows a lock icon with a tooltip explaining why. The
 * grouped data and the id→slug index are derived during render from the catalog the
 * parent passes in. The itinerary form, the import, the suggest form and the zone form
 * share it, so the badges land on every surface.
 *
 * The label is composed here rather than passed to the Select, so the guide link can
 * sit at the row's right edge as the label's SIBLING: Mantine renders the `label` prop
 * inside an htmlFor-associated `<label>`, where a link would both open the select on
 * click and join the select's accessible name. An explicit useId + htmlFor keeps the
 * association the label prop would have given, and the label row reproduces the
 * theme's own label treatment (dimmed, xs, medium, the shared label-to-input gap),
 * which a hand-composed label does not inherit.
 *
 * The guide itself belongs to ActivityGuideProvider, which renders the one dialog
 * for the studio; this control only asks it to open. That is a deliberate carve-out
 * from the tool-bus invariant: the line in this studio is the useUiStore boundary,
 * and a modal whose open flag lives in that store is opened by a tool. This one is
 * read-only and its flag never enters the store, so it takes no tool, no store field
 * and no zIndex. An agent that opens it would need a store field and an open/close
 * tool pair.
 */
export const ActivitySelect = ({
  capability,
  categories,
  language,
  locked,
  onChange,
  value,
}: ActivitySelectProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const selectId = useId();
  // The guide's open flag lives with the provider that renders the one dialog, so
  // the chooser, the import fork and the add-segment menu all reach the same
  // explanation rather than each hiding its own words.
  const { openFor: openGuideFor } = useActivityGuide();
  // The guide is read-only, but it is a dialog over the workspace: raising one mid-run
  // puts a modal between the user and the run they are watching, so the link goes inert
  // with every other studio control. The Select beside it locks on `locked` already.
  const agentDriving = useAgentDriving();

  // The offered options, narrowed to the requested capability and with any group
  // that empties out dropped: an empty category header offers nothing and reads
  // as a bug.
  const data = useMemo(
    () =>
      categories
        .map((category) => ({
          group: localizedName(category, language),
          items: category.children
            .filter((activity) => capability === undefined || activity.capabilities[capability])
            .map((activity) => ({
              label: localizedName(activity, language),
              value: activity.id,
            })),
        }))
        .filter((group) => group.items.length > 0),
    [capability, categories, language],
  );

  // Index every activity id to its slug so an option (keyed by id) and the
  // selected value can resolve the badge glyph in O(1). The slug is the
  // ActivityIcon's key, so an id absent from the catalog (a stale value while the
  // catalog reloads) simply renders no badge rather than guessing one.
  const slugById = useMemo(() => {
    const map = new Map<string, ActivitySlug>();
    for (const category of categories) {
      for (const activity of category.children) {
        map.set(activity.id, activity.slug);
      }
    }

    return map;
  }, [categories]);

  const selectedSlug = value === null ? undefined : slugById.get(value);

  return (
    // The Stack gap is the theme's own label-to-input gap, so this hand-composed label
    // row sits at the exact rhythm every other field's label does.
    <Stack gap={INPUT_LABEL_MARGIN_BOTTOM}>
      {/* The shared FieldLabel drops its own bottom margin: the Stack already owns the
          gap down to the input, and the margin would both double that gap and sit the
          label text a few pixels above the guide link's centre line. */}
      <Group align="center" justify="space-between" wrap="nowrap">
        <FieldLabel htmlFor={selectId} required>
          {words.itineraryForm.activityLabel}
        </FieldLabel>
        {/* An Anchor carries no disabled treatment of its own, so the run lock dims it
            to the helper-text hue alongside the native disabled attribute: the link
            stays legible but plainly not actionable. */}
        <Anchor
          c={agentDriving ? "dimmed" : undefined}
          component="button"
          disabled={agentDriving}
          // The guide holds the row of the activity this chooser holds, which is the form's
          // own choice and may be neither the open itinerary's nor a staged draft's.
          onClick={() => openGuideFor(value)}
          size="xs"
          type="button"
        >
          {/* The link carries the glyph the guide's own header wears, so the dialog
              reads as this link's surface rather than an unrelated one. An Anchor has
              no leftSection, so the pair is composed inline. */}
          <Group component="span" gap="xxs" wrap="nowrap">
            <Glyph name="guide" size={iconSizes.xs} />
            {words.itineraryForm.activityGuide.trigger}
          </Group>
        </Anchor>
      </Group>

      <Select
        allowDeselect={false}
        data={data}
        disabled={locked}
        id={selectId}
        leftSection={selectedSlug ? <ActivityIcon size="1.5rem" slug={selectedSlug} /> : undefined}
        onChange={onChange}
        placeholder={words.itineraryForm.activityPlaceholder}
        renderOption={({ option }) => {
          const slug = slugById.get(option.value);

          // A known slug shows the badge beside the label, matching the itinerary
          // list row chrome; an unknown one (a stale id mid-reload) falls back to
          // the label alone so the option still reads.
          // `inherit` on both branches: a Combobox option is already sized by its Select, so a
          // Text with a size of its own drew the options a step above the closed input they
          // drop out of. The same rule the organization picker's option row follows.
          if (!slug) {
            return <Text inherit>{option.label}</Text>;
          }

          return (
            <Group>
              <ActivityIcon size="1.5rem" slug={slug} />
              <Text inherit>{option.label}</Text>
            </Group>
          );
        }}
        required
        rightSection={
          locked ? (
            <Tooltip label={words.itineraryForm.activityLocked}>
              {/* The span is the tooltip TARGET, and it has to be: the published glyph draws an
                  svg and forwards nothing, so a floating-ui trigger has no ref to hold and no
                  hover to hear. It carries the accessible name too, since a bare svg a tooltip
                  only describes is not reliably announced. */}
              <span aria-label={words.itineraryForm.activityLocked} role="img">
                <Glyph name="locked" size={iconSizes.xs} />
              </span>
            </Tooltip>
          ) : undefined
        }
        value={value}
      />
    </Stack>
  );
};
