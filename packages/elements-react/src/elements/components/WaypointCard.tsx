import { memo, type ReactNode } from "react";

import { amenityGlyph, type IconProvider, WAYPOINT_FALLBACK_GLYPH } from "@mountaya/elements/icons";
import type { UnitFormatOptions, Waypoint } from "@mountaya/elements/profile";

import {
  useMountayaMarkerIcons,
  useMountayaTokens,
} from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { type UseWaypointCardResult, useWaypointCard } from "../../hooks/useWaypointCard.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import { type ElementStyle, elementStyle } from "../../rules/elementStyle.js";
import type { ElementsStrings } from "../../rules/strings.js";
import { ElementTokenScope } from "../../theme/providers/tokenScope.js";
import { useElementUnits } from "../hooks/elementUnits.js";

/**
 * The sections this element reads: its own, the service vocabulary it names, and `profile` for
 * the one wording every element names an unnamed place by.
 */
const SECTIONS = ["amenities", "profile", "waypointCard"] as const;

/**
 * An override of the words this element renders.
 *
 * The scope {@link useWaypointCard} resolves, because the element IS the hook plus markup: the
 * service names come off `amenities` and the card's own words off `waypointCard`, and a consumer
 * overriding one on the element has to be able to override both. `profile` is beside them for
 * `unlabelledWaypoint`, which heads the card of a place with no name.
 */
export type WaypointCardStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/** The card's own words, as the strings contract carries them. */
type WaypointCardWords = ElementsStrings["waypointCard"];

/**
 * The glyph inside the mark. The disc around it is sized by the stylesheet, which is where a host
 * retunes it.
 */
const MARK_GLYPH_SIZE = 18;

/** The service badge's glyph. Small enough that a dozen of them read as one row of marks. */
const AMENITY_GLYPH_SIZE = 12;

/** SectionProps are one titled block of the card, rendered only when it holds something. */
interface SectionProps {
  readonly children: ReactNode;
  readonly label: string;
}

/**
 * A titled block: a small heading over its rows.
 *
 * Flat blocks rather than disclosures, on purpose. A reader of a card is not looking for a field to
 * change, they are looking for a fact, and a fact behind a disclosure triangle is a fact most
 * readers never find.
 */
const CardSection = ({ children, label }: SectionProps) => (
  <div className="mtya-waypoint-card-section">
    <div className="mtya-waypoint-card-section-label">{label}</div>
    {children}
  </div>
);

/** CardRowProps are one labelled fact: the reader's noun, and the value beside it. */
interface CardRowProps {
  readonly label: string;
  readonly value: ReactNode;
}

/**
 * One labelled fact: the reader's noun on the left, the value on the right.
 *
 * Memoized because the timing, contact and property sections each map a list over it, and a
 * card redrawn on every keystroke of the editor beside it would rebuild every row.
 */
const CardRow = memo(function CardRow({ label, value }: CardRowProps) {
  return (
    <div className="mtya-waypoint-card-row">
      <span className="mtya-waypoint-card-row-label">{label}</span>
      <span className="mtya-waypoint-card-row-value">{value}</span>
    </div>
  );
});

/** WaypointCardBodyProps are what the card's body draws: the facts, and the words over them. */
interface WaypointCardBodyProps {
  readonly card: UseWaypointCardResult;
  readonly icons: IconProvider;
  readonly withPhotos: boolean;
  readonly words: WaypointCardWords;
}

/**
 * The facts a place records, one titled block per kind, each drawn only when it shows some.
 *
 * It draws nothing where no block shows: a place whose one fact has no spelling here (a cut-off
 * with no formatter, a photo whose address is no web address) or whose photos are hidden records
 * something, so neither an empty body nor the line for a place that records nothing states it.
 */
const WaypointCardBody = ({ card, icons, withPhotos, words }: WaypointCardBodyProps) => {
  const showsPhotos = withPhotos && card.photos.length > 0;
  const showsMedia = showsPhotos || card.links.length > 0;
  const showsNothing =
    card.amenities.length === 0 &&
    card.timing.length === 0 &&
    card.contact.length === 0 &&
    !showsMedia &&
    card.properties.length === 0;
  if (showsNothing) {
    return null;
  }

  return (
    <div className="mtya-waypoint-card-body">
      {card.amenities.length === 0 ? null : (
        <CardSection label={words.amenities}>
          <ul className="mtya-waypoint-card-amenities">
            {card.amenities.map((amenity) => (
              <li className="mtya-waypoint-card-amenity" key={amenity.amenity}>
                {/* The NAME where the host has registered no `amenity-*` family, rather
                    than nothing: a badge reading "Water" is a complete answer, and an
                    empty one over a place that genuinely offers it is a rendering fault
                    the host has no way to notice. */}
                <Glyph
                  aria-hidden
                  fallback={null}
                  icons={icons}
                  name={amenityGlyph(amenity.amenity)}
                  size={AMENITY_GLYPH_SIZE}
                />
                {amenity.name}
              </li>
            ))}
          </ul>
        </CardSection>
      )}

      {card.timing.length === 0 ? null : (
        <CardSection label={words.timing}>
          {card.timing.map((row) => (
            <CardRow key={row.label} label={row.label} value={row.value} />
          ))}
        </CardSection>
      )}

      {card.contact.length === 0 ? null : (
        <CardSection label={words.contact}>
          {card.contact.map((row) => (
            <CardRow
              key={row.label}
              label={row.label}
              value={
                row.href === undefined ? (
                  row.value
                ) : (
                  <a
                    href={row.href}
                    {...(row.external === true
                      ? { rel: "noopener noreferrer", target: "_blank" }
                      : {})}
                  >
                    {row.value}
                  </a>
                )
              }
            />
          ))}
        </CardSection>
      )}

      {showsMedia ? (
        <CardSection label={words.media}>
          {showsPhotos ? (
            <div className="mtya-waypoint-card-photos">
              {card.photos.map((photo, position) => (
                /*
                 * The caption doubles as the alt text: an author who wrote one has already said
                 * what the picture shows, and a photo with none is decorative to a reader who
                 * cannot see it, where an empty alt is the honest answer.
                 */
                <img
                  alt={photo.caption ?? ""}
                  className="mtya-waypoint-card-photo"
                  // Two photos may share an address, and each is a child of its own.
                  key={`${position}:${photo.url}`}
                  loading="lazy"
                  src={photo.url}
                />
              ))}
            </div>
          ) : null}
          {card.links.length === 0 ? null : (
            <ul className="mtya-waypoint-card-links">
              {card.links.map((link, position) => (
                // Two links may share an address, and each is a child of its own.
                <li key={`${position}:${link.url}`}>
                  {/* An anchor only for an entry that states an `href`, the address the
                      elements' rule calls a web address. Any other is its label in text, as
                      a contact's website that holds no web address is. */}
                  {link.href === undefined ? (
                    link.label
                  ) : (
                    <a href={link.href} rel="noopener noreferrer" target="_blank">
                      {link.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardSection>
      ) : null}

      {card.properties.length === 0 ? null : (
        <CardSection label={words.properties}>
          {card.properties.map((property) => (
            <CardRow
              key={property.key}
              label={property.label}
              value={
                property.href === undefined ? (
                  property.value
                ) : (
                  <a href={property.href} rel="noopener noreferrer" target="_blank">
                    {property.value}
                  </a>
                )
              }
            />
          ))}
        </CardSection>
      )}
    </div>
  );
};

/**
 * The props of {@link WaypointCard}: the place, and how its card is headed, worded and formatted.
 */
export interface WaypointCardProps {
  readonly className?: string | undefined;
  /**
   * Writes a cut-off's instant, an ISO 8601 string, in the card's timing rows.
   *
   * Without it no cut-off is shown: an instant needs a locale and a time zone, which are the
   * application's. `<ItineraryProfile>` and `<ItineraryWaypointTable>` take the same function.
   */
  readonly formatCutoffAt?: ((iso: string) => string) | undefined;
  /**
   * The level of the heading the card's name is written in, so the card fits the outline of the
   * page it is placed in: `2` under a page's `<h1>`, `4` inside an `<h3>` section. Any other
   * value is read as the default.
   *
   * @default 3
   */
  readonly headingLevel?: 2 | 3 | 4 | 5 | 6 | undefined;
  /**
   * The name shown in the header.
   *
   * Taken as a prop rather than read off the waypoint, because an unnamed place is named by WHERE
   * IT SITS among its siblings ("Water #2"), and only the list holding those siblings can resolve
   * that.
   *
   * @default The waypoint's own name, and for a place with none the strings'
   *   `profile.unlabelledWaypoint`, the wording the profile's pins and the waypoint table use.
   */
  readonly name?: string | undefined;
  /**
   * Whether the card shows its photo grid. `false` hides it, for a card in a column too narrow to
   * show one honestly.
   *
   * @default true
   */
  readonly withPhotos?: boolean | undefined;
  /** Overrides the words this element renders, for this element only. */
  readonly strings?: WaypointCardStrings | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * Units, slope notation and the locale to format in.
   *
   * @default `defaultUnits`, written in the provider's `locale`.
   */
  readonly units?: UnitFormatOptions | undefined;
  /** The place: a `Waypoint`, the element shape, not the wire's own record. */
  readonly waypoint: Waypoint;
}

/**
 * The heading element of each level the card takes. A level no type checked (a script's `1`, `7`
 * or `2.5`) finds none here, and the card heads itself at its default level.
 */
const headingTags: Readonly<Partial<Record<number, "h2" | "h3" | "h4" | "h5" | "h6">>> = {
  2: "h2",
  3: "h3",
  4: "h4",
  5: "h5",
  6: "h6",
};

/**
 * WaypointCard states one place: what it is called, what it is, and everything it records.
 *
 * **It is the surface a reader meets when they click a pin**, and the one an author is shown while
 * they write the place, so the two cannot disagree about what a place says. An embed visitor, a
 * share-link recipient and the studio's own editor all draw this component, which is the whole
 * reason it is published rather than assembled three times.
 *
 * The header is the PLACE rather than the card: the place's own mark in the place's own colour, its
 * name, and beneath it either the author's description or, for the common case of a place captured
 * from a POI and never described, a sentence assembled from what it records. See `waypointHeadline`
 * on `@mountaya/elements/profile`.
 *
 * **Every section renders only when it holds something**, and a place that declares nothing at all
 * says so in one line rather than showing five empty headings.
 *
 * It renders no map and fetches nothing. Give it a waypoint and it draws one; `itineraryWaypoint`
 * on `@mountaya/elements/data` maps a stored record onto that shape, and {@link useWaypointCard}
 * derives the same content for a caller drawing their own.
 *
 * A root like the profile and the tables: it merges the provider's `tokens` into its own style,
 * under its `style` prop, so the `--mtya-waypoint-card-*` properties are set once on the provider.
 */
export const WaypointCard = ({
  className,
  formatCutoffAt,
  headingLevel = 3,
  name,
  strings,
  style,
  units: statedUnits,
  waypoint,
  withPhotos = true,
}: WaypointCardProps) => {
  const { profile, waypointCard: words } = useMountayaScopedStrings(SECTIONS, strings);
  const tokens = useMountayaTokens();
  const icons = useMountayaMarkerIcons();
  const units = useElementUnits(statedUnits);
  const card = useWaypointCard({ formatCutoffAt, strings, units, waypoint });

  const Heading = headingTags[headingLevel] ?? "h3";
  const glyph =
    waypoint.glyph !== undefined && icons.has(waypoint.glyph)
      ? waypoint.glyph
      : WAYPOINT_FALLBACK_GLYPH;

  return (
    // The provider's tokens under the caller's style: the card assigns its own token block, so
    // the inline style is the one place a tree-wide token outranks it, and a per-element
    // `style` still wins over both.
    <ElementTokenScope>
      <article className={cx("mtya-waypoint-card", className)} style={{ ...tokens, ...style }}>
        <header className="mtya-waypoint-card-header">
          {/*
           * The mark the tile server paints on the map, so a reader who clicked a pin meets the
           * same shape in the card that opens. The colour is DATA (an author's own hex), which
           * is why it rides an inline custom property rather than a class.
           */}
          <span
            className="mtya-waypoint-card-mark"
            style={
              waypoint.color === undefined
                ? undefined
                : elementStyle({ "--mtya-waypoint-card-mark-color": waypoint.color })
            }
          >
            <Glyph aria-hidden icons={icons} name={glyph} size={MARK_GLYPH_SIZE} />
          </span>

          <div className="mtya-waypoint-card-identity">
            <Heading className="mtya-waypoint-card-name">
              {name ?? waypoint.name ?? profile.unlabelledWaypoint}
            </Heading>
            {card.headline === null ? null : (
              <p className="mtya-waypoint-card-headline">{card.headline}</p>
            )}
          </div>
        </header>

        {card.empty ? (
          <div className="mtya-waypoint-card-empty">
            <p className="mtya-waypoint-card-empty-title">{words.empty}</p>
            <p className="mtya-waypoint-card-headline">{words.emptyHint}</p>
          </div>
        ) : (
          <WaypointCardBody card={card} icons={icons} withPhotos={withPhotos} words={words} />
        )}
      </article>
    </ElementTokenScope>
  );
};
