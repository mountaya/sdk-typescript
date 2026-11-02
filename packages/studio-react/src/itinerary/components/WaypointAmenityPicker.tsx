import { Box, Checkbox, Stack, Text } from "@mantine/core";

import { WAYPOINT_AMENITY_GROUPS } from "@mountaya/elements/icons";
import { type WaypointAmenity, waypointAmenitySchema } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { iconSizes } from "../../rules/sizing.js";
import { amenityGlyphs } from "../rules/amenityGlyphs.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["amenities", "amenityGroups"] as const;

/**
 * WaypointAmenityPickerProps carry the chosen services and the setter. Controlled: the dialog
 * owns the draft, and everything in it stays local until Save.
 */
interface WaypointAmenityPickerProps {
  disabled?: boolean | undefined;
  onChange: (amenities: WaypointAmenity[]) => void;
  value: WaypointAmenity[];
}

/**
 * amenityOf reads a checkbox group's value back as the service it names. The group hands back
 * strings; every one is a tile's own value, and one the schema does not name is left out.
 */
const amenityOf = (value: string): WaypointAmenity[] => {
  const parsed = waypointAmenitySchema.safeParse(value);

  return parsed.success ? [parsed.data] : [];
};

/**
 * WaypointAmenityPicker is the services multi-select: every amenity as a tile you press, under
 * the section headings the vocabulary partitions itself into.
 *
 * **Tiles in a grid rather than chips in a row**, which is the shape every accommodation and
 * venue product has converged on for this exact job. A wrapped row of chips gives each one a
 * different width and a different place on every render, so choosing several of them means
 * re-reading the row each time; a grid puts every service at a predictable size in a
 * predictable column, and the eye scans down one column instead of tracking a ragged line. The
 * hit target stops being the word, too: the whole tile takes the press, which is what makes
 * this usable on a laptop trackpad at all.
 *
 * `Checkbox.Card` is Mantine's own primitive for it, so the selected state is the theme's accent
 * and the keyboard behaviour is a checkbox's: a reader tabs into the group and picks with space,
 * which a `Chip` built out of a label never quite is.
 *
 * **Sectioned rather than one grid, for the reason the icon picker is.** A long flat set makes
 * the author scan the whole vocabulary every time; grouped by the question being answered (can
 * I eat here, can I get help, can I sleep) they scan one band. The partition comes from
 * `WAYPOINT_AMENITY_GROUPS`, which a test pins as exhaustive and disjoint, so an amenity added
 * to the contract cannot quietly land in no section.
 *
 * A tile carries its glyph as well as its word. The badge above a pin on the profile is the glyph
 * ALONE, so an author choosing from words only would be choosing a picture they never saw.
 */
export const WaypointAmenityPicker = ({
  disabled = false,
  onChange,
  value,
}: WaypointAmenityPickerProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Checkbox.Group onChange={(next) => onChange(next.flatMap(amenityOf))} value={value}>
      <Stack gap="lg">
        {WAYPOINT_AMENITY_GROUPS.map((group) => (
          <Stack gap="xs" key={group.id}>
            <Text c="dimmed" size="xs">
              {words.amenityGroups[group.id]}
            </Text>
            {/* How many tiles a row holds is the stylesheet's (`.mtya-pe-tile-grid`), since it
                reads the studio's width rather than the window's. */}
            <Box className="mtya-pe-tile-grid">
              {group.amenities.map((amenity) => {
                const Glyph = amenityGlyphs[amenity];

                return (
                  <Checkbox.Card
                    className="mtya-pe-tile"
                    disabled={disabled}
                    key={amenity}
                    p="sm"
                    radius="md"
                    value={amenity}
                  >
                    {/* The glyph leads and the indicator closes the row, so a column of tiles
                        reads as pictures down the left and ticks down the right rather than as
                        a column of sentences. */}
                    <Glyph size={iconSizes.sm} />
                    <Text className="mtya-pe-tile-label" size="sm">
                      {words.amenities[amenity]}
                    </Text>
                    <Checkbox.Indicator />
                  </Checkbox.Card>
                );
              })}
            </Box>
          </Stack>
        ))}
      </Stack>
    </Checkbox.Group>
  );
};
