import type { z } from "zod";

import type { Mountaya } from "@mountaya/client";
import type { CameraPlanner } from "@mountaya/elements/camera";
import type { MapClient } from "@mountaya/elements/map-client";
import type { GeolocationSeam } from "@mountaya/elements/seams";

import type {
  StudioToolInputs,
  StudioToolName,
  StudioToolOutputs,
} from "../../bus/contracts/studioTools.js";
import type { StudioHandlerDefinition } from "../../bus/rules/studioRegistry.js";
import type {
  ConfirmationRequest,
  TabSurface,
  Tool,
  ToolBusDispatch,
  ToolCapability,
} from "../../bus/rules/types.js";
import type { UiStoreApi } from "../../chrome/stores/uiStore.js";
import type { CollabLockKind } from "../../collab/stores/collab.js";
import type { StudioCache } from "../../data/rules/cache.js";
import type { StudioPersistence } from "../../data/rules/persistence.js";
import type { Clock } from "../../seams/rules/clock.js";
import type { StudioIds } from "../../seams/rules/ids.js";
import type { StudioSaveFile } from "../../seams/rules/saveFile.js";
import type { StudioCapability } from "./capabilities.js";
import type { StudioScopeSeam } from "./scope.js";
import type { StudioUrlSeam } from "./url.js";
import type { StudioViewer } from "./viewer.js";

/**
 * The map studio's execution context, and the tool type bound to it.
 *
 * A context is the one part of a tool bus that is irreducibly the HOST's, which is why
 * `ToolBusDispatch` is generic over it and why `bus/rules/types.ts` publishes no context of its
 * own. This is not a contradiction of that: the STUDIO is a product, not a mechanism, and a
 * consumer mounting it does not get to choose what its handlers reach for any more than they get
 * to choose the studio's tool names. Publishing the context is what makes the handlers travel.
 *
 * `MapClient` is named from `@mountaya/elements/map-client`, the entry that declares the map
 * client's command surface as types and names no renderer, so this context's declarations
 * type-check for a consumer with no `maplibre-gl` installed. `@mountaya/elements/editor` publishes
 * the same interface beside `MapLibreClient`, and its declarations name MapLibre: a type import
 * from there erases from the JavaScript and still reaches the renderer through the shipped `.d.ts`.
 * `boundary.test.ts` refuses every import of a renderer-bound entry, type-only included, and
 * `scripts/check/packaging/declaration-graph.test.mjs` walks the built declarations to prove the
 * rule held.
 */

/**
 * CollabEntityRef is the `{ kind, id }` handle a collaboration soft-lock or live draft targets:
 * a segment, a waypoint, or a zone.
 */
export interface CollabEntityRef {
  id: string;
  kind: CollabLockKind;
}

/**
 * CollabSeam is the real-time collaboration LIFECYCLE a lock-aware edit tool owns.
 *
 * The only collaboration surface on the context, and deliberately distinct from the
 * receive-side collab tools that mirror peer frames into the store. Draft STREAMING stays with
 * the drafts' own machinery (`SegmentDraftEngine` for a segment, the zone editing hook for a
 * zone), a per-frame throttled forward the tool layer never sees, so this carries only what the
 * editBegin / editCommit / editCancel verbs drive:
 *
 * - `acquireLock` asks the platform to grant this user the entity's soft-lock before an edit
 *   arms, resolving whether it was granted and, when refused, the id of the peer holding it. It
 *   REJECTS when the question was never settled (a refused write, a 5xx, a dropped socket)
 *   rather than answering not-acquired, because a handler that cannot tell those apart can only
 *   report a contention that is not happening. `acquireCollabLock` is the one caller and it
 *   classifies the throw.
 * - `releaseLock` relinquishes the lock on commit or cancel. A handler fires and forgets it, and
 *   the seam owns what a failure leaves: no TTL frees a lock while its member's editor stream
 *   stays open, so the collaboration engine asks again for a release that failed, and for one a
 *   later lock snapshot still lists, for as long as the session lives and the entity is not armed
 *   again.
 * - `clearDraft` announces that this user's live draft for an entity is gone, so a peer's ghost
 *   preview drops at once rather than lingering until the throttle idles.
 *
 * The whole seam is OPTIONAL, and its absence is defined: a personal itinerary, or collaboration
 * turned off, omits it, and a handler treats that as "no lock to take", which is exactly
 * single-editor behaviour.
 */
export interface CollabSeam {
  acquireLock: (
    entity: CollabEntityRef,
  ) => Promise<{ acquired: boolean; holderId?: string | undefined }>;
  clearDraft: (entity: CollabEntityRef) => void;
  releaseLock: (entity: CollabEntityRef) => Promise<void> | void;
}

/**
 * StudioApi is the persistence and data surface a handler writes through, then reads back.
 *
 * `client` is ONE client reaching REST and the Data API under a single credential, because the
 * same dispatch persists over REST and then re-reads the Data API to analyse what it wrote. It
 * is a BUILT client rather than the config that builds one: the memoization, the credential
 * default and the language header are composition decisions, and a handler asks for a client
 * because that is what it uses.
 *
 * `cache` is the resource-named {@link StudioCache}. A handler names WHAT it changed and the
 * host decides what that is in its cache, which is what stops a key shape from being a thing
 * every handler knows. `createStudioCache` of `@mountaya/studio-react` is the binding to
 * TanStack Query.
 *
 * The whole seam is optional on the context: a surface that renders a map and persists nothing
 * omits it, and a write-through verb returns a structured failure rather than throwing.
 */
export interface StudioApi {
  cache: StudioCache;
  client: Mountaya;
  /**
   * persistence is where a committed write GOES, as distinct from what a read comes back through.
   *
   * It sits beside `client` rather than replacing it because the two answer different questions.
   * The client is the credential and the reads: search, geocoding, points of interest, directions,
   * tiles and the Data API re-read a handler does after a write. This is the write itself.
   * Splitting them is what lets a demo, a docs example or a sandbox inside somebody else's
   * Embedded Studio route on real terrain and then keep the result out of a real catalogue: see
   * {@link localStudioPersistence}.
   *
   * NOT optional, unlike every seam on the context above it, and the asymmetry is deliberate: a
   * context that has an `api` at all has already declared that this surface persists, and "wired
   * to persist, with nowhere to persist to" is not a state worth being able to build. A host that
   * sets none resolves to {@link restStudioPersistence} over the same `client`.
   */
  persistence: StudioPersistence;
}

/**
 * StudioToolContext is what every studio tool handler is invoked with, as its first argument.
 *
 * It is the leaf surfaces a handler may drive, the capabilities the surface was granted, and
 * the confirm gate the bus awaits before a destructive verb runs. Every optional member has a
 * DEFINED absence rather than being a hole: no `api` means write-through returns a structured
 * failure, no `collab` means there is no lock to take, no `router` means a content-open verb
 * mutates the store and skips the URL, no `tabs` means the assistant verbs refuse.
 */
export interface StudioToolContext {
  api?: StudioApi | undefined;
  /**
   * bus is the same dispatch surface the handler was invoked through, threaded back so a thin
   * orchestrator can chain into other tools without reaching into `map` or `ui` directly.
   * Optional, since a surface that never composes tools omits it and an orchestrator returns a
   * structured failure when it is absent.
   *
   * Bound to {@link StudioToolInputs} rather than left on the ambient `ToolDispatchRegistry`
   * default. The registry is a host's declaration and is empty until one makes it, so a chained
   * dispatch inside this package would name a tool against `never`, right where the tool set
   * is not in question, because the studio's own handlers can only chain into the studio's own
   * verbs.
   *
   * Bound to {@link StudioToolOutputs} for the same reason: a handler that chains into another
   * verb reads that verb's own data from the answer.
   */
  bus?: ToolBusDispatch<StudioToolContext, StudioToolInputs, StudioToolOutputs> | undefined;
  /**
   * cameraPlanner is where a Camera Plan is resolved into per-frame poses and overlay samples.
   *
   * Optional with a defined absence, like every seam here: unset, the video handlers resolve
   * on the calling thread. A host supplies one to move that work somewhere else, or to measure
   * it: see `measuredCameraPlanner`.
   *
   * It is the seam whose absence is the DEFAULT rather than an off state, because resolving a
   * flight is not a capability a deployment can decline: a preview with no poses is a blank
   * canvas. What a host changes here is where the work runs.
   */
  cameraPlanner?: CameraPlanner | undefined;
  /**
   * capabilities is every grant the surface holds, which the bus gates each tool on.
   *
   * Typed by the open {@link ToolCapability}, as the bus's own context is: a host grants a
   * capability of its own beside the studio's own through the same set, and its tools are
   * gated on it. A studio tool is still held to the closed vocabulary, by {@link StudioTool}.
   */
  capabilities: ReadonlySet<ToolCapability>;
  /**
   * clock is where a product-meaningful moment or delay comes from.
   *
   * Optional with a defined absence: unset, a handler reads the platform's own `Date.now` and
   * `setTimeout`, which every environment this package runs in has. A host supplies one to make
   * the studio's durations theirs (a longer banner in a driving app) or to render a studio
   * somewhere with no wall clock worth waiting on.
   *
   * It is for PRODUCT time only. A frame rate belongs to the display and never comes from here.
   */
  clock?: Clock | undefined;
  /**
   * collab is the collaboration lifecycle seam, wired through a late-bound getter like `map` so
   * a tool reads the live session at dispatch rather than the one that existed at mount.
   */
  collab?: CollabSeam | undefined;
  /**
   * confirm asks the reader before a destructive tool runs, and resolves true when they agree.
   * Unset, a destructive tool is refused with `confirmation-denied`.
   */
  confirm?: ((request: ConfirmationRequest) => Promise<boolean>) | undefined;
  /**
   * geolocation is where a device fix comes from, and whether asking would prompt.
   *
   * Optional with a defined absence: unset, a handler reads `studioSeamAbsences.geolocation`,
   * the inert form, where `locate` answers `no_api` and asking never prompts. A host in a browser
   * supplies the browser's own, a host serving the fix from a native shell supplies theirs, and
   * one that does not locate people at all leaves it out.
   *
   * It is on the CONTEXT rather than only on the map because the question a surface asks first
   * ("would asking prompt?") is not a map operation, and routing it through the map client
   * would put a browser capability in a contract about drawing.
   */
  geolocation?: GeolocationSeam | undefined;
  /**
   * ids is where a client-side id comes from, for a draft with no resource to name yet.
   *
   * Optional with a defined absence: unset, a handler mints a UUID through the platform's own
   * generator, which is what an application in any of these runtimes wants. A host supplies one
   * to make the ids deterministic: a server-side frame render, a replay tool, a conformance
   * suite comparing one language's output against another's.
   *
   * It is a seam for the same reason `saveFile` is. A handler that minted ids inline would reach
   * the platform in the package whose rule is that the browser is reached only through a seam,
   * and a rule scanning for `document`, `navigator` and `window` would not see it, since `crypto`
   * is none of those. Randomness is the other half of the same problem: a rule that draws from
   * `Math.random` is a rule no port can reproduce and no fixture can pin.
   */
  ids?: StudioIds | undefined;
  /** map is the mounted map a tool draws on, or null while none is mounted. */
  map: MapClient | null;
  /**
   * origin marks WHO is driving this dispatch, so a handler can refuse a branch the caller must
   * not reach. Only an agent shell sets it; a human click, an embed bridge, an internal chain
   * and a render-free test all leave it unset. It steers the agent away from a human-only path:
   * the freehand segment create, which a person draws on the map and an agent must never
   * author. Unset means the full behaviour is available.
   */
  origin?: "agent" | undefined;
  /**
   * saveFile is where a file this studio produced goes: a disk, a share sheet, or nowhere.
   *
   * Required, and the export and video download tools write through it with no fallback. The
   * implementation that reads the host, `browserSaveFile`, builds an anchor in the page's
   * document, so a default to it would be a reach into a DOM that a Node, worker or agent host
   * does not have. The host names the answer instead: `browserSaveFile` in a page,
   * `inertStudioSaveFile` where nothing may be written, a save dialog or a share sheet of its
   * own anywhere else. `MountayaStudioHost` and `fakeStudioToolContext` name one already.
   *
   * It is a seam rather than a helper because it is the one thing these handlers do that names
   * the DOM, and the package that renders nothing reaches the DOM only through a seam.
   */
  saveFile: StudioSaveFile;
  /**
   * scope answers whether a resource's organization id means "the reader's own".
   *
   * It is what lets the handlers that produce PUBLISHED OUTPUT (publish, the share mint, the file
   * download, the video wizard) refuse a personal resource before dispatching a request the
   * API will refuse. Every one of those gates is a UX and agent-containment gate and NOT the
   * security boundary; the backend is, and it enforces the same rule on the same fact.
   *
   * Optional with a defined absence: unset, the handlers fall back to {@link defaultStudioScope},
   * where only an absent id is personal. A consumer with no shared root organization therefore
   * meets no gate, which is the right answer for a product where every resource is publishable.
   */
  scope?: StudioScopeSeam | undefined;
  /**
   * tabs is the host's tab strip, for the tools that reveal, open or reset a tab. Unset, a tab
   * verb is refused.
   */
  tabs?: TabSurface | undefined;
  /** ui is the studio's UI store, which every tool reads and writes through its actions. */
  ui: UiStoreApi;
  /**
   * url is the studio's own slice of the address bar, which a content-open verb patches so a
   * reload reopens what was open. Optional, with a defined absence: a host without a router
   * mutates the store and mirrors nothing.
   *
   * It is NOT a navigate seam. Every write targets the page the studio is already on, so a
   * `to` would be a constant in the contract; moving somewhere is a surface's job and lives on
   * `NavigationSeam` in `@mountaya/studio-react/headless`.
   */
  url?: StudioUrlSeam | undefined;
  /**
   * viewer is the person reading this studio: their id, what the host extends to them, and the
   * units they read a measurement in. A seam rather than a session store, so a handler names
   * the questions it asks and never the session vocabulary around them.
   */
  viewer: StudioViewer;
  /**
   * videoMap is the recording and preview map, a SECOND MapClient distinct from the always-on
   * editor `map`. An export wizard mounts its own canvas with `preserveDrawingBuffer` so the
   * back buffer survives a per-frame read, framed to the output aspect; the preview and record
   * verbs fly and capture against THIS client so a recording never taxes or hijacks the editor
   * view. Wired as a live getter like `map`, and null whenever no wizard is mounted, in which
   * case the video verbs return a structured failure.
   */
  videoMap?: MapClient | null | undefined;
}

/**
 * StudioTool is {@link Tool} with the studio's context and capability vocabulary bound in.
 *
 * A binding, not a forwarding alias. `Tool` is generic over the execution context precisely
 * because a context cannot be published in general, and over the capability because two words
 * are not an authorization model; the studio answers both, once, here. Writing them out at
 * every definition site would say the same thing hundreds of times.
 *
 * A type PARAMETER rather than an intersection or an `Omit`, and that is not a style choice:
 * either one stops being the same generic interface, and the comparison falls off TypeScript's
 * variance path onto a structural one that `confirmationValues` (contravariant in the tool's
 * own schema) cannot satisfy. The tool then fails to be a `Tool<StudioToolContext>` at
 * `bus.register`, which is a long way from where the mistake was made.
 */
export type StudioTool<
  TSchema extends z.ZodTypeAny = z.ZodTypeAny,
  TName extends string = string,
> = Tool<StudioToolContext, TSchema, TName, StudioCapability>;

/**
 * StudioToolDefinition is {@link StudioHandlerDefinition} with the studio's context bound in,
 * and it is what a handler module annotates itself with.
 *
 * The tool's schema and capability are NOT parameters here, the way they are on
 * {@link StudioTool}, because the registrar reads both off the contract the name already
 * identifies. Naming the tool is therefore the whole annotation, and the handler's `input`
 * parameter follows from it, which is the property that stops a handler and its schema from
 * drifting apart without either side saying so.
 */
export type StudioToolDefinition<TName extends StudioToolName> = StudioHandlerDefinition<
  StudioToolContext,
  TName
>;

/**
 * layerToolContext returns a tool context that overrides some of `base`'s seams WITHOUT
 * flattening the rest.
 *
 * A host builds `map`, `videoMap`, `collab` and `tabs` as late-bound getters so every dispatch
 * reads the live client, and a structural copy (`{ ...base, tabs }`) invokes all four exactly
 * once and freezes whatever they happened to resolve to at that instant. A context layered
 * before the map mounts would then carry `map: null` for its whole life, and every map verb
 * dispatched through it would fail with "no map is currently mounted" until something rebuilt it.
 *
 * `Object.create` puts the overrides on an own-property layer and keeps `base` as the prototype,
 * so a seam nobody overrode still resolves through the base's getter at read time. Every key
 * PRESENT in `overrides` shadows the base, including one whose value is undefined, which is how
 * a caller deliberately blanks a seam rather than inheriting it.
 *
 * The result is a prototype chain, not a flat object: `Object.keys`, `JSON.stringify`, and a
 * structural spread OF THE LAYERED CONTEXT see only the overrides. Nothing reads a tool context
 * that way (the bus and every handler reach for named properties, which resolve through the
 * chain), and the flat copy that would enumerate cleanly is the exact bug this exists to prevent.
 *
 * @param base - The context to layer over, read live for every seam not overridden.
 * @param overrides - The seams to shadow; a key present with `undefined` blanks that seam.
 */
export const layerToolContext = (
  base: StudioToolContext,
  overrides: Partial<StudioToolContext>,
): StudioToolContext => {
  // The prototype is a StudioToolContext and the own layer holds members of one, so the object
  // `Object.create` answers (typed `any` by the platform) is one.
  const layered: StudioToolContext = Object.create(
    base,
    Object.fromEntries(
      Object.entries(overrides).map(([key, value]): [string, PropertyDescriptor] => [
        key,
        { enumerable: true, value },
      ]),
    ),
  );

  return layered;
};
