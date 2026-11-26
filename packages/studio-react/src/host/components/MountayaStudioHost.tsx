import {
  MantineProvider,
  MantineThemeProvider,
  useComputedColorScheme,
  useMantineTheme,
} from "@mantine/core";
import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { type ReactNode, type RefObject, use, useEffect, useId, useMemo, useRef } from "react";

import { type Mountaya, MountayaConfigurationError } from "@mountaya/client";
import {
  MountayaProvider,
  useActivities,
  useMountaya,
  useMountayaOrNull,
} from "@mountaya/client-react";
import { MountayaElementsError } from "@mountaya/elements/errors";
import {
  cx,
  type ElementStyle,
  MountayaElementsProvider,
  useLatestRef,
} from "@mountaya/elements-react";
import {
  createMemoryViewer,
  createUiStore,
  restStudioPersistence,
  type StudioCapability,
  type StudioViewer,
  type UiStoreApi,
} from "@mountaya/studio";
import type { StudioNavigationBlocker, StudioNotify } from "@mountaya/studio/seams";

import { AgentThreadsProvider } from "../../agent/providers/AgentThreadsProvider.js";
import { useStudioCache } from "../../cache/hooks/useStudioCache.js";
import { useCapabilitySet } from "../../headless/hooks/useCapabilitySet.js";
import { useStableMembers } from "../../headless/hooks/useStableMembers.js";
import {
  StudioBillingGateProvider,
  type StudioBillingGateSeam,
} from "../../headless/providers/billingGate.js";
import { StudioCopilotProvider, type StudioCopilotSeam } from "../../headless/providers/copilot.js";
import { StudioNavigationBlockerProvider } from "../../headless/providers/navigationBlocker.js";
import { StudioNotifyProvider } from "../../headless/providers/notify.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioPluginsProvider } from "../../headless/providers/plugins.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ImportRoutingGuideProvider } from "../../import/providers/ImportRoutingGuideProvider.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";
import { ActivityGuideProvider } from "../../itinerary/providers/ActivityGuideProvider.js";
import { useConfirmGate } from "../../modals/hooks/useConfirmGate.js";
import type {
  StudioAssetsConfig,
  StudioHostAppearanceConfig,
  StudioHostBehaviorConfig,
  StudioHostDataConfig,
  StudioI18nConfig,
  StudioPluginsConfig,
} from "../../rules/studioConfig.js";
import { StudioPortalScope } from "../../theme/components/StudioPortalScope.js";
import { useResolvedStudioTheme } from "../../theme/hooks/useResolvedStudioTheme.js";
import { studioTokenStyle } from "../../theme/rules/tokenStyle.js";
import type { StudioTokens } from "../../theme/rules/tokens.js";
import { useEmbeddedStudio } from "../hooks/useEmbeddedStudio.js";
import { useItineraryActivation } from "../hooks/useItineraryActivation.js";
import { memberCapabilities, useMemberGrants } from "../hooks/useMemberGrants.js";
import { useStudioHostSurfaces } from "../hooks/useStudioHostSurfaces.js";
import { useStudioPluginBinding } from "../hooks/useStudioPluginBinding.js";
import { useStudioSessionHeld } from "../hooks/useStudioSessionHeld.js";
import { useStudioToolBus } from "../hooks/useStudioToolBus.js";
import { useStudioToolContext } from "../hooks/useStudioToolContext.js";
import { StudioHostContext, type StudioHostRegistry } from "../providers/hostRegistry.js";
import { StudioHostSurfaceProvider } from "../providers/hostSurface.js";
import { StudioHostVideoProvider } from "../providers/hostVideo.js";

/** The attribute that names one studio's root on the page, for the design system it provides. */
const STUDIO_ID_ATTRIBUTE = "data-mtya-studio";

/**
 * FULL_STUDIO_CAPABILITIES is what a host grants when it says nothing: the whole editor.
 *
 * Zero configuration gives the full studio rather than a viewer, because the opposite default
 * fails silently: a consumer who mounts the host and finds every control greyed out has no way
 * to tell a missing prop from a product that does not do what they thought. A read-only surface
 * states `["embedding", "share"]`, which is the pair the public embed and the share link hold.
 */
const FULL_STUDIO_CAPABILITIES: readonly StudioCapability[] = [
  "authenticated",
  "editor",
  "embedding",
  "share",
];

/**
 * HOSTED_EMBED_CAPABILITIES is what a host rendering Map Publishing's hosted embed grants when it
 * says nothing: the read-only pair, which is all that product may grant.
 */
const HOSTED_EMBED_CAPABILITIES: readonly StudioCapability[] = ["embedding", "share"];

/**
 * refuseMemberGrantsOnHostedEmbed refuses, at mount, a host rendering the hosted embed that
 * grants a capability acting as a member: `editor` or `authenticated`.
 *
 * The hosted embed is read-only, and the host reads no session token for it, so the session its
 * client carries is one no rule of the host's has checked: a grant that writes, or opens a
 * member's reads and streams, would act as a member under it. Refused once, at mount, rather than
 * left to the API to answer each request with a refusal a reader sees one control at a time. A
 * host's own capability string beside the read-only pair is not the studio's to judge, and passes.
 *
 * @throws {MountayaConfigurationError} Naming the grants and the ways out of them.
 */
const refuseMemberGrantsOnHostedEmbed = (
  surface: StudioHostDataConfig["surface"],
  grants: ReadonlySet<string>,
): void => {
  if (surface !== "embedding") {
    return;
  }

  const granted = [...memberCapabilities].filter((capability) => grants.has(capability));
  if (granted.length === 0) {
    return;
  }

  throw new MountayaConfigurationError(
    'MountayaStudioHost renders the hosted embed (data.surface is "embedding"), which is read-only, ' +
      `and grants ${granted.map((capability) => `\`${capability}\``).join(" and ")}. Grant ` +
      '`embedding` and `share` alone, with data.capabilities set to ["embedding", "share"] or ' +
      "left out, or leave data.surface out for an Embedded Studio, which runs on a session token " +
      "minted for `studio-embedded`.",
  );
};

/**
 * withholdEmbedWizard answers `viewer` with the `embed` entitlement withheld and every other
 * answer as the viewer gives it, for an Embedded Studio.
 *
 * The embed wizard is Mountaya's web application's: its live preview and its camera capture read
 * the publisher's organization over that application's own session, which an integrator's page
 * does not hold, so beneath a key the preview would never load and a capture would answer
 * nothing. Withheld at the viewer, the one answer every gate reads, so no menu offers the Embed
 * entry, `studio.embed.open` refuses (the co-pilot's dispatch included) and the wizard says it
 * is not offered here.
 *
 * Every other member is the viewer's own function, `setPreferences` among them, which a verb
 * compares by identity to know whether the viewer keeps preferences at all.
 */
const withholdEmbedWizard = (viewer: StudioViewer): StudioViewer => ({
  getItineraryLimit: viewer.getItineraryLimit,
  getPreferences: viewer.getPreferences,
  getUserId: viewer.getUserId,
  hasEntitlement: (entitlement) => entitlement !== "embed" && viewer.hasEntitlement(entitlement),
  setPreferences: viewer.setPreferences,
  subscribe: viewer.subscribe,
});

/** What a host states that has the studio act as a member through the Mountaya API. */
interface MemberWork {
  /** The client every read and write beneath the host runs on. */
  readonly client: Mountaya;
  /** Whether the host states a co-pilot, whose runs act as a member. */
  readonly copilot: boolean;
  /** The capabilities the host grants, `editor` among them where the studio writes. */
  readonly grants: ReadonlySet<string>;
  /** Whether the host states where a write goes, which may be off the API. */
  readonly persistence: boolean;
}

/**
 * refuseSessionlessMemberWork refuses, at mount, a studio that acts as a member through the
 * Mountaya API under a credential carrying no session token, since none of that work could ever
 * leave the page: every write and every co-pilot run acts as a member, and pairs a publishable key
 * with a session token minted for that member, which the client refuses to send without.
 *
 * A studio that writes is one that grants `editor` and states no persistence of its own, so its
 * writes go through the client; one that states a persistence keeps them where that persistence
 * puts them, and is not asked. A read-only studio, granting `embedding` and `share`, is not asked
 * either, and nor is a studio under a credential the session refusals do not read, the browser's
 * own session among them. Beneath a host rendering the Embedded Studio a key alone never reaches
 * here, since the session gate refuses it first: what is asked here is a share token's studio, and
 * a co-pilot stated beside the hosted embed under a key alone.
 *
 * @throws {MountayaElementsError} Naming the work and the ways out of it.
 */
const refuseSessionlessMemberWork = ({ client, copilot, grants, persistence }: MemberWork) => {
  if (client.transport.reachesSessionOperations) {
    return;
  }

  const writes = grants.has("editor") && !persistence;
  if (!writes && !copilot) {
    return;
  }

  throw new MountayaElementsError(
    `MountayaStudioHost ${writes ? "grants `editor` and writes through the Mountaya API" : "states behavior.copilot"}, ` +
      "and its client carries no session token: every write and every co-pilot run acts as a " +
      "member, and pairs the publishable key with a session token minted for that member, so " +
      "none of it could leave the page. Give the client { publishableKey, sessionToken }, the token " +
      'minted by postSession with surface set to "studio-embedded" and user_id naming the member ' +
      "(useSessionToken keeps one fresh), " +
      (writes
        ? 'grant a read-only studio with data.capabilities set to ["embedding", "share"], or state ' +
          "data.persistence to keep its writes off the API."
        : "or leave behavior.copilot out."),
  );
};

/**
 * StudioHostConfig is the flat shape every component inside this file takes: each member of the
 * grouped props under one name, as {@link flatten} maps them.
 *
 * Every member is documented once, on the published group it comes from in
 * `rules/studioConfig.ts`. A member keeps its group's name except where two groups would share
 * one: the elements' `i18n.strings` and `i18n.translations` are `elementStrings` and
 * `elementTranslations`, the studio's `i18n.studioStrings` is `strings`, and the `plugins` group's
 * `install` and `engine` are `plugins` and `pluginEngine`.
 */
type StudioHostConfig = StudioAssetsConfig &
  StudioHostAppearanceConfig &
  StudioHostBehaviorConfig &
  StudioHostDataConfig &
  Omit<StudioI18nConfig, "strings" | "studioStrings" | "translations"> & {
    readonly children: ReactNode;
    readonly client?: Mountaya | undefined;
    readonly elementStrings?: StudioI18nConfig["strings"];
    readonly elementTranslations?: StudioI18nConfig["translations"];
    readonly itineraryId?: string | null | undefined;
    readonly onError?: StudioPluginsConfig["onError"];
    readonly pluginEngine?: StudioPluginsConfig["engine"];
    readonly plugins?: StudioPluginsConfig["install"];
    readonly strings?: StudioI18nConfig["studioStrings"];
  };

/**
 * MountayaStudioHostProps is what a consumer configures a studio through.
 *
 * A short flat head and a group per question. The head is flat because the shortest useful call
 * is `<MountayaStudioHost client={…}>`, and a credential one level down would make a consumer's
 * first line longer than the thing it configures; everything else is grouped by the QUESTION
 * being asked: which words, what it looks like, what it does, where the pictures come from, what
 * it is showing and to whom, and what a third party adds.
 *
 * The group types are the ones `StudioProvider` takes, so a consumer moving between the
 * assembled studio and the headless path restates nothing.
 *
 * A language other than English reads only the words it is handed: the French below is the two
 * bundles beside `language`, one for the elements and one for the studio.
 *
 * ```tsx
 * import { frElementsStrings } from "@mountaya/elements/i18n/fr";
 * import { frStudioStrings } from "@mountaya/studio/strings/fr";
 *
 * <MountayaStudioHost
 *   appearance={{ colorScheme: "dark", tokens: { "--mtya-accent": "#e9501e" } }}
 *   client={client}
 *   i18n={{
 *     language: "fr",
 *     locale: "fr-CH",
 *     studioTranslations: { fr: frStudioStrings },
 *     translations: { fr: frElementsStrings },
 *   }}
 *   itineraryId={id}
 * >
 *   <MountayaStudio />
 * </MountayaStudioHost>
 * ```
 */
export interface MountayaStudioHostProps {
  /**
   * Where the pictures come from: the glyph tables, the relief raster, the activity and layer
   * thumbnails and the routing guide's pictures.
   */
  readonly assets?: StudioAssetsConfig | undefined;
  /** What it looks like: the scheme, the density, the tokens, the theme, the canvas paint. */
  readonly appearance?: StudioHostAppearanceConfig | undefined;
  /**
   * What it does, and what you do instead: `handlers`, `seams`, `confirm`, `notify`, the
   * routers.
   */
  readonly behavior?: StudioHostBehaviorConfig | undefined;
  /**
   * What the studio mounts inside every provider it wires: a `MountayaStudio`, a
   * `MountayaStudioViewer`, or surfaces you have arranged yourself.
   */
  readonly children: ReactNode;
  /**
   * The client every read and write beneath this host runs on.
   *
   * Top-level rather than in `data`, because it is the one thing a studio cannot be mounted
   * without and the first thing a consumer types. Omitted, the host reads the `MountayaProvider`
   * above it and throws if there is none: a missing credential is a configuration error, not a
   * studio that renders empty.
   */
  readonly client?: Mountaya | undefined;
  /** What the studio is showing, and to whom: the catalog, the grants, the store, the viewer. */
  readonly data?: StudioHostDataConfig | undefined;
  /** Which words, and which regional conventions: the language, the locale, both bundles. */
  readonly i18n?: StudioI18nConfig | undefined;
  /**
   * The itinerary the studio opens, `null` to clear it, omitted to leave activation to a surface
   * below.
   *
   * Top-level beside `client` for the same reason: it is the other half of the shortest useful
   * call, and a studio with a credential and no itinerary is a studio waiting for one.
   */
  readonly itineraryId?: string | null | undefined;
  /** What a third party ADDS to it: the plugins to install, where a failure goes, the engine. */
  readonly plugins?: StudioPluginsConfig | undefined;
}

/**
 * flatten unpacks the grouped props into the flat shape every component beneath takes.
 *
 * One mapping in one place, which is what makes the grouping cost a function rather than a
 * refactor of the whole file. It is total and order-independent: every member of every group has
 * exactly one flat name, and a member added to a group without a line here is a prop a consumer
 * can set that reaches nothing, which `apiShape.test.tsx` asserts against the group types rather
 * than against this list, so the list cannot be the thing that is right.
 */
const flatten = ({
  appearance,
  assets,
  behavior,
  children,
  client,
  data,
  i18n,
  itineraryId,
  plugins,
}: MountayaStudioHostProps): StudioHostConfig => ({
  activities: data?.activities,
  activityIconUrl: assets?.activityIconUrl,
  appOrigin: behavior?.appOrigin,
  billing: behavior?.billing,
  capabilities: data?.capabilities,
  children,
  className: appearance?.className,
  client,
  colorScheme: appearance?.colorScheme,
  confirm: behavior?.confirm,
  copilot: behavior?.copilot,
  demUrl: assets?.demUrl,
  density: appearance?.density,
  elementStrings: i18n?.strings,
  elementTranslations: i18n?.translations,
  header: appearance?.header,
  handlers: behavior?.handlers,
  controlIcons: assets?.controlIcons,
  importRoutingGuidePictures: assets?.importRoutingGuidePictures,
  invalidateAiConfig: behavior?.invalidateAiConfig,
  invalidateMemberships: behavior?.invalidateMemberships,
  itineraryId,
  language: i18n?.language,
  languageMark: i18n?.languageMark,
  languages: i18n?.languages,
  layerThumbnail: assets?.layerThumbnail,
  locale: i18n?.locale,
  mantine: appearance?.mantine,
  markerIcons: assets?.markerIcons,
  navigation: behavior?.navigation,
  navigationBlocker: behavior?.navigationBlocker,
  notify: behavior?.notify,
  onDispatch: behavior?.onDispatch,
  onError: plugins?.onError,
  onSignInRefused: behavior?.onSignInRefused,
  organizations: data?.organizations,
  paint: appearance?.paint,
  pluginEngine: plugins?.engine,
  plugins: plugins?.install,
  queryClient: data?.queryClient,
  recognizers: behavior?.recognizers,
  recoveryAddendum: behavior?.recoveryAddendum,
  resolvePeerName: behavior?.resolvePeerName,
  routesServerTools: behavior?.routesServerTools,
  seams: behavior?.seams,
  store: data?.store,
  strings: i18n?.studioStrings,
  studioTranslations: i18n?.studioTranslations,
  style: appearance?.style,
  surface: data?.surface,
  theme: appearance?.theme,
  threadsUrl: behavior?.threadsUrl,
  tokens: appearance?.tokens,
  uiIcons: assets?.uiIcons,
  url: behavior?.url,
  persistence: data?.persistence,
  video: behavior?.video,
  viewer: data?.viewer,
});

/**
 * StudioSeamProviders mounts the host bindings the studio ASKS for, each only when it was given
 * one.
 *
 * Conditional rather than always-on with an inert value, and the difference matters for
 * composition: every one of these contexts already carries its own defined absence, so skipping
 * the mount leaves an enclosing binding readable. A host nested inside another (a modal editing
 * a different resource) then inherits the seams it did not restate, which is the same rule
 * `MountayaElementsProvider` keeps for its own fields.
 */
const StudioSeamProviders = ({
  billing,
  blocker,
  children,
  copilot,
  notify,
  organizations,
}: {
  readonly billing: StudioBillingGateSeam | undefined;
  readonly blocker: StudioNavigationBlocker | undefined;
  readonly children: ReactNode;
  readonly copilot: StudioCopilotSeam | undefined;
  readonly notify: StudioNotify | undefined;
  readonly organizations: StudioOrganizations | undefined;
}): ReactNode => {
  let tree = children;

  if (blocker) {
    tree = (
      <StudioNavigationBlockerProvider blocker={blocker}>{tree}</StudioNavigationBlockerProvider>
    );
  }

  if (billing) {
    tree = <StudioBillingGateProvider seam={billing}>{tree}</StudioBillingGateProvider>;
  }

  if (copilot) {
    tree = <StudioCopilotProvider seam={copilot}>{tree}</StudioCopilotProvider>;
  }

  if (organizations) {
    tree = (
      <StudioOrganizationsProvider organizations={organizations}>
        {tree}
      </StudioOrganizationsProvider>
    );
  }

  if (notify) {
    tree = <StudioNotifyProvider notify={notify}>{tree}</StudioNotifyProvider>;
  }

  return tree;
};

/**
 * StudioHostBody is everything the host does once its client and query layers are in place.
 *
 * Split from {@link MountayaStudioHost} because those two providers are the host's to MOUNT and
 * this half's to READ, and a component cannot read a context it provides. The outer half decides
 * (state one, inherit one, create one); this half asks `useMountaya()` and `useQueryClient()` and
 * is guaranteed an answer.
 */
const StudioHostBody = ({
  activities,
  activityIconUrl,
  appOrigin = null,
  billing,
  capabilities,
  children,
  confirm,
  copilot,
  demUrl,
  density,
  handlers,
  header,
  importRoutingGuidePictures,
  invalidateAiConfig,
  invalidateMemberships,
  itineraryId,
  language,
  languageMark,
  languages,
  locale,
  navigation,
  navigationBlocker,
  notify,
  organizations,
  resolvePeerName,
  onDispatch,
  onError,
  onSignInRefused,
  pluginEngine,
  plugins,
  recognizers,
  recoveryAddendum,
  layerThumbnail,
  routesServerTools,
  seams,
  persistence,
  store,
  strings,
  studioTranslations,
  surface,
  threadsUrl,
  tokens,
  url,
  video,
  viewer,
}: StudioHostConfig) => {
  const queryClient = useQueryClient();
  const client = useMountaya();
  const cache = useStudioCache(queryClient);

  // Read only when the host is not handed one. A catalog passed in is the host's own, already
  // cached; asking for it again would be a second read of the same table behind the same cache.
  const fetched = useActivities({ enabled: activities === undefined });
  const catalog = activities === undefined ? fetched.data : activities;

  // A host-supplied store wins; otherwise one per mount. The ref is what makes "per mount" true:
  // `createUiStore()` in the body would build a second store on every render and hand the tree
  // a different one each time, which reads as a studio that forgets what it was doing.
  const ownStore = useRef<UiStoreApi | null>(null);
  ownStore.current ??= store ?? createUiStore();
  const uiStore = store ?? ownStore.current;
  // The surfaces beneath register with the host: the editing map, the wizard's recording map,
  // the collaboration session and the tab surface.
  const surfaces = useStudioHostSurfaces();

  const gate = useConfirmGate();
  const confirmFn = confirm ?? gate.confirm;

  // A stable set, so the capability the bus gates on and the capability a component gates its
  // own affordance on are the same value rather than two equal ones: an iterable prop rebuilt
  // per render would otherwise churn the context this memo feeds.
  //
  // A grant is an open `ToolCapability`, so a host may grant a capability of its own beside the
  // studio's own, and the tool context types its set the same way: the set holds every grant
  // the host stated and reaches the context as it is.
  //
  // Where the host states none, the whole editor, or the read-only pair for the hosted embed,
  // which grants nothing else.
  const statedGrants = useCapabilitySet(
    capabilities ??
      (surface === "embedding" ? HOSTED_EMBED_CAPABILITIES : FULL_STUDIO_CAPABILITIES),
  );

  // The hosted embed is read-only, and runs on a session the host does not read: a grant acting as
  // a member beside it is refused here, at mount.
  refuseMemberGrantsOnHostedEmbed(surface, statedGrants);

  // A studio whose writes or co-pilot runs could never leave the page is refused here, at mount,
  // rather than one refused call at a time once a reader starts working in it.
  refuseSessionlessMemberWork({
    client,
    copilot: copilot !== undefined,
    grants: statedGrants,
    persistence: persistence !== undefined,
  });

  // A session minted without `user_id` acts as nobody, so the studio is read-only under it: the
  // grants follow the session, and a mint for a user hands them back.
  const grants = useMemberGrants(client, statedGrants, persistence !== undefined);

  // What a host writes inline is read by its members. `behavior={{ seams: { links } }}` is a
  // new object on every render of the host and the same statement on each, and everything
  // beneath is keyed on identity: the seams every surface reads through the provider, the
  // context a surface renders the viewer and the url from.
  const statedSeams = useStableMembers(seams);
  const statedUrl = useStableMembers(url);
  const statedViewer = useStableMembers(viewer);
  const statedPersistence = useStableMembers(persistence);

  // A MEMORY viewer rather than the static null object, because the absent case here is not
  // honest: `withPreferencesControl` defaults to ON, so a host that wires no viewer would
  // render a full units panel whose every control answers ok and changes nothing. This one
  // grants no entitlement either, so the entitlement-gated branches still refuse; the only
  // thing it adds is that the panel the host is already showing can act.
  //
  // An Embedded Studio, whose client carries a publishable key, is offered no embed wizard
  // (`withholdEmbedWizard`): the wizard's preview reads over the browser's own session to
  // Mountaya's web application, which is the one host it serves.
  const embeddedStudio = useEmbeddedStudio();
  const resolvedViewer = useMemo(() => {
    const own = statedViewer ?? createMemoryViewer();

    return embeddedStudio ? withholdEmbedWizard(own) : own;
  }, [embeddedStudio, statedViewer]);

  // REST over the same client, unless the host states a persistence of its own. Resolved
  // here rather than defaulted at the type, because the default needs a client and only this
  // component holds one: a `StudioApi` whose `persistence` were optional would put a null
  // check in front of every call site to express a state no mount can be in. Memoized beside
  // `resolvedViewer` and for its reason too: the context is built off these, so an object
  // rebuilt per render would rebuild it.
  const resolvedPersistence = useMemo(
    () => statedPersistence ?? restStudioPersistence(client),
    [client, statedPersistence],
  );

  // The bus, built once for the verbs it holds: `useStudioToolBus` reads the host's handlers
  // and recognizers when a verb is dispatched and when a throw is classified, so neither one
  // restated on a later render builds another.
  const bus = useStudioToolBus(handlers, recognizers);

  // The context every handler and every surface is handed. It is one object for as long as
  // what a surface renders from it stands, and everything a handler alone reads is read at
  // dispatch: see `useStudioToolContext`.
  const ctx = useStudioToolContext({
    bus,
    cache,
    client,
    confirm: confirmFn,
    grants,
    organizations,
    persistence: resolvedPersistence,
    seams: statedSeams,
    surfaces,
    uiStore,
    url: statedUrl,
    viewer: resolvedViewer,
  });

  const { data: itinerary } = useStudioItinerary(itineraryId ?? undefined);

  // One observer for the bus's life while the host states one, which reads the host's own when
  // a dispatch reports: `onDispatch` written inline is a new function on every render, and
  // detaching and attaching it each time buys nothing. No observer is attached for a host that
  // states none. observe() returns its own detach fn, which is the effect cleanup.
  //
  // Ahead of the activation below, so the observer is attached by the time the first
  // activation is dispatched.
  const onDispatchRef = useLatestRef(onDispatch);
  const observed = onDispatch !== undefined;
  useEffect(
    () => (observed ? bus.observe((event) => onDispatchRef.current?.(event)) : undefined),
    [bus, observed, onDispatchRef],
  );

  // The open itinerary follows the one the host states, through the bus: the co-pilot is reset
  // on a switch, and the itinerary is activated on its id and again when its record lands.
  useItineraryActivation({ bus, ctx, itinerary, itineraryId, uiStore });

  // The plugin engine, seeded with the declared plugins and reconciled with them, and the one
  // function every plugin failure goes to.
  const pluginsBinding = useStudioPluginBinding({ bus, onError, pluginEngine, plugins });

  const { mapClient, registrations } = surfaces;
  const registry = useMemo<StudioHostRegistry>(
    () => ({ bus, client: mapClient, ...registrations }),
    [bus, mapClient, registrations],
  );

  return (
    <StudioProvider
      appearance={{ density, header, tokens }}
      assets={{ activityIconUrl, demUrl, layerThumbnail }}
      behavior={{ appOrigin, navigation, resolvePeerName, seams: statedSeams }}
      data={{
        activities: catalog,
        bus,
        capabilities: grants,
        context: ctx,
        store: uiStore,
      }}
      i18n={{
        language,
        languageMark,
        languages,
        locale,
        studioStrings: strings,
        studioTranslations,
      }}
    >
      <StudioHostContext value={registry}>
        {/* Unconditional too: the video wizard's transform carries a credential, and a nested
            host draws through a client of its own, so it binds what it states and nothing the
            enclosing host stated. */}
        <StudioHostVideoProvider invalidateAiConfig={invalidateAiConfig} video={video}>
          {/* Unconditional, unlike the seam providers below, and for the reason the host registry
              above is: a register TARGET is not an answer a nested host should inherit.
              Inheriting one would make `plugins={{ install: [] }}` indistinguishable from
              omitting it, and would let an install under a nested host escape into the enclosing
              one. */}
          <StudioPluginsProvider plugins={pluginsBinding}>
            <StudioSeamProviders
              billing={billing}
              blocker={navigationBlocker}
              copilot={copilot}
              notify={notify}
              organizations={organizations}
            >
              {/* The ones the studio always mounts for itself. The co-pilot's threads sit ABOVE
                every surface rather than inside the map, so chrome that is a sibling of the map
                (a sidenav, a header) reads one run state with it; the guides are reference
                material several surfaces send a reader to, so each one's open flag and single
                dialog live above all of them rather than inside whichever control owned it
                first. The co-pilot runs only where the host states its seam, and the provider
                keeps its place as the seam comes and goes, so no surface beneath remounts. */}
              <AgentThreadsProvider
                enabled={copilot !== undefined}
                invalidateAiConfig={invalidateAiConfig}
                invalidateMemberships={invalidateMemberships}
                onSignInRefused={onSignInRefused}
                recoveryAddendum={recoveryAddendum}
                routesServerTools={routesServerTools}
                threadsUrl={threadsUrl}
              >
                <ActivityGuideProvider>
                  <ImportRoutingGuideProvider pictures={importRoutingGuidePictures}>
                    {children}
                  </ImportRoutingGuideProvider>
                </ActivityGuideProvider>
              </AgentThreadsProvider>
            </StudioSeamProviders>
          </StudioPluginsProvider>
        </StudioHostVideoProvider>
      </StudioHostContext>
      {/* Rendered only when the host owns the gate. A closed dialog renders nothing, so leaving
          this one mounted beside a host's own would be invisible rather than wrong, which is
          exactly why it is stated here instead of left to a test to notice. */}
      {confirm ? null : gate.modal}
    </StudioProvider>
  );
};

/**
 * StudioSessionGate holds back every surface of the studio while the session its client carries
 * has its first token on its way, and, where the host renders the Embedded Studio, refuses a
 * publishable key given no session token and a token minted for another surface than
 * `studio-embedded`.
 *
 * Held rather than mounted, because nothing beneath may ask anything before the token is read: a
 * read made in that window waits for the token anyway, and the map, which waits for nothing, would
 * draw its first tiles under the key alone. The token is read at every render, and the client's
 * session is followed, so this renders again each time it moves: the first token landing, a
 * sign-out, a token minted for another person.
 *
 * @throws {MountayaConfigurationError} Where the host renders the Embedded Studio and the client
 *   carries a publishable key given no session token, or a session token minted for another
 *   surface than `studio-embedded` or whose surface cannot be read off it.
 */
const StudioSessionGate = ({ children }: { readonly children: ReactNode }) =>
  useStudioSessionHeld(useMountaya(), "MountayaStudioHost") ? null : children;

/**
 * StudioRoot is the one element every token, every class and every portalled surface hangs off.
 *
 * Each job it does is the reason another cannot be skipped. It carries `.mtya-studio`, which is
 * what the stylesheet's container queries measure and what the token block is declared on. It
 * carries this studio's own id attribute, under which the design system the host provides writes
 * its variables. It carries `data-mtya-color-scheme`, the ONE scheme source every sheet in the
 * family reads, so a studio embedded in a dark page cannot end up with light map chrome. It
 * carries the cursor the studio's theme states, so an action shows the pointer under a design
 * system the host inherits as under one it provides. And it
 * renders the portal scope (`StudioPortalScope`), because a modal, a menu or a tooltip portalled
 * to `document.body` lands outside all of that: the scope points every portalled surface beneath
 * at a node inside this root, so it stays inside the cascade.
 *
 * The scheme is READ from Mantine rather than guessed, which is why this is a component instead
 * of a wrapper in the host's body: `useComputedColorScheme` resolves `auto` against the media
 * query and the consumer's own manager, and it has to run under whichever provider answered.
 */
const StudioRoot = ({
  children,
  className,
  colorScheme,
  rootRef,
  studioId,
  style,
  tokens,
}: {
  readonly children: ReactNode;
  readonly className: string | undefined;
  readonly colorScheme: "dark" | "light" | undefined;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly studioId: string;
  readonly style: ElementStyle | undefined;
  readonly tokens: StudioTokens | undefined;
}) => {
  const computed = useComputedColorScheme("light");
  // The cursor every Mantine action draws with, from the theme this studio resolved. Mantine
  // writes the variable where its root provider writes its others: on the page's `:root` for a
  // design system the host inherits, from the host's theme, so the studio's own `cursorType`
  // would reach nothing beneath this root without it.
  const mantineVariables: Record<string, string> = {
    "--mantine-cursor-type": useMantineTheme().cursorType,
  };

  return (
    <div
      // Merged, never replaced: `.mtya-studio` is what the container queries measure and what the
      // token block is declared on, so a host's class joins it rather than standing in for it.
      className={cx("mtya-studio", className)}
      // This studio's own name on the page: the design system the host provides writes its
      // variables under it, where `.mtya-studio` would name every studio on the page.
      {...{ [STUDIO_ID_ATTRIBUTE]: studioId }}
      data-mtya-color-scheme={colorScheme ?? computed}
      ref={rootRef}
      // The host's own style lands AFTER the tokens, so `style={{ "--mtya-accent": … }}` is a
      // one-off override of exactly the property it names and every other token stands.
      style={{ ...studioTokenStyle(tokens), ...mantineVariables, ...style }}
    >
      {/* The portal target, and this studio's own: the scope draws the node first, so everything
          that lands in it stacks above the studio's content in source order, and it points every
          surface beneath at that node, so a second studio on the page keeps its own. */}
      <StudioPortalScope>{children}</StudioPortalScope>
    </div>
  );
};

/**
 * MountayaStudioHost is the one component a consumer mounts, and it mounts everything else.
 *
 * It owns the studio's shared state (the UI store, the tool bus with every published handler
 * registered on it, the tool context those handlers dispatch against, the resource-named cache
 * that makes a write invalidate what a read wrote, the confirm gate), and it mounts the providers
 * around them: the query layer, the client, the elements, and the studio itself, with every seam
 * a host was given bound beneath. Mount it once, above everything that reads the studio,
 * including chrome that sits OUTSIDE the map, which is the arrangement it exists for: a sidenav
 * and a map are siblings, and the state they share belongs above both rather than passed between
 * them.
 *
 * **Each of the two outer providers follows one rule: state it and this host mounts it, omit it
 * and this host inherits one.** A consumer who already has a `MountayaProvider` and a
 * `QueryClientProvider` around their application passes neither and nothing is mounted twice; a
 * consumer with a credential and nothing else passes `client` and gets a working studio, query
 * layer included. The single exception is the client, which cannot be invented: with no `client`
 * and no provider above, this throws at mount naming both fixes, because a studio with no
 * credential has nothing to read and would otherwise fail one request at a time.
 *
 * The co-pilot runs only where `behavior.copilot` is stated: a host that states no co-pilot seam
 * builds no agent session, opens no transport and offers no co-pilot tab.
 *
 * `ctx.map` and its sibling getters are late-bound over refs, so a verb reads the LIVE map at
 * dispatch rather than the one that existed when the context was built, which is what lets the
 * bus be created before any map has mounted, and why registering one never re-renders the tree.
 *
 * What a host states is read the same way wherever a handler alone reads it. The bus is built
 * once for the verbs it holds and each tool reads the host's current handler when it is
 * dispatched; the seams, the confirm gate, the grants, the scope and the recognizers are read
 * off the latest render. So a group written inline (`behavior={{ handlers: { … } }}`) builds
 * nothing on a render that restates it. The tool context is a new object only when the client,
 * the cache, the persistence, the store, the url seam or the viewer is, since those are what a
 * surface renders from, or when the set of verbs the bus holds is, since the context's `bus`
 * dispatches on that bus. An object restated with the members it held is the one it was.
 *
 * A studio runs on a session token minted for `studio-embedded`, the editor and a read-only
 * viewer alike: your server mints it with `postSession`'s `surface` set to `"studio-embedded"`.
 * It is the only token a `studio-embedded` operation accepts, and what the studio draws and asks
 * under it, its map's tiles and its Data API requests among them, is recorded apart and never
 * counted toward the organization's limits, allowances or invoice. The host reads the surface off
 * the token its client carries and refuses another before the studio sends anything, and refuses
 * a publishable key given no session token the same way. While a session's first token is on its
 * way it renders nothing beneath, so the map draws no tile under the key alone.
 *
 * The hosts Mountaya runs itself are not held to it: one whose client carries a share token, as the
 * share page's does, one whose client carries the browser's own session and no key, as Mountaya's
 * web application's does, and one serving Map Publishing's hosted embed from Mountaya's own
 * origin, which states `data.surface` as `"embedding"`. That product is read-only and recorded by
 * its origin, so the host reads no session token for it, taking a key with a session minted for
 * any surface or none, and grants `embedding` and `share` alone.
 *
 * The embed wizard is offered only beneath a host whose client carries the browser's own session,
 * as Mountaya's web application's does: an Embedded Studio, whose client carries a publishable key,
 * holds no `embed` entitlement whatever its viewer answers, so it offers no Embed entry and
 * `studio.embed.open` refuses. The wizard's live preview and its camera capture read the
 * publisher's organization over that application's session, which an integrator's page does not
 * hold.
 *
 * A studio that acts as a member through the Mountaya API needs that token minted for the
 * member: every write does, and every co-pilot run. Its client carries one beside the publishable
 * key, and the token names the user it was minted for. Under a token minted without `user_id` the
 * studio is read-only: it holds neither `editor` nor `authenticated`, whatever
 * `data.capabilities` grants, until a token naming a user replaces it.
 *
 * @throws {MountayaElementsError} At mount, when no `client` is stated and no `MountayaProvider`
 * stands above; and when the studio would act as a member through the API (it grants `editor` and
 * states no `data.persistence`, or it states `behavior.copilot`) under a credential carrying no
 * session token, a share token or a key beside the hosted embed, whose every such call the client
 * refuses before it is sent.
 * @throws {MountayaConfigurationError} When the host renders the Embedded Studio and the client
 * carries a publishable key given no session token, or a session token minted for another surface
 * than `studio-embedded` or whose surface cannot be read off it; and when it renders the hosted
 * embed and `data.capabilities` grants `editor` or `authenticated`.
 */
export const MountayaStudioHost = (grouped: MountayaStudioHostProps) => {
  // The grouped props flattened once, at the boundary, and NOT memoized.
  //
  // The flat object's identity reaches nothing: it is spread into `StudioHostBody`, which is not
  // memoized and therefore re-renders with this component whatever the spread produces, and
  // every other read below is a field access. A `useMemo` here would be a dependency list over
  // the group objects a consumer writes inline, so it would rebuild every render anyway, bought
  // with a stale-closure hazard and a suppression.
  const props = flatten(grouped);

  const {
    className,
    client,
    colorScheme,
    density = "compact",
    elementStrings,
    elementTranslations,
    controlIcons,
    language,
    locale,
    mantine = "provide",
    markerIcons,
    paint,
    queryClient,
    style,
    surface = "studio-embedded",
    theme,
    tokens,
    uiIcons,
  } = props;

  // Both inherited answers are PROBED rather than read through the hook that resolves them.
  // `useQueryClient` and `useMountaya` both throw when there is none, and "is there one?" is
  // exactly the question this component exists to ask: a throw is not an answer you can branch
  // on. Read unconditionally, because a hook is.
  const inheritedQueryClient = use(QueryClientContext);
  const inheritedClient = useMountayaOrNull();

  // One per mount, and only when nothing above answers. A ref rather than state: a
  // `new QueryClient()` in the body would build a second cache on every render and hand the tree
  // a different one each time, which reads as a studio that refetches everything constantly.
  const ownQueryClient = useRef<QueryClient | null>(null);
  const needsQueryClient = queryClient === undefined && inheritedQueryClient === undefined;
  if (needsQueryClient) {
    ownQueryClient.current ??= new QueryClient();
  }

  if (client === undefined && inheritedClient === null) {
    throw new MountayaElementsError(
      "MountayaStudioHost was mounted with no client. Pass `client`, or mount a " +
        "<MountayaProvider client={yourClient}> above it.",
    );
  }

  // Held by its content, so a theme a host writes inline is one theme across its renders.
  const resolvedTheme = useResolvedStudioTheme(theme, density);

  const studioId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const root = (
    <StudioRoot
      className={className}
      colorScheme={colorScheme}
      rootRef={rootRef}
      studioId={studioId}
      style={style}
      tokens={tokens}
    >
      {/* Mounted whatever the host states, as the host registry is: a nested host that states
          no product is an Embedded Studio, never one that inherits the hosted embed from above. The
          gate and a map client handed to a surface beneath both read it. */}
      <StudioHostSurfaceProvider surface={surface}>
        <StudioSessionGate>
          <StudioHostBody {...props} />
        </StudioSessionGate>
      </StudioHostSurfaceProvider>
    </StudioRoot>
  );

  // `provide` mounts the whole design system; `inherit` contributes only the theme, through the
  // nested provider Mantine documents for exactly this: it deep-merges, so a consumer's palette
  // survives and the studio adds what it has to state.
  //
  // The provided one is scoped to this studio's root: its colour scheme is written there rather
  // than on the page's `<html>`, and its variables under this studio's own attribute rather than
  // on `:root`, so two studios on one page each keep their own and a page with no Mantine of its
  // own keeps its scheme. The sheet restates on that root the base Mantine paints on `body`.
  // Every surface it styles is inside that root, the portalled ones included
  // (`StudioPortalScope`).
  const themed =
    mantine === "provide" ? (
      <MantineProvider
        cssVariablesSelector={`[${STUDIO_ID_ATTRIBUTE}="${studioId}"]`}
        forceColorScheme={colorScheme}
        getRootElement={() => rootRef.current ?? undefined}
        theme={resolvedTheme}
      >
        {root}
      </MantineProvider>
    ) : (
      <MantineThemeProvider theme={resolvedTheme}>{root}</MantineThemeProvider>
    );

  // The elements provider states only what this host was given. Every field it leaves alone is
  // the enclosing provider's, which is what lets a consumer with their own glyph tables mount
  // this host inside their own `MountayaElementsProvider` and keep them.
  const tree = (
    <MountayaElementsProvider
      controlIcons={controlIcons}
      language={language}
      locale={locale}
      markerIcons={markerIcons}
      paint={paint}
      strings={elementStrings}
      tokens={tokens}
      translations={elementTranslations}
      uiIcons={uiIcons}
    >
      {themed}
    </MountayaElementsProvider>
  );

  const withClient = client ? <MountayaProvider client={client}>{tree}</MountayaProvider> : tree;

  const resolvedQueryClient = queryClient ?? ownQueryClient.current;

  return resolvedQueryClient ? (
    <QueryClientProvider client={resolvedQueryClient}>{withClient}</QueryClientProvider>
  ) : (
    withClient
  );
};
