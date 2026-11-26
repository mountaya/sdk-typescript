import { Alert, Center, Loader } from "@mantine/core";
import { useCallback, useMemo, useState } from "react";

import { itineraryGeometry, itinerarySegments, itineraryWaypoints } from "@mountaya/elements/data";
import { lucideIconProvider, lucideUiIconProvider } from "@mountaya/elements/icons";
import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";
import { type ElementTokens, MountayaElementsProvider } from "@mountaya/elements-react";
import { ItinerarySegmentTable, ItineraryWaypointTable } from "@mountaya/elements-react/elements";
import type { EmbedConfig, EmbedTableElement, EmbedTableOptions } from "@mountaya/studio";

import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed"] as const;

/**
 * No token of the studio's reaches the table: it is drawn as the elements ship it, which is
 * what a developer who pastes the snippet gets. Hoisted so the provider is handed one object.
 */
const elementDefaults: ElementTokens = {};

/** No service is chosen until a visitor picks one. Hoisted so the list keeps one identity. */
const NO_FILTER: readonly string[] = [];

/**
 * EmbedTablePreviewProps carry the table to draw, the itinerary it reads, and what the
 * publisher set: the tables' own options, and the language and distance units the wizard's
 * configuration holds for every element.
 */
interface EmbedTablePreviewProps {
  readonly element: EmbedTableElement;
  readonly itineraryId: string;
  readonly language: EmbedConfig["preferredLanguage"];
  readonly length: EmbedConfig["preferredUnitLength"];
  readonly options: EmbedTableOptions;
}

/**
 * EmbedTablePreview draws the table a snippet renders: the published element itself, over the
 * itinerary's published version.
 *
 * **It is the element, not a picture of it.** `<ItinerarySegmentTable>` and
 * `<ItineraryWaypointTable>` of `@mountaya/elements-react`, handed the columns, the units and
 * the filter the snippet states, so what a publisher reads here is what a visitor reads on the
 * site the snippet is pasted into.
 *
 * **It reads what a visitor is served.** The published version of the itinerary, through the
 * studio's own read, so a draft the publisher has moved past is not what the table states.
 *
 * **It is drawn as the elements ship it.** The studio themes the elements it mounts and draws
 * their glyphs from its own set; a developer's page does neither. So the preview stands under a
 * provider that hands the table the elements' own tokens and bundled glyphs, the language the
 * publisher chose, and no map: a row under the pointer lights nothing on the studio's map
 * behind the wizard.
 *
 * The service filter is the preview's own to hold, as it is the page's in the snippet: a
 * visitor's choice is no part of what the wizard configures.
 */
export const EmbedTablePreview = ({
  element,
  itineraryId,
  language,
  length,
  options,
}: EmbedTablePreviewProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const formatters = useStudioFormatters();
  const { data, isError } = useStudioItinerary(itineraryId, "published");
  const [filter, setFilter] = useState<readonly string[]>(NO_FILTER);

  // The record as each element takes it: the legs for one table, the places and the line they
  // are projected onto for the other. Mapped once per record, by the elements' own mappings.
  const segments = useMemo(() => (data ? itinerarySegments(data) : undefined), [data]);
  const waypoints = useMemo(() => (data ? itineraryWaypoints(data) : undefined), [data]);
  const geojson = useMemo(() => (data ? itineraryGeometry(data) : null), [data]);

  // Held by identity: the elements compare `units` so, and format every row again on a new one.
  const units = useMemo<UnitFormatOptions>(
    () => ({ ...defaultUnits, language, length }),
    [language, length],
  );

  // An instant needs a time zone, which the studio's formatting seam answers for every other
  // instant on screen. A developer's page states its own, as the snippet says.
  const formatCutoffAt = useCallback(
    (instant: Date) => formatters.formatDateTime(instant),
    [formatters],
  );

  if (isError && data === undefined) {
    return (
      <Center flex={1} p="xl">
        <Alert color="red" maw={420}>
          {words.embed.preview.loadFailed}
        </Alert>
      </Center>
    );
  }

  if (data === undefined) {
    return (
      <Center flex={1} p="xl">
        <Loader />
      </Center>
    );
  }

  return (
    <MountayaElementsProvider
      controlIcons={lucideUiIconProvider}
      language={language}
      map={null}
      markerIcons={lucideIconProvider}
      tokens={elementDefaults}
      uiIcons={lucideUiIconProvider}
    >
      {element === "segment-table" ? (
        <ItinerarySegmentTable columns={options.segmentColumns} segments={segments} units={units} />
      ) : (
        <ItineraryWaypointTable
          columns={options.waypointColumns}
          filter={options.serviceFilter ? filter : NO_FILTER}
          formatCutoffAt={formatCutoffAt}
          geojson={geojson}
          onFilterChange={options.serviceFilter ? setFilter : undefined}
          units={units}
          waypoints={waypoints}
        />
      )}
    </MountayaElementsProvider>
  );
};
