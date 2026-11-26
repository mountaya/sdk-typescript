import type { ReactNode } from "react";

import {
  WAYPOINT_SECTIONS,
  type WaypointEditorSection,
  waypointSectionLabel,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import {
  SectionNav,
  type SectionNavEntry,
  SectionTabs,
  sectionPanelId,
  sectionTabId,
} from "../../sections/components/SectionTabs.js";

/** The sections these words come from. */
const SECTIONS = ["waypointDetails"] as const;

/** The editor's sections, in the order its list draws them. Hoisted so the list is one array. */
const SECTION_IDS: readonly WaypointEditorSection[] = WAYPOINT_SECTIONS.map(
  (section) => section.id,
);

/**
 * waypointSectionTabId is the id of a section's tab, and waypointSectionPanelId the id of its
 * panel, under the base id their tabs were given: the shared list's own, typed by the sections
 * a waypoint has.
 */
export const waypointSectionTabId = (baseId: string, section: WaypointEditorSection): string =>
  sectionTabId(baseId, section);

export const waypointSectionPanelId = (baseId: string, section: WaypointEditorSection): string =>
  sectionPanelId(baseId, section);

/** WaypointSectionTabsProps carry the open section, its setter, and the parts laid out inside. */
interface WaypointSectionTabsProps {
  readonly children: ReactNode;
  /** The layout class of the surface: where the list and the panels stand. */
  readonly className: string;
  /**
   * The base id the tabs and their panels are named under, which a surface that draws its own
   * panels reads through {@link waypointSectionTabId} and {@link waypointSectionPanelId}.
   */
  readonly id: string;
  readonly onChange: (section: WaypointEditorSection) => void;
  readonly value: WaypointEditorSection;
}

/**
 * WaypointSectionTabs is the root both waypoint dialogs lay their sections out under: the
 * sections listed down one side, the open one beside them.
 *
 * It is `SectionTabs`, the root every surface laid out in sections shares, over the sections a
 * waypoint has. Only the open section is mounted. A section holds a grid of glyphs, a grid of
 * service tiles or a list of rows, and a reader who came to change a phone number builds none
 * of them.
 */
export const WaypointSectionTabs = ({
  children,
  className,
  id,
  onChange,
  value,
}: WaypointSectionTabsProps) => (
  <SectionTabs
    className={className}
    id={id}
    onChange={onChange}
    sections={SECTION_IDS}
    value={value}
  >
    {children}
  </SectionTabs>
);

/** WaypointSectionNavEntry is one row of the list: a section, and what stands at its end. */
export interface WaypointSectionNavEntry {
  /** How many things the section records. Zero draws no figure. */
  readonly count: number;
  readonly id: WaypointEditorSection;
  /** Whether a field of the section is to correct, which draws a warning in the figure's place. */
  readonly invalid?: boolean | undefined;
}

/** WaypointSectionNavProps carry the rows to list and the base id their tabs are named under. */
interface WaypointSectionNavProps {
  /**
   * The id of a panel this surface draws itself for each section, so a row names the panel it
   * opens. Left out where the panels are Mantine's own, which the rows name by themselves.
   */
  readonly controls?: ((section: WaypointEditorSection) => string) | undefined;
  readonly entries: readonly WaypointSectionNavEntry[];
  /** The base id given to {@link WaypointSectionTabs}. */
  readonly id: string;
  /** The open section, which the list keeps in view where it scrolls sideways. */
  readonly value: WaypointEditorSection;
}

/**
 * WaypointSectionNav lists a waypoint's sections as the rows of a navigation rail: a glyph,
 * the section's name, and what stands at its end.
 *
 * **The end of a row says what the section holds.** A figure counts what the section records,
 * so the sections still empty read at a glance, and a warning takes its place while a field
 * of the section is to correct, which is what says WHERE the field that withholds a save
 * stands. Both are the row's description and not its name: a reader moving by name meets
 * "Contact", and is told the rest after it.
 *
 * The rows are `SectionNav`'s, the list every surface laid out in sections draws, worded here
 * with a waypoint's own section names. It renders inside {@link WaypointSectionTabs}.
 */
export const WaypointSectionNav = ({ controls, entries, id, value }: WaypointSectionNavProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const rows = entries.flatMap((entry): SectionNavEntry<WaypointEditorSection>[] => {
    const glyph = WAYPOINT_SECTIONS.find((section) => section.id === entry.id)?.glyph;
    if (glyph === undefined) {
      return [];
    }

    return [
      {
        glyph,
        id: entry.id,
        label: waypointSectionLabel(words, entry.id),
        status:
          entry.invalid === true
            ? { description: words.waypointDetails.sectionAttention, kind: "attention" }
            : entry.count > 0
              ? {
                  count: entry.count,
                  description: words.waypointDetails.sectionItems(entry.count),
                  kind: "count",
                }
              : undefined,
      },
    ];
  });

  return (
    <SectionNav
      ariaLabel={words.waypointDetails.sectionsLabel}
      controls={controls}
      entries={rows}
      id={id}
      value={value}
    />
  );
};
