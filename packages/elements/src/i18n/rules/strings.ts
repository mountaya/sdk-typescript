/**
 * Every string a Mountaya element puts on screen, in English, the language built in.
 *
 * The elements ship no i18n runtime. They take their copy as data (one complete
 * `ElementsStrings` per language): English here, every other language Mountaya translates them
 * into on an entry of its own a host imports (`@mountaya/elements/i18n/fr`), and an application
 * that speaks a language the elements do not carry passes its own translations in.
 *
 * Bundling `i18next` here would be the obvious alternative and is worse in three ways: it
 * would make a translation runtime a hard dependency of drawing a zoom button, it would
 * force a second i18n instance on every application that already has one, and it would put
 * our locale files in the position of having to cover every language a customer ships.
 * Selecting a language here is reading one key out of a record the consumer already installed,
 * which is why shipping the translations is not the same decision as shipping an engine.
 *
 * **It is not in a React package, and that is the point.** These words label a zoom button, an
 * elevation chart's axis and a waypoint's amenity badge, none of which is a React idea. A Dart
 * or Swift port draws the same controls and needs the same words, and it cannot take them from
 * a package whose install brings a renderer of a different language. So the bundle is here, on
 * a renderer-free entry, and `@mountaya/elements-react` re-exports the types for a consumer
 * who reads them from there.
 *
 * **What is NOT here is what only a studio says**: a segment's editing hints, the segment menu,
 * the seam prompts, the sentence a refused tool call reports. Those are `StudioStrings`, a level
 * up, because they name a tool bus and a draft, the same reason the studio's schemas stay out
 * of this package.
 *
 * The type is exhaustive and every translation Mountaya publishes is complete, so a partial
 * override is a partial override rather than a set of blank buttons: `resolveElementsStrings`
 * deep-merges onto the selected language, and onto English for a language it holds no words for.
 *
 * **Units are not in here, and must not be added.** This package's measurement formatters
 * write a unit in CLDR's pattern for the reader's language, the contract's table of them, so a
 * `km` key would be a second, worse translation of something CLDR already states, and it would
 * be wrong first in the languages nobody on the team reads.
 */

import type { WaypointAmenity } from "../../icons/rules/amenities.js";
import {
  type Bundle,
  type BundleLanguageOverrides,
  type PartialDeep,
  resolveBundle,
  type Translations,
} from "./bundle.js";
import type { MapLanguage } from "./language.js";
import { type VideoOverlayStrings, videoOverlayStrings } from "./videoOverlay.js";
import { countedFormOf, countedText, filledText } from "./wordForms.js";
import { englishWords } from "./words.gen.js";

/** The accessible names of the map's controls, one per control. */
export interface ControlStrings {
  readonly zoomIn: string;
  readonly zoomOut: string;
  readonly compass: string;
  readonly geolocate: string;
  readonly layers: string;
  readonly pois: string;
  readonly preferences: string;
  readonly streetView: string;
  readonly directions: string;
  readonly download: string;
  readonly close: string;
}

/** The title and the sentence of each control's tooltip. */
export interface TooltipStrings {
  readonly zoomIn: { readonly title: string; readonly description: string };
  readonly zoomOut: { readonly title: string; readonly description: string };
  readonly compass: { readonly title: string; readonly description: string };
  readonly geolocate: {
    readonly title: string;
    readonly description: string;
    /**
     * Shown while location stands refused, so the tooltip says where it is allowed again: the
     * settings, a browser's or a device's.
     */
    readonly deniedDescription: string;
  };
  readonly layers: { readonly title: string; readonly description: string };
  readonly preferences: { readonly title: string; readonly description: string };
  readonly pois: { readonly title: string; readonly description: string };
  readonly streetView: {
    readonly title: string;
    readonly description: string;
    /**
     * Shown in place of `description` while the map is under the zoom a drop is aimed from. It
     * asks the reader to zoom in, and says nothing of coverage, which is not what is missing.
     */
    readonly unavailableDescription: string;
  };
  /**
   * The control reports a press and the application opens the directions, so the words name
   * that one action: no printer, and no part of the route.
   */
  readonly directions: { readonly title: string; readonly description: string };
  readonly download: { readonly title: string; readonly description: string };
}

/** The words of the layers picker: its group headings, the state of an entry and its time. */
export interface LayersStrings {
  readonly terrain: string;
  readonly overlays: string;
  readonly enrichment: string;
  readonly none: string;
  /**
   * Shown on an entry the credential does not reach. It states the fact and names no
   * agreement, since what a credential reaches is the host's to explain; a host that words it
   * overrides this key.
   */
  readonly locked: string;
  /** Heads the time section, whose slider chooses the moment the time-aware layers show. */
  readonly time: string;
  /** The caption's first sentence: what the slider chooses. */
  readonly timeHint: string;
  /** The caption's sentence on the arrow keys, shown where a hardware keyboard applies. */
  readonly timeKeyboard: string;
  /** The caption's last sentence: the time zone the slider's moments are written in. */
  readonly timeNote: string;
  /** The tick of the clock's reading, and the readout of a thumb standing on it. */
  readonly timeNow: string;
  /** The tick two days before the clock's reading. */
  readonly timeMinus2d: string;
  /** The tick two days after the clock's reading. */
  readonly timePlus2d: string;
  /** The tick five days after the clock's reading. */
  readonly timePlus5d: string;
  /** Why the slider is held, where the clock reads no instant. */
  readonly timeUnavailable: string;
  /** An offset after the clock's reading, in whole hours: "in 6 hours". */
  readonly timeHoursAhead: (count: number) => string;
  /** An offset before the clock's reading, in whole hours: "6 hours ago". */
  readonly timeHoursAgo: (count: number) => string;
  /** An offset after the clock's reading, in whole days: "in 2 days". */
  readonly timeDaysAhead: (count: number) => string;
  /** An offset before the clock's reading, in whole days: "2 days ago". */
  readonly timeDaysAgo: (count: number) => string;
}

/** The words of the preferences panel: its group headings and the choice each one offers. */
export interface PreferencesStrings {
  readonly language: string;
  readonly length: string;
  /** Heads the group choosing the FORM a travel rate is stated in. */
  readonly pace: string;
  readonly slope: string;
  readonly temperature: string;
  readonly metric: string;
  readonly imperial: string;
  /** A rate stated per unit of time: km/h with metric, mph with imperial. */
  readonly perTime: string;
  /** A rate stated per unit of distance: min/km with metric, min/mi with imperial. */
  readonly perDistance: string;
  readonly degrees: string;
  readonly percentage: string;
  readonly celsius: string;
  readonly fahrenheit: string;
}

/** The words of the search control: its field, its states and its category tabs. */
export interface SearchStrings {
  /** The accessible name of the box and of its list of results. */
  readonly label: string;
  readonly placeholder: string;
  readonly clear: string;
  readonly retry: string;
  readonly error: string;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly viewportScope: string;
  readonly viewportFallback: string;
  readonly categoryAll: string;
  readonly categoryPlaces: string;
  readonly categoryItineraries: string;
  readonly categoryZones: string;
  /**
   * The line a screen reader hears when a round lands rows, given how many it shows, the count
   * written as the language writes a number.
   */
  readonly resultCount: (count: number) => string;
}

/** The words of the points-of-interest panel. */
export interface PoiStrings {
  readonly displayOnMap: string;
  readonly categories: string;
  /**
   * Shown while the map is under the zoom points of interest are drawn from. It asks the reader
   * to zoom in, and names no filter: a filter is never the reason this is shown.
   */
  readonly zoomWarning: string;
}

/** The words of the Street View control and the panorama it opens. */
export interface StreetViewStrings {
  readonly title: string;
  readonly pegman: string;
  readonly outsideRoute: string;
  readonly unavailable: string;
  readonly resetNorth: string;
}

/** The words of the elevation profile: its title, its readouts and its axes. */
export interface ProfileStrings {
  readonly title: string;
  readonly distance: string;
  readonly duration: string;
  readonly ascent: string;
  readonly descent: string;
  readonly elevation: string;
  readonly grade: string;
  /** Names the hardest terrain the itinerary crosses. The VALUE is the caller's, never ours. */
  readonly difficulty: string;
  /**
   * The chart's accessible name.
   *
   * Separate from `title`, which names the whole element: the chart itself is a slider a
   * reader can scrub with the arrow keys, and a control needs a name of its own.
   */
  readonly chart: string;
  /** Names the band strip. Deliberately vague: the element never learns what bands mean. */
  readonly bands: string;
  /** Names the layer of pins on the curve, and the list of names under the distance axis. */
  readonly waypoints: string;
  /** Names the strip of per-section figures under the chart. */
  readonly sections: string;
  /** Names the overview strip the drawn window is dragged on. */
  readonly navigator: string;
  /** The accessible name of the handle that moves the window's start. */
  readonly rangeStart: string;
  readonly rangeEnd: string;
  /** Replaces the chart when the itinerary carries no third coordinate. */
  readonly empty: string;
  /** The accessible name of a band the caller did not label. */
  readonly unlabelledBand: string;
  /** The accessible name of a pin the caller did not name. */
  readonly unlabelledWaypoint: string;
  /** The amenity badge layer's accessible name. */
  readonly amenities: string;
  /** The cut-off row's accessible name. */
  readonly cutoffs: string;
  /** Prefixes one cut-off mark's label, as in "Cut-off 21:30". */
  readonly cutoff: string;
  /**
   * What each bucket of the computed slope ramp reads as.
   *
   * Here rather than on `SLOPE_COLOR_STOPS`, because that constant lives in
   * `@mountaya/elements/profile`, which ships no strings runtime and must not grow one. The
   * stops carry a `key`; the words are the renderer's.
   */
  readonly slope: {
    readonly steepDescent: string;
    readonly descent: string;
    readonly flat: string;
    readonly ascent: string;
    readonly steepAscent: string;
  };
}

/** The copy an `<ItinerarySegmentTable>` renders. */
export interface TableStrings {
  /**
   * Names the table itself.
   *
   * There is no visible heading: a caption would fight whatever card a host already drew, the
   * same reason the profile carries none.
   */
  readonly title: string;
  /** The built-in column headings, one per `ItinerarySegmentTableColumnKey`. */
  readonly segment: string;
  /**
   * The sparkline column, on BOTH tables.
   *
   * Named for what it draws rather than for the row it sits in: the cell is the whole
   * itinerary's curve with this row's stretch lit, which is as true of a waypoint as of a leg. One
   * string called "Segment profile" read as a column of segment profiles on a table of waypoints.
   */
  readonly profile: string;
  readonly distance: string;
  readonly elevation: string;
  readonly altitude: string;
  /** The waypoint table's own heading column, and its accessible name. */
  readonly waypoint: string;
  readonly waypointTitle: string;
  /** Replaces the waypoint table when the itinerary has no waypoint to state. */
  readonly waypointEmpty: string;
  /**
   * Replaces the waypoint table's rows when the itinerary has waypoints and the service filter
   * matches none of them: a waypoint is shown only where it offers every service picked.
   */
  readonly waypointFilterEmpty: string;
  /** The three enrichment columns, and the filter row above them. */
  readonly amenities: string;
  readonly cutoff: string;
  readonly properties: string;
  readonly amenityFilter: string;
  readonly duration: string;
  readonly difficulty: string;
  /**
   * Labels the running figure under a leg's own.
   *
   * Every measuring cell states two numbers (what this leg does, and where that leaves you),
   * and unlabelled they are indistinguishable. The first row of a real itinerary would print
   * `34.4 km` over `34.4 km`, which reads as a rendering fault rather than as a leg that
   * happens to start at zero.
   */
  readonly total: string;
  /** The accessible name of the arrow marking meters climbed. */
  readonly ascent: string;
  /** The accessible name of the arrow marking meters lost. */
  readonly descent: string;
  /** Replaces the segment table when the itinerary has no legs to state. */
  readonly empty: string;
  /** States that an itinerary is still being read. */
  readonly loading: string;
}

/**
 * One name per amenity, for a badge's accessible name, a legend row and a filter chip.
 *
 * `Record<WaypointAmenity, string>` and not a looser map: an amenity added to the contract has
 * to be named here, and the compiler says so at this declaration rather than a badge announcing
 * itself as `hot-meal` to a screen reader.
 */
export type AmenityStrings = Record<WaypointAmenity, string>;

/**
 * The words a card about ONE waypoint states.
 *
 * Its own section rather than rows in `table`, because the two are read by different surfaces
 * for different reasons: a table names its COLUMNS, and every heading in it is a word over a
 * column of figures. A card names FACTS, and half of what it says is a sentence assembled from
 * them. A consumer rewording a card has no business restating a table's column headers to do it.
 *
 * Named by its widget, as `TableStrings` and `ProfileStrings` are. `WaypointCardStrings` is
 * another type: the override the card element of `@mountaya/elements-react` takes.
 */
export interface CardStrings {
  readonly address: string;
  readonly amenities: string;
  readonly booking: string;
  readonly contact: string;
  readonly cutoff: string;
  readonly email: string;
  /** What a waypoint that records nothing says, and the line under it. */
  readonly empty: string;
  readonly emptyHint: string;
  readonly media: string;
  readonly openingHours: string;
  readonly phone: string;
  readonly properties: string;
  readonly stop: string;
  /**
   * The one TIMING clause the summary states: see `waypointSummary`.
   *
   * Functions rather than templates because each wraps its figure in a sentence, and where that
   * figure sits differs by language: English writes "15m stop" and French "15m d'arrêt". A
   * package that renders no interpolator has no business deciding which, so each language answers
   * for its own, the same reason every plural in this bundle is a function.
   *
   * The services half of the line needs nothing here: it is the section's own heading, read
   * straight off `amenities` above, so the line and the badges under it cannot disagree.
   */
  readonly summary: {
    readonly cutoffAt: (moment: string) => string;
    readonly openingHours: (hours: string) => string;
    readonly stop: (elapsed: string) => string;
  };
  readonly timing: string;
  readonly website: string;
}

/**
 * The waypoint editor's own copy.
 *
 * Separate from `segments` rather than folded into it because the two families share almost no
 * vocabulary: a waypoint has no engine, no speed and no chain, and what it does have (a source
 * KIND read off the wire, and a move-on-map verb) a segment has no counterpart for. One section
 * per family is also what lets a consumer override the waypoint copy without restating the
 * segment copy beside it.
 *
 * It carries no word for the ADD control and none for the icon disk, and that is not an
 * oversight: both are slots the host renders, because both draw from a glyph set whose licence
 * the host holds. Copy for something this package never puts on screen is copy a translator pays
 * for and no one reads.
 */
/**
 * The readout a right-click or a long press opens on a map: the heading of each row, and the
 * templates an element fills with the values it writes, each taken by its placeholder's name.
 */
export interface ReadoutStrings {
  readonly altitude: string;
  readonly aspect: string;
  /** The word of each eighth of the compass an aspect faces. */
  readonly aspects: Readonly<Record<"E" | "N" | "NE" | "NW" | "S" | "SE" | "SW" | "W", string>>;
  readonly coordinates: string;
  /** The copy button's word for a second after a copy. */
  readonly copied: string;
  readonly copyCoordinates: string;
  /** The two bounds of an overlay's band, each already written in its measure. */
  readonly overlayRange: (values: { readonly max: string; readonly min: string }) => string;
  /** The moment the map shows, already written by the locale services. */
  readonly overlayTime: (values: { readonly moment: string }) => string;
  readonly slope: string;
  readonly zone: string;
  /** The word of each zone level the contract names. */
  readonly zoneLevels: Readonly<Record<"danger" | "info" | "resolved" | "warning", string>>;
  readonly zoneWindowFrom: (values: { readonly start: string }) => string;
  readonly zoneWindowRange: (values: { readonly end: string; readonly start: string }) => string;
  readonly zoneWindowUntil: (values: { readonly end: string }) => string;
  readonly zoomInForDetails: string;
}

/** The Mountaya watermark a map draws: the label it carries for assistive technology. */
export interface WatermarkStrings {
  readonly label: string;
}

export interface WaypointStrings {
  /** The `…` trigger's accessible name. */
  readonly menuLabel: string;
  readonly menuDelete: string;
  /** Opens the update session that repositions the marker with the next map click. */
  readonly menuMove: string;
  readonly menuRename: string;
  /**
   * The dimmed second line, read off the waypoint's own source kind.
   *
   * `poi` came from a mappable point of interest the user picked out of a search; `point` is a
   * plain marker they dropped. Two strings rather than one parameterised line, because the two
   * are different nouns rather than the same noun with a variable in it.
   */
  readonly modePoi: string;
  readonly modePoint: string;
  /** Shown in red under the inline rename while the typed name is out of range. */
  readonly renameError: string;
  /** The inline rename field's accessible name. */
  readonly renameLabel: string;
}

/**
 * ElementsStrings is every word this package draws, one section per surface.
 *
 * One section per surface rather than one flat map, because a section is the unit a consumer
 * overrides and the unit a control scopes itself to: a zoom button reads `controls` and has no
 * business being handed the amenity vocabulary.
 */
export interface ElementsStrings {
  readonly amenities: AmenityStrings;
  readonly controls: ControlStrings;
  readonly layers: LayersStrings;
  readonly pois: PoiStrings;
  readonly preferences: PreferencesStrings;
  readonly profile: ProfileStrings;
  readonly readout: ReadoutStrings;
  readonly search: SearchStrings;
  readonly streetView: StreetViewStrings;
  readonly table: TableStrings;
  readonly tooltips: TooltipStrings;
  readonly videoOverlay: VideoOverlayStrings;
  readonly watermark: WatermarkStrings;
  readonly waypointCard: CardStrings;
  readonly waypoints: WaypointStrings;
}

/**
 * A partial override, at whatever depth it reaches.
 *
 * An alias for `PartialDeep`, kept as a name because it is what a consumer reads in the
 * `strings` prop's type.
 */
export type PartialElementsStrings = PartialDeep<ElementsStrings>;

/**
 * Element string overrides, either shape.
 *
 * A flat {@link PartialElementsStrings} overrides whatever language is selected; a per-language
 * record overrides one language and leaves the rest alone. A consumer replacing one label in
 * their own product's voice thinks in one language; a consumer shipping a language Mountaya does
 * not carry thinks in all of them.
 *
 * An override is one shape or the other, never both: {@link resolveElementsStrings} refuses an
 * object that names a language and a section together.
 */
export type ElementsStringsOverrides =
  | PartialElementsStrings
  | BundleLanguageOverrides<ElementsStrings>;

/**
 * English, the language every other one falls back to.
 *
 * Every section the contract's words table holds is read from it (`words.gen.ts`), its counted
 * word and its clauses through the functions their section types hold; the words only this SDK
 * draws (Street View, the video overlay and the editing menu) are written here.
 */
const enStrings: ElementsStrings = {
  ...englishWords,
  controls: { ...englishWords.controls, streetView: "Street View" },
  layers: {
    ...englishWords.layers,
    timeDaysAgo: (count) =>
      countedText(englishWords.layers.timeDaysAgo, countedFormOf(count, "en"), count, "en"),
    timeDaysAhead: (count) =>
      countedText(englishWords.layers.timeDaysAhead, countedFormOf(count, "en"), count, "en"),
    timeHoursAgo: (count) =>
      countedText(englishWords.layers.timeHoursAgo, countedFormOf(count, "en"), count, "en"),
    timeHoursAhead: (count) =>
      countedText(englishWords.layers.timeHoursAhead, countedFormOf(count, "en"), count, "en"),
  },
  readout: {
    ...englishWords.readout,
    overlayRange: (values) => filledText(englishWords.readout.overlayRange, values),
    overlayTime: (values) => filledText(englishWords.readout.overlayTime, values),
    zoneWindowFrom: (values) => filledText(englishWords.readout.zoneWindowFrom, values),
    zoneWindowRange: (values) => filledText(englishWords.readout.zoneWindowRange, values),
    zoneWindowUntil: (values) => filledText(englishWords.readout.zoneWindowUntil, values),
  },
  search: {
    ...englishWords.search,
    resultCount: (count) =>
      countedText(englishWords.search.resultCount, countedFormOf(count, "en"), count, "en"),
  },
  streetView: {
    outsideRoute: "Drop the pegman on the highlighted itinerary.",
    pegman:
      "Drag onto the map to open Street View there, or press to look around the map's centre.",
    resetNorth: "Reset bearing to north",
    title: "Street View",
    unavailable: "Street View is not available here.",
  },
  tooltips: {
    ...englishWords.tooltips,
    streetView: {
      description: "Drag onto the map to look around.",
      title: "Street View",
      unavailableDescription: "Zoom in to drop the pegman.",
    },
  },
  waypointCard: {
    ...englishWords.waypointCard,
    summary: {
      cutoffAt: (moment) => filledText(englishWords.waypointCard.summary.cutoffAt, moment),
      openingHours: (hours) => filledText(englishWords.waypointCard.summary.openingHours, hours),
      stop: (elapsed) => filledText(englishWords.waypointCard.summary.stop, elapsed),
    },
  },
  waypoints: {
    menuDelete: "Delete",
    menuLabel: "Waypoint actions",
    menuMove: "Move on map",
    menuRename: "Rename",
    modePoi: "Point of interest",
    modePoint: "Custom point",
    renameError: "Name must be between 2 and 30 characters.",
    renameLabel: "Waypoint name",
  },
  videoOverlay: videoOverlayStrings.en,
};

/**
 * elementsStrings is the copy built in, keyed by language: English, the language every other one
 * falls back to.
 *
 * Every other language Mountaya translates the elements into is an entry of its own a host
 * imports and hands over among the {@link Translations} (`frElementsStrings` of
 * `@mountaya/elements/i18n/fr`), so a page that reads in English loads no other language's words.
 */
export const elementsStrings: Readonly<{ en: ElementsStrings }> = { en: enStrings };

/**
 * elementsStringsPartial is the sections translated further than the bundle as a whole.
 *
 * Exactly one section reaches it, and the asymmetry is real rather than a gap waiting to be
 * filled: `videoOverlay` is a handful of words burnt into a frame that outlives the session and
 * travels to whoever is sent the file, while the rest of this bundle is chrome a reader sees in
 * their own session. Mountaya can vouch for a handful of words in every label language; it
 * cannot vouch for a wizard.
 *
 * So a consumer who selects German, or French without its import, gets English chrome and labels
 * in their language rather than an all-or-nothing choice between them, which is the whole of what
 * `Bundle.partial` is for.
 */
export const elementsStringsPartial: BundleLanguageOverrides<ElementsStrings> = {
  de: { videoOverlay: videoOverlayStrings.de },
  es: { videoOverlay: videoOverlayStrings.es },
  fr: { videoOverlay: videoOverlayStrings.fr },
  it: { videoOverlay: videoOverlayStrings.it },
  ja: { videoOverlay: videoOverlayStrings.ja },
  zh: { videoOverlay: videoOverlayStrings.zh },
};

/**
 * elementsBundle is the copy built in, its extra layer and the languages a host imports, as
 * `resolveBundle` folds them.
 */
const elementsBundle: Bundle<ElementsStrings, "en"> = {
  base: elementsStrings,
  partial: elementsStringsPartial,
  subpaths: { fr: { name: "frElementsStrings", specifier: "@mountaya/elements/i18n/fr" } },
};

/**
 * resolveElementsStrings resolves the copy for one language, with an optional override on top.
 *
 * English is built in. Another language reads from `translations`, where a host hands over the
 * words it imported (`{ fr: frElementsStrings }`). A language with no words falls back to English
 * rather than blank, so `resolveElementsStrings("de")` is English chrome with German overlay
 * labels, and `resolveElementsStrings("de", { de: … })` is German. French asked for and not handed
 * over reads the same way, and says so once in development, naming the import.
 *
 * @param language The language to resolve. Defaults to `"en"`.
 * @param overrides The consumer's override, in either shape of {@link ElementsStringsOverrides}.
 * @param translations The words a host imported, keyed by language.
 * @returns The resolved words: the built-in or imported object itself when no layer changes a
 * word, a new object otherwise.
 * @throws {MountayaElementsError} When `overrides` names a language and a section together
 * (`{ fr: { ... }, controls: { ... } }`), with both lists in the message. One key decides the
 * shape, so the sections of such an object would be folded in no language.
 *
 * @example
 * ```ts
 * import { resolveElementsStrings } from "@mountaya/elements/i18n";
 * import { frElementsStrings } from "@mountaya/elements/i18n/fr";
 *
 * const words = resolveElementsStrings("fr", undefined, { fr: frElementsStrings });
 * ```
 */
export const resolveElementsStrings = (
  language: MapLanguage = "en",
  overrides?: ElementsStringsOverrides,
  translations?: Translations<ElementsStrings>,
): ElementsStrings => resolveBundle(elementsBundle, language, overrides, translations);
