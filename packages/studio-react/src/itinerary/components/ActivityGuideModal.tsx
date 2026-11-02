import { Stack, Text, Tooltip, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { useHover } from "@mantine/hooks";
import { type CSSProperties, Fragment, memo, useId, useState } from "react";

import { localizedName } from "@mountaya/elements/i18n";
import type { UiGlyph } from "@mountaya/elements/icons";
import { type Activity, type CategoryActivities, REACHABILITY_GLYPH } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import { iconSizes } from "../../rules/sizing.js";
import { showsFocus } from "../rules/shownFocus.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "itineraryForm"] as const;

/**
 * GuideCapability is one compared capability: the glyph it is drawn with, the key its
 * copy hangs off, and the flag on an activity that decides its mark.
 */
interface GuideCapability {
  glyph: UiGlyph;
  key: "freeline" | "routing" | "zone";
  supported: (activity: Activity) => boolean;
}

/**
 * CAPABILITIES are the three compared columns, in reading order. One array drives both
 * the header and every row, so a column can never head a mark it does not read.
 *
 * Each carries the glyph the studio draws that capability with everywhere else (the
 * route mark on the segment list, the pen on the zone method chooser, the shared
 * reachability mark on the map's context menu), because the header is where the
 * vocabulary the rest of the studio then speaks is taught.
 *
 * A reachability zone is computed by the routing engine (an isochrone or a matrix is a
 * routed query with the destination left open), so it reads off the same flag as
 * auto-routing rather than a second one that could disagree with it. It still earns its
 * column: the zone panel simply omits the activities it cannot serve, which tells a
 * reader nothing about why.
 */
const CAPABILITIES: readonly GuideCapability[] = [
  {
    glyph: "routed",
    key: "routing",
    supported: (activity) => activity.capabilities.directions,
  },
  {
    glyph: "action-draw",
    key: "freeline",
    supported: (activity) => activity.capabilities.linestring,
  },
  {
    glyph: REACHABILITY_GLYPH,
    key: "zone",
    supported: (activity) => activity.capabilities.directions,
  },
];

/**
 * The two hues a capability cell wears: a teal tick where an activity supports it, a dimmed
 * dash where it does not.
 *
 * Styles rather than props: a glyph paints from `currentColor` and takes no colour of its own.
 * Hoisted so each is one object rather than a fresh literal per cell.
 */
const supportedTint = { color: "var(--mantine-color-teal-6)" } satisfies CSSProperties;
const unavailableTint = { color: "var(--mantine-color-dimmed)" } satisfies CSSProperties;

/**
 * CapabilityMarkProps carry one capability cell: whether this activity supports it, and
 * the sentence naming that state for assistive technology. The glyph carries no tooltip
 * of its own, because the row already opens one and two nested tooltips would fight.
 */
interface CapabilityMarkProps {
  hint: string;
  supported: boolean;
}

/**
 * CapabilityMark is one capability cell: a teal check where the activity supports it, a
 * muted dash where it does not.
 *
 * The absent state is a dash rather than a red cross so the eye lands on what each
 * activity CAN do. A red-and-green grid reads as a list of failures, and nothing here is
 * broken: an activity without freehand is not misconfigured, it simply always routes.
 * The two states differ in shape as well as colour, so the column survives without it.
 */
const CapabilityMark = ({ hint, supported }: CapabilityMarkProps) => (
  <span className={"mtya-activity-guide-mark"}>
    {supported ? (
      <Glyph label={hint} name="check" size={iconSizes.sm} style={supportedTint} />
    ) : (
      <Glyph label={hint} name="unavailable" size={iconSizes.sm} style={unavailableTint} />
    )}
  </span>
);

/**
 * ActivityGuideTableProps carry the grouped catalog, the language names resolve in, and
 * the activity currently chosen in the form, whose row reads as held.
 */
interface ActivityGuideTableProps {
  categories: readonly CategoryActivities[];
  language: string;
  selectedActivityId: string | null;
}

/**
 * activityLine reads one activity's line off a copy bank keyed by slug, or an empty string when
 * the bank does not name it. The activity catalog is the backend's, so a deployment can
 * advertise a slug this build carries no wording for. Degrading to the short line alone is the
 * right answer there, and echoing the identifier is not.
 */
const activityLine = (bank: Readonly<Record<string, string>>, slug: string): string =>
  bank[slug] ?? "";

/** The name control keeps the cursor of the row it sits in, which says a detail waits there. */
const nameControlStyle = { cursor: "inherit" } satisfies CSSProperties;

/** ActivityGuideRowProps carry one activity of the guide, its name and whether the form holds it. */
interface ActivityGuideRowProps {
  /** The activity the row compares. */
  readonly activity: Activity;
  /** The activity's name in the reader's language. */
  readonly name: string;
  /** Whether this is the activity the form holds, which the row shows as held. */
  readonly selected: boolean;
}

/**
 * ActivityGuideRow is one activity of the guide: its name, the terrain it is for, and a mark
 * per capability, with the fuller explanation behind it.
 *
 * The explanation shows while the pointer is over the row and while the name holds a focus the
 * browser shows. The name is a control for that reason alone: it has a tab stop, so a keyboard
 * reader reaches each activity's detail, and it is described by the detail whether or not the
 * detail shows. A press on it does nothing.
 *
 * It is memoized on its props: the table maps one over every activity of the catalog, and a row
 * draws again only when its own activity, name or held state moves.
 */
const ActivityGuideRow = memo(function ActivityGuideRow({
  activity,
  name,
  selected,
}: ActivityGuideRowProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const detail = activityLine(words.itineraryForm.activityGuide.detail, activity.slug);
  const detailId = useId();
  const { hovered, ref } = useHover<HTMLDivElement>();
  const [focused, setFocused] = useState(false);

  return (
    <Tooltip
      label={
        <Stack gap="xxs">
          {/* The tooltip's own colour, which inverts with the colour scheme as its background
              does. */}
          <Text fw={600} size="xs">
            {name}
          </Text>
          <Text c="dimmed" size="xs">
            {detail}
          </Text>
        </Stack>
      }
      opened={hovered || focused}
      position="top"
    >
      <div className={"mtya-activity-guide-row"} data-selected={selected || undefined} ref={ref}>
        <UnstyledButton
          aria-describedby={detailId}
          className={"mtya-activity-guide-name"}
          onBlur={() => setFocused(false)}
          onFocus={(event) => setFocused(showsFocus(event.currentTarget))}
          style={nameControlStyle}
        >
          <ActivityIcon size="1.5rem" slug={activity.slug} />
          <Text fw={500} size="sm">
            {name}
          </Text>
        </UnstyledButton>
        <VisuallyHidden id={detailId}>{detail}</VisuallyHidden>

        <Text c="dimmed" className={"mtya-activity-guide-description"} size="xs">
          {activityLine(words.itineraryForm.activityGuide.activity, activity.slug)}
        </Text>

        {CAPABILITIES.map(({ key, supported }) => {
          const has = supported(activity);

          return (
            <CapabilityMark
              hint={
                has
                  ? words.itineraryForm.capability[key].supported
                  : words.itineraryForm.capability[key].unsupported
              }
              key={key}
              supported={has}
            />
          );
        })}
      </div>
    </Tooltip>
  );
});

/**
 * ActivityGuideTable is the guide: one row per activity, and a column per capability, headed
 * once at the top. Each row is a single line so the whole catalog is taken in at a glance, and
 * pointing at a row opens the full explanation of how that activity routes. The short line
 * answers "which terrain", the hover answers "how does it differ from the one above it", which
 * two activities sharing a terrain and differing only in reach cannot convey in a phrase.
 *
 * Each column header defines itself in a few words under its label, which is the whole primer:
 * a column of ticks under the word "Reachability" compares perfectly and defines nothing, and the
 * reader this dialog gets is meeting the vocabulary for the first time (it hangs off the activity
 * chooser), so a paragraph to decode each column would be too much. Definitions sit where they
 * are needed instead.
 *
 * What each activity offers is read from the catalog and from nothing else: every activity
 * `categories` lists takes a row, and its marks are its own `capabilities`.
 */
export const ActivityGuideTable = ({
  categories,
  language,
  selectedActivityId,
}: ActivityGuideTableProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const nameOf = (activity: Activity) => localizedName(activity, language);

  return (
    <div>
      <div className={"mtya-activity-guide-head"}>
        <span />
        <span />
        {CAPABILITIES.map(({ glyph, key }) => (
          <div className={"mtya-activity-guide-head-mark"} key={key}>
            <Glyph name={glyph} size={iconSizes.sm} />
            <Text className={"mtya-activity-guide-head-label"}>
              {words.itineraryForm.capability[key].label}
            </Text>
            <Text className={"mtya-activity-guide-head-gloss"}>
              {words.itineraryForm.capability[key].gloss}
            </Text>
          </div>
        ))}
      </div>

      <div className={"mtya-activity-guide-body"}>
        {categories.map((category) => {
          // A category with no activity heads nothing.
          if (category.children.length === 0) {
            return null;
          }

          return (
            <Fragment key={category.id}>
              <Text className={"mtya-activity-guide-group"} variant="section-label">
                {localizedName(category, language)}
              </Text>

              {category.children.map((activity) => (
                <ActivityGuideRow
                  activity={activity}
                  key={activity.id}
                  name={nameOf(activity)}
                  selected={activity.id === selectedActivityId}
                />
              ))}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
};

/**
 * ACTIVITY_GUIDE_WIDTH is the dialog's width. It is wider than the form default because
 * the answer is a comparison: a name column that never wraps, a terrain phrase that
 * reads on one line, and the three capability columns beside them.
 */
const ACTIVITY_GUIDE_WIDTH = "52.5rem";

/**
 * ActivityGuideModalProps drive the read-only activity guide: the grouped catalog it
 * renders (the same one the chooser is fed, so the guide can never describe a
 * different set), the language every catalog name resolves in, the controlled
 * disclosure, and the activity currently chosen so its row reads as held.
 */
interface ActivityGuideModalProps {
  categories: readonly CategoryActivities[];
  language: string;
  onClose: () => void;
  opened: boolean;
  selectedActivityId: string | null;
}

/**
 * ActivityGuideModal explains how the activities differ, so the choice can be made
 * without leaving the form. It is a read-only reference dialog: it holds no state,
 * dispatches nothing, and its open flag is the caller's, composed from the shared
 * AppModal shell and closed by the single filled Close in its footer.
 *
 * The body is the comparison and nothing else. A reader opens this while mid-choice and
 * gives it seconds, not minutes: one sentence of framing in the header, then a table
 * they can scan. Each capability is defined inside the column header that compares it,
 * which is why no prose sits between the header and the answer.
 */
export const ActivityGuideModal = ({
  categories,
  language,
  onClose,
  opened,
  selectedActivityId,
}: ActivityGuideModalProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <AppModal
      closeLabel={words.actions.close}
      description={words.itineraryForm.activityGuide.description}
      // The reference-guide glyph, matching the link that opens it. NOT the route glyph:
      // that one means "a routing engine" everywhere else, and it appears inside this
      // dialog's own body as the routing capability.
      icon={<Glyph name="guide" size={iconSizes.md} />}
      onClose={onClose}
      opened={opened}
      size={ACTIVITY_GUIDE_WIDTH}
      title={words.itineraryForm.activityGuide.title}
    >
      <ActivityGuideTable
        categories={categories}
        language={language}
        selectedActivityId={selectedActivityId}
      />
    </AppModal>
  );
};
