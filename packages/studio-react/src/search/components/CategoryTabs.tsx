import { Badge, Group, Tabs } from "@mantine/core";
import type { ReactNode } from "react";

import type { SearchSection, SearchTargetName } from "@mountaya/elements/search";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["search"] as const;

/**
 * categoryIcon maps a category id to its glyph ROLE, so the rail reads with the studio's
 * established iconography rather than its own vocabulary. Four reuse the exact role the
 * same resource already wears elsewhere in the studio: `itinerary` (the create-itinerary /
 * segment mark), `pin` (the POI marker, which the POI overlay and waypoint default both
 * draw POIs with), `zone` (the sidenav "define a zone" action), and `folder` (the
 * manage-collections glyph). Trails & roads and places have no role anywhere else, so they
 * take fitting, distinct ones: `directions` for the trail/road wayfinding sense, and `place`
 * for a located result, kept visually distinct from the plain POI `pin`. Centralised so a
 * tab picks its glyph by lookup rather than a switch.
 */
const categoryIcon: Record<SearchTargetName, (size: number) => ReactNode> = {
  collections: (size) => <Glyph name="folder" size={size} />,
  itineraries: (size) => <Glyph name="itinerary" size={size} />,
  places: (size) => <Glyph name="place" size={size} />,
  pois: (size) => <Glyph name="pin" size={size} />,
  ways: (size) => <Glyph name="directions" size={size} />,
  zones: (size) => <Glyph name="zone" size={size} />,
};

/**
 * CategoryTabsProps wire the vertical category rail. activeId may be null when no
 * category is selected (every section still loading); onActiveChange flips the
 * active section as the user clicks a tab or the owner picks the first non-empty
 * section. children is the active category's results body, rendered in the panel
 * to the rail's right so the dropdown reads as two columns: categories left,
 * results right. A settled-empty category is non-selectable (its tab is disabled) but
 * still shows its 0 count so the rail reads consistently across the categories.
 */
interface CategoryTabsProps {
  activeId: SearchTargetName | null;
  children: ReactNode;
  onActiveChange: (id: SearchTargetName) => void;
  sections: readonly SearchSection[];
}

/**
 * tabDisabled returns true when the section is settled with zero rows: the category
 * genuinely produced nothing for this query, so its tab is non-selectable. Loading and
 * errored sections stay enabled so the user can reach the skeleton or retry inside the
 * panel.
 */
const tabDisabled = (section: SearchSection): boolean =>
  section.state.kind === "settled" && section.results.length === 0;

/**
 * CategoryTabs renders the result categories as a vertical rail on the left with
 * the active category's results in the panel on the right: a two-column dropdown
 * where the left column is the category list (Places, Points of interest and the rest) and
 * the right column is the rows. Each tab carries its icon, localised label, and a
 * count badge, including 0 for a category with no results; a settled-empty category's
 * tab is disabled (non-selectable) while still showing its 0 count at full strength (the
 * CSS un-dims a disabled tab) so a 0 reads identically to any other count. The rail is
 * the only place the user reaches a category; the panel body the parent composes is
 * what shows the actual rows.
 */
export const CategoryTabs = ({
  activeId,
  children,
  onActiveChange,
  sections,
}: CategoryTabsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Tabs
      classNames={{
        list: "mtya-search-tabs-list",
        panel: "mtya-search-tabs-panel",
        root: "mtya-search-tabs",
        tab: "mtya-search-tabs-tab",
      }}
      onChange={(value) => {
        // Mantine hands the value back as a string: the section that carries it names it.
        const picked = sections.find((section) => section.id === value);
        if (picked) {
          onActiveChange(picked.id);
        }
      }}
      orientation="vertical"
      value={activeId}
      variant="default"
    >
      <Tabs.List>
        {sections.map((section) => {
          const label = words.search.category[section.id];
          const count = section.results.length;
          // A settled section shows its result count, including 0, so an empty category
          // reads as "searched, nothing here" rather than a blank slot. Its tab is
          // disabled (non-selectable), but the count badge renders at full strength (the
          // CSS un-dims a disabled tab) so a 0 reads identically to any other count. A
          // still-loading or errored section shows no badge (the panel body carries that
          // state instead).
          const settled = section.state.kind === "settled";

          return (
            // Named by its content, the label and the count, so a screen reader hears the
            // count the rail exists to show.
            <Tabs.Tab
              disabled={tabDisabled(section)}
              key={section.id}
              leftSection={categoryIcon[section.id](iconSizes.sm)}
              rightSection={
                // A fixed-width slot reserves the badge column on every tab so a
                // counted tab and an uncounted one are the same width, keeping the
                // rail's intrinsic width constant whichever categories produced
                // results for this query.
                <span className={"mtya-search-tabs-badge"}>
                  {settled ? <Badge color="gray">{count}</Badge> : null}
                </span>
              }
              value={section.id}
            >
              {/* The label stays on one line so the rail keeps a stable width
                  rather than reflowing on the longer category names. */}
              <Group gap="xxs">{label}</Group>
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
      {activeId ? <Tabs.Panel value={activeId}>{children}</Tabs.Panel> : null}
    </Tabs>
  );
};
