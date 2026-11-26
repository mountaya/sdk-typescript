import { Stack, Text } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";
import { EMBED_ELEMENTS, type EmbedElement } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { RailSwitcher, type RailSwitcherOption } from "../../sections/components/RailSwitcher.js";

/** The sections these words come from. */
const SECTIONS = ["embed"] as const;

/**
 * The glyph each element is marked with: the embed's own for the map, and for each table the
 * mark of what its rows are, a routed leg or a pinned place.
 */
const elementGlyphs: Record<EmbedElement, UiGlyph> = {
  map: "action-embed",
  "segment-table": "routed",
  "waypoint-table": "pin",
};

/**
 * How wide the list of elements is, in pixels: wider than the rail's own line, so the sentence
 * under each element's name reads on a line or two.
 */
const LIST_WIDTH = 340;

/** ElementMark is an element's glyph on the quiet tile the switcher's line holds a mark in. */
const ElementMark = ({ element }: { element: EmbedElement }) => (
  <span className="mtya-rail-switcher-mark">
    <Glyph name={elementGlyphs[element]} size={iconSizes.xs} />
  </span>
);

/** EmbedElementSwitcherProps carry the element the wizard is open on, and its setter. */
interface EmbedElementSwitcherProps {
  readonly onChange: (element: EmbedElement) => void;
  readonly value: EmbedElement;
}

/**
 * EmbedElementSwitcher heads the embed wizard's rail: which element of the itinerary is being
 * embedded, how it reaches a site, and the way to another one.
 *
 * It is the line the account pages open on an organization and the waypoint editor on a
 * waypoint (`RailSwitcher`), open here on what the sections under it configure. Each row of its
 * list says what the element is and how it is delivered, an iframe or a React component, since
 * that is the difference a publisher has to know before choosing: one is pasted into any page,
 * the other is installed in an application.
 *
 * The switch is the wizard's own state. What was set for an element is kept while another is
 * open, so a publisher moving between them finds each as they left it.
 */
export const EmbedElementSwitcher = ({ onChange, value }: EmbedElementSwitcherProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const options = EMBED_ELEMENTS.map(
    (element): RailSwitcherOption<EmbedElement> => ({
      description: words.embed.elements[element].description,
      id: element,
      mark: <ElementMark element={element} />,
      name: words.embed.elements[element].name,
    }),
  );

  return (
    <Stack gap="xxs">
      <Text px="xxs" variant="section-label">
        {words.embed.elements.label}
      </Text>
      <RailSwitcher
        ariaLabel={words.embed.elements.switcherLabel}
        caption={words.embed.elements[value].caption}
        listLabel={words.embed.elements.label}
        listWidth={LIST_WIDTH}
        mark={<ElementMark element={value} />}
        name={words.embed.elements[value].name}
        onSelect={onChange}
        options={options}
        overflow="wrap"
        value={value}
      />
    </Stack>
  );
};
