/**
 * What a studio surface reads: the tool bus it dispatches through, and the seams a studio
 * needs that a control does not.
 *
 * `@mountaya/elements-react`'s root provider carries what an ELEMENT needs: a map, a glyph set,
 * copy. A studio needs more, and each is something an element never has an opinion about:
 *
 *  - **the bus**, because a studio's job is to change things, and every change goes through
 *    one dispatch surface. It is `@mountaya/studio`'s `ToolBus`, generic over the
 *    context a host supplies, so what a consumer registers is theirs and the validation, the
 *    capability gate and the confirmation protocol are ours.
 *  - **the capabilities** the surface holds, which is how one component tree serves an editor,
 *    a viewer and an embed. A read-only surface is not a different tree with the buttons
 *    deleted; it is this tree with a smaller set.
 *  - **navigation**, because a studio moves between resources and every router disagrees about
 *    how. Two functions is the whole seam.
 *  - **the activity catalog**, because half the studio's surfaces name an activity and none of
 *    them should fetch one. It is data rather than a seam (the host reads it once and hands it
 *    down, exactly as it hands down the capabilities), and it is here rather than on the tool
 *    context because only React surfaces read it: a handler that needs the catalog reads it
 *    through `ctx.api.cache`, where it is already keyed.
 *  - **the store**, the studio's own state instance. `@mountaya/studio` composes it
 *    and `createUiStore()` builds one; what a host chooses is WHICH instance, because the same
 *    object is what the tool bus mutates through its context. A surface reading one store while
 *    the bus writes another is a studio that ignores its own edits.
 *
 * NOT here, on purpose: a query client. Data binding is `@mountaya/client-react`'s, and a
 * second provider that also knew how to fetch would be the third data layer in one tree.
 */

import { createContext, type ReactNode, use, useMemo, useState } from "react";

import { useSettledBundle, useStableBundle } from "@mountaya/elements-react/headless";
import type { PeerNameResolver } from "@mountaya/elements/collab";
import { MountayaElementsError } from "@mountaya/elements/errors";
import type { Translations } from "@mountaya/elements/i18n";
import type { GeolocationSeam } from "@mountaya/elements/seams";
import { languageEndonym, type MapLanguage } from "@mountaya/elements/style";
import type {
  CategoryActivities,
  ToolBusContext,
  ToolBusDispatch,
  ToolBusObserveOverrides,
  ToolCapability,
  ToolDispatchRegistry,
  ToolOutputRegistry,
  UiStoreApi,
} from "@mountaya/studio";
import {
  type Clock,
  createDefaultStudioSeams,
  type StudioFormatters,
  type StudioLinks,
  type StudioSeams,
  type StudioStorage,
} from "@mountaya/studio/seams";
import {
  resolveStudioStrings,
  type StudioStrings,
  type StudioStringsOverrides,
  studioLanguageOptions,
  studioStrings,
} from "@mountaya/studio/strings";

import type { StudioHeaderOverride } from "../../panels/rules/studioHeader.js";
// Type-only, and the import back into this module from there is type-only too. A cycle of
// erased imports costs nothing at build (`verbatimModuleSyntax` emits neither side), and it is
// the honest shape: the config groups are ABOUT these seams, and these seams are declared where
// their providers are.
import type {
  StudioAppearanceConfig,
  StudioAssetsConfig,
  StudioBehaviorConfig,
  StudioDataConfig,
  StudioI18nConfig,
} from "../../rules/studioConfig.js";
import type { StudioDensity } from "../../theme/rules/density.js";
import type { StudioTokens } from "../../theme/rules/tokens.js";
import { studioTokenStyle } from "../../theme/rules/tokenStyle.js";
import { useCapabilitySet } from "../hooks/useCapabilitySet.js";
import { useStableMembers } from "../hooks/useStableMembers.js";

/**
 * StudioLayerKind names which catalogue a slug belongs to.
 *
 * Two kinds, because they are two lists a reader chooses from separately (a base map is
 * exclusive and an overlay is not), and their slugs share a namespace with nothing keeping them
 * apart. A host serving both from one directory would silently answer a terrain's picture for
 * an overlay of the same name.
 */
export type StudioLayerKind = "overlay" | "terrain";

/**
 * NavigationSeam is how a studio surface moves, without naming a router.
 *
 * `navigate` takes a path the surface built and a `replace` flag, because a studio
 * distinguishes a step the user should be able to go back through (opening an itinerary) from
 * one they should not (normalising a URL after a rename). `location` reads the current path,
 * which is what a surface highlighting its own row needs.
 *
 * A path rather than a route object: a route object is a router's vocabulary, and adopting one
 * would make this seam a re-export of somebody's types rather than a seam.
 */
export interface NavigationSeam {
  /** Reads the current path. */
  readonly location: () => string;
  /** Moves to `path`, replacing the current entry where `replace` is true. */
  readonly navigate: (path: string, options?: { readonly replace?: boolean | undefined }) => void;
}

/**
 * StudioControlKind names a control the studio's panels have to point back at.
 *
 * Closed rather than a string, because the register and the read are written in two different
 * files and a typo in either is silent: the panel exempts nothing, the toggle closes it, and the
 * button's own handler reopens it a frame later, which reads as a panel that flickers rather
 * than as a name that did not match.
 */
export type StudioControlKind = "layers" | "preferences";

/**
 * StudioControlAnchors is where a floating panel finds the toggle that opened it.
 *
 * A panel positioned somewhere ELSE on the page has to exempt its own toggle from its
 * outside-click handler, or a press closes the panel and the button's handler immediately
 * reopens it. Not a `document.querySelector` on the toggle's `data-mtya-control`, which looks
 * equivalent and is not: it finds the FIRST match in the document, so two studios on one page
 * would exempt each other's button, and it finds nothing at all across a shadow root.
 *
 * Backed by a ref rather than by state, because registering is not a render: a control mounting
 * must not render every surface under the provider again, and the panel reads the anchor during
 * its own render, which always happens after the toggle that opened it mounted.
 */
export interface StudioControlAnchors {
  /** The element a panel's outside-click must not treat as outside, or null. */
  readonly anchorFor: (kind: StudioControlKind) => HTMLElement | null;
  /** Records the element a control occupies, or clears it with null on teardown. */
  readonly register: (kind: StudioControlKind, element: HTMLElement | null) => void;
}

/**
 * StudioContextValue is what {@link useStudioContext} resolves: the bus, the tool context, the
 * store and every seam a studio surface reads.
 *
 * `TCtx` is the host's own tool context, the object its handlers receive and the one part of a
 * bus this package cannot know.
 *
 * `TInputs` is the name-to-input map `bus.dispatch` is checked against. It defaults to
 * `ToolDispatchRegistry`, the empty interface a host augments, which fits a host that registered
 * its own tools. A caller that knows the tools it dispatches names that map instead
 * (`StudioToolInputs` for the studio's own) and gets a checked `dispatch` with no global
 * augmented on anyone's behalf.
 *
 * `TOutputs` is the name-to-data map `bus.dispatch` answers by. It defaults to
 * `ToolOutputRegistry`, the second interface a host augments, under which every answer's `data`
 * reads `unknown` until the host merges its outputs. A caller that names a map
 * (`StudioToolOutputs` for the studio's own) takes a member of `result.data` after `result.ok`
 * with no narrowing of its own. The map is a way of reading the bus and no part of its identity:
 * the provider holds one dispatch slice, and each reader types the answers it reads.
 */
export interface StudioContextValue<
  TCtx extends ToolBusContext = ToolBusContext,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
> {
  /** The activity catalog, empty where the host supplied none. */
  readonly activities: readonly CategoryActivities[];
  /** Where an activity's silhouette is fetched as an image, or null where the host said none. */
  readonly activityIconUrl: ((slug: string) => string | undefined) | null;
  /** The picture of a map layer, or null where the host said none. */
  readonly layerThumbnail: ((kind: StudioLayerKind, slug: string) => string | undefined) | null;
  /** The origin a link that leaves the tab is built from, or null for the page's own. */
  readonly appOrigin: string | null;
  /** The bus every dispatch runs through, or null where none is mounted. */
  readonly bus: (ToolBusDispatch<TCtx, TInputs, TOutputs> & ToolBusObserveOverrides) | null;
  /** What this studio grants. */
  readonly capabilities: ReadonlySet<ToolCapability>;
  /** The tool context each verb is handed, or null where none is mounted. */
  readonly context: TCtx | null;
  /** The elevation raster the maps bake their relief from, or undefined for flat relief. */
  readonly demUrl: string | undefined;
  /**
   * What the host put in place of the studio's lockup: `undefined` where nothing is configured,
   * unlike every other member here, because `null` is a VALUE on this seam (it hides the
   * header), and folding the two together would make "no header" and "the Mountaya header" the
   * same read.
   */
  readonly header: StudioHeaderOverride | undefined;
  /** The mark a language picker draws beside each language, or null for none. */
  readonly languageMark: ((language: MapLanguage) => ReactNode) | null;
  /** The languages the studio's pickers offer, each labelled by its endonym. */
  readonly languages: readonly { label: string; value: MapLanguage }[];
  /** How a surface moves, or null where the host supplied no router. */
  readonly navigation: NavigationSeam | null;
  /** How a collaborator's id becomes a name, or null where the host supplied no directory. */
  readonly resolvePeerName: StudioPeerNameSeam | null;
  /** Where a floating panel finds the toggle that opened it. */
  readonly controlAnchors: StudioControlAnchors;
  /** How tightly the studio draws its own regions. */
  readonly density: StudioDensity;
  /** The `--mtya-*` overrides the host declared, or null for none. */
  readonly tokens: StudioTokens | null;
  /** The capabilities the studio takes from the world around it, folded onto the defaults. */
  readonly seams: StudioSeams;
  /** The studio's state, or null where no store is mounted. */
  readonly store: UiStoreApi | null;
  /** The studio's own words, in the selected language with every override merged. */
  readonly strings: StudioStrings;
}

/**
 * The empty catalog, as ONE value.
 *
 * A provider given no catalog (and the default context) resolve to this identity rather than
 * to a fresh literal, because the value sits in a memoized context: `activities={data ?? []}`
 * written at a call site would hand a new array on every render of the host, change the context
 * identity, and render every surface beneath it again for a value that did not move. Callers
 * pass the query's own `data`, undefined and all, and the provider substitutes this.
 */
const NO_ACTIVITIES: readonly CategoryActivities[] = [];

/**
 * createControlAnchors builds one anchor registry.
 *
 * One per provider, so two studios on a page keep two and neither exempts the other's toggle.
 * The default context gets its own for the same reason a surface outside a provider still
 * renders: an empty registry answers null, and a panel that exempts nothing merely closes on a
 * press it could have ignored.
 */
const createControlAnchors = (): StudioControlAnchors => {
  const elements = new Map<StudioControlKind, HTMLElement>();

  return {
    anchorFor: (kind) => elements.get(kind) ?? null,
    register: (kind, element) => {
      if (element === null) {
        elements.delete(kind);

        return;
      }

      elements.set(kind, element);
    },
  };
};

/**
 * StudioSeamOverrides is the `seams` a host states: any of {@link StudioSeams}' members, each
 * present, left out, or written as `undefined`.
 *
 * A member left out or written as `undefined` keeps the default seam of
 * `createDefaultStudioSeams`, so a host forwards a seam it may not hold
 * (`storage: remember ? accountStorage : undefined`) and the studio still has one. Each member
 * states `undefined`, so that line compiles under `exactOptionalPropertyTypes`, which
 * `Partial<StudioSeams>` refuses.
 *
 * The whole set is assignable to it: `createInertStudioSeams()` switches every capability off
 * at once.
 *
 * A provider holds the object for as long as its own members are the ones the render before
 * stated, compared one level deep by `Object.is`. So the object may be written inline, and a
 * member is declared once: a seam built inline is a new one at every render, and the set is
 * folded again for it.
 */
export interface StudioSeamOverrides {
  /**
   * Where a Camera Plan is resolved into per-frame poses, and therefore on which thread.
   *
   * @default `synchronousCameraPlanner()`
   */
  readonly cameraPlanner?: StudioSeams["cameraPlanner"] | undefined;
  /**
   * Where a product-meaningful moment or delay comes from.
   *
   * @default `systemClock()`
   */
  readonly clock?: StudioSeams["clock"] | undefined;
  /**
   * How a number, a date and a relative moment reach a screen.
   *
   * @default `createIntlFormatters(locale)`, in the provider's locale
   */
  readonly formatters?: StudioSeams["formatters"] | undefined;
  /**
   * Where a device fix comes from, and whether asking would prompt.
   *
   * @default `browserGeolocation()`
   */
  readonly geolocation?: StudioSeams["geolocation"] | undefined;
  /**
   * Where a client-side id comes from, for a draft that has no resource to name yet.
   *
   * @default `systemStudioIds`
   */
  readonly ids?: StudioSeams["ids"] | undefined;
  /**
   * Where a link to somewhere outside the product goes, or that there is none.
   *
   * @default `googleMapsLinks`
   */
  readonly links?: StudioSeams["links"] | undefined;
  /**
   * Where a file the studio produced goes: a disk, a share sheet, or nowhere.
   *
   * @default `browserSaveFile`
   */
  readonly saveFile?: StudioSeams["saveFile"] | undefined;
  /**
   * Where a preference that outlives a session is kept.
   *
   * @default `localStudioStorage()`
   */
  readonly storage?: StudioSeams["storage"] | undefined;
}

/** isMapLanguage tells a language code the studio has an endonym for from any other string. */
const isMapLanguage = (value: string): value is MapLanguage =>
  Object.hasOwn(languageEndonym, value);

/**
 * foldSeams lays a host's overrides over the default seams, member by member.
 *
 * A member whose value is `undefined` is an omitted one and keeps its default. A spread copies
 * such a member as it is, and the first surface that read the seam would call into nothing.
 */
const foldSeams = (
  defaults: StudioSeams,
  overrides: StudioSeamOverrides | undefined,
): StudioSeams => ({
  cameraPlanner: overrides?.cameraPlanner ?? defaults.cameraPlanner,
  clock: overrides?.clock ?? defaults.clock,
  formatters: overrides?.formatters ?? defaults.formatters,
  geolocation: overrides?.geolocation ?? defaults.geolocation,
  ids: overrides?.ids ?? defaults.ids,
  links: overrides?.links ?? defaults.links,
  saveFile: overrides?.saveFile ?? defaults.saveFile,
  storage: overrides?.storage ?? defaults.storage,
});

/**
 * StudioDispatchSlice is the bus a studio surface dispatches through and the tool context it
 * hands each verb, the two members of {@link StudioContextValue} that move together.
 */
interface StudioDispatchSlice<
  TCtx extends ToolBusContext = ToolBusContext,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
> {
  readonly bus: StudioContextValue<TCtx, TInputs, TOutputs>["bus"];
  readonly context: TCtx | null;
}

/**
 * StudioConfigValue is what a host states about how the studio looks and behaves: every member
 * of {@link StudioContextValue} that is neither the dispatch slice, the grants, the store nor
 * the words.
 */
type StudioConfigValue = Omit<
  StudioContextValue,
  "bus" | "capabilities" | "context" | "store" | "strings"
>;

/*
 * The studio's state is carried by several contexts rather than one, each holding one part a
 * provider memoizes over its own members, so a reader renders for the part it reads and for no
 * other: a store reader renders for no tool context the host rebuilt, and a capability reader for
 * no header written inline. `useStudioContext` reads them all, for a reader that asks for
 * everything.
 *
 * Each default is INERT, not empty: no bus, no capabilities, no navigation. A hook read outside a
 * provider therefore reports "you may not do this" rather than throwing, which is what lets a
 * component render in a Storybook story, a unit test, or a print view with no studio around it.
 * Every action hook checks the same way, so the absent-provider case is one behaviour rather than
 * one per hook.
 */

const StudioDispatchContext = createContext<StudioDispatchSlice>({ bus: null, context: null });

const StudioStoreContext = createContext<UiStoreApi | null>(null);

const StudioCapabilitiesContext = createContext<ReadonlySet<ToolCapability>>(
  new Set<ToolCapability>(),
);

/**
 * The studio's words for a reader that calls no formatter: held across the renders that restate a
 * formatter written inline, where {@link StudioFollowingWordsContext} follows each one.
 */
const StudioWordsContext = createContext<StudioStrings>(studioStrings.en);

/** The studio's words for a reader that may call a formatter: the bundle of the latest render. */
const StudioFollowingWordsContext = createContext<StudioStrings>(studioStrings.en);

const StudioConfigContext = createContext<StudioConfigValue>({
  controlAnchors: createControlAnchors(),
  activities: NO_ACTIVITIES,
  activityIconUrl: null,
  appOrigin: null,
  layerThumbnail: null,
  demUrl: undefined,
  header: undefined,
  languageMark: null,
  density: "compact",
  languages: studioLanguageOptions(),
  tokens: null,
  resolvePeerName: null,
  navigation: null,
  // The seams are the one part of the default that is NOT inert, and the asymmetry is
  // deliberate. "No provider" means no bus and no capabilities, so the studio may not act, but a
  // component rendered in a story or a print view still reads a clock and still formats a date,
  // and a default that could not would be a blank readout rather than a refused action.
  seams: createDefaultStudioSeams(),
});

/**
 * The flat shape this provider's body works in.
 *
 * `StudioProviderProps` below is the CONSUMER's shape (the same config groups
 * `MountayaStudioHost` takes), and the component flattens it into this once. The internals
 * keep one field per seam, which is what a provider body wants; the grouping is a boundary,
 * not a shape the whole file adopts.
 */
interface StudioProviderConfig<TCtx extends ToolBusContext = ToolBusContext> {
  /**
   * The language the studio's own sentences are resolved in.
   *
   * Separate from `MountayaElementsProvider`'s, and that is the point rather than an oversight:
   * the elements' words and the studio's are two bundles with two translation schedules, and a
   * host embedding a studio inside a page in one language while the chrome reads another is a
   * real arrangement. A studio mounted with neither is English.
   */
  readonly language?: MapLanguage | undefined;
  /**
   * The locale a number, a date and a relative moment are WRITTEN in.
   *
   * Defaults to `language`, which is right for almost every product and is not the same
   * decision. A language decides which words a surface says; a locale decides the thousands
   * separator, the calendar, and whether a date reads day-first. A Swiss product reads French
   * words with `de-CH` grouping, and an application whose users pick a language in its own
   * settings and a region in their operating system has to be able to say so.
   */
  readonly locale?: string | undefined;
  /**
   * Overrides for the studio's own sentences, merged onto the selected language.
   *
   * Either a partial bundle, applied to whatever language is active, or a map of language to
   * partial bundle, applied only when that language is the one selected. An inline object
   * literal is safe: the resolution is cached by CONTENT rather than by identity, so a fresh
   * literal on every render resolves once. A formatter written inline is a new function at each
   * render, and renders only the surfaces that call a formatter.
   */
  readonly strings?: StudioStringsOverrides | undefined;
  /**
   * The studio's words in each language beyond English the page imported, keyed by language:
   * `{ fr: frStudioStrings }` from `@mountaya/studio/strings/fr`. The pickers offer English and
   * these unless {@link languages} names others. Held by its members, so a set written inline
   * resolves once.
   */
  readonly studioTranslations?: Translations<StudioStrings> | undefined;
  /**
   * The activity catalog every surface that names an activity reads.
   *
   * Pass the query's own `data` rather than `data ?? []`: the provider substitutes one shared
   * empty catalog itself, and a fresh literal per render would change the context identity and
   * render the tree beneath it again while nothing had actually arrived.
   *
   * Omitted, the catalog is empty, which is a working studio rather than a broken one: an
   * activity picker offers nothing, a row falls back to naming the activity by its id, and
   * every surface that merely displays a route is unaffected.
   */
  readonly activities?: readonly CategoryActivities[] | null | undefined;
  /**
   * The elevation raster every map in the studio bakes its always-on relief from.
   *
   * A TileJSON URL, and a host fact rather than a studio one: which provider serves elevation
   * tiles, and under whose key, is an account somebody pays for. It sits here rather than on
   * each map because a studio has several (the editor, a mini-map beside a panorama, a
   * recording preview), and relief that appears on one and not another reads as a rendering
   * bug.
   *
   * Omitted, every one of them renders flat, which is what a map does rather than firing a DEM
   * request that cannot succeed.
   */
  readonly demUrl?: string | undefined;
  /**
   * What `StudioHeader` draws in place of the Mountaya lockup, for a host that mounts one.
   *
   * Gated on the viewer's `white-label` entitlement inside the component rather than here: this
   * provider carries what a host SET, and whether it may take effect is a live read off a seam
   * that resolves after the studio mounts. A gate applied at configuration time would answer
   * from whatever the membership looked like on the first render.
   */
  readonly header?: StudioHeaderOverride | undefined;
  /**
   * The mark a language picker draws beside each language name.
   *
   * A studio-wide decision rather than a per-picker prop, because a product that draws flags
   * draws them in every picker it has and one that does not draws them in none, and there is
   * more than one picker (the preferences panel, the embed wizard, the video overlay step).
   *
   * Omitted, a picker is a plain list of endonyms, which is a complete language picker: a flag
   * is a COUNTRY and a language is not, so a product serving one language across many countries
   * is right to draw none. Supply a stable function: the picker hands it to a renderer, so a
   * fresh closure per render renders every option row again.
   */
  readonly languageMark?: ((language: MapLanguage) => ReactNode) | undefined;
  /**
   * Which languages the studio's own language pickers offer. Defaults to English and the
   * languages handed over in {@link studioTranslations}.
   *
   * Any `MapLanguage`, not only the ones Mountaya translates the studio into: `resolveBundle`
   * supports a consumer supplying German through `strings: { de: … }`, so a product that has
   * translated the studio can offer the translation in the studio's own picker.
   *
   * It is still bounded by the WIRE vocabulary: a picker writes a map language, so a consumer
   * cannot offer one the platform does not know. Offering FEWER is the other direction: a
   * product shipped in one language has no business drawing a picker with two in it.
   *
   * A language with no copy and no override falls back to English words under its own tag,
   * which is `resolveBundle`'s rule everywhere else too.
   */
  readonly languages?: readonly MapLanguage[] | undefined;
  /**
   * How tightly the studio draws its own panels, forms and conversation. Defaults to
   * `compact`, which is what a map studio is: chrome over a map, read at a glance beside the
   * thing it acts on rather than filled in like a page.
   */
  readonly density?: StudioDensity | undefined;
  /**
   * The `--mtya-*` overrides the host declared, republished so the studio can push them onto
   * the ELEMENT roots it mounts.
   *
   * An element root assigns its own token block rather than inheriting one (on purpose, so a
   * published package never writes to `:root`), which means a value declared on the studio root
   * above it is shadowed and does nothing. The inline `style` is the one place that outranks the
   * block, so the studio has to hand the same tokens down.
   *
   * The object is held for as long as its own members are the ones the render before stated,
   * compared one level deep by `Object.is`: written inline with the same values, it moves
   * nothing beneath the provider.
   */
  readonly tokens?: StudioTokens | undefined;
  /**
   * How a collaborator's user id becomes a name to put on their draft, their cursor and the
   * lock they hold.
   *
   * A seam because a directory of people is the HOST's: who may be named, and by what (a display
   * name, an email local part, a handle), is an account question with no public read behind it.
   * It sits on the provider rather than on each surface because a studio names peers in several
   * places at once, and an id beside one row with a name beside another reads as a bug in the
   * roster rather than as two components asking differently.
   *
   * Omitted, a peer is drawn with their initials, which is what a studio shows before the
   * member list has landed anyway.
   */
  readonly resolvePeerName?: StudioPeerNameSeam | undefined;
  /**
   * The capabilities the studio takes from the world around it, wholly or in part.
   *
   * Where a device fix comes from, what time it is, where a preference is kept, whether there is
   * anywhere outside the product to link to, where a produced file goes, and the rest
   * {@link StudioSeamOverrides} lists. A seam whose absence every surface already renders (no
   * fix, no link, no file saved, a preference forgotten) ships an implementation that does
   * nothing, so switching it off needs no new branch anywhere.
   *
   * A PARTIAL, folded onto `createDefaultStudioSeams(locale)`, because a host almost always
   * overrides one: a white-labelled deployment turns the links off and keeps the rest, a kiosk
   * forgets and keeps the rest. Passing `createInertStudioSeams()` switches off at once every
   * seam that has an off state.
   *
   * The object is held for as long as its own members are the ones the render before stated,
   * compared one level deep by `Object.is`: written inline over seams declared once, it folds
   * no new set, and a seam built inline is a new member at every render.
   */
  readonly seams?: StudioSeamOverrides | undefined;
  /**
   * Where an activity's silhouette can be fetched as an IMAGE, for the two surfaces that
   * cannot render a component.
   *
   * The badge beside a route's name is `<ActivityIcon>`, which draws the same artwork through
   * the marker seam and needs nothing from here. What needs a URL is a COMPOSITOR: the video
   * recorder loads and tints the silhouette onto each output frame, and the elevation
   * profile's follow-marker paints it into the map's own marker image. Neither has a React
   * tree to draw into, so neither can go through a glyph table.
   *
   * A separate seam from the marker icons rather than a second reading of them, because the
   * two answer different questions: a glyph table says which artwork exists and how to paint
   * it in a DOM, and this says where a raster loader can GET it. A studio deriving one from
   * the other would be guessing at a viewBox and a scale, and the failure is a marker
   * composited into a recording at the wrong size.
   *
   * Omitted, or answering undefined for a slug it has no artwork for, both surfaces draw a
   * plain disc, which reads as a route with no activity rather than as a broken image.
   */
  readonly activityIconUrl?: ((slug: string) => string | undefined) | undefined;
  /**
   * The picture of a map layer, for the card grids that let a reader choose one.
   *
   * A layer is named by a slug the tile catalogue supplies, and what that layer LOOKS like is
   * a raster the host serves: a licensee's basemaps are drawn from their own style, and no
   * studio can produce a thumbnail of one. Every grid that offers a layer (the layers panel's
   * base maps and overlays, the embed wizard's base maps) reads it through one seam, so the
   * same layer cannot show two different pictures in two places.
   *
   * Omitted, or answering undefined for a slug, the cards render their names with no media,
   * which is a working picker rather than a grid of broken images.
   */
  readonly layerThumbnail?:
    | ((kind: StudioLayerKind, slug: string) => string | undefined)
    | undefined;
  /**
   * The origin every link that has to work OUTSIDE this tab is built from.
   *
   * The surfaces that need one need the SAME one: the embed snippet a publisher pastes into their
   * own site, the share link they send to someone else, and a share view's way back to the
   * studio. It is one prop rather than an `embedOrigin` and a `shareOrigin` because they name one
   * fact (the origin that serves the viewer), and two would let a consumer set them apart with
   * nothing to tell them which is wrong.
   *
   * Omitted, {@link useStudioAppOrigin} answers `window.location.origin`, which is right
   * wherever the studio and the viewer are served together. Pass it where they are not: a
   * development server on a different port is the ordinary case, and the failure is a snippet
   * carrying `localhost` into a publisher's page, which nobody notices until they paste it.
   */
  readonly appOrigin?: string | null | undefined;
  /**
   * The bus every action hook dispatches through. Omit it and every action becomes a no-op.
   *
   * The type is the dispatch slice WIDENED by the optional observation half rather than a second
   * `observe` prop, and the difference is what a host has to remember: a real bus satisfies both
   * with nothing to wire, so {@link useStudioObserve} works for every consumer who passes one. A
   * host handing down a hand-written dispatch slice (a bridge, a scripted double) simply has no
   * `observe` member, and observation answers "nothing observed" rather than failing.
   */
  readonly bus?: (ToolBusDispatch<TCtx> & ToolBusObserveOverrides) | null | undefined;
  /**
   * What this studio grants, as an array, a set or an iterator.
   *
   * An array or a set is read at every render of the provider, so one a host mutates in place
   * is followed from the next render. An iterator (what `grants.values()` hands over) yields its
   * members once: it is read once, and its members are held for as long as the host hands the
   * same object.
   */
  readonly capabilities?: Iterable<ToolCapability> | undefined;
  readonly children: ReactNode;
  /** The tool context handlers receive. Omit it and every action becomes a no-op. */
  readonly context?: TCtx | null | undefined;
  readonly navigation?: NavigationSeam | null | undefined;
  /**
   * The studio's state, from `createUiStore()`. Pass the SAME instance the tool context
   * carries, so a surface reads what the bus writes.
   *
   * Omit it and `useUiStore` and `useUiStoreApi` throw: state has no inert answer.
   * `useStudioStore` is the nullable-store primitive for surfaces that need one.
   */
  readonly store?: UiStoreApi | null | undefined;
}

/**
 * StudioProviderProps is what a consumer configures the headless studio through.
 *
 * The SAME groups `MountayaStudioHost` takes, out of the same types, which is the point rather
 * than a tidiness: `@mountaya/studio-react/headless` is offered as "our verbs, your design
 * system", and a second spelling here would have a consumer moving over from the assembled
 * studio learn again every decision they have already made. A Dart or Swift port declares one
 * set of structs and both of its surfaces take them.
 *
 * The groups are the SHARED halves rather than the host's. `appearance` carries no Mantine
 * theme, because this path brings no design system; `behavior` carries no handlers or
 * recognizers, because this path brings its own bus. Those are the two things that genuinely
 * differ between the surfaces, and the type difference says so rather than a paragraph.
 *
 * `bus`, `context` and `store` stay on `data` beside the catalog and the grants: they are what
 * this provider is HANDED rather than what it builds, which is the whole of what "headless"
 * means here.
 */
export interface StudioProviderProps<TCtx extends ToolBusContext = ToolBusContext> {
  /** What it looks like: the scheme, the density, the tokens, the canvas paint. */
  readonly appearance?: StudioAppearanceConfig | undefined;
  /** Where the pictures come from: the glyph tables, the relief raster, the activity artwork. */
  readonly assets?: StudioAssetsConfig | undefined;
  /** What the studio does, and what you do instead: `seams`, the router, the peer names. */
  readonly behavior?: StudioBehaviorConfig | undefined;
  /** The surfaces that read the studio. */
  readonly children: ReactNode;
  /** What the studio is showing and to whom, plus the bus, the context and the store. */
  readonly data?: StudioProviderDataConfig<TCtx> | undefined;
  /** Which words, and which regional conventions: the language, the locale, both bundles. */
  readonly i18n?: StudioI18nConfig | undefined;
}

/**
 * What the headless provider is SHOWN, plus what it is handed rather than builds.
 *
 * `bus` and `context` have no counterpart on the host's `data`, and that asymmetry is the
 * difference between the two surfaces stated in a type: the host builds a bus out of the
 * handlers and recognizers it was given, and this provider takes one.
 *
 * `capabilities` is read as the host hands it. An array or a set is read at every render of the
 * provider, so one a host mutates in place is followed from the next render. An iterator (what
 * `grants.values()` hands over) yields its members once: the provider reads it once and holds
 * its members for as long as the host hands the same object.
 */
export interface StudioProviderDataConfig<
  TCtx extends ToolBusContext = ToolBusContext,
> extends StudioDataConfig {
  /** The tool bus every dispatch beneath this provider runs through. */
  readonly bus?: (ToolBusDispatch<TCtx> & ToolBusObserveOverrides) | null | undefined;
  /** The tool context handlers receive. Omit it and every action becomes a no-op. */
  readonly context?: TCtx | null | undefined;
}

/**
 * flatten unpacks the grouped props into the flat shape the body below takes.
 *
 * The twin of `MountayaStudioHost`'s, and deliberately the same shape of function: one mapping,
 * in one place, total over the groups. A member added to a group without a line here is a prop a
 * consumer can set that reaches nothing.
 */
const flatten = <TCtx extends ToolBusContext = ToolBusContext>({
  appearance,
  assets,
  behavior,
  children,
  data,
  i18n,
}: StudioProviderProps<TCtx>): StudioProviderConfig<TCtx> => ({
  activities: data?.activities,
  activityIconUrl: assets?.activityIconUrl,
  appOrigin: behavior?.appOrigin,
  bus: data?.bus,
  capabilities: data?.capabilities,
  children,
  context: data?.context,
  demUrl: assets?.demUrl,
  density: appearance?.density,
  header: appearance?.header,
  language: i18n?.language,
  languageMark: i18n?.languageMark,
  languages: i18n?.languages,
  layerThumbnail: assets?.layerThumbnail,
  locale: i18n?.locale,
  navigation: behavior?.navigation,
  resolvePeerName: behavior?.resolvePeerName,
  seams: behavior?.seams,
  store: data?.store,
  strings: i18n?.studioStrings,
  studioTranslations: i18n?.studioTranslations,
  tokens: appearance?.tokens,
});

/**
 * StudioProvider supplies the studio's bus, store, tool context and settings to everything under
 * it.
 *
 * It composes WITH `MountayaElementsProvider` rather than replacing it: a studio needs a map,
 * glyphs and copy too, and duplicating those here would give a consumer two places to set an
 * icon table. Mount both; order does not matter.
 */
export const StudioProvider = <TCtx extends ToolBusContext = ToolBusContext>(
  grouped: StudioProviderProps<TCtx>,
): ReactNode => <StudioProviderBody<TCtx> {...flatten(grouped)} />;

/**
 * The provider's body, over the flat shape.
 *
 * Split from the public component so the grouping costs one mapping and nothing else: every
 * default below (`appOrigin = null`, `density = "compact"`, `language = "en"`) still reads as a
 * default on the field it defaults, which a destructure of nested groups cannot express.
 */
const StudioProviderBody = <TCtx extends ToolBusContext = ToolBusContext>({
  activities,
  activityIconUrl,
  appOrigin = null,
  bus = null,
  capabilities,
  children,
  context = null,
  demUrl,
  density = "compact",
  header,
  languageMark,
  languages,
  layerThumbnail,
  language = "en",
  locale,
  navigation = null,
  resolvePeerName,
  seams,
  store = null,
  strings,
  studioTranslations,
  tokens,
}: StudioProviderConfig<TCtx>): ReactNode => {
  // The capability set is rebuilt only when its MEMBERS change, not when the caller passes a
  // fresh iterable. A studio's capabilities are derived from a membership role and re-derived
  // on every render of whatever owns them; a new Set each time would re-render every action
  // hook in the tree over a value that did not change.
  const resolved = useCapabilitySet(capabilities);

  const catalog = activities ?? NO_ACTIVITIES;

  // Resolved by CONTENT rather than by identity, so the documented inline-literal form does not
  // rebuild the context value (and every surface under it) on every render of the host.
  // Held by its members, so a set written inline resolves once; one resolver per set, so the
  // bundle resolves again when the set changes.
  const heldTranslations = useStableMembers(studioTranslations);
  const resolve = useMemo(
    () => (selected: MapLanguage, overrides: StudioStringsOverrides | undefined) =>
      resolveStudioStrings(selected, overrides, heldTranslations),
    [heldTranslations],
  );
  const followingStrings = useStableBundle(language, strings, resolve);
  // A formatter written inline is a new function at every render of the host, so the bundle
  // above follows it. The settled one keeps its identity across those renders, for the readers
  // that call no formatter.
  const settledStrings = useSettledBundle(language, strings, followingStrings, resolve);

  // `behavior={{ seams: { storage } }}`, `behavior={{ navigation: { location, navigate } }}`,
  // `appearance={{ tokens: { … } }}` and `appearance={{ header: { title } }}` are written in the
  // JSX, a new object at every render of the host that states the same members. Each is held for
  // as long as its members are the ones the render before stated, by the rule the assembled host
  // reads its own props with.
  const heldSeams = useStableMembers(seams);
  const heldTokens = useStableMembers(tokens);
  const heldNavigation = useStableMembers(navigation);
  const heldHeader = useStableMembers(header);

  // One registry per provider, created once: it is a mutable map behind a stable object, so a
  // fresh one per render would lose every anchor a control registered on mount.
  const [controlAnchors] = useState(createControlAnchors);

  // Folded onto the defaults rather than replacing them, because a host almost always overrides
  // ONE. Rebuilt only when a member of the override or the locale changes: the default clock and
  // storage each hold state (an armed timer, a memory map), so a fresh set per render would hand
  // every surface below a new one and lose whatever the last one was holding.
  const resolvedSeams = useMemo(
    () => foldSeams(createDefaultStudioSeams(locale ?? language), heldSeams),
    [language, locale, heldSeams],
  );

  // The option list the pickers draw, derived from the codes a host named rather than taken as
  // a list of its own: the label beside a code is its endonym, which is a fact rather than a
  // choice, and letting a host restate it is letting two pickers disagree about what `fr` is
  // called. Keyed on the joined codes so an inline array literal costs one comparison.
  const languageKey = languages?.join(" ");
  const languageOptions = useMemo(
    () =>
      languageKey === undefined
        ? studioLanguageOptions(heldTranslations)
        : languageKey
            .split(" ")
            .filter(isMapLanguage)
            .map((value) => ({ label: languageEndonym[value], value })),
    [languageKey, heldTranslations],
  );

  const dispatchSlice = useMemo<StudioDispatchSlice>(() => ({ bus, context }), [bus, context]);

  const config = useMemo<StudioConfigValue>(
    () => ({
      activities: catalog,
      activityIconUrl: activityIconUrl ?? null,
      appOrigin,
      controlAnchors,
      demUrl,
      density,
      header: heldHeader,
      tokens: heldTokens ?? null,
      languageMark: languageMark ?? null,
      languages: languageOptions,
      navigation: heldNavigation,
      layerThumbnail: layerThumbnail ?? null,
      resolvePeerName: resolvePeerName ?? null,
      seams: resolvedSeams,
    }),
    [
      catalog,
      activityIconUrl,
      appOrigin,
      controlAnchors,
      demUrl,
      density,
      heldHeader,
      languageMark,
      languageOptions,
      layerThumbnail,
      heldNavigation,
      resolvePeerName,
      resolvedSeams,
      heldTokens,
    ],
  );

  return (
    <StudioConfigContext value={config}>
      <StudioDispatchContext value={dispatchSlice}>
        <StudioStoreContext value={store}>
          <StudioCapabilitiesContext value={resolved}>
            <StudioWordsContext value={settledStrings}>
              <StudioFollowingWordsContext value={followingStrings}>
                {children}
              </StudioFollowingWordsContext>
            </StudioWordsContext>
          </StudioCapabilitiesContext>
        </StudioStoreContext>
      </StudioDispatchContext>
    </StudioConfigContext>
  );
};

/**
 * useStudioDispatchSlice reads the bus and the tool context of the nearest provider, and renders
 * its caller for nothing else the provider holds.
 *
 * The type arguments are the reader's, as {@link StudioContextValue} describes them.
 */
export const useStudioDispatchSlice = <
  TCtx extends ToolBusContext = ToolBusContext,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
>(): StudioDispatchSlice<TCtx, TInputs, TOutputs> =>
  // The context is created once, for every host, so it cannot be declared over a host's own
  // types: the reader names them. The assertion is sound for `TCtx` where the reader names the
  // context its provider holds, and for the two maps because each is a way of reading one
  // dispatch slice and no part of the slice.
  use(StudioDispatchContext) as StudioDispatchSlice<TCtx, TInputs, TOutputs>;

/**
 * useStudioProviderStrings reads the provider's words of the kind a reader needs: the bundle that
 * follows each formatter a host restates, or the settled one, which renders its reader for none.
 *
 * @param followsFormatters Whether the reader may call a formatter.
 */
export const useStudioProviderStrings = (followsFormatters: boolean): StudioStrings =>
  use(followsFormatters ? StudioFollowingWordsContext : StudioWordsContext);

/**
 * useStudioStoreSeam reads the store of the nearest provider, or null where it carries none, and
 * renders its caller for nothing else the provider holds.
 */
export const useStudioStoreSeam = (): UiStoreApi | null => use(StudioStoreContext);

/**
 * outsideStudio is what a hook that reads the tool context throws where no provider carries one.
 *
 * It names both remedies: `MountayaStudioHost`, which builds the context from its own props, and
 * the headless `StudioProvider`, which is handed one as `data.context`.
 *
 * @param hook - The hook that refused, named first in the message.
 */
export const outsideStudio = (hook: string): MountayaElementsError =>
  new MountayaElementsError(
    `${hook} was called outside a studio. Mount <MountayaStudioHost> above it, or ` +
      "<StudioProvider> carrying `data.context`.",
  );

/**
 * useStudioToolContext reads the host's own tool context: the seam bag a handler receives.
 *
 * It THROWS outside a provider carrying one, as `useStudioHostRegistry` does and for the same
 * reason: this is host-shaped WIRING rather than an affordance. A surface reaching for the raw
 * context is passing it somewhere (an agent session, a bridge, a chained dispatch), and a null
 * threaded into one of those has no symptom: the call succeeds, does nothing, and the studio
 * quietly stops responding. A read whose absence degrades into something visible answers inertly
 * instead.
 *
 * Reach for it only when nothing narrower will do. `useStudioDispatch` runs a verb,
 * `useUiStoreApi` reads the store at call time, `useCapability` answers a grant: each of those
 * is the same question asked in a way that cannot be threaded somewhere wrong.
 *
 * @returns The tool context, typed as the caller names it.
 * @throws {MountayaElementsError} When no provider above the caller carries a tool context.
 */
export const useStudioToolContext = <TCtx extends ToolBusContext = ToolBusContext>(): TCtx => {
  const { context } = useStudioDispatchSlice<TCtx>();
  if (!context) {
    throw outsideStudio("useStudioToolContext");
  }

  return context;
};

/**
 * useStudioContext reads everything the nearest {@link StudioProvider} holds: the bus, the tool
 * context, the store and the seams. Outside a provider it answers the inert default and never
 * throws.
 *
 * It renders its caller whenever any of those moves. A reader of one part takes the hook that
 * reads it ({@link useCapability}, {@link useStudioStrings}, `useUiStore`, `useStudioDispatch`),
 * which renders it for that part alone.
 *
 * The three type arguments are the reader's, as {@link StudioContextValue} describes them: the
 * host's tool context, the inputs `bus.dispatch` is checked against and the outputs it answers
 * by. A reader of the studio's own verbs names `StudioToolInputs` and `StudioToolOutputs`, and
 * `useStudioDispatch` is that reader already written.
 *
 * @example
 * ```tsx
 * declare const itineraryId: string;
 *
 * const { bus, context } = useStudioContext<
 *   StudioToolContext,
 *   StudioToolInputs,
 *   StudioToolOutputs
 * >();
 *
 * const rename = async (name: string) => {
 *   if (bus === null || context === null) {
 *     return;
 *   }
 *
 *   const result = await bus.dispatch(context, "studio.itinerary.rename", { itineraryId, name });
 *   console.log(result.ok ? result.summary : result.error);
 * };
 * ```
 */
export const useStudioContext = <
  TCtx extends ToolBusContext = ToolBusContext,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
>(): StudioContextValue<TCtx, TInputs, TOutputs> => {
  const { bus, context } = useStudioDispatchSlice<TCtx, TInputs, TOutputs>();
  const store = use(StudioStoreContext);
  const capabilities = use(StudioCapabilitiesContext);
  const strings = use(StudioFollowingWordsContext);
  const config = use(StudioConfigContext);

  // One object for as long as its parts stand, so a reader that hands it on renders what it
  // is handed to for no part that did not move.
  return useMemo(
    () => ({ ...config, bus, capabilities, context, store, strings }),
    [config, bus, capabilities, context, store, strings],
  );
};

/**
 * useStudioActivities reads the activity catalog the host resolved.
 *
 * Every surface that names an activity (the picker, the segment list's engine hint, the
 * elevation panel's speed default, the suggest form's seed) reads it here rather than fetching
 * one. The catalog is the same for the whole tree and changes about as often as a deploy, so a
 * component reaching for it independently would be the same request repeated behind a cache
 * whose absence nothing would notice.
 *
 * Always an array, never undefined: a surface outside a provider gets an empty catalog, which
 * is what an activity picker with no options and a row naming its activity by id already do.
 * The distinction between "loading" and "loaded empty" belongs to whoever holds the query, and
 * no surface here branches on it.
 */
export const useStudioActivities = (): readonly CategoryActivities[] =>
  use(StudioConfigContext).activities;

/**
 * useStudioDemUrl reads the elevation raster the host supplied, for a surface that seeds its own
 * map rather than going through {@link useStudioMapSync}.
 *
 * `undefined` outside a provider and inside one that supplied none: the same answer, because
 * they mean the same thing: render the relief flat.
 */
export const useStudioDemUrl = (): string | undefined => use(StudioConfigContext).demUrl;

/**
 * useStudioHeader reads what the host put in place of the studio's own brand lockup.
 *
 * Three answers rather than two, and keeping them apart is the whole reason this hook does not
 * collapse to `?? null` the way its neighbours do:
 *
 *  - `undefined`, "not configured": the Mountaya lockup stands. Outside a provider too,
 *    which is the same answer for the same reason: a header rendered in a story or a print view
 *    is still this package's header.
 *  - `null`: the host asked for NO header.
 *  - anything else: the host's own node, or a `{ icon, title, baseline }` to draw.
 *
 * It answers what was SET, not what will be drawn. `StudioHeader` is where the `white-label`
 * entitlement is read, because that answer moves after the studio mounts and this one does not.
 */
export const useStudioHeader = (): StudioHeaderOverride | undefined =>
  use(StudioConfigContext).header;

/**
 * useStudioLanguageMark reads the mark a language picker draws beside each language.
 *
 * `undefined` outside a provider, and `undefined` inside one that supplied none: the same
 * answer, because they mean the same thing: draw the names alone. `LanguageSelect` takes this
 * shape directly as its `renderMark`, so a picker inside a studio needs no prop at all.
 */
export const useStudioLanguageMark = (): ((language: MapLanguage) => ReactNode) | undefined =>
  use(StudioConfigContext).languageMark ?? undefined;

/**
 * useStudioLanguages reads which languages this studio's pickers offer, already labelled.
 *
 * Every picker in the studio reads it rather than building its own list, which is the property
 * worth having: "which languages is this product available in" is one answer, and a surface that
 * derives it separately is a surface that can offer a different set. Outside a provider it is
 * English alone, the one language built in.
 */
export const useStudioLanguages = (): readonly { label: string; value: MapLanguage }[] =>
  use(StudioConfigContext).languages;

/**
 * useStudioDensity reads which tier the studio's own regions draw at.
 *
 * Every surface that mounts a scoped theme reads it rather than importing a constant, so a
 * host's `density` reaches them all at once, and a surface added later inherits the tier
 * instead of shipping at whichever one its author happened to copy.
 */
export const useStudioDensity = (): StudioDensity => use(StudioConfigContext).density;

/**
 * useStudioTokens reads the `--mtya-*` overrides the host declared, as a `style` object.
 *
 * The studio mounts elements from `@mountaya/elements-react`, and each of those ASSIGNS its own
 * token block on its root rather than inheriting one, so a token set on the studio root is
 * shadowed by the element and never reaches it. Handing the same object down as an inline
 * `style` is what closes that: an inline declaration outranks a class rule, so the element
 * reads the host's value and falls back to its own block for everything unstated.
 *
 * @returns One object per token set the provider holds.
 */
export const useStudioTokens = (): Record<string, string> => {
  const { tokens } = use(StudioConfigContext);

  // One object per token set the provider holds, so a memoized element handed it as `style`
  // renders again only when a token moved.
  return useMemo(() => studioTokenStyle(tokens ?? undefined), [tokens]);
};

/**
 * StudioPeerNameSeam answers who a collaborator IS, for one organization.
 *
 * A factory rather than a resolver, because the organization is chosen at render time (the
 * active zone's, else the active itinerary's), and that lives in the studio's own store, which
 * the host creates. A seam bound above the host therefore cannot read it.
 */
export type StudioPeerNameSeam = (organizationId: string | null) => PeerNameResolver;

/**
 * inertPeerName is what a studio with no directory of people reads.
 *
 * A function rather than `undefined`, for the reason `inertArtwork` below is one: a surface asks
 * for a name and either gets one or does not, and every caller already handles the null: it
 * falls back to the peer's initials, which is what a studio shows before a member list lands
 * anyway. Hoisted at both levels, because both sit behind a `??` and a fresh arrow would be a
 * new identity on every render.
 */
const inertPeerName: PeerNameResolver = () => null;
const inertPeerNames: StudioPeerNameSeam = () => inertPeerName;

/**
 * useStudioPeerName reads how a collaborator's id becomes a name, for ONE organization.
 *
 * The seam is the host's because a directory of people is: who may be named, and by what, is an
 * account question with no public read behind it. Every surface that names a peer (a lock
 * badge, a ghost label, a roster row) reads THIS one, so the studio never shows an id beside
 * one row and a name beside another.
 *
 * It takes the organization rather than resolving one, for the same reason the billing gate
 * does: the answer is per-organization and the host cannot know which one in advance. It also
 * cannot find out: the active resource lives in the studio's STORE, which the host CREATES, so
 * a binding that read it would be reading a context that does not exist yet where it is bound.
 *
 * The host's implementation calls hooks, so this is called unconditionally in a component body
 * exactly like one, and the seam's identity must be stable across renders.
 *
 * @param organizationId - The organization of the resource the surface shows, or null.
 * @returns The resolver, or one that resolves no name where the host supplied no seam.
 */
export const useStudioPeerName = (organizationId: string | null): PeerNameResolver =>
  (use(StudioConfigContext).resolvePeerName ?? inertPeerNames)(organizationId);

/**
 * inertArtwork is the resolver a studio with no host artwork of a given kind reads.
 *
 * A function rather than `undefined`, so every caller writes one shape: a surface asks for a
 * URL and either gets one or does not, and the absent-provider case is not a second branch it
 * has to remember. Hoisted, because it sits behind a `??` that a fresh arrow would make a new
 * identity on every render, and shared by both artwork seams, which answer the same nothing.
 */
const inertArtwork = (): undefined => undefined;

/**
 * useStudioActivityIconUrl resolves an activity's silhouette to an image URL.
 *
 * For the surfaces that composite rather than render: the video recorder's focus marker and
 * the elevation profile's follow-marker. Everything that draws a badge in a DOM goes through
 * `<ActivityIcon>` and the marker seam instead.
 *
 * Outside a provider, and inside one that supplied no resolver, it answers undefined for every
 * slug, which both callers already read as "no silhouette", so neither grows a branch.
 */
export const useStudioActivityIconUrl = (): ((slug: string) => string | undefined) =>
  use(StudioConfigContext).activityIconUrl ?? inertArtwork;

/**
 * useStudioLayerThumbnail resolves a map layer's slug to a picture of it.
 *
 * Every card grid that offers a layer reads it, so one layer cannot show two different
 * pictures in two places.
 *
 * Outside a provider, and inside one that supplied no resolver, it answers undefined for every
 * slug, and the grids render their cards with no media.
 */
export const useStudioLayerThumbnail = (): ((
  kind: StudioLayerKind,
  slug: string,
) => string | undefined) => use(StudioConfigContext).layerThumbnail ?? inertArtwork;

/**
 * useCapability answers whether the surface may perform a class of action.
 *
 * The question a component asks to decide whether to render a control at all. It is not a
 * substitute for the bus's own gate (dispatch checks again, because a surface that hid a
 * button has not stopped an agent from asking for the same verb), but rendering a control that
 * would be refused is its own bug.
 *
 * @param capability - The class of action asked about.
 * @returns Whether the studio above grants it; false outside a provider.
 */
export const useCapability = (capability: ToolCapability): boolean =>
  use(StudioCapabilitiesContext).has(capability);

/**
 * useStudioAppOrigin answers the origin a link that leaves this tab is built from.
 *
 * The provider's own value when it carries one, else `window.location.origin`: right wherever
 * the studio and the viewer are served together, which is every deployment that has not split
 * them. Empty outside a browser, so a snippet built server-side yields a relative URL rather
 * than one naming a host that does not exist.
 *
 * NOT `window.location.origin` at the call site, which is the mistake this hook exists to make
 * unnecessary: a development server answers on a port the published viewer never uses, so a
 * snippet built from it carries `localhost` into a publisher's page and fails there, silently,
 * after the paste.
 */
export const useStudioAppOrigin = (): string =>
  use(StudioConfigContext).appOrigin ??
  (typeof window === "undefined" ? "" : window.location.origin);

/**
 * The studio's own sentences, in the language the provider selected and with any overrides
 * merged.
 *
 * Beside `useMountayaStrings` rather than folded into it: a control reads the elements' words
 * and a studio surface reads these, and a consumer who mounts controls and no studio never has
 * to learn this one exists.
 *
 * The whole bundle, formatters included, so it follows each formatter a host restates: a
 * formatter written inline in `i18n.studioStrings` renders the caller at every render of the
 * host. A surface that reads some sections takes `useStudioScopedStrings`, which renders it for
 * no restated formatter where those sections hold none.
 */
export const useStudioStrings = (): StudioStrings => use(StudioFollowingWordsContext);

/**
 * The capabilities the studio takes from the world around it, as this tree was wired with them.
 *
 * Published as one object AND as one hook per seam, and neither is redundant. A surface reads
 * the one it needs (a panel reaching for `useStudioLinks()` names what it uses and reads
 * nothing else again), and a host wiring their own composition takes the whole set through
 * `useStudioMapSeams()` to hand on.
 *
 * There is no throwing variant. Every seam has a working default, so the default context
 * carries a working set and a surface outside a provider degrades to the browser's own
 * behaviour rather than to a blank screen.
 */
export const useStudioMapSeams = (): StudioSeams => use(StudioConfigContext).seams;

/** Where a product-meaningful moment or delay comes from. */
export const useStudioClock = (): Clock => use(StudioConfigContext).seams.clock;

/** How a number, a date and a relative moment reach a screen, in this studio's locale. */
export const useStudioFormatters = (): StudioFormatters =>
  use(StudioConfigContext).seams.formatters;

/** Where a device fix comes from, and whether asking would prompt. */
export const useStudioGeolocation = (): GeolocationSeam =>
  use(StudioConfigContext).seams.geolocation;

/** Where a link to somewhere outside the product goes, or that there is none. */
export const useStudioLinks = (): StudioLinks => use(StudioConfigContext).seams.links;

/** Where a preference that outlives a session is kept. */
export const useStudioStorage = (): StudioStorage => use(StudioConfigContext).seams.storage;

/**
 * Where a floating panel finds the toggle that opened it.
 *
 * Published because a consumer composing their own control stack and their own panel needs the
 * same pairing, and because the alternative, reading the button out of the document, finds the
 * first match on the page, so two studios would exempt each other's button, and it finds
 * nothing across a shadow root.
 */
export const useStudioControlAnchors = (): StudioControlAnchors =>
  use(StudioConfigContext).controlAnchors;
