import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioTool, StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioEntitlement } from "../../viewer/rules/viewer.js";
import type { StudioPluginSlot, StudioPluginTarget } from "./slots.js";

/**
 * What a plugin IS, and what it puts where.
 *
 * A host replaces what the studio DOES through a handler, a seam or a confirm gate; a plugin
 * ADDS to it. "Send this segment to Strava" or "band the elevation plot with today's avalanche
 * bulletin" is a contribution a plugin declares rather than a fork of the component that draws
 * the menu.
 *
 * **A contribution is DATA, with a component escape hatch.** Most of the slots are uniformly
 * action-shaped (a label, a glyph, something to run), which is what lets the studio draw a
 * native-looking, correctly-gated, correctly-disabled menu item from a plugin author who has
 * never installed the design system. `view` is the other half, and it is what makes a plot layer
 * or a control with its own popover possible at all.
 *
 * **One type parameter carries both, and this package never binds it.** `TView` defaults to
 * `never`, which makes a bare `StudioPlugin` exactly the TOOLS-ONLY plugin: the one a
 * render-free test builds, and the one a port's first milestone ships before it has a single
 * renderer. `@mountaya/studio-react` binds it once as `StudioPlugin<ReactNode>`.
 *
 * `TView` appears only in OUTPUT position (a property, never a parameter), which is what keeps
 * `StudioPlugin<never>` assignable to `StudioPlugin<ReactNode>`. Moving it into a parameter (a
 * `render(view: TView)` callback, say) makes the two unrelated types and takes that portability
 * with it.
 */

/**
 * StudioPluginGate is when a contribution is available at all.
 *
 * Three clauses, ANDed, each ABSENT meaning no constraint, so `{}` and an omitted gate are the
 * same thing, and a gate naming one clause does not implicitly refuse on the others.
 *
 * The vocabulary is the studio's own, which is the point: a plugin gates on `editor` and
 * `video-export` rather than inventing a parallel permission model a host would then have to
 * keep in step with the one the studio already reads.
 */
export interface StudioPluginGate {
  /** Every capability the surface must hold. */
  readonly capabilities?: readonly StudioCapability[] | undefined;
  /** Every entitlement the viewer must hold. */
  readonly entitlements?: readonly StudioEntitlement[] | undefined;
  /**
   * The plugin's own predicate over the live tool context, for a condition no grant can express:
   * "only while a segment is selected", "only for an itinerary with elevation".
   *
   * It runs at RENDER time, once per contribution per render of the surface, so it must be
   * cheap and must not mutate. A predicate that THROWS resolves to unavailable: a gate that
   * cannot answer has not said yes, and refusing in that direction is the safe one.
   */
  readonly when?: ((ctx: StudioToolContext) => boolean) | undefined;
}

/**
 * StudioSlotContribution is one thing a plugin puts in one slot.
 *
 * It needs EITHER `label` + `run` (the action form) OR `view` (the component form);
 * `validateStudioPlugin` refuses one with neither, because a contribution the studio cannot
 * draw is an install that silently does nothing.
 *
 * `id` is local to the plugin (the registry qualifies it with the plugin's own id before
 * anything else sees it), so two plugins may both contribute `export`.
 */
export interface StudioSlotContribution<TSlot extends StudioPluginSlot, TView = never> {
  /** Draws the action in the destructive tone the studio's own delete verbs use. */
  readonly destructive?: boolean | undefined;
  readonly gate?: StudioPluginGate | undefined;
  /** The glyph beside the label. Rendered as-is, so its size is the plugin's to match. */
  readonly icon?: TView | undefined;
  /** Unique within the plugin. See `studioContributionIdPattern` in `contracts/ids`. */
  readonly id: string;
  /** What the action says. Already localized: this package ships no words. */
  readonly label?: string | undefined;
  /**
   * Where it sits among the other contributions in the slot, ascending.
   *
   * Uncoordinated on purpose: two plugins both picking `100` are resolved by INSTALL order,
   * deterministically, which is a smaller thing to explain than a `before`/`after` graph and
   * covers the case that actually arises. Absent is `0`.
   */
  readonly order?: number | undefined;
  /**
   * What the action does, handed the host's live tool context and this instance's target.
   *
   * It may return a promise; the registry awaits it and reports the outcome, and a rejection is
   * caught rather than left unhandled. A `run` is a CLICK and nothing else: see
   * {@link StudioPlugin.tools} for the half a co-pilot can reach.
   */
  readonly run?:
    | ((ctx: StudioToolContext, target: StudioPluginTarget<TSlot>) => void | Promise<void>)
    | undefined;
  readonly slot: TSlot;
  /**
   * The component form: whatever the binding's view type is, rendered in the slot.
   *
   * It is how a contribution carries its own interaction (a popover, a plot layer, a control
   * with state) rather than being one row in somebody else's menu. A view that also sets
   * `label`/`run` is fine and the view wins; the action fields are then documentation.
   */
  readonly view?: TView | undefined;
}

/**
 * StudioPluginContribution is a contribution to ANY slot, with its target already narrowed.
 *
 * Distributed over the slot union rather than written as
 * `StudioSlotContribution<StudioPluginSlot, TView>`, and the difference is the whole ergonomics
 * of the type: this way `slot: "zone.menu"` narrows `run`'s second parameter to
 * `StudioPluginZoneMenuTarget` at the declaration site, with no cast and no generic argument for
 * the author to write. The non-distributed spelling would give every `run` a union target that
 * every plugin then has to narrow by hand.
 */
export type StudioPluginContribution<TView = never> = {
  [TSlot in StudioPluginSlot]: StudioSlotContribution<TSlot, TView>;
}[StudioPluginSlot];

/**
 * StudioSlotEntry is a contribution as the REGISTRY holds it: what the plugin declared, plus
 * where it came from and when.
 *
 * `qualifiedId` is `${pluginId}:${id}`, which is the stable identity a surface keys a list on
 * and a host records a preference against. `sequence` is the install counter, and it is what
 * makes {@link StudioSlotContribution.order} a total order rather than a partial one: ties break
 * on it, so two plugins picking the same number render in the order they were installed and in
 * that order every time.
 */
export interface StudioSlotEntry<
  TSlot extends StudioPluginSlot,
  TView = never,
> extends StudioSlotContribution<TSlot, TView> {
  readonly pluginId: string;
  readonly qualifiedId: string;
  readonly sequence: number;
}

/** StudioPluginEntry is a registry entry for ANY slot, narrowed the way its contribution is. */
export type StudioPluginEntry<TView = never> = {
  [TSlot in StudioPluginSlot]: StudioSlotEntry<TSlot, TView>;
}[StudioPluginSlot];

/**
 * StudioPluginSubject is WHICH contribution something is about, with the verb left off.
 *
 * It is what a report takes ("this one failed", "this one ran"), and it is a separate type
 * rather than {@link StudioPluginContribution} because of one member. `run`'s target is keyed on
 * the contribution's own slot, so it sits in PARAMETER position; a function generic over the
 * slot holds a `StudioSlotEntry<TSlot, …>` whose `run` accepts `Target<TSlot>`, and widening
 * that to the union would ask it to accept every other slot's target too. Contravariance refuses
 * it, correctly: a segment verb cannot be handed a zone.
 *
 * Omitting the verb leaves only covariant members, so an entry for ANY slot, a generic one
 * included, is assignable here without a cast. What is left is everything a reporter reads:
 * the plugin, the qualified id, the slot, the label, the rank.
 */
export type StudioPluginSubject<TView = never> = Omit<
  StudioSlotEntry<StudioPluginSlot, TView>,
  "run"
>;

/**
 * StudioPlugin is the whole declaration a host installs.
 *
 * The smallest useful one is `{ id, contributions }`. `tools` is the opt-in
 * half a co-pilot can reach: a `run` is a click and the agent cannot see it, by design, so a
 * plugin that wants its verb driven by the co-pilot declares a tool with a Zod schema and
 * dispatches THAT from its own `run`: one implementation reached two ways, rather than two
 * implementations that agree until one is edited.
 *
 * Hoist the declaration to module scope. The registry reconciles by id and replaces a stored
 * declaration when its object reference changed, so an array rebuilt inline on every host render
 * re-renders the menus beneath it; a module-level constant changes never, and a host that
 * localizes its labels rebuilds the array exactly when the language changes.
 */
export interface StudioPlugin<TView = never> {
  readonly contributions?: readonly StudioPluginContribution<TView>[] | undefined;
  /** Vendor-namespaced and unique. See `studioPluginIdPattern` in `contracts/ids`. */
  readonly id: string;
  /**
   * Tools to register on the host's bus for as long as this plugin is installed.
   *
   * The key is the tool's own `name`, as everywhere else in this package. Every name must be
   * prefixed with the plugin's id (see `studioPluginToolPrefix` in `rules/ids`), which is what
   * keeps a plugin out of the studio's own `studio.*` namespace and out of every other plugin's.
   *
   * A `run` chaining into one reaches for `ctx.bus.dispatchUnsafe` rather than `dispatch`: the
   * typed member is keyed on the STUDIO's tool names and a plugin's verb is not one of them.
   * Nothing is lost by it: the bus still parses the input against the tool's own Zod schema and
   * gates it on its capability; what "unsafe" names is the compile-time key check, which cannot
   * apply to a name the studio's own registry has never heard of.
   *
   * `ctx.bus` is the DISPATCH SURFACE and not the bus: `dispatch` and `dispatchUnsafe` are the
   * only members on it. Registering, unregistering and observing belong to whoever built the bus,
   * and a plugin that reaches for one of them gets a `TypeError` where the mistake is rather than
   * a studio that quietly stops working.
   *
   * @default undefined, and the plugin registers no tool
   */
  readonly tools?: Readonly<Record<string, StudioTool>> | undefined;
}
