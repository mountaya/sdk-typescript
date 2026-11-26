import { formattedInstant } from "./instant.js";
import type {
  WaypointDetails,
  WaypointLinkDetail,
  WaypointPhotoDetail,
  WaypointPropertyDetail,
} from "./sections.js";
import { formatDistance, formatDuration, formatNumber, type UnitFormatOptions } from "./units.js";
import { isWebAddress } from "./webAddress.js";

/**
 * NUMBER_FIELD_FRACTION_DIGITS is how many decimals a `number` field keeps at most.
 *
 * `Intl`'s own ceiling for a plain number, stated because {@link formatNumber} rounds to a whole
 * number unless told otherwise, and an author's `2.5` is not `3`.
 */
const NUMBER_FIELD_FRACTION_DIGITS = 3;

/**
 * SUMMARY_SEPARATOR parts the summary's two clauses.
 *
 * The same middot the itinerary rows and the profile chips already use to hold two unrelated
 * facts on one line, so a place's summary reads as another measurement line rather than as a new
 * punctuation convention.
 */
const SUMMARY_SEPARATOR = " · ";

/**
 * WaypointCardStringsLike is the copy this module reads, stated structurally.
 *
 * A local interface rather than an import from `../../i18n`: this entry point is the one a port
 * reimplements and a renderer-free consumer installs, and a maths module that imported the copy
 * bundle would put every language's strings into the graph of a formatting rule. The shipped
 * bundle satisfies this shape; a consumer passing their own only has to match it.
 */
export interface WaypointCardStringsLike {
  /** One name per service, keyed by the wire's own vocabulary. */
  readonly amenities: Readonly<Record<string, string>>;
  readonly waypointCard: {
    readonly address: string;
    readonly amenities: string;
    readonly booking: string;
    readonly contact: string;
    readonly cutoff: string;
    readonly email: string;
    readonly empty: string;
    readonly emptyHint: string;
    readonly media: string;
    readonly openingHours: string;
    readonly phone: string;
    readonly properties: string;
    readonly stop: string;
    /** The clauses the one-line summary is assembled from. */
    readonly summary: {
      readonly cutoffAt: (moment: string) => string;
      readonly openingHours: (hours: string) => string;
      readonly stop: (elapsed: string) => string;
    };
    readonly timing: string;
    readonly website: string;
  };
}

/**
 * amenityName names a service for a reader, and answers the value the itinerary carries where
 * the names hold none for it.
 *
 * The lookup can miss by design. A waypoint's `amenities` is a list of plain strings: the
 * vocabulary is named and not closed, so an itinerary served by a deployment newer than the
 * names carries a value with no translation, and `hot-meal` is a better label than nothing.
 *
 * It is the one lookup behind every surface that names a service: a badge stack, a table's cell
 * and its filter chips, and a card.
 *
 * @param names One name per service, keyed by the wire's own vocabulary: the `amenities`
 *   section of a strings bundle.
 * @param amenity The value the itinerary carries.
 * @returns The name `names` holds under `amenity` as an entry of its own, so a value spelled as
 *   an inherited property (`constructor`, `toString`) is answered as itself, and `amenity` where
 *   it holds none.
 *
 * @example
 * ```ts
 * import { amenityName } from "@mountaya/elements/profile";
 *
 * amenityName({ water: "Water" }, "water"); // "Water"
 * amenityName({ water: "Water" }, "hot-meal"); // "hot-meal"
 * ```
 */
export const amenityName = (names: Readonly<Record<string, string>>, amenity: string): string =>
  Object.hasOwn(names, amenity) ? (names[amenity] ?? amenity) : amenity;

/**
 * waypointSummaryTiming picks the ONE timing fact the summary states, or nothing.
 *
 * Opening hours, then the cut-off, then the planned stop. A cut-off is an instant, and it is
 * stated only where the caller can spell one (`formatCutoffAt`): an instant needs a time zone the
 * caller holds. With no spelling the clause falls through to the stop.
 *
 * One clause and not three: a hut can record hours, a cut-off and a stop at once, and a line
 * stating every one of them is the inventory this summary exists to not be. The rest is labelled
 * in full on the card's own timing rows a few pixels below.
 */
const waypointSummaryTiming = (
  details: WaypointDetails,
  words: WaypointCardStringsLike["waypointCard"]["summary"],
  units: Pick<UnitFormatOptions, "language">,
  formatCutoffAt?: (instant: Date) => string,
): string | null => {
  const openingHours = details.contact?.openingHours;
  if (openingHours !== undefined && openingHours !== "") {
    return words.openingHours(openingHours);
  }

  const cutoffAt = details.timing?.cutoffAt;
  if (cutoffAt !== undefined && formatCutoffAt !== undefined) {
    return words.cutoffAt(formattedInstant(cutoffAt, formatCutoffAt));
  }

  // A stop that rounds to no minute has no spelling, and a clause around none is a bare word.
  const stop = formatDuration(details.timing?.stopDuration, units);

  return stop === "" ? null : words.stop(stop);
};

/**
 * waypointSummary is what a place says about itself in one line, when its author wrote no
 * description.
 *
 * **It exists because the description is optional and the header is not.** A card about a place
 * states its name and then a line under it; with no description, the fallback for that line is
 * the word "details", which tells a reader nothing they did not already know from having clicked
 * the pin.
 *
 * **Two clauses at most: whether it is EQUIPPED, and WHEN it can be used.** Naming the services
 * one by one ("Water, Hot meal and Medical post and 6 more") spends the whole line on a list
 * the card repeats as badges directly underneath, in the same order, with the glyphs. The word
 * alone answers what a reader scanning a dozen places is actually asking, and leaves room for
 * the fact they cannot get anywhere else at a glance.
 *
 * `formatCutoffAt` is the caller's, on `ItineraryProfileCutoffs`' precedent: a wall-clock instant
 * needs a time zone, and an element cannot know the reader's. Without it the summary states no
 * cut-off and the clause falls through to the stop.
 */
export const waypointSummary = (
  details: WaypointDetails | undefined,
  copy: WaypointCardStringsLike,
  units: Pick<UnitFormatOptions, "language">,
  formatCutoffAt?: (instant: Date) => string,
): string | null => {
  if (details === undefined) {
    return null;
  }

  const clauses: string[] = [];

  // The category, not its members. `amenities` is the same word the card heads that section
  // with, read from the same key, so the line and the block under it cannot disagree.
  if ((details.amenities ?? []).length > 0) {
    clauses.push(copy.waypointCard.amenities);
  }

  const timing = waypointSummaryTiming(details, copy.waypointCard.summary, units, formatCutoffAt);
  if (timing !== null) {
    clauses.push(timing);
  }

  return clauses.length === 0 ? null : clauses.join(SUMMARY_SEPARATOR);
};

/**
 * waypointHeadline is the line a card states under a place's name: what its author WROTE about
 * it, or failing that what the place's own record says.
 *
 * The precedence runs one way only. A description is the author's own sentence and always wins,
 * even a terse one, because an author who wrote "closed in winter" chose that over anything a
 * summary could have assembled. The summary stands in when they wrote nothing, which is the
 * common case for a place captured from a POI rather than typed out by hand.
 */
export const waypointHeadline = (
  details: WaypointDetails | undefined,
  copy: WaypointCardStringsLike,
  units: Pick<UnitFormatOptions, "language">,
  formatCutoffAt?: (instant: Date) => string,
): string | null => {
  const description = details?.description?.trim() ?? "";

  return description === "" ? waypointSummary(details, copy, units, formatCutoffAt) : description;
};

/** One labelled fact a card states: the reader's noun, and the value beside it. */
export interface WaypointCardRow {
  readonly label: string;
  readonly value: string;
}

/**
 * waypointTimingRows is when a place can be used, as labelled lines.
 *
 * Every duration arrives in seconds and leaves in the reader's own units through
 * `formatDuration`, which is the same seam the tables print a leg's duration with, so a stop of
 * 1200 reads the same here as everywhere else in the product rather than as a second convention.
 *
 * A stop of no time, or of under thirty seconds, rounds to no minute and takes no row, as it
 * takes no clause in {@link waypointSummary}: a label beside an empty value states nothing.
 */
export const waypointTimingRows = (
  details: WaypointDetails | undefined,
  copy: WaypointCardStringsLike,
  units: Pick<UnitFormatOptions, "language">,
  formatCutoffAt?: (instant: Date) => string,
): readonly WaypointCardRow[] => {
  const words = copy.waypointCard;
  const timing = details?.timing;
  const rows: WaypointCardRow[] = [];

  if (timing === undefined) {
    return rows;
  }

  if (timing.cutoffAt !== undefined && formatCutoffAt !== undefined) {
    rows.push({ label: words.cutoff, value: formattedInstant(timing.cutoffAt, formatCutoffAt) });
  }
  // A stop that rounds to no minute has no value to state, so it takes no row.
  const stop = formatDuration(timing.stopDuration, units);
  if (stop !== "") {
    rows.push({ label: words.stop, value: stop });
  }

  return rows;
};

/** WaypointContactRow is a contact line, plus the href a reader can act on it through. */
export interface WaypointContactRow extends WaypointCardRow {
  /** Set where the value is actionable: a phone, an email, a URL. */
  readonly href?: string | undefined;
  /** True for an href that leaves the page, which a renderer opens in a new context. */
  readonly external?: boolean | undefined;
}

/**
 * webAddressRow states one of a place's two addresses, as a link only where it is one.
 *
 * The read-side rule {@link waypointPropertyIsLink} holds a custom field to, for the reason it
 * gives: a renderer handed an `href` draws an anchor, so a value {@link isWebAddress} refuses
 * carries none and reads as the text it is.
 */
const webAddressRow = (label: string, value: string): WaypointContactRow => {
  const address = value.trim();

  return isWebAddress(address) ? { external: true, href: address, label, value } : { label, value };
};

/**
 * waypointContactRows is how to reach a place, as labelled lines that can be acted on.
 *
 * A phone and an email carry their scheme, because a card read on a phone is a card somebody
 * taps; the two URLs are marked external, because a reader following one is mid-route in a map
 * and must not lose it. The renderer decides what to do with that: this layer states what the
 * value IS rather than what a link policy should be.
 *
 * A website or a booking address carries its `href` only where it is an absolute `http` or
 * `https` address. Any other value, `javascript:` and `data:` among them, is stated as text with
 * no `href` and no `external`, so no renderer anchors it.
 */
export const waypointContactRows = (
  details: WaypointDetails | undefined,
  copy: WaypointCardStringsLike,
): readonly WaypointContactRow[] => {
  const words = copy.waypointCard;
  const contact = details?.contact;
  const rows: WaypointContactRow[] = [];

  if (contact === undefined) {
    return rows;
  }

  if (contact.openingHours !== undefined) {
    rows.push({ label: words.openingHours, value: contact.openingHours });
  }
  if (contact.address !== undefined) {
    rows.push({ label: words.address, value: contact.address });
  }
  if (contact.phone !== undefined) {
    rows.push({ href: `tel:${contact.phone}`, label: words.phone, value: contact.phone });
  }
  if (contact.email !== undefined) {
    rows.push({ href: `mailto:${contact.email}`, label: words.email, value: contact.email });
  }
  if (contact.website !== undefined) {
    rows.push(webAddressRow(words.website, contact.website));
  }
  if (contact.bookingUrl !== undefined) {
    rows.push(webAddressRow(words.booking, contact.bookingUrl));
  }

  return rows;
};

/**
 * waypointPropertyValue renders one customer-defined field according to the format its author
 * declared.
 *
 * The format is why `WaypointPropertyDetail` carries one at all: `3600` is a duration, a distance
 * or a number depending on what the author meant, and a renderer guessing from the digits would
 * be right two times in three. Anything unrecognised prints the text it already is.
 *
 * The same rule `ItineraryWaypointTable` prints a property with, stated once so a field reads
 * identically in a table row and on a card.
 *
 * A `number` is stated through {@link formatNumber}, as a `distance` and a `duration` are through
 * their own formatters: grouped as the language groups, with no sign on a value that rounds to
 * zero, and in a language `Intl` refuses read as the card's other rows read it.
 *
 * @param property The field, with the format its author declared.
 * @param units The reader's language and units.
 * @param formatInstant Spells a `date` field's instant, handed the instant its RFC 3339 value
 *   names. Omitted, or for a value that names none, the string is shown as written.
 * @returns The text to print: the value as written where the format cannot interpret it.
 */
export const waypointPropertyValue = (
  property: WaypointPropertyDetail,
  units: Pick<UnitFormatOptions, "language" | "length">,
  formatInstant?: (instant: Date) => string,
): string => {
  const numeric = Number(property.value);

  switch (property.format) {
    case "duration":
      return Number.isFinite(numeric) ? formatDuration(numeric, units) : property.value;
    case "distance":
      return Number.isFinite(numeric) ? formatDistance(numeric, units) : property.value;
    case "number":
      return Number.isFinite(numeric)
        ? formatNumber(numeric, units, NUMBER_FIELD_FRACTION_DIGITS)
        : property.value;
    case "date":
      // A `date` carries a TIME as well as a day, so it is an instant and this element cannot
      // spell one: that needs a time zone the caller holds. The same seam a cut-off is printed
      // through, handed the instant the value names, and with no formatter, or a value that names
      // no instant, the raw string is shown rather than a wrong local reading of it.
      return formatInstant === undefined
        ? property.value
        : formattedInstant(property.value, formatInstant);
    default:
      // `text` and `url` print what they carry. A URL is NOT turned into a link here: the value
      // is author-supplied and this layer does not decide a consumer's link policy (target,
      // rel, whether it opens at all).
      return property.value;
  }
};

/**
 * waypointPropertyIsLink reports a customer field a renderer may draw as an anchor.
 *
 * **The declared format is not enough on its own, and that is a security rule rather than a
 * tidiness one.** A renderer told a value is a link draws `<a href={value}>`, so a field declared
 * `url` carrying `javascript:…` is a clickable script on every surface that draws a waypoint card,
 * including the published embed an anonymous visitor sees. The API refuses that value on write;
 * this refuses it on read, because a record written before the rule existed, or by a client that
 * reached the column another way, still arrives here.
 *
 * So the format says what the author MEANT and the value says what it IS, and a link needs both.
 * A `url` field whose value is not a web address renders as the text it is, which is the same
 * thing every other format does with a value it cannot interpret.
 */
export const waypointPropertyIsLink = (property: WaypointPropertyDetail): boolean =>
  property.format === "url" && isWebAddress(property.value.trim());

/**
 * waypointMediaLinkIsLink reports a media link a renderer may draw as an anchor.
 *
 * A place's media links are the one list its author fills freely, and each `url` reaches a card
 * as written. The rule is the one {@link waypointPropertyIsLink} and a contact's website follow:
 * a link is a link only where its address, read past the white space around it, is one
 * {@link isWebAddress} accepts. Any other entry is stated as its `label` in text, so a
 * `javascript:` or a `data:` address is never an `href`.
 *
 * @param link One entry of `WaypointDetails.media.links`.
 * @returns `true` where a renderer may draw `<a href={link.url}>`, `false` where it prints
 *   `link.label` alone.
 *
 * @example
 * ```ts
 * import { waypointMediaLinkIsLink } from "@mountaya/elements/profile";
 *
 * waypointMediaLinkIsLink({ label: "Topo", url: "https://refuge.example/topo" }); // true
 * waypointMediaLinkIsLink({ label: "Notes", url: "ask at the bar" }); // false
 * ```
 */
export const waypointMediaLinkIsLink = (link: WaypointLinkDetail): boolean =>
  isWebAddress(link.url.trim());

/**
 * WaypointMediaLink is one media link of a place, with the address a renderer may anchor.
 *
 * `label` and `url` are the author's own, as written. `url` is text to read and never an
 * address to anchor: the one a renderer links is `href`.
 */
export interface WaypointMediaLink extends WaypointLinkDetail {
  /**
   * The address a renderer anchors: `url`, read past the white space around it.
   *
   * Set only where {@link waypointMediaLinkIsLink} calls the entry a link, which is an absolute
   * `http` or `https` address. Any other entry, a `javascript:` or a `data:` address among them,
   * states no `href`, and a renderer prints its `label` in text.
   */
  readonly href?: string | undefined;
}

/**
 * waypointMediaLinks is every media link a place records, each with the address a renderer may
 * anchor it by.
 *
 * The rule a card draws its links by, stated once so every binding anchors the same entries: an
 * entry {@link waypointMediaLinkIsLink} calls a link states its `href`, the address read past
 * the white space around it, and any other entry is handed back as it is, with none.
 *
 * @param details The place's details, or `undefined` for a place that records none.
 * @returns The links in the author's order, never fewer than the place records: an entry that
 *   is no link is still a line a card prints.
 *
 * @example
 * ```ts
 * import { waypointMediaLinks } from "@mountaya/elements/profile";
 *
 * waypointMediaLinks({
 *   media: {
 *     links: [
 *       { label: "Topo", url: " https://refuge.example/topo " },
 *       { label: "Notes", url: "ask at the bar" },
 *     ],
 *   },
 * });
 * // [
 * //   {
 * //     href: "https://refuge.example/topo",
 * //     label: "Topo",
 * //     url: " https://refuge.example/topo ",
 * //   },
 * //   { label: "Notes", url: "ask at the bar" },
 * // ]
 * ```
 */
export const waypointMediaLinks = (
  details: WaypointDetails | undefined,
): readonly WaypointMediaLink[] =>
  (details?.media?.links ?? []).map(
    (link): WaypointMediaLink =>
      waypointMediaLinkIsLink(link) ? { ...link, href: link.url.trim() } : link,
  );

/**
 * waypointMediaPhotos is the photos of a place a renderer may load.
 *
 * A photo's `url` reaches an image source, so it is held to the rule a link's address is: only
 * a photo whose address, read past the white space around it, is one {@link isWebAddress}
 * accepts is stated, with that address as its `url`. A photo with any other address has nothing
 * to show and is left out, and the place still counts as recording something
 * ({@link waypointDeclaresNothing}).
 *
 * @param details The place's details, or `undefined` for a place that records none.
 * @returns The photos in the author's order, each with a `url` an image source takes. A photo
 *   whose address needs no reading is the entry itself.
 *
 * @example
 * ```ts
 * import { waypointMediaPhotos } from "@mountaya/elements/profile";
 *
 * waypointMediaPhotos({
 *   media: {
 *     photos: [{ url: " https://refuge.example/hut.jpg" }, { url: "javascript:alert(1)" }],
 *   },
 * });
 * // [{ url: "https://refuge.example/hut.jpg" }]
 * ```
 */
export const waypointMediaPhotos = (
  details: WaypointDetails | undefined,
): readonly WaypointPhotoDetail[] =>
  (details?.media?.photos ?? []).flatMap((photo): WaypointPhotoDetail[] => {
    const address = photo.url.trim();
    if (!isWebAddress(address)) {
      return [];
    }

    return [address === photo.url ? photo : { ...photo, url: address }];
  });

/**
 * waypointDeclaresNothing reports a place that has no facts to state.
 *
 * The description is deliberately NOT part of it. A card states the place's facts under a header
 * that already carries the description, so a place whose only record is its sentence has nothing
 * left for the body, and saying "nothing recorded yet" under a description is the honest answer
 * rather than a contradiction.
 */
export const waypointDeclaresNothing = (details: WaypointDetails | undefined): boolean =>
  (details?.amenities ?? []).length === 0 &&
  details?.timing === undefined &&
  details?.contact === undefined &&
  (details?.media?.photos ?? []).length === 0 &&
  (details?.media?.links ?? []).length === 0 &&
  (details?.properties ?? []).length === 0;

/** One service a place offers, keyed for its glyph and named for a reader. */
export interface WaypointCardService {
  /** The wire's own value, which `amenityGlyph` turns into the glyph a set draws. */
  readonly amenity: string;
  /** The reader's name for it, or the value itself where the names hold none. */
  readonly name: string;
}

/** One custom field of a place, written by the format its author declared. */
export interface WaypointCardField extends WaypointCardRow {
  /**
   * The address a renderer anchors: the field's value, read past the white space around it.
   *
   * Set only where {@link waypointPropertyIsLink} calls the field a link. Any other field states
   * no `href`, and a renderer prints its `value` as the text it is.
   */
  readonly href?: string | undefined;
  readonly key: string;
}

/** Everything a card about one place states, before any of it is drawn. */
export interface WaypointCardFacts {
  /** The services, in the order the place states them, each named. */
  readonly amenities: readonly WaypointCardService[];
  /** How to reach the place, as {@link waypointContactRows} states it. */
  readonly contact: readonly WaypointContactRow[];
  /** Whether the place states no fact at all, as {@link waypointDeclaresNothing} reads it. */
  readonly empty: boolean;
  /** The author's description, or the summary {@link waypointHeadline} assembles. */
  readonly headline: string | null;
  /** The media links, as {@link waypointMediaLinks} states them. */
  readonly links: readonly WaypointMediaLink[];
  /** The photos a renderer may load, as {@link waypointMediaPhotos} states them. */
  readonly photos: readonly WaypointPhotoDetail[];
  /** The custom fields, in their order, each written by its declared format. */
  readonly properties: readonly WaypointCardField[];
  /** When the place can be used, as {@link waypointTimingRows} states it. */
  readonly timing: readonly WaypointCardRow[];
}

/**
 * waypointCard states everything a card about one place says, in the order a card says it.
 *
 * Its services by name, a service the names hold none for named by its own value. Its timing: the
 * cut-off only through the caller's formatter, since an instant needs a time zone only the caller
 * holds, then the planned stop. Its contact lines as opening hours, address, phone, email, website
 * and booking page, a phone and an email carrying their scheme. Its custom fields by their
 * declared format, a `url` field anchored only where its value is a web address. A section with no
 * line states nothing, and a place with no fact says so.
 *
 * It is the derivation behind every binding's card, stated once so each states the same facts in
 * the same order with the same fallbacks.
 *
 * @param details What the place records, or `undefined` for a place that records nothing.
 * @param copy The words the card is written in.
 * @param units The reader's language and units, which a duration, a distance and a number are
 *   written in.
 * @param formatCutoffAt Writes a cut-off's instant, and a `date` field's. Omitted, no cut-off is
 *   stated and a `date` field reads as written.
 * @returns The card's facts.
 */
export const waypointCard = (
  details: WaypointDetails | undefined,
  copy: WaypointCardStringsLike,
  units: Pick<UnitFormatOptions, "language" | "length">,
  formatCutoffAt?: (instant: Date) => string,
): WaypointCardFacts => ({
  amenities: (details?.amenities ?? []).map((amenity) => ({
    amenity,
    name: amenityName(copy.amenities, amenity),
  })),
  contact: waypointContactRows(details, copy),
  empty: waypointDeclaresNothing(details),
  headline: waypointHeadline(details, copy, units, formatCutoffAt),
  // An address reaches an `href` or an image source only where it is a web address, and then as
  // it reads past the white space around it.
  links: waypointMediaLinks(details),
  photos: waypointMediaPhotos(details),
  properties: (details?.properties ?? []).map(
    (property): WaypointCardField => ({
      ...(waypointPropertyIsLink(property) ? { href: property.value.trim() } : {}),
      key: property.key,
      label: property.label,
      value: waypointPropertyValue(property, units, formatCutoffAt),
    }),
  ),
  timing: waypointTimingRows(details, copy, units, formatCutoffAt),
});
