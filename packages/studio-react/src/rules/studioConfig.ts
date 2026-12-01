/**
 * The configuration a studio surface takes, as a handful of objects rather than a flat list of
 * props.
 *
 * A flat list is not a length problem, it is a NAVIGATION problem. A consumer looking for
 * "how do I change the colours" would read past the query client, the capability set and the
 * tool handlers to find `tokens`, and a consumer looking for "how do I replace a verb" past the
 * glyph tables to find `handlers`; the generated props table would be a wall with no structure
 * in it.
 *
 * The groups are one per question:
 *
 *  - **`i18n`**: which words, and which regional conventions.
 *  - **`appearance`**: what it looks like.
 *  - **`behavior`**: what it does, and what a host does instead.
 *  - **`assets`**: where the pictures come from.
 *  - **`data`**: what it is showing, and to whom.
 *  - **`plugins`**: what a third party ADDS to it, which is the one `behavior` cannot express.
 *
 * The short head stays flat: `client`, `itineraryId` and `children`. The shortest useful call is
 * `<MountayaStudioHost client={…}>`, and burying a credential one level down would make the
 * first line a consumer writes longer than the thing it configures.
 *
 * **Shared between the host and `StudioProvider`**, which is the second reason and the larger
 * one for a port. A Dart or Swift SDK copying this family declares ONE set of these structs and
 * both of its surfaces take them; two surfaces with two spellings of one decision is what a port
 * has to reconcile before it can start. The host-only halves below `extend` the shared ones
 * rather than restating them, so the difference between the two surfaces is exactly the list of
 * extra members and nothing else.
 */

import type { MantineThemeOverride } from "@mantine/core";
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { ElementStyle, MountayaElementsProviderProps } from "@mountaya/elements-react";
import type { MountayaI18n, Translations } from "@mountaya/elements/i18n";
import type { TileRequestTransform } from "@mountaya/elements/map-client";
import type { MapLanguage, MapPaintOverrides } from "@mountaya/elements/style";
import type {
  CategoryActivities,
  StudioHandlers,
  StudioPersistence,
  StudioToolContext,
  StudioUrlSeam,
  StudioViewer,
  ThrownRecognizer,
  ToolCapability,
  ToolDispatchObserver,
  UiStoreApi,
} from "@mountaya/studio";
import type { AgentThreadsUrlSeam, RecoveryAddendum } from "@mountaya/studio/agent";
import type { StudioPluginEngine } from "@mountaya/studio/plugins";
import type { StudioNavigationBlocker, StudioNotify } from "@mountaya/studio/seams";
import type { StudioStrings, StudioStringsOverrides } from "@mountaya/studio/strings";

import type { StudioBillingGateSeam } from "../headless/providers/billingGate.js";
import type { StudioCopilotSeam } from "../headless/providers/copilot.js";
import type { StudioOrganizations } from "../headless/providers/organizations.js";
import type {
  StudioPluginErrorReporter,
  StudioReactPlugin,
} from "../headless/providers/plugins.js";
import type {
  NavigationSeam,
  StudioLayerKind,
  StudioPeerNameSeam,
  StudioSeamOverrides,
} from "../headless/providers/studio.js";
import type { ImportRoutingGuidePictures } from "../import/rules/routingGuidePictures.js";
import type { StudioHeaderOverride } from "../panels/rules/studioHeader.js";
import type { StudioDensity } from "../theme/rules/density.js";
import type { StudioTokens } from "../theme/rules/tokens.js";

/**
 * Which words a studio says, and which regional conventions it writes them under.
 *
 * Extends `MountayaI18n` (the elements' own fields, declared in `@mountaya/elements/i18n` so a
 * renderer-free consumer and a port both reach them) with the ones a STUDIO adds. That
 * inheritance is the point rather than a convenience: a host that has set `language` on an
 * element and on a studio has set one field twice with one meaning.
 *
 * `strings` is the ELEMENTS' bundle and `studioStrings` is the studio's. Two bundles because
 * they are published from two packages on two translation schedules, and a consumer renaming one
 * panel's verb should not inherit responsibility for the map chrome's labels.
 */
export interface StudioI18nConfig extends MountayaI18n {
  /**
   * The mark every language picker in the studio draws beside a language name.
   *
   * Omitted, the pickers are plain lists of endonyms, a complete language picker, since a flag
   * is a country and a language is not. Pass a stable function: the studio's context is keyed on
   * it, so a function written inline renders every surface again at each render of the host.
   */
  readonly languageMark?: ((language: MapLanguage) => ReactNode) | undefined;
  /**
   * Which languages the studio's own pickers offer. Defaults to English and the languages handed
   * over in {@link studioTranslations}.
   *
   * Any `MapLanguage`, not only the translated ones: `resolveBundle` supports a consumer
   * supplying German through `studioStrings: { de: … }`, so the studio offers what a consumer
   * supplies.
   */
  readonly languages?: readonly MapLanguage[] | undefined;
  /**
   * The studio's own sentences, merged onto the selected language, key by key: an override that
   * names one sentence leaves the rest of its section as shipped. The map chrome's sentences are
   * {@link strings}.
   */
  readonly studioStrings?: StudioStringsOverrides | undefined;
  /**
   * The STUDIO's words in each language beyond English the page imported, keyed by language:
   * `{ fr: frStudioStrings }` from `@mountaya/studio/strings/fr`, beside the elements' French in
   * `translations`. A language asked for and not handed over reads in English and says so once
   * in development.
   *
   * Held by its members, so a set written inline resolves once.
   */
  readonly studioTranslations?: Translations<StudioStrings> | undefined;
}

/**
 * What a studio looks like: the part a design system does not answer.
 *
 * No Mantine type reaches this interface, which is what lets the headless provider take it: a
 * consumer of `@mountaya/studio-react/headless` brings their own components and still wants the
 * tokens, the scheme and the canvas paint.
 */
export interface StudioAppearanceConfig {
  /**
   * A class of your own on the surface's root element, merged with `.mtya-studio`, which the
   * stylesheet's container queries measure and its token block is declared on. Plain CSS on your
   * class beats every rule this package ships, which are unlayered and come earlier.
   */
  readonly className?: string | undefined;
  /**
   * Which colour scheme to paint in. Omitted, the studio follows Mantine's computed scheme.
   *
   * Stated on the studio's root as `data-mtya-color-scheme`, the attribute every sheet in the
   * family reads, the elements' and the studio's alike.
   */
  readonly colorScheme?: "dark" | "light" | undefined;
  /**
   * How tightly the studio draws its panels, forms and conversation.
   *
   * @default "compact"
   */
  readonly density?: StudioDensity | undefined;
  /**
   * What `<StudioHeader />` draws in place of the Mountaya lockup: a node of your own, or a
   * `{ icon, title, baseline }` rendered in the studio's own treatment.
   *
   * Requires the `white-label` entitlement, the same one that takes the Mountaya mark off a video
   * preview and the frames a recorder composites. Set by a viewer who does not hold it, the
   * override is REFUSED rather than partially honoured, and the header keeps saying Mountaya.
   *
   * `null` hides the header entirely, for a host whose own chrome already says whose studio this
   * is. That is a meaning rather than an absence, which is why omitting the field is `undefined`
   * and not `null`.
   */
  readonly header?: StudioHeaderOverride;
  /**
   * Overrides for what the MAP draws: the itinerary stroke, its casing, the layer ranks, the
   * palette a new segment is assigned from.
   *
   * A second seam beside {@link tokens} rather than more custom properties, and it has to be:
   * MapLibre evaluates paint expressions inside its own renderer against no DOM element, so a
   * `var(--mtya-accent)` reaches it as an unreadable string. The tokens theme the chrome AROUND
   * the canvas; this themes what is drawn IN it.
   *
   * Folded per key, so `{ itinerary: { casingColor } }` changes the halo and leaves every width,
   * dash and rank as shipped.
   */
  readonly paint?: MapPaintOverrides | undefined;
  /**
   * Inline style on the surface's root, merged over the layout it needs for itself and over the
   * tokens, so `style={{ "--mtya-accent": "#7048e8" }}` overrides the one property it names.
   */
  readonly style?: ElementStyle | undefined;
  /**
   * Overrides for the `--mtya-*` properties the studio and its elements are drawn with.
   *
   * The object is held for as long as its own members are the ones the render before stated,
   * compared one level deep by `Object.is`, so it may be written inline.
   */
  readonly tokens?: StudioTokens | undefined;
}

/**
 * Where the pictures come from.
 *
 * A glyph table per paint mode rather than one, and the reason is on `MountayaElementsProvider`:
 * a set has one paint mode, and a map control, a menu item and a waypoint mark are not drawn the
 * same way.
 */
export interface StudioAssetsConfig {
  /**
   * Where an activity's silhouette can be fetched as an image, for the surfaces that composite
   * rather than render: the recorder's focus marker and the elevation profile's follow-marker.
   * Omitted, both draw a plain disc.
   *
   * Pass a stable function: the studio's context is keyed on it, so a function written inline
   * renders every surface again at each render of the host.
   */
  readonly activityIconUrl?: ((slug: string) => string | undefined) | undefined;
  /**
   * The elevation raster every map in the studio bakes its always-on relief from, as a TileJSON
   * URL. Omitted, a map reads the elevation the layers manifest names, and renders flat where it
   * names none.
   */
  readonly demUrl?: string | undefined;
  /**
   * Glyphs for the map controls.
   *
   * @default the bundled Lucide set
   */
  readonly controlIcons?: MountayaElementsProviderProps["controlIcons"];
  /**
   * The pictures the import routing guide argues with, each as a URL you serve.
   *
   * The package ships no picture: what a studio's map looks like is the host's own. A comparison
   * is shown when both of its pictures are stated, and the guide makes that argument in words
   * otherwise. `MountayaStudioHost` hands them to the guide it mounts; a headless consumer states
   * them on its own `ImportRoutingGuideProvider`.
   *
   * @default undefined, and the guide requests no image
   */
  readonly importRoutingGuidePictures?: ImportRoutingGuidePictures | undefined;
  /**
   * The picture of a map layer, for the card grids that offer one. Omitted, a card shows the
   * layer's name with no picture.
   *
   * Pass a stable function: the studio's context is keyed on it, so a function written inline
   * renders every surface again at each render of the host.
   */
  readonly layerThumbnail?:
    | ((kind: StudioLayerKind, slug: string) => string | undefined)
    | undefined;
  /**
   * Glyphs for the places an element draws, the waypoint marks on an elevation curve.
   *
   * @default the bundled marker set, never {@link controlIcons}
   */
  readonly markerIcons?: MountayaElementsProviderProps["markerIcons"];
  /**
   * Glyphs for the studio's own surfaces, as distinct from the map controls.
   *
   * @default {@link controlIcons} where it is stated, and the bundled outline set otherwise
   */
  readonly uiIcons?: MountayaElementsProviderProps["uiIcons"];
}

/**
 * What the studio does, and what a host does instead.
 *
 * The members here are the ones BOTH surfaces take. A host mounting the assembled studio has
 * more to override, because it has more that is mounted for it: see `StudioHostBehaviorConfig`.
 */
export interface StudioBehaviorConfig {
  /**
   * The origin every link that has to work outside this tab is built from: the embed snippet a
   * publisher pastes into their own page, and the share link they send.
   *
   * Omitted, it is `window.location.origin`, which is right wherever the studio and the viewer
   * are served together. State it where they are not, a development server on another port
   * among them, or a snippet carries that origin into a publisher's page.
   */
  readonly appOrigin?: string | null | undefined;
  /**
   * The router the studio sends a reader through when a surface links somewhere. Omitted, the
   * surfaces offer no link.
   *
   * Held by its members, so it may be written inline over a router's own two functions.
   */
  readonly navigation?: NavigationSeam | null | undefined;
  /**
   * How a collaborator's user id becomes a name, for every surface that names a peer. Omitted, a
   * peer is drawn with their initials.
   *
   * Pass a stable function: the studio's context is keyed on it, so a function written inline
   * renders every surface again at each render of the host.
   */
  readonly resolvePeerName?: StudioPeerNameSeam | undefined;
  /**
   * The capabilities the studio takes from the world around it, wholly or in part.
   *
   * Folded onto the browser defaults, so a host overriding one keeps the rest. Every seam has a
   * shipped implementation that does nothing, and doing nothing is a state every surface already
   * renders: `createInertStudioSeams()` turns them all off at once.
   *
   * A member left out or written as `undefined` keeps its default, so a host forwards a seam it
   * may not hold.
   *
   * The object is held for as long as its own members are the ones the render before stated,
   * compared one level deep by `Object.is`: written inline over seams declared once, it folds
   * no new set, and a seam built inline is a new member at every render.
   */
  readonly seams?: StudioSeamOverrides | undefined;
}

/**
 * What the studio is showing, and to whom.
 *
 * The members here are the ones BOTH surfaces take; a host resolves the rest for itself out of
 * the client it was given.
 */
export interface StudioDataConfig {
  /**
   * The activity catalog every surface that names an activity reads.
   *
   * Omitted, `MountayaStudioHost` reads it once through `useActivities()` and hands it down. Pass
   * a query's `data` straight through, `undefined` included: an absent catalog reads as one shared
   * empty catalog, where a `?? []` at the call site is a new array at each render. The studio's
   * context is keyed on the list, so a list written inline renders every surface again at each
   * render of the host.
   */
  readonly activities?: readonly CategoryActivities[] | null | undefined;
  /**
   * What this studio grants. `MountayaStudioHost` grants the whole editor where none is stated;
   * a read-only surface states `["embedding", "share"]`.
   *
   * The bus gates a verb on this set and a component gates its own affordance on it, so the two
   * read one set.
   *
   * `ToolCapability` rather than `StudioCapability`, and the difference is deliberate: the open one
   * admits a host's OWN capability string beside the studio's own, which is what a consumer
   * gating their own surfaces off the same set needs. The host and the headless provider take it
   * under one type, since it is one prop with one meaning.
   *
   * An array or a set is read at every render, so one a host mutates in place is followed from
   * the next render. An iterator (what `grants.values()` hands over) yields its members once: it
   * is read once, and its members are held for as long as the host hands the same object.
   */
  readonly capabilities?: Iterable<ToolCapability> | undefined;
  /**
   * The studio's state, from `createUiStore()`. `MountayaStudioHost` creates one per mount where
   * none is stated.
   *
   * Pass one to seed it: `createUiStore(embedUiBaseline)` starts a read-only viewer with no
   * enrichment overlay and no point-of-interest group. Every write after the mount crosses the
   * bus.
   *
   * Build it once per mount (`useState(createUiStore)`): one built in the render body is a new
   * store, and a studio that forgets its state, at each render of the host.
   */
  readonly store?: UiStoreApi | undefined;
}

/**
 * What an ASSEMBLED studio does, and what a host does instead.
 *
 * Everything the headless provider takes, plus the members that only make sense where the host
 * builds the bus and mounts the surfaces: a handler to replace, a confirmation to raise, a
 * departure to hold. A headless consumer wires each of those into the bus and the tool context
 * themselves, which is what "headless" means here rather than an omission.
 */
export interface StudioHostBehaviorConfig extends StudioBehaviorConfig {
  /**
   * The seam a verb outside the viewer's agreement hands its subject to, so the host attaches its
   * own action. Omitted, a surface at a limit states the limit and offers nothing.
   *
   * Pass a stable object: the studio's context is keyed on it, so one written inline renders
   * every surface again at each render of the host.
   */
  readonly billing?: StudioBillingGateSeam | undefined;
  /**
   * The gate the bus awaits before a destructive verb runs. Omitted, the host renders its own
   * dialog. A promise that resolves `false` is a refusal the verb reports as a structured
   * failure.
   *
   * Read when a verb asks, so one written inline costs nothing beneath.
   */
  readonly confirm?: StudioToolContext["confirm"];
  /**
   * The host's binding of the co-pilot: whether it may run for an organization, which model line
   * to name, and what to show in place of the conversation when the host withholds it. Omitted,
   * the studio has no co-pilot.
   *
   * Pass a stable object: the studio's context is keyed on it, so one written inline renders
   * every surface again at each render of the host.
   */
  readonly copilot?: StudioCopilotSeam | undefined;
  /**
   * Handlers to add or replace, spread over the published defaults: a key that names a published
   * verb replaces its handler and leaves the rest of the studio as shipped.
   *
   * Each entry is read when its verb is dispatched, so a map written inline builds no bus. A verb
   * stated as `undefined` is taken out of the studio: it is off the bus, the co-pilot is not
   * offered it, and every menu leaves out the item that would dispatch it
   * (`{ "studio.collection.manage.open": undefined }` for a host that manages collections itself).
   */
  readonly handlers?: StudioHandlers<StudioToolContext> | undefined;
  /**
   * Marks an organization's AI configuration stale after a co-pilot run is refused for a fault
   * that turns on it: the configuration is missing, or the reader has no access to it. Omitted,
   * the refusal still shows its message and the configuration is read again at its next refetch.
   */
  readonly invalidateAiConfig?: ((organizationId: string) => void) | undefined;
  /**
   * Marks the reader's memberships stale after a co-pilot run is refused or ended for want of
   * access: its start or its stream is answered 402, 403 or 404, a message finds its run gone, or
   * the run ends because its member may not run it there any more (no write role in its
   * organization, or an agreement that does not include Map Studio). The
   * co-pilot's availability is the host's answer from the memberships, so the notice the panel
   * shows next follows the role the reader holds now. Omitted, the refusal still shows its message
   * and the memberships are read again at their next refetch.
   */
  readonly invalidateMemberships?: (() => void) | undefined;
  /**
   * The gate that holds a departure while there is unsaved work. Omitted, a departure is never
   * held.
   *
   * Pass a stable object: the studio's context is keyed on it, so one written inline renders
   * every surface again at each render of the host.
   */
  readonly navigationBlocker?: StudioNavigationBlocker | undefined;
  /**
   * How the studio tells a reader something happened. Omitted, the studio works silently.
   *
   * Pass a stable object: the studio's context is keyed on it, so one written inline renders
   * every surface again at each render of the host.
   */
  readonly notify?: StudioNotify | undefined;
  /**
   * A telemetry observer, called once per dispatch with its outcome and latency, for every verb a
   * reader runs and every verb the co-pilot runs. An observer that throws changes no dispatch:
   * the fault is raised on a microtask, where the page's own error handling sees it.
   *
   * Read when a dispatch reports, so one written inline is attached once.
   */
  readonly onDispatch?: ToolDispatchObserver | undefined;
  /**
   * Asks the host whether the reader is still signed in after the API refused the browser's own
   * session under a co-pilot run: its start, its stream or a message into it is answered 401, as
   * it is once the reader signs out or their session is revoked. The host sends a reader nobody
   * is signed in as to sign in. Called once per refusal, once the conversation has settled. A 401
   * says nothing of the reader's access, so `invalidateMemberships` is not asked for it.
   *
   * Called only where the client rides the browser's own session. Under a publishable key a 401
   * refuses the key or the session token beside it, which is no sign-in a host can ask about, so
   * the studio calls nothing. Omitted, the refusal still shows its message.
   *
   * Read when a run is refused, so one written inline is attached once.
   */
  readonly onSignInRefused?: (() => void) | undefined;
  /**
   * Recognizers for a host's own thrown errors, asked before the status table and before the
   * published ones, which stay. This is where a host classifies what only it can tell apart,
   * such as a billing code that means "attach a card" rather than "outside the agreement".
   *
   * Read when a throw is classified, so a list written inline builds no bus.
   */
  readonly recognizers?: readonly ThrownRecognizer[] | undefined;
  /**
   * The host's own remedy for a co-pilot call that failed, which the model reads after the
   * playbook's recovery for that tool and code: where in this product a reader finds what the
   * failure says is missing. Omitted, the model reads the playbook's recovery alone. The video
   * wizard's director takes its own, as `video.recoveryAddendum`.
   *
   * Read when a call fails, so one written inline builds no conversation.
   */
  readonly recoveryAddendum?: RecoveryAddendum | undefined;
  /**
   * Whether a co-pilot run names the server tools its model sees, from the tools the
   * conversation's surfaces route to. Omitted, a run names none and keeps every server tool its
   * credential reaches.
   *
   * Leave it off under a publishable key: a run under a key calls no server tool, and the API
   * refuses a start or an update that names any. A host on the browser's own session turns it on
   * to narrow the server tools a run offers its model.
   *
   * @default false
   */
  readonly routesServerTools?: boolean | undefined;
  /**
   * How the open co-pilot thread is mirrored into the address bar, and read back out of it.
   * Omitted, a thread opens and closes and does not survive a reload or a shared link.
   */
  readonly threadsUrl?: AgentThreadsUrlSeam | undefined;
  /**
   * The studio's own slice of the address bar, which a content-open verb patches so a reload
   * reopens what was open. A `MountayaStudio` given no `url` of its own mirrors its map state
   * into it (the terrain, the overlay, the enrichments and the time offset) and restores it from
   * there on mount. Omitted, those verbs mirror nothing.
   */
  readonly url?: StudioUrlSeam | undefined;
  /**
   * What the export-as-video wizard `MountayaStudio` opens is bound to: its director's remedy for
   * a failed call, and the transform its preview map's tile requests ride. Omitted, the wizard
   * runs on the studio's own answers: the director reads the playbook's recovery alone, and the
   * preview draws each itinerary's published tiles under the studio map's credential.
   *
   * The wizard also takes {@link invalidateAiConfig}, which its director shares with the
   * co-pilot, so a host states that once.
   *
   * Held by its members, so it may be written inline over values declared once.
   */
  readonly video?: StudioVideoConfig | undefined;
}

/**
 * What the export-as-video wizard is bound to, where a studio mounts it for its host.
 *
 * `MountayaStudio` opens the wizard itself when a reader exports an itinerary as a video, and
 * draws its preview through the studio's own map client, so the preview and the editor read
 * under one credential. What is left are the two answers only a host has, each with a stated
 * absence.
 */
export interface StudioVideoConfig {
  /**
   * The host's own remedy for a call of the wizard's director that failed, which the model reads
   * after the playbook's recovery for that tool and code. Distinct from the co-pilot's
   * `behavior.recoveryAddendum`, since the director runs the camera verbs alone.
   *
   * Omitted, the model reads the playbook's recovery alone. Read when a call fails, so one written
   * inline builds no conversation.
   */
  readonly recoveryAddendum?: RecoveryAddendum | undefined;
  /**
   * The transform each request of the wizard's preview map rides, in place of the one the wizard
   * derives.
   *
   * Omitted, the wizard derives one from the studio's map client: its browser-safe credential,
   * its Tile API origin as the only host that receives it, and its language, as the studio's map
   * derives its own. To each request it claims, it adds `surface=published`, so the preview, and
   * the video recorded from it, draw the itinerary's published snapshot rather than the draft the
   * editor holds.
   *
   * Supply one for what that derivation cannot know: a header of your own, an origin the client
   * does not speak to. A transform of your own replaces the derived one whole, so it carries the
   * credential and asks for `surface=published` itself.
   */
  readonly transformRequest?: TileRequestTransform | undefined;
}

/**
 * What a host ADDS to the studio, as distinct from what it replaces.
 *
 * A group of its own rather than a member of `behavior`, and the line between them is the
 * question each answers. `behavior` is "what does it do, and what do you do instead": a handler
 * to replace, a confirm gate to raise, a router to send a reader through. A plugin adds
 * something the package has never heard of, in a place the package chose to open. Those are
 * different enough that folding them together would make `behavior` mean
 * "everything about behaviour", which is the flat-props problem the grouping exists to solve.
 *
 * Host-only, and it has to be: a headless consumer mounts their own surfaces, so the render
 * sites a contribution lands in do not exist for them. What they can still use is the registry
 * itself, from `@mountaya/studio/plugins`, driving their own components off `at(slot)`.
 */
export interface StudioPluginsConfig {
  /**
   * The plugins this studio installs, reconciled by id whenever the array changes.
   *
   * Hoist the declarations to module scope. The registry replaces a stored declaration when its
   * object reference changed, which is what makes a host that re-localizes its labels work, so
   * an array rebuilt inline on every host render re-renders the menus beneath it.
   */
  readonly install?: readonly StudioReactPlugin[] | undefined;
  /**
   * Where a failed plugin is reported, as ONE object discriminated on `kind`: a `run` that threw,
   * a `view` that threw during render, or an `install` the registry refused.
   *
   * ```ts
   * onError: (failure) => {
   *   if (failure.kind === "install") {
   *     report(failure.plugin.id, failure.error);
   *   } else {
   *     report(failure.contribution.qualifiedId, failure.error);
   *   }
   * };
   * ```
   *
   * Omitted, a failure renders nothing and is silent, which is the right default for a menu
   * row (one broken plugin must not take the dropdown with it) and the wrong one for a host who
   * would like to know. A refusal names the DECLARATION rather than a contribution, because
   * producing one is exactly what the refusal prevented; narrow the error with
   * `isStudioPluginError` to read the defect list.
   *
   * A refusal is reported once for as long as `install` goes on stating its declaration, a list
   * written inline included: the declaration is found again by the id it states. It is reported
   * again once the list stops stating the declaration and states it again, and when the
   * declaration is refused in other words.
   *
   * A member of `install` that is no object states no declaration to name: it is refused, this
   * reporter is not called for it, and its refusal is raised on a microtask once the host has
   * committed, where the page's own error handling sees it. A server render commits nothing and
   * raises none. Such a member is raised once by the same rule, however often the list is
   * restated.
   *
   * Write it inline if that is what reads best. The host holds it through a ref and dispatches
   * through one stable function, so an arrow rebuilt on every render costs nothing beneath.
   */
  readonly onError?: StudioPluginErrorReporter | undefined;
  /**
   * A plugin engine of your own, instead of the one the host builds.
   *
   * For a host that installs and uninstalls from OUTSIDE the studio: a settings screen that
   * enables a plugin, a marketplace that loads one on demand. Supplied, `install` is still
   * reconciled into it, so the two compose rather than competing: a reconciliation takes back
   * only what a declared list installed, never what you installed through the engine yourself.
   *
   * The host attaches its BUS to whichever engine it ends up with, for as long as it is
   * mounted, so a plugin you installed before the studio mounted has its tools on the same bus
   * the co-pilot dispatches through, and gets them back when the studio unmounts.
   *
   * Build it once, outside the render: an engine built in the render body is a new registry at
   * each render of the host, which the bus is attached to again and every plugin menu reads anew.
   */
  readonly engine?: StudioPluginEngine<ReactNode> | undefined;
}

/**
 * What an ASSEMBLED studio looks like, including the two answers only a design system has.
 *
 * `theme` and `mantine` are here rather than on the shared interface because
 * `@mountaya/studio-react/headless` brings no design system: it has nothing to theme and
 * nothing to decide about mounting a provider for one. The split keeps the headless entry's
 * graph free of `@mantine/*` in the TYPES as well as at runtime.
 */
export interface StudioHostAppearanceConfig extends StudioAppearanceConfig {
  /**
   * Whether this host mounts a `MantineProvider` or inherits the one above it.
   *
   * `provide`, the default, mounts one scoped to the studio's root: its colour scheme and its
   * variables are written there, never on the page's `<html>` or `:root`, so a second studio
   * beside it keeps its own and the page keeps its scheme. A page that runs a `MantineProvider` of
   * its own writes its scheme on `<html>` as well, and where the two schemes differ Mantine's
   * per-scheme rules match both and are settled by their order in the sheet: such a page mounts
   * the studio with `inherit`, or in the page's scheme.
   *
   * `inherit` merges the studio's theme into the provider above through a nested
   * `MantineThemeProvider`, so the application's palette, radii and fonts stay; the studio's
   * {@link colorScheme} then reaches its own sheet and the elements, while Mantine's components
   * follow the enclosing provider's scheme. Either way the studio's dialogs, menus and tooltips
   * are portalled inside its root.
   *
   * @default "provide"
   */
  readonly mantine?: "inherit" | "provide" | undefined;
  /**
   * The Mantine theme this host merges over the studio's published base: the base first, then
   * the density, then this.
   *
   * Held by its content, compared member by member at every depth with functions by identity,
   * so it may be written inline.
   */
  readonly theme?: MantineThemeOverride | undefined;
}

/**
 * What an ASSEMBLED studio is showing, and to whom.
 *
 * The host resolves reads for itself out of the client it was given, so it takes the query
 * client and the viewer that a headless consumer supplies through their own providers and their
 * own tool context. Who a write acts as is the session token's to say: the client's.
 */
export interface StudioHostDataConfig extends StudioDataConfig {
  /**
   * The organizations this reader may write to, for every scope picker in the studio. Omitted,
   * the studio writes to the reader's personal scope alone.
   *
   * It is also who may edit an itinerary. Stated, the editor offers an itinerary's edits only to
   * a reader whose `writable.writableOrgIds` holds the organization that owns it (or to the
   * author of a personal one), and the editing verbs refuse anyone else with `forbidden` before
   * a request. Omitted, no role is asked and the API decides.
   *
   * Pass a stable object: the studio's context is keyed on it, so one written inline renders
   * every surface again at each render of the host.
   */
  readonly organizations?: StudioOrganizations | undefined;
  /**
   * The query client every read beneath this host runs on.
   *
   * State it and the host mounts a `QueryClientProvider` for it; omit it and the host inherits
   * the one above; with neither, the host creates one per mount.
   *
   * Build it once per mount: one built in the render body is a new cache at each render of the
   * host, and every read starts over.
   */
  readonly queryClient?: QueryClient | undefined;
  /**
   * Where a committed write GOES. Unset, it is the Mountaya API through the client above.
   *
   * The counterpart to {@link viewer} and it sits beside it on purpose: one names who is reading
   * and the other where what they write lands. Set {@link localStudioPersistence} or
   * {@link memoryStudioPersistence} and the editor's verbs all work against a local session
   * instead of an organization's catalogue, while the reads (search, geocoding, points of
   * interest, directions and tiles) keep going to the real APIs through the same client. That is
   * what a demo, a docs example and a sandbox inside your own Embedded Studio each need.
   */
  readonly persistence?: StudioPersistence | undefined;
  /**
   * The product this host renders: `"studio-embedded"`, the Embedded Studio, where none is
   * stated, or `"embedding"`, Map Publishing's hosted embed served from Mountaya's own origin.
   *
   * An Embedded Studio runs on a session token minted for `studio-embedded`, and the host refuses
   * a token minted for any other surface, and a publishable key given none, with a
   * `MountayaConfigurationError` before the studio sends anything. A client carrying a share token,
   * or the browser's own session and no key, is taken whatever this states. The hosted embed is
   * read-only, and the API records it by the origin it is served from rather than by a session, so
   * the host does not read the token its client carries: a key with a session minted for any
   * surface is taken, and so is a key alone. It grants `embedding` and `share`
   * alone, the pair it grants where `capabilities` states nothing, and refuses `editor` or
   * `authenticated` beside it with a `MountayaConfigurationError`.
   *
   * Stated on a page of your own, it lifts the host's check and nothing else: the API records a
   * request by the session it carries and the origin it comes from, so what the studio asks there
   * under an `api` session is counted as your own clients' requests are, and a `studio-embedded`
   * operation still refuses that session.
   */
  readonly surface?: "embedding" | "studio-embedded" | undefined;
  /**
   * The person reading this studio: their id, their entitlements, and the units they read in.
   * Omitted, the studio runs for an anonymous reader on metric units who holds no entitlement,
   * which suits a public embed; an application binds its signed-in reader here, built with
   * `usePlatformViewer` from what Mountaya answers for each of their scopes.
   */
  readonly viewer?: StudioViewer | undefined;
}
