/**
 * What every element reads: the map, the glyph sets and the copy.
 *
 * One context rather than three, because an element needs all of them and threading three
 * providers through an application is a cost with no matching benefit. The map itself is
 * nullable until MapLibre's style has loaded: controls handle that rather than being
 * handed a half-built map, which is why `useMountayaMap` returns the nullable value and
 * every control renders disabled until it resolves.
 *
 * `map` is also OPTIONAL, not merely nullable, and the difference is the point of the
 * package's name. A control without a map has nothing to drive, but an element can be a
 * whole surface on its own: `<ItineraryProfile>` reads an itinerary's third coordinate and
 * renders in a dashboard card, a sidebar or a print view where no canvas exists. Requiring
 * `map={null}` there would be ceremony asserting the opposite of what is true.
 */

import { createContext, type ReactNode, use, useMemo } from "react";

import type { MountayaMap } from "@mountaya/elements";
import type { ItinerarySource } from "@mountaya/elements/data";
import {
  type ElementsStrings,
  type ElementsStringsOverrides,
  elementsStrings,
  inheritsWords,
  resolveElementsStrings,
  scopeOf,
  type Translations,
} from "@mountaya/elements/i18n";
import {
  type IconProvider,
  lucideIconProvider,
  lucideUiIconProvider,
} from "@mountaya/elements/icons";
import { type Clock, systemClock } from "@mountaya/elements/seams";
import type { MapLanguage, MapPaintOverrides } from "@mountaya/elements/style";

import type { ElementTokens } from "../../theme/rules/tokens.js";
import { elementTokenStyle } from "../../theme/rules/tokenStyle.js";
import { useHeldByContent } from "../hooks/useHeldByContent.js";
import { useSettledBundle, useStableBundle } from "../hooks/useStableBundle.js";

interface MountayaContextValue {
  readonly map: MountayaMap | null;
  readonly client: ItinerarySource | null;
  readonly controlIcons: IconProvider;
  readonly uiIcons: IconProvider;
  readonly markerIcons: IconProvider;
  readonly language: MapLanguage;
  readonly locale: string;
  readonly paint: MapPaintOverrides | null;
  readonly strings: ElementsStrings;
  readonly tokens: ElementTokens | null;
  readonly translations: Translations<ElementsStrings> | null;
}

const MountayaContext = createContext<MountayaContextValue>({
  client: null,
  controlIcons: lucideUiIconProvider,
  map: null,
  markerIcons: lucideIconProvider,
  language: "en",
  locale: "en",
  paint: null,
  strings: elementsStrings.en,
  tokens: null,
  translations: null,
  uiIcons: lucideUiIconProvider,
});

/**
 * The bundle that follows a formatter: a new object whenever one among the overrides is a new
 * function, which a formatter written in the JSX is at every render of its host.
 *
 * A context of its own, beside the one every element reads. `MountayaContextValue.strings` is
 * the settled bundle, which keeps its identity across those renders, so a formatter restated
 * above a map rebuilds no value that a control, a panel or a profile reads. This one is read by
 * what may call a formatter: `useMountayaStrings`, and an element whose sections hold one. It
 * is the settled bundle itself until a formatter is restated.
 */
const FollowingStringsContext = createContext<ElementsStrings>(elementsStrings.en);

/** The clock of a tree whose providers state none: the platform's. */
const platformClock = systemClock();

/**
 * The clock the elements read the moment and their delays from, as the nearest provider that
 * states one was handed it, and the platform's where none does.
 *
 * A context of its own, beside the one every element reads: few elements read the time, and a
 * clock a host restates renders those and no other element.
 */
const ClockContext = createContext<Clock>(platformClock);

/**
 * The props of {@link MountayaElementsProvider}. Every member is optional: one left out is the
 * enclosing provider's, and the bundled default outside one.
 */
export interface MountayaElementsProviderProps {
  /**
   * The map the controls drive, when there is one.
   *
   * Null until it has been constructed and loaded. Omitted, it is the enclosing provider's
   * map, which is what lets a surface that builds one publish it by nesting a provider that
   * states nothing else. A subtree that genuinely holds no map under a provider that does
   * says so with `map={null}`.
   */
  readonly map?: MountayaMap | null | undefined;
  /**
   * The client an element resolves an id through, when it is handed one instead of geometry.
   *
   * **Nothing in this package fetches.** An element hands this to `fetchItinerary`, which calls
   * a method on it: the arrangement `MountayaMap` already has with its own client, and the
   * reason there is one credential, one retry policy and one error taxonomy across the family
   * rather than two that drift.
   *
   * Typed as the narrow `ItinerarySource` rather than as the whole client: a prop that accepted
   * everything would let an element reach anything, and the next element would. A `Mountaya`
   * instance satisfies it structurally, so a caller passes theirs straight in.
   *
   * Optional, and separate from `map` on purpose. `<ItineraryProfile>` given `segments` needs
   * neither; given an `itineraryId` it needs this and still no canvas, which is what keeps the
   * element renderable in a dashboard card, a report or a print view.
   */
  readonly client?: ItinerarySource | null | undefined;
  /**
   * Glyphs for the map controls: zoom, compass, geolocate, the panel toggles.
   *
   * Defaults to the enclosing provider's table, and to the bundled Lucide set outside one. An
   * application holding a Nucleo licence passes its own table here, keyed by the same roles,
   * and gets pixel parity with Mountaya's studio.
   *
   * Compared member by member, each function by its identity: a copy written in the JSX
   * (`{ ...licensedIcons }`) holds the same functions and re-renders nothing below the provider.
   * Two functions that draw the same shape are not comparable short of calling them, so a
   * provider whose functions are built at each render re-renders every element under this one
   * and re-parses every glyph they draw: build yours at module scope.
   */
  readonly controlIcons?: IconProvider | undefined;
  /**
   * Glyphs for `@mountaya/studio-react`: the studio surfaces, as distinct from the map
   * controls above. Defaults to `controlIcons` when this provider states one, and otherwise to the
   * enclosing provider's.
   *
   * It is a second seam and not a second table on the first because **a set has one paint
   * mode**, and these two surfaces do not share one. A control sits on a map: it is a solid
   * shape on a photographic background, drawn from a filled family so it reads at any zoom
   * over any terrain. A menu item sits on a panel beside text, and is drawn from an outline
   * family so it weighs the same as the words next to it. Mountaya's own studio draws them
   * that way, and a design system that has one icon set for chrome and another for menus is the
   * normal case, not the exotic one.
   *
   * Painting either family the other way is the failure the `paint` field exists to prevent,
   * and it does not throw: a filled glyph stroked draws a hairline outline of its silhouette,
   * an outline glyph filled draws a blob. Both survive review as "the icons look off".
   *
   * Defaulting to `controlIcons` is therefore a convenience for a consumer with ONE family, not a
   * suggestion: passing a filled set here draws Mountaya's menus in blobs.
   *
   * A set answers every role of `UI_GLYPHS` on `@mountaya/elements/icons`, which names each glyph
   * the studio draws from this seam, its menu actions among them. A role the set leaves out draws
   * nothing, with no error.
   */
  readonly uiIcons?: IconProvider | undefined;
  /**
   * Glyphs for the PLACES an element draws: the waypoint marks on an elevation curve.
   *
   * The third seam, and the one that is not about chrome at all. `controlIcons` and `uiIcons` are
   * two families of ROLES (zoom in, merge, rename), where this is a family of THINGS: a summit, a
   * refuge, a water point, a car park. An itinerary states one per waypoint out of a closed
   * vocabulary, so the set answering them is chosen by what your data says rather than by what
   * your product looks like, and `WAYPOINT_GLYPHS` on `@mountaya/elements/icons` is that list.
   *
   * It falls back to the enclosing provider's MARKER set rather than to `controlIcons`, which
   * the two above do not, and the asymmetry is the whole reason it exists: a control set answers
   * `zoom-in` and knows nothing about a refuge, so defaulting to it would draw every place on
   * every curve as the same fallback pin, in the one place a reader is looking for the
   * difference.
   *
   * Same paint rule as the pair above: a set has one paint mode, and this one is drawn at
   * fourteen pixels inside a coloured disc, so an outline family is the safe default and a
   * filled family is a legitimate choice for a licensee who has one.
   */
  readonly markerIcons?: IconProvider | undefined;
  /**
   * The language the elements read in. Defaults to the enclosing provider's, and to English
   * outside one.
   *
   * English is built in, and {@link translations} holds every other language the page imported.
   * The rest of `MAP_LANGUAGES` is accepted and falls back to English, so a consumer can select
   * the same language here as they do for the map's labels and fill the gap through `strings`
   * rather than reshaping their tree around which languages happen to be translated. A language
   * Mountaya translates and the page did not import reads in English and says so once in
   * development.
   */
  readonly language?: MapLanguage | undefined;
  /**
   * The elements' words in each language beyond English that the page imported, keyed by
   * language: `{ fr: frElementsStrings }` from `@mountaya/elements/i18n/fr`. Defaults to the
   * enclosing provider's, and to English alone outside one.
   *
   * Compared by its members, so a set written inline in the JSX resolves once.
   */
  readonly translations?: Translations<ElementsStrings> | undefined;
  /**
   * Copy overrides, merged onto the selected language. Anything omitted keeps its default.
   *
   * Omitting this prop entirely inherits the enclosing provider's resolved bundle, so a nested
   * provider adding a map keeps a host's wording. Stating it resolves from the language's base
   * rather than layering onto the outer's: a provider that states its copy is stating it.
   *
   * Either shape: a flat `PartialElementsStrings` overrides regardless of language, and a
   * per-language record (`{ fr: { controls: … } }`) overrides one language and leaves the rest
   * alone, which is how a consumer ships a language the elements do not carry. One shape or
   * the other, never both: one key decides the shape, so the sections of an object that named
   * a language beside them would be folded in no language.
   *
   * Compared by CONTENT, so the documented inline form (`strings={{ controls: … }}` written
   * straight into the JSX) costs one shallow walk per render rather than a full re-render of
   * the map chrome. A formatter has no content to compare and is compared by identity: one
   * written inline is a new function at each render, and its readers render again with it, so
   * a formatter that reads its host's state words the state as it stands. Its readers are the
   * elements whose words hold a formatter, `<WaypointCard>` among them, and a caller of
   * `useMountayaStrings`. An element that words no formatter is handed one bundle across those
   * renders and renders for none of them. A formatter declared at module scope is one function
   * and moves nothing.
   *
   * @throws {MountayaElementsError} While the provider renders, when the override names a
   *   language and a section together (`{ fr: { … }, controls: { … } }`), with both lists in
   *   the message.
   */
  readonly strings?: ElementsStringsOverrides | undefined;
  /**
   * The locale a number, a date and a relative moment are WRITTEN in. Defaults to `language`.
   *
   * A language decides which words a surface says; a locale decides the thousands separator, the
   * calendar, whether a date reads day-first and where the percent sign goes. A Swiss product
   * reads French words with `de-CH` grouping. See `MountayaI18n` of `@mountaya/elements/i18n`,
   * which is the same three fields as one object: the shape `@mountaya/studio-react`'s surfaces
   * take, and the one a port declares once rather than three times.
   */
  readonly locale?: string | undefined;
  /**
   * Overrides for the `--mtya-*` custom properties every element under this provider is drawn
   * with. Merged onto the defaults, so an override naming one token leaves the rest alone.
   *
   * State them ONCE here rather than per element, which is what this prop is for: an element
   * root ASSIGNS its own token block rather than inheriting one (deliberately, so a published
   * package never writes to `:root`), so a declaration on an ancestor is shadowed and does
   * nothing. The provider hands these down and each root merges them into its own `style`.
   *
   * A per-element `style` still wins over these, which is the order a consumer expects: the
   * specific setting beats the general one.
   *
   * Compared by CONTENT, as `strings` is, so the inline form `tokens={{ "--mtya-accent": … }}`
   * re-renders nothing below the provider while it states the same values.
   *
   * `elementsTokens` is the list, with each default. There is deliberately no `colorScheme`
   * prop beside this: the scheme is `data-mtya-color-scheme` on an ancestor the HOST owns, and
   * `boundary.test.ts` bans this package from ever writing that attribute, because two sources
   * for one fact is a bug at the render where they disagree. Set it in your own stylesheet; the
   * README shows the line.
   */
  readonly tokens?: ElementTokens | undefined;
  /**
   * Overrides for what the MAP draws: the itinerary stroke, its casing, the layer ranks.
   *
   * The counterpart to {@link tokens}, and it has to be a separate seam rather than more custom
   * properties: MapLibre evaluates paint expressions inside its own renderer against no DOM
   * element, so a `var(--mtya-accent)` arrives as a string it cannot read and the layer draws in
   * MapLibre's fallback. The tokens theme the chrome AROUND the canvas; this themes what is
   * drawn IN it.
   *
   * Folded per key through the same merge the strings use, so `{ itinerary: { casingColor } }`
   * changes the halo and leaves every width stop, dash and stacking rank where they were.
   *
   * Compared by CONTENT, as `tokens` is, so an override written inline re-renders nothing below
   * the provider while it states the same values.
   */
  readonly paint?: MapPaintOverrides | undefined;
  /**
   * The clock the elements read the moment and their delays from, so a host that pins or replays
   * time moves every element that shows the time with it.
   *
   * Defaults to the enclosing provider's, and to the platform's clock (`systemClock` of
   * `@mountaya/elements/seams`) outside one. A clock is an instance a host builds once and holds,
   * as `manualClock` is: one built at each render is a new clock, which renders its readers again
   * and keeps none of the time it was advanced to.
   *
   * @example
   * ```tsx
   * import { manualClock } from "@mountaya/elements/seams";
   *
   * const replay = manualClock(Date.UTC(2026, 2, 14, 9));
   *
   * <MountayaElementsProvider clock={replay}>
   *   <MapControls layers />
   * </MountayaElementsProvider>;
   * ```
   */
  readonly clock?: Clock | undefined;
  readonly children: ReactNode;
}

/**
 * MountayaElementsProvider supplies what every element reads: the map they drive, the client
 * they resolve an id through, the glyph sets, a language, a locale, the copy, the design tokens,
 * the paint overrides and the clock.
 *
 * **It INHERITS.** A field this provider does not state is the enclosing provider's, and
 * outside any provider it is the bundled default. That is what makes nesting one usable for
 * what nesting is actually for here: the map is built by the surface that draws it, so a
 * studio publishes it by mounting a second provider UNDER the host's, and the host's glyph
 * sets, language and copy have to survive that. A provider that replaced instead would
 * take a licensee's Nucleo sets away and put Lucide back, silently: nothing throws, every
 * glyph draws, and the marks are simply someone else's.
 *
 * The rule is one sentence in both directions (**state a field and you own it, omit it and
 * you inherit it**), so a subtree that genuinely wants no map passes `map={null}` and a
 * subtree that wants English inside a French tree passes `language="en"`.
 *
 * `strings` follows the same rule with one extra condition, because a bundle is selected by the
 * language as well as by the overrides: it is inherited only while this provider states no
 * language other than the enclosing one. Stating a new language re-resolves it from that
 * language's base, which is the honest answer: an override written for French is French. The rule
 * is `scopeOf` of `@mountaya/elements/i18n`, which every scope of the family is resolved by.
 *
 * @example
 * ```tsx
 * declare const mountayaMap: MountayaMap | null;
 *
 * <MountayaElementsProvider
 *   language="fr"
 *   map={mountayaMap}
 *   tokens={{ "--mtya-accent": "#0b6e4f" }}
 * >
 *   <MapControls zoom compass geolocate />
 * </MountayaElementsProvider>;
 * ```
 */
export const MountayaElementsProvider = ({
  map,
  client,
  controlIcons,
  uiIcons,
  markerIcons,
  language,
  locale,
  paint,
  strings,
  tokens,
  translations,
  clock,
  children,
}: MountayaElementsProviderProps) => {
  const outer = use(MountayaContext);
  // Stated here or inherited, as every other field is.
  const outerClock = use(ClockContext);
  const activeClock = useMemo(() => clock ?? outerClock, [clock, outerClock]);
  const outerFollowing = use(FollowingStringsContext);
  // The language and the translations the bundles below resolve with, which are the scope's own:
  // read here, ahead of `scopeOf`, because the bundles are held across renders by hooks.
  const activeLanguage = language ?? outer.language;
  // Held by content, as `strings` is: a set written inline holds the same bundles, compared by
  // identity at the first level, so it resolves once.
  const heldTranslations = useHeldByContent(translations);
  const activeTranslations = heldTranslations ?? outer.translations;
  // One resolver per set of translations, so the bundle hooks resolve again when the set changes
  // and hold their bundle while it stands.
  const resolve = useMemo(
    () => (selected: MapLanguage, overrides: ElementsStringsOverrides | undefined) =>
      resolveElementsStrings(selected, overrides, activeTranslations ?? undefined),
    [activeTranslations],
  );

  // `following` follows a formatter restated among the overrides and is handed to what may
  // call one. `resolved` is the same bundle, held for as long as the overrides word the same
  // thing, and is the one the context value below is built on.
  const following = useStableBundle(activeLanguage, strings, resolve);
  const resolved = useSettledBundle(activeLanguage, strings, following, resolve);

  // A bundle carries the language it was resolved for, so inheriting one across a language
  // change would serve the outer language's words under the inner language's name.
  const inheritsStrings = inheritsWords(outer, { language, strings, translations });
  // Either bundle is held, so the identity of this one moves only when a bundle does. A memo
  // so that the name the context is handed is bound to one where it is computed, which is
  // where `memoPolicy.test.ts` reads a context value's stability.
  const activeFollowing = useMemo(
    () => (inheritsStrings ? outerFollowing : following),
    [inheritsStrings, outerFollowing, following],
  );
  // Held by content, as `strings` is: a host writes both inline, and an object new at each of
  // its renders would rebuild the value below at each of them.
  const heldPaint = useHeldByContent(paint);
  const heldTokens = useHeldByContent(tokens);
  // A glyph set written as an object literal is a table of functions, held member by member: a
  // copy written in the JSX holds the same functions and draws the same glyphs. A set built
  // from a class is held by identity, since its own members do not say what it draws.
  const heldControlIcons = useHeldByContent(controlIcons);
  const heldUiIcons = useHeldByContent(uiIcons);
  const heldMarkerIcons = useHeldByContent(markerIcons);

  // What this provider states, read against the enclosing scope. Resolved HERE rather than inside
  // the memo, and that placement is the memo's whole correctness: the rule reads the raw
  // overrides, which are a fresh object literal on every render for the documented inline form,
  // so a memo depending on them would rebuild the context value every time and re-render the
  // entire control stack through a pan. The words it answers are the RESOLVED bundle, whose
  // identity `useSettledBundle` holds, so every field keeps its identity while what it reads does.
  const {
    controlIcons: activeControlIcons,
    locale: activeLocale,
    markerIcons: activeMarkerIcons,
    strings: activeStrings,
    uiIcons: activeUiIcons,
  } = scopeOf(
    outer,
    {
      controlIcons: heldControlIcons,
      language,
      locale,
      markerIcons: heldMarkerIcons,
      strings,
      translations: heldTranslations,
      uiIcons: heldUiIcons,
    },
    () => resolved,
  );

  // Memoized on the inputs rather than rebuilt each render: the value is a context value, so
  // a fresh object re-renders every element on every parent render, and with a control stack
  // that is most of the map chrome, that is the difference between a smooth pan and a
  // stuttering one. `outer` is a dependency and is itself memoized one level up, so an
  // inherited field still propagates the moment the provider above restates it.
  const value = useMemo<MountayaContextValue>(
    () => ({
      client: client === undefined ? outer.client : client,
      // The glyph sets, the locale and the words are the scope's, by `scopeOf`: the marker set
      // never falls back to a control set, which has no glyph for a refuge and would draw every
      // place as the same pin, and the locale follows a new language rather than carrying a
      // regional convention nobody chose across it.
      controlIcons: activeControlIcons,
      language: activeLanguage,
      // Compared against `undefined` rather than coalesced, because `null` is a STATEMENT
      // here: every element compares `map === null`, and a subtree saying it has no map has
      // to be able to say it under a provider that does.
      map: map === undefined ? outer.map : map,
      markerIcons: activeMarkerIcons,
      locale: activeLocale,
      paint: heldPaint ?? outer.paint,
      strings: activeStrings,
      tokens: heldTokens ?? outer.tokens,
      translations: activeTranslations,
      uiIcons: activeUiIcons,
    }),
    [
      map,
      client,
      activeControlIcons,
      activeUiIcons,
      activeMarkerIcons,
      activeLocale,
      heldPaint,
      activeStrings,
      heldTokens,
      activeLanguage,
      activeTranslations,
      outer,
    ],
  );

  return (
    <MountayaContext value={value}>
      <FollowingStringsContext value={activeFollowing}>
        <ClockContext value={activeClock}>{children}</ClockContext>
      </FollowingStringsContext>
    </MountayaContext>
  );
};

/** The map the controls drive, or null before it is ready and when there is no map. */
export const useMountayaMap = (): MountayaMap | null => use(MountayaContext).map;

/**
 * The client an element resolves an id through, or null when the tree holds none.
 *
 * Null is the honest answer rather than a throw: an element handed `segments` never asks, and
 * one handed an `itineraryId` with no client renders its empty state and reports through
 * `onError`, which is a surface a developer can see, where a throw during render is a blank
 * page and a stack trace pointing at a component they did not write.
 *
 * Not `@mountaya/client-react`'s `useMountaya`, and the difference is not cosmetic. That one
 * reads a different context, returns the whole `Mountaya`, and throws when the provider is
 * absent; this one returns the narrow {@link ItinerarySource} an element actually needs and
 * answers null. A tree may mount both providers, so the two names have to stay two names:
 * this is one seam of the elements' provider, which is why it is `useMountaya<Seam>` like
 * `useMountayaControlIcons` and `useMountayaStrings` beside it.
 */
export const useMountayaClient = (): ItinerarySource | null => use(MountayaContext).client;

/** The glyph set the map controls draw with: the provider's `controlIcons`. */
export const useMountayaControlIcons = (): IconProvider => use(MountayaContext).controlIcons;

/**
 * The glyph set the studio surfaces draw with: the provider's `uiIcons`, falling back to the
 * control set.
 */
export const useMountayaUiIcons = (): IconProvider => use(MountayaContext).uiIcons;

/**
 * The glyph set the places on a curve are drawn with: the provider's `markerIcons`, and the
 * bundled MARKER family by default.
 */
export const useMountayaMarkerIcons = (): IconProvider => use(MountayaContext).markerIcons;

/**
 * The copy the elements render. English unless the provider was given overrides.
 *
 * The whole bundle, formatters included, so it follows them: where the provider's `strings`
 * state a formatter that is a new function at a render, this answers a new bundle at that
 * render and its reader renders again. It answers one object for as long as the overrides say
 * the same thing and each formatter among them is the function it was.
 */
export const useMountayaStrings = (): ElementsStrings => use(FollowingStringsContext);

/**
 * useMountayaElementStrings reads the provider's bundle for an element, by whether the element
 * may call a formatter.
 *
 * An element that may is handed the bundle {@link useMountayaStrings} answers. Any other is
 * handed the settled bundle: the same words in an object that keeps its identity while a host
 * restates a formatter at each of its renders, so the element renders for none of them. The
 * settled bundle's formatters are those of the render it was held from, which is why it goes
 * only to an element that calls none.
 *
 * @param followsFormatters Whether the element reads a section that holds a formatter.
 */
export const useMountayaElementStrings = (followsFormatters: boolean): ElementsStrings =>
  followsFormatters ? use(FollowingStringsContext) : use(MountayaContext).strings;

/**
 * The language the provider selected, for the surfaces that have to branch on it rather than
 * merely read words in it.
 *
 * A date formatter, a locale-aware collator, a link to documentation that exists in two
 * languages: each needs the tag itself, and each would otherwise reach the host's i18n runtime
 * for a value the provider was already handed. It is the SELECTED language, not the resolved
 * one: a consumer who asked for a language the elements do not translate gets their own tag back
 * and English words, which is what a formatter should honour and a sentence cannot.
 */
export const useMountayaLanguage = (): MapLanguage => use(MountayaContext).language;

/**
 * The locale the provider selected, for everything that WRITES a number rather than a word.
 *
 * Defaults to the language, which is right for almost every product and is not the same
 * decision: see {@link MountayaElementsProviderProps.locale}.
 */
export const useMountayaLocale = (): string => use(MountayaContext).locale;

/**
 * The token overrides the provider was given, as the `style` record an element root merges.
 *
 * Every token-declaring root calls this and writes `style={{ ...tokens, ...style }}`, which is
 * the only mechanism that works: a root ASSIGNS its own `--mtya-*` block rather than inheriting
 * one, so a declaration on an ancestor is shadowed. The inline style is what outranks it, and
 * the order puts a per-element `style` above a provider-level token.
 *
 * An empty record when nothing was set, so a root spreads it unconditionally rather than
 * branching, and the identity is stable across renders that set none.
 */
export const useMountayaTokens = (): Record<string, string> => {
  const tokens = use(MountayaContext).tokens;

  return useMemo(() => elementTokenStyle(tokens ?? undefined), [tokens]);
};

/**
 * The paint overrides the provider was given, or null.
 *
 * Read by the surfaces that BUILD a map from this provider's configuration rather than by the
 * elements themselves: a map constructed with `paint` carries it already, and this is how a
 * surface that constructs one on the consumer's behalf finds out what they asked for.
 */
export const useMountayaPaint = (): MapPaintOverrides | null => use(MountayaContext).paint;

/**
 * The clock the elements read the moment and their delays from: the provider's `clock`, and the
 * platform's where no provider states one.
 */
export const useMountayaClock = (): Clock => use(ClockContext);
