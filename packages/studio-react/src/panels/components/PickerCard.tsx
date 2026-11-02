import { Box, Radio } from "@mantine/core";
import { memo, type ReactNode } from "react";

import { cx } from "@mountaya/elements-react";

import { MarqueeText } from "../../primitives/components/MarqueeText.js";

/**
 * PickerCardProps is the shared per-card surface every picker grid honours. The grid owns the
 * enclosing Radio.Group and the dispatch; the card owns the rendered shape (a media slot on top,
 * a name below, and the click target). `kindSlug`, when given, tags the rendered DOM
 * (`data-testid="picker-card-<kindSlug>-<value>"`) so a locked card or a specific option can be
 * targeted by tests without overloading the value identifier; omitted, no test id is written.
 * `value` stays a free-form string because terrain and overlay slugs come from the layers manifest;
 * the preference grids pass their domain-typed values straight through. `onSelect` is the optional
 * click path the overlay grid needs (Radio.Group's onChange does not fire on a repeat selection);
 * the radio groups otherwise drive selection through onChange.
 */
export interface PickerCardProps {
  readonly children: ReactNode;
  readonly imageMedia?: boolean | undefined;
  readonly kindSlug?: string | undefined;
  readonly locked?: boolean | undefined;
  readonly name: string;
  readonly onSelect?: (() => void) | undefined;
  readonly value: string;
}

/**
 * PickerCardBase is the card every picker grid renders: a media slot on top and the
 * left-aligned localized name below, both inset by the card's padding. The
 * preferences cards hold a left-aligned unit symbol in the media; the layers
 * cards pass `imageMedia` so their thumbnail bleeds out of the padding and
 * touches the top and side edges (a full-width image reads better flush than
 * boxed in); that flag also trims the card's bottom padding (pb) to match the
 * thumbnail's bottom margin, so the caption sits centered below the flush image
 * rather than riding high above the card's full bottom padding. Selection is
 * shown by a thicker primary-color border and a
 * primary-tinted media (not a tinted name), both driven by Mantine's built-in
 * `data-checked` mod, so no floating indicator chip overlays the media: the
 * preferences unit symbol in the media turns primary on the active card while
 * the name keeps its default color (the image media is inert to color). When the
 * card is locked it forwards a `data-locked` attribute to its Mantine root
 * (unknown DOM attrs pass through to the underlying button); the CSS module
 * pairs that with a grayscale filter and a `not-allowed` cursor, so the lock
 * indicator lives once at the section header rather than per card.
 *
 * The name occupies a single row and truncates with an ellipsis at rest. When
 * the name is wider than its card, hovering or focusing the card scrolls it left
 * to reveal the hidden tail, pauses, slides back, and loops while the card holds
 * focus; the travel distance and duration come from the measured overflow so the
 * scroll speed stays constant across names of different lengths. The reveal runs
 * only when the name actually overflows, and a `prefers-reduced-motion` query in
 * the CSS suppresses it entirely, leaving the static ellipsis.
 */
const PickerCardBase = ({
  children,
  imageMedia,
  kindSlug,
  locked,
  name,
  onSelect,
  value,
}: PickerCardProps) => (
  <Radio.Card
    className="mtya-picker-card"
    data-locked={locked ? "true" : undefined}
    data-marquee-host
    data-testid={kindSlug === undefined ? undefined : `picker-card-${kindSlug}-${value}`}
    // An unlocked card passes `undefined` rather than `false`: Mantine drops undefined
    // props before merging its theme defaults, so a card inside a locked surface (the
    // floating panels' shell) still inherits that surface's disabled default instead of
    // overriding it back to enabled.
    disabled={locked || undefined}
    onClick={onSelect}
    p="xs"
    pb={imageMedia ? "xxs" : undefined}
    radius="md"
    value={value}
  >
    <Box
      className={cx(
        "mtya-picker-card-media",
        imageMedia ? "mtya-picker-card-media-image" : undefined,
      )}
    >
      {children}
    </Box>
    {/* The name truncates at rest and, when wider than the card, scrolls to
        reveal its tail while the card (the marquee host) is hovered or focused:
        the shared marquee effect. The name row carries the caption's font; the
        text inside it keeps its medium weight. */}
    <div className="mtya-picker-card-name">
      <MarqueeText className="mtya-picker-card-name-text" text={name}>
        {name}
      </MarqueeText>
    </div>
  </Radio.Card>
);

/**
 * PickerCard is one card of a picker grid: a media slot over a name, as a radio of the
 * enclosing `Radio.Group`.
 *
 * Memoised: the grid cell every picker is built from (glyphs, units, amenities), and a
 * selection change moves one card's `selected` rather than rebuilding the grid.
 */
export const PickerCard = memo(PickerCardBase);
