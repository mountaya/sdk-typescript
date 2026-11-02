import { MountayaElementsError } from "@mountaya/elements/errors";

import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import type { StudioTool, StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioPlugin, StudioPluginEntry, StudioSlotEntry } from "../contracts/plugin.js";
import type { StudioPluginSlot, StudioPluginTarget } from "../contracts/slots.js";
import { isStudioContributionAvailable, sortStudioContributions } from "../rules/contributions.js";
import { StudioPluginError } from "../rules/errors.js";
import { qualifyStudioContributionId } from "../rules/ids.js";
import type { StudioPluginDefect, StudioPluginValidationScope } from "../rules/validation.js";
import { validateStudioPlugin } from "../rules/validation.js";

/**
 * The machine that holds what is installed and answers what each slot has in it.
 *
 * An `engines` file rather than a `rules` one, by the three-part test the layout convention
 * states: it is constructed over something (a tool sink), it holds mutable state (the index, the
 * listeners, the install counter) and it has a lifetime a binding drives. It is
 * `SearchEngine`'s shape exactly: a framework-free state machine with a `subscribe`, which
 * a React binding reads through `useSyncExternalStore` and a Flutter one through a
 * `ChangeNotifier`.
 */

/**
 * The array EVERY empty slot answers with, shared and frozen.
 *
 * This is the load-bearing line of the whole file. `at(slot)` is a `useSyncExternalStore`
 * snapshot, and a snapshot getter that builds a new value per call is an infinite render loop,
 * so a studio with no plugins installed, which is every studio by default, would spin. One
 * shared array means every empty slot is one identity, and `at("map.controls") ===
 * at("zone.menu")` is true and harmless.
 */
const NO_CONTRIBUTIONS: readonly never[] = Object.freeze([]);

/**
 * StudioPluginToolSink is where a plugin's tools go, structurally.
 *
 * A `ToolBus` satisfies it with no adapter, which is the entire design: naming the class here
 * would put the bus (the playbook, the Zod render, the confirmation machinery) in the graph of
 * an entry whose job is to hold a list. Declared with METHOD syntax rather than arrow
 * properties, which makes the parameters bivariant and is what lets the bus's own
 * `register(tool: Tool<TCtx>)` satisfy `register(tool: StudioTool)`.
 *
 * `registered` is asked for one thing only (the names already taken), so its element type is
 * the narrowest shape that answers: a return type is covariant, so the bus's richer `Tool` list
 * satisfies it unchanged.
 *
 * `unregister` answers whether the name left the sink. A sink may refuse to release a name it
 * holds, as a `ToolBus` does for a vendor segment it reserves: the tool then stays on it, and
 * the registry keeps the name as its plugin's own, so the same declaration installs again and
 * the same tool is met where it was left.
 *
 * After a release the sink refused, the registry asks `registered` whether the name is still
 * listed, and asks again before it meets a kept tool: a name the sink does not list by then is
 * registered as a new tool, and a fault thrown from that read refuses the plugin as one thrown
 * from `register` does.
 *
 * How a kept name is read later follows from what `registered` listed when the sink kept it.
 * Where it listed the very tool `register` was given, the kept tool is found by identity:
 * another object under that name later is another tool, the one the sink's owner registered
 * since. The name is then taken, so an install of the plugin is refused with `tool_name_taken`,
 * and an attach offers the sink the plugin's tool and is refused in the sink's own words. Where
 * it listed another object, as a sink that wraps what it holds does, on every call, the kept
 * tool is found by name, and what stands there is taken for the tool handed over.
 *
 * The registry asks a name back only where it put the tool itself. A fault thrown by
 * `unregister` or `registered` while a name is taken back interrupts nothing: the plugin leaves
 * the registry, the subscribers are told, and the fault reaches the program as an uncaught error
 * on a microtask.
 */
export interface StudioPluginToolSink {
  register(tool: StudioTool): void;
  registered(): readonly { readonly name: string }[];
  unregister(name: string): boolean;
}

/**
 * StudioPluginRunOutcome is how a `run` ended, and it never includes "rejected".
 *
 * - `ran`: the verb ran to completion, promise and all.
 * - `threw`: the verb throws or rejects, and the throw is caught here.
 * - `gated`: its gate does not pass at the click. A menu can outlive the entitlement that
 *   opened it.
 * - `inert`: the contribution is a `view` with no `run`, so there was nothing to call.
 * - `unknown`: the plugin was uninstalled, or its declaration replaced, since the menu drew.
 */
export type StudioPluginRunOutcome = "gated" | "inert" | "ran" | "threw" | "unknown";

/**
 * StudioPluginRunEvent is one `run`, reported to {@link StudioPluginEngine.observe}.
 *
 * The deliberate twin of `ToolDispatchEvent`: an outcome, a latency, and what it was about. A
 * host already sending tool dispatches to their telemetry gets plugin actions in the same shape,
 * which is what makes "which plugin is slow" answerable without a second pipeline.
 */
export interface StudioPluginRunEvent {
  /** What was thrown, present only on `threw`. */
  readonly error?: unknown;
  readonly latencyMs: number;
  readonly outcome: StudioPluginRunOutcome;
  readonly pluginId: string;
  readonly qualifiedId: string;
  readonly slot: StudioPluginSlot;
}

/**
 * StudioPluginObserver receives one event per `run`.
 *
 * One that throws changes no outcome and stops no observer after it: its fault reaches the
 * program as an uncaught error on a microtask.
 */
export type StudioPluginObserver = (event: StudioPluginRunEvent) => void;

/**
 * StudioPluginRefusalReporter is how a caller hears that ONE declaration was refused, without the
 * refusal taking the rest of the batch with it.
 *
 * Supplied, a refused plugin is reported and skipped; omitted, the refusal throws. That is the
 * split between the two callers this object has. A host reconciling a declared list is running
 * inside somebody else's render tree, where a throw unmounts the studio over one malformed
 * plugin: the studio being gone is a worse report than the item being missing. A direct caller
 * asked for one install and has a `catch` to put it in.
 *
 * `unknown` rather than {@link StudioPluginError}, because a validation defect is not the only way
 * a plugin is refused: the sink can throw on a tool name it already holds, and that value is the
 * sink's. Narrow with `isStudioPluginError` to read the defect list when there is one. A reporter
 * that itself throws stops nothing, as an observer that throws stops nothing: its fault reaches
 * the program as an uncaught error on a microtask.
 *
 * `plugin` is always a declaration: an object, which a reporter reads `plugin.id` off with no
 * narrowing of its own. A member of a declared list that is no object, a `null` off a manifest
 * among them, is handed to no reporter. {@link StudioPluginEngine.sync} surfaces its refusal as
 * an uncaught error on a microtask, as a fault of the list's author, and applies the rest of the
 * list. A seed surfaces none: see {@link StudioPluginEngineOptions.onRefused}.
 *
 * A declared list is told of a refusal once for as long as it goes on stating it: the seed and
 * every {@link StudioPluginEngine.sync} after it report a declaration refused again in the same
 * words to nobody. A refusal is told again once the list stopped stating its declaration and
 * states it again, and when the declaration is refused in other words.
 *
 * A list written inline is told once all the same, though its members are other objects each
 * time it is stated: a declaration is found again by the id it states. A member that states
 * none is found by what it is, a value that is no object by itself, any function as a function
 * and any object as an object, and is told apart there by the words of its refusal.
 *
 * A plugin a sink refuses when it is attached is reported by
 * {@link StudioPluginEngine.attachTools}. The reconciliation after it meets the declaration
 * anew and may refuse it in other words, for the name the sink holds: a declared list that
 * states the plugin is told of that refusal by the attach alone.
 */
export type StudioPluginRefusalReporter<TView = never> = (
  error: unknown,
  plugin: StudioPlugin<TView>,
) => void;

/**
 * What a plugin engine is built with. Every member is optional: `new StudioPluginEngine()`
 * is valid.
 */
export interface StudioPluginEngineOptions<TView = never> {
  /**
   * Plugins installed AT CONSTRUCTION, before anything can subscribe.
   *
   * It is what makes a plugin visible on the surface's FIRST paint rather than after the host's
   * first effect, which matters for anything already open when the studio mounts, and is
   * invisible in a test that flushes effects before asserting.
   *
   * These are DECLARED, in {@link StudioPluginEngine.sync}'s sense: this list is the same list
   * a host then reconciles, so a later `sync([])` takes them back. An `install()` call is the
   * other path and is never reconciled away.
   *
   * @default undefined, and nothing is installed at construction
   */
  readonly install?: readonly StudioPlugin<TView>[] | undefined;
  /**
   * Where a refused seed is reported. Omitted, the construction throws on the first refused seed
   * and asks the sink for every tool a seed registered, so a sink that releases what it is asked
   * for is left as it was found. A sink that keeps a name, as a `ToolBus` does for a vendor
   * segment it reserves, still holds that tool.
   *
   * The constructor's half of {@link StudioPluginEngine.sync}'s reporter, and it is what lets a
   * binding seed at construction (inside a render) without a malformed plugin taking the tree
   * down with it.
   *
   * A seed that is no object is handed to no reporter and is skipped: nothing is queued from a
   * construction, which a binding runs inside a render. The first
   * {@link StudioPluginEngine.sync} of a list that still states the member surfaces its refusal.
   */
  readonly onRefused?: StudioPluginRefusalReporter<TView> | undefined;
  /**
   * Where a plugin's declared tools are registered. Omitted, they are validated and not registered.
   *
   * For a caller holding a sink already. A binding whose sink is rebuilt during the engine's
   * lifetime (a React host whose bus is a memo) passes none and drives
   * {@link StudioPluginEngine.attachTools} from an effect instead.
   */
  readonly tools?: StudioPluginToolSink | undefined;
}

/** The per-slot index, keyed so `at` resolves a slot to ITS entry type with no cast. */
type SlotIndex<TView> = {
  [TSlot in StudioPluginSlot]: readonly StudioSlotEntry<TSlot, TView>[];
};

/**
 * An empty index: every slot on the shared empty array.
 *
 * Written out slot by slot rather than built from the schema's `options`, which is what makes it
 * cast-free AND total: a slot added to the enum fails at this literal, the same way it fails at
 * `StudioPluginSlotTargets`. A `fromEntries` over the options would be shorter and would need a
 * cast to say the one thing worth saying here.
 */
const emptyIndex = <TView>(): SlotIndex<TView> => ({
  "itinerary.menu": NO_CONTRIBUTIONS,
  "map.contextMenu": NO_CONTRIBUTIONS,
  "map.controls": NO_CONTRIBUTIONS,
  "profile.header": NO_CONTRIBUTIONS,
  "profile.plot": NO_CONTRIBUTIONS,
  "segment.menu": NO_CONTRIBUTIONS,
  "waypoint.menu": NO_CONTRIBUTIONS,
  "zone.menu": NO_CONTRIBUTIONS,
});

/** What a batch does with each refusal, and how it ends. See {@link refusalsFor}. */
interface StudioPluginRefusals<TView> {
  /** Hears each refusal of the batch. */
  readonly reporter: StudioPluginRefusalReporter<TView>;
  /** Ends the batch: throws the first refusal nobody was handed, and otherwise does nothing. */
  readonly settle: () => void;
}

/**
 * refusalsFor is what a batch does with each refusal: `sync` and `attachTools` go through every
 * plugin they were handed before any refusal leaves.
 *
 * With a reporter, `reporter` is the caller's own. With none, it keeps the first refusal and
 * `settle` throws it, so the batch ends with everything applied that could be and the
 * subscribers told.
 *
 * A function beside the class and no member of it: a member that answers a reporter would put
 * `TView` in an input position on {@link StudioPluginEngine}, for the reason
 * {@link StudioPluginEngine.attachTools} gives for taking its reporter as a parameter.
 */
const refusalsFor = <TView>(
  onRefused: StudioPluginRefusalReporter<TView> | undefined,
): StudioPluginRefusals<TView> => {
  if (onRefused !== undefined) {
    return { reporter: onRefused, settle: () => undefined };
  }

  let first: { readonly error: unknown } | undefined;

  return {
    reporter: (error) => {
      first ??= { error };
    },
    settle: () => {
      if (first !== undefined) {
        throw first.error;
      }
    },
  };
};

/**
 * declaredId reads the id a declaration states, or undefined for a value that states none.
 *
 * A declaration may come off a wire with no type behind it, and `validateStudioPlugin` is total
 * over what one can hold. The registry reads the id ahead of that validation, to know which
 * installed plugin a declaration speaks of, so the read is as total: a value that is no object,
 * and an id that is no string, state no id.
 */
const declaredId = (plugin: unknown): string | undefined =>
  typeof plugin === "object" && plugin !== null && "id" in plugin && typeof plugin.id === "string"
    ? plugin.id
    : undefined;

/**
 * RefusalsTold is what a declared list was told of: the words of each refusal, by what finds its
 * member again when the list is stated anew.
 *
 * A list written inline is another array of other objects each time it is stated, so no member
 * is found again by its identity. A declaration is found by the id it states, and one that
 * states none by {@link unnamedSubject}.
 *
 * A map for each, because a member that is a text and a declaration whose id is that text are
 * different subjects.
 */
interface RefusalsTold {
  /**
   * The words each declaration that states an id was refused in. `null` stands for a plugin a
   * sink refused when it was attached: the reconciliation after it refuses the declaration in
   * words of its own, and that refusal is the one already told.
   */
  readonly byId: Map<string, string | null>;
  /** The words the members that state no id were refused in, by {@link unnamedSubject}. */
  readonly unnamed: Map<unknown, Set<string>>;
}

/** noRefusalsTold is the memory of a list that was told of nothing. */
const noRefusalsTold = (): RefusalsTold => ({ byId: new Map(), unnamed: new Map() });

/**
 * unnamedSubject is what finds a member that states no id again when its list is stated anew.
 *
 * A value that is no object is found by itself. A function and an object have nothing a second
 * statement repeats, since one written inline is another each time: every function is the one
 * subject `Function`, every object the one subject `Object`, and the words of its refusal are
 * what tells one such member from the next.
 */
const unnamedSubject = (member: unknown): unknown => {
  if (typeof member === "function") {
    return Function;
  }

  return typeof member === "object" && member !== null ? Object : member;
};

/**
 * refusalWords reads a refusal as text, which is how one refusal of a declaration is told from
 * another: an error's name and message, and any other value as `String` prints it.
 */
const refusalWords = (error: unknown): string => {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  try {
    return String(error);
  } catch {
    return "";
  }
};

/**
 * noteRefusal writes one refusal into `told`, and answers whether `before` already held it: in
 * the same words, or in any for a plugin refused at an attach.
 */
const noteRefusal = (
  told: RefusalsTold,
  before: RefusalsTold,
  member: unknown,
  error: unknown,
): boolean => {
  const id = declaredId(member);
  const words = refusalWords(error);

  if (id === undefined) {
    const subject = unnamedSubject(member);
    const stated = told.unnamed.get(subject) ?? new Set<string>();
    told.unnamed.set(subject, stated.add(words));

    return before.unnamed.get(subject)?.has(words) === true;
  }

  const held = before.byId.get(id);
  told.byId.set(id, words);

  return held === words || held === null;
};

/**
 * declaredListReporter is the reporter a declared list is read with: the caller's own, held to
 * what {@link StudioPluginRefusalReporter} states.
 *
 * A refusal `before` already holds is reported to nobody ({@link noteRefusal}), which is what
 * holds a refusal to one report while a list goes on stating it. `told` receives every refusal
 * of this reading that somebody could be told of, and is what the next reading is held against.
 *
 * A member that is no object is handed to no reporter. Its refusal goes to `surface`, and where
 * the reading has none it is told to nobody and left out of `told`, so the next reading that
 * still states the member surfaces it.
 */
const declaredListReporter =
  <TView>(
    onRefused: StudioPluginRefusalReporter<TView>,
    told: RefusalsTold,
    before: RefusalsTold,
    surface: ((fault: unknown) => void) | undefined,
  ): StudioPluginRefusalReporter<TView> =>
  (error, plugin) => {
    const member: unknown = plugin;
    if (typeof member !== "object" || member === null) {
      if (surface !== undefined && !noteRefusal(told, before, member, error)) {
        surface(error);
      }

      return;
    }

    if (!noteRefusal(told, before, member, error)) {
      onRefused(error, plugin);
    }
  };

/**
 * A name a sink would not release: the plugin that brought it, the tool it handed over, and
 * whether the sink listed that very tool when it kept the name.
 *
 * A sink that lists what it is given lets the registry tell its own tool from one the sink's
 * owner registered under the name since. A sink that wraps what it holds does not, and its kept
 * name is read by name alone.
 */
interface KeptTool {
  readonly listedAsGiven: boolean;
  readonly pluginId: string;
  readonly tool: StudioTool;
}

/**
 * isStillKept reports whether what a sink lists under a kept name is the tool the registry
 * handed over: listed at all, and the very tool where the sink lists what it is given.
 */
const isStillKept = (held: KeptTool, listed: { readonly name: string } | undefined): boolean =>
  listed !== undefined && (!held.listedAsGiven || listed === held.tool);

/**
 * StudioPluginEngine holds the installed plugins and the per-slot index a surface renders.
 *
 * Three properties carry the design, and each is a decision rather than an implementation
 * detail:
 *
 * **1. `at(slot)` is materialised and sorted at MUTATION time, and is the same array between
 * changes.** Only the slots a plugin actually touched are rebuilt; every empty one is the one
 * shared frozen array. This is the `useSyncExternalStore` snapshot contract, and a `?? []` at
 * the call site breaks it.
 *
 * **2. `at` does NOT resolve gates.** A gate reads the tool context, which changes underneath
 * this object with nothing to notify it, so a gated snapshot could not be stable by
 * construction. The split: `at(slot)` is the store, `availableStudioContributions(entries, ctx)`
 * is the render-time filter.
 *
 * **3. `install` is ATOMIC**, unlike `ToolBus.registerAll`. Validate everything, register the
 * tools with rollback, then mutate the index, which cannot fail. The bus is non-atomic because
 * registration is a startup fact and a partial bus on a thrown startup is the correct outcome;
 * an install is a LIFECYCLE operation on code the host may not have written, and it can happen
 * at any point in a session.
 *
 * @example
 * ```ts
 * declare const bus: ToolBus<StudioToolContext>;
 *
 * const engine = new StudioPluginEngine({ tools: bus });
 * engine.install({ contributions: [], id: "acme.huts" });
 * ```
 */
export class StudioPluginEngine<TView = never> {
  private readonly listeners = new Set<() => void>();
  private readonly observers = new Set<StudioPluginObserver>();

  /** The installed declarations, by id, in install order. */
  private readonly plugins = new Map<string, StudioPlugin<TView>>();

  /** Each plugin's resolved entries, by id, in declaration order. */
  private readonly entries = new Map<string, readonly StudioPluginEntry<TView>[]>();

  /**
   * Every tool name THIS registry owns, mapped to the plugin that brought it.
   *
   * Ownership rather than registration state, which is the difference that matters while there is
   * no sink: {@link attachTools} is allowed to arrive late, and the names a plugin claimed have to
   * be known before then, both to re-register them when a sink appears and to refuse a second
   * plugin claiming the same one in the meantime.
   */
  private readonly toolNames = new Map<string, string>();

  /**
   * The tools this registry put on the attached sink, by name: the ones it registered there and
   * the ones it adopted where the sink had kept them.
   *
   * It is what {@link withdraw} reads before it asks the sink for a name back. A name that is
   * not here was never this registry's on that sink, whoever holds it there, and is never asked
   * for. Empty while no sink is attached.
   */
  private readonly placed = new Map<string, StudioTool>();

  /**
   * The names each sink would not release, by sink: each with the plugin that brought it and
   * the tool that plugin declared.
   *
   * A sink answers `unregister` with false for a name it keeps. The tool is then on the sink
   * with no installed plugin behind it, and this map is what lets the plugin's own declaration
   * meet that sink again, by a new install or by a new attach: the name reads as the plugin's
   * and the held tool is adopted where it stands. An entry is a fact about its sink and stands
   * while another sink is attached, so a registry that returns to a sink it left finds its
   * tools there. Keyed weakly, so a sink that is gone keeps nothing alive.
   *
   * An entry is what the registry remembers, and the sink decides: its owner may take a kept
   * name off it at any time. So a kept name is met again only while the sink still lists it,
   * which {@link register} reads before it adopts, and an entry the sink no longer lists is
   * forgotten there.
   */
  private readonly unreleased = new WeakMap<StudioPluginToolSink, Map<string, KeptTool>>();

  /**
   * The ids a DECLARED list owns, which is the only thing {@link sync} may take back.
   *
   * The two install paths compose rather than competing, and this set is what makes that true. A
   * host's `install` array is one authority and a settings screen calling `install()` is another;
   * a reconciliation that dropped every id absent from its own list would silently uninstall the
   * other's the moment the array's identity changed. Seeded by the constructor's `install`,
   * because that is the same declared list the host then syncs.
   */
  private readonly declared = new Set<string>();

  /**
   * What the declared list read last was told of, which holds each refusal to one report while
   * the list goes on stating it. See {@link declaredListReporter}.
   */
  private told: RefusalsTold = noRefusalsTold();

  private index: SlotIndex<TView> = emptyIndex<TView>();
  private sequence = 0;
  private revision = 0;

  /** The installed declarations as {@link installed} hands them back, or null when stale. */
  private snapshot: readonly StudioPlugin<TView>[] | null = null;

  private sink: StudioPluginToolSink | undefined;

  constructor(options: StudioPluginEngineOptions<TView> = {}) {
    this.sink = options.tools;

    // The seed is a declared list like any a host reconciles later, so what it is told of here
    // is not told again by the reconciliation of the same list.
    //
    // A seed that is no object is surfaced by no construction. A binding constructs inside a
    // render, and a throw queued there would fire for a render its framework discards and for
    // a server's, where an uncaught error ends the process: the first reconciliation of a list
    // that still states the member surfaces it.
    const told = noRefusalsTold();
    const onRefused =
      options.onRefused === undefined
        ? undefined
        : declaredListReporter(options.onRefused, told, this.told, undefined);

    try {
      for (const plugin of options.install ?? []) {
        if (this.take(plugin, onRefused)) {
          this.declared.add(plugin.id);
        }
      }

      this.told = told;
    } catch (error) {
      // With no reporter the first refused seed ends the construction. Nothing will ever hold
      // this registry, so it asks the sink for what the earlier seeds put on it before the
      // refusal leaves: a construction that throws leaves a sink that releases its names as it
      // found it.
      this.dispose();

      throw error;
    }
  }

  /**
   * at returns the installed contributions for one slot, sorted, UNGATED.
   *
   * The same array between mutations, as the class docblock states. Cast-free, which is why the
   * index is a mapped-type record rather than a `Map`: the one member every render touches is the
   * one that should not need a cast.
   */
  at<TSlot extends StudioPluginSlot>(slot: TSlot): readonly StudioSlotEntry<TSlot, TView>[] {
    return this.index[slot];
  }

  /**
   * installed returns the declarations currently installed, in install order.
   *
   * Materialised once per change and handed back by reference until the next one, for the reason
   * this file's opening comment gives about `at`: a getter shaped like a snapshot will be read as
   * one (`useSyncExternalStore(engine.subscribe, engine.installed)` is the obvious thing for
   * a consumer holding the engine to write), and a fresh array per call is an infinite render
   * loop. An arrow PROPERTY for the same reason {@link subscribe} is one: it is passed detached.
   */
  readonly installed = (): readonly StudioPlugin<TView>[] => {
    this.snapshot ??= Object.freeze([...this.plugins.values()]);

    return this.snapshot;
  };

  /**
   * version is a counter that changes whenever any slot does.
   *
   * The scalar a `useSyncExternalStore` reads, so the binding subscribes once for the whole
   * engine rather than once per slot, and the per-slot arrays stay plain reads inside the
   * memo that filters them. An arrow PROPERTY for the same reason {@link subscribe} is one.
   */
  readonly version = (): number => this.revision;

  /**
   * subscribe registers a listener called after any change, and returns the detach.
   *
   * An arrow PROPERTY rather than a method, and this is not style: `useSyncExternalStore` calls
   * it detached from the object (`useSyncExternalStore(engine.subscribe, …)`), so a method
   * would arrive with `this` unbound and throw on the first render that reads it.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /** observe registers a per-`run` telemetry observer and returns the detach. */
  observe(observer: StudioPluginObserver): () => void {
    this.observers.add(observer);

    return () => {
      this.observers.delete(observer);
    };
  }

  /**
   * attachTools points the engine at a tool sink, moving every installed plugin's tools onto it.
   *
   * The sink is a LIFETIME rather than a construction fact, and this is the member that says so. An
   * engine outlives the bus a binding built for it (a React host rebuilds the bus whenever its
   * handlers, its grants or its confirm gate move), and an engine holding the one it was
   * constructed with would keep registering a plugin's verbs onto a bus nothing dispatches
   * through. It is also the only way an engine a CONSUMER constructed, and handed to the studio,
   * ever reaches a bus at all.
   *
   * It is total in both directions: the outgoing sink gives every name back, the incoming one
   * receives every installed plugin's tools, and `null` detaches. A sink that REFUSES a plugin's
   * tools (a name it already holds) costs that plugin its install, reported through the refusal
   * reporter, because a plugin whose contributions are on the menu and whose verbs are on no bus
   * is half-installed in the one way nothing downstream can see.
   *
   * A detach moves tools and no ownership. The names stay their plugins' while no sink is
   * attached, so a second plugin claiming one is refused when it is installed, and the tools go
   * onto the sink that arrives next.
   *
   * With no reporter the first refusal is thrown, and only once every other plugin's tools are
   * on the incoming sink and the subscribers have heard: a throw never leaves a later plugin on
   * the menu with its verbs on no sink.
   *
   * With a reporter, a refused plugin a declared list states is told of here once: the
   * reconciliation after this attach reports its refusal to nobody, in whatever words it reads
   * there. See {@link StudioPluginRefusalReporter}.
   *
   * It does not notify on its own: moving tools between buses changes no slot. A refusal does
   * change one, and that notifies.
   *
   * `onRefused` is a parameter here rather than a construction option, as it is on {@link sync},
   * and deliberately: a reporter held as a FIELD would put `TView` in an input position on this
   * class, which is what keeps `StudioPluginEngine<never>` (the engine a bare
   * `new StudioPluginEngine()` builds) assignable to the bound one a React host takes.
   */
  attachTools(
    sink: StudioPluginToolSink | null,
    onRefused?: StudioPluginRefusalReporter<TView>,
  ): void {
    // What the outgoing sink would not release stays on it and is remembered against it, so a
    // new attach of that sink, whenever it comes, finds the tools where they were left. The
    // names stay their plugins' through the move: ownership is no fact about a sink.
    const outgoing = this.sink;
    if (outgoing !== undefined) {
      for (const [name, owner] of [...this.toolNames]) {
        this.withdraw(name, owner, outgoing);
      }
    }

    this.sink = sink ?? undefined;

    if (sink === null) {
      return;
    }

    const refusals = refusalsFor(onRefused);
    let dropped = false;

    // Over the declarations rather than over `toolNames`, because the sink is the thing that can
    // refuse: a plugin's tools land together or its install is taken back.
    for (const plugin of [...this.plugins.values()]) {
      try {
        this.register(plugin, sink);
      } catch (error) {
        // Read ahead of the drop, which takes the id off the declared list.
        const stated = this.declared.has(plugin.id);
        this.drop(plugin.id);
        dropped = true;
        this.report(error, plugin, refusals.reporter);

        // A declared list that goes on stating the plugin offers it to this sink at every
        // reconciliation. The first one meets the declaration anew and may refuse it at the
        // validation, for the name the sink holds, where this attach was refused in the sink's
        // own words: the same refusal, told here, whatever it reads there.
        if (onRefused !== undefined && stated) {
          this.told.byId.set(plugin.id, null);
        }
      }
    }

    if (dropped) {
      this.notify();
    }

    refusals.settle();
  }

  /**
   * install validates a plugin, registers its tools and indexes its contributions, or refuses
   * the whole thing.
   *
   * It throws a {@link StudioPluginError} carrying EVERY defect, because an install a host asked
   * for and did not get has to be loud: a plugin that silently failed to install is a menu item
   * that is missing, which reads as the studio being broken rather than as the plugin being
   * malformed. A sink that refuses one of the plugin's tools throws ITS OWN error through here
   * unchanged, after the rollback, so a caller catching this catches both kinds.
   *
   * A value that is no declaration at all, `null` off a manifest for one, is refused the same
   * way: a {@link StudioPluginError} whose defect says it states no id.
   *
   * What it installs is never reconciled away: {@link sync} owns the ids a DECLARED list brought,
   * and this is the other path. A settings screen installing on demand and a host declaring an
   * array compose rather than competing, until the same id appears in the declared list, which
   * takes ownership of it.
   *
   * @throws StudioPluginError carrying every defect of a declaration the validation refuses.
   * @throws whatever the tool sink throws for a tool it refuses, after the rollback.
   */
  install(plugin: StudioPlugin<TView>): void {
    this.adopt(plugin);
    this.notify();
  }

  /**
   * uninstall removes a plugin and everything it brought, reporting whether it was there.
   *
   * It takes back only the tool names THIS engine registered for THIS plugin (tracked as they
   * are registered rather than recomputed from the declaration), which is what guarantees an
   * uninstall can never take a `studio.*` verb, or another plugin's, down with it.
   */
  uninstall(pluginId: string): boolean {
    if (!this.drop(pluginId)) {
      return false;
    }

    this.notify();

    return true;
  }

  /**
   * sync reconciles the installed set against a declared list, and notifies at most once.
   *
   * It reconciles by ID for install and uninstall, and ADDITIONALLY replaces a stored
   * declaration when the plugin's object reference changed: rebuilding the touched slots, and
   * re-registering bus tools only when the tool-name list actually differs.
   *
   * Replacing on reference is the one place this departs from a pure by-id reconciliation, and
   * the reason is a real trap: a host that changes language and passes new labels under the same
   * ids would otherwise see nothing change. It is safe HERE because the notification flows
   * strictly DOWN (every subscriber is a menu below the host, and a menu re-rendering never
   * re-renders the host), so there is no cycle to fall into.
   *
   * What it costs is a host who writes the array inline: the menus beneath them re-render
   * whenever the host does. Hoist the declarations to module scope, which is the natural way to
   * write them, and nothing churns.
   *
   * **It removes only what a DECLARED list installed.** An id that arrived through
   * {@link install} (a settings screen, a marketplace loading one on demand) is another
   * authority's, and a reconciliation that dropped it would make the two paths compete for the
   * engine rather than compose in it. A declaration naming that id takes ownership of it from
   * then on.
   *
   * `onRefused` decides what a malformed declaration costs. Supplied, it is reported and skipped
   * and every other declaration still lands; omitted, the first refusal is thrown once every
   * declaration that could be applied has been and the subscribers have heard. A binding
   * reconciling inside a render tree passes one: see {@link StudioPluginRefusalReporter}.
   *
   * A member of the list that is no object is one more malformed declaration: refused where it
   * stands, with the defect of a declaration that states no id. With no reporter it is thrown as
   * any refusal is. With one it is handed to nobody, since a reporter is handed a declaration:
   * its refusal is surfaced on a microtask. Subscribers hear of what the list applied whatever
   * leaves this call.
   *
   * A refusal is reported, or surfaced, once while the list goes on stating it, the seed's list
   * included and a list written inline as well: see {@link StudioPluginRefusalReporter}. With no
   * reporter every call throws its first refusal, since each call is one its caller asked for.
   */
  sync(
    plugins: readonly StudioPlugin<TView>[],
    onRefused?: StudioPluginRefusalReporter<TView>,
  ): void {
    // By the id each declaration states. One that states none, a value that is no object among
    // them, is keyed by itself: it names no installed plugin, and it is refused where it stands
    // in the list.
    const next = new Map<string | object, StudioPlugin<TView>>();
    for (const plugin of plugins) {
      next.set(declaredId(plugin) ?? {}, plugin);
    }

    const told = noRefusalsTold();
    const refusals = refusalsFor(
      onRefused === undefined
        ? undefined
        : declaredListReporter(onRefused, told, this.told, surfaceFault),
    );
    let changed = false;

    try {
      for (const id of [...this.declared]) {
        if (!next.has(id)) {
          this.drop(id);
          changed = true;
        }
      }

      // Over the MAP rather than the array, so a list naming one id twice is reconciled once
      // rather than replacing the first declaration with the second on every pass.
      for (const [id, plugin] of next) {
        if (typeof id !== "string") {
          this.take(plugin, refusals.reporter);
          continue;
        }

        if (this.reconcile(id, plugin, refusals.reporter)) {
          changed = true;
        }
      }
    } finally {
      // What this list was told of is what the next one is held against, whatever leaves.
      this.told = told;

      // Whatever leaves the loop, the subscribers hear of what it applied before it left.
      if (changed) {
        this.notify();
      }
    }

    refusals.settle();
  }

  /**
   * reconcile brings one declaration of a declared list in under its id: installed where the id
   * is new, replaced where its reference changed, and left where it is the one installed.
   *
   * @returns Whether a slot may have changed: a plugin was installed, replaced, or lost to a
   * sink that refused its replacement.
   */
  private reconcile(
    id: string,
    plugin: StudioPlugin<TView>,
    onRefused: StudioPluginRefusalReporter<TView>,
  ): boolean {
    const current = this.plugins.get(id);

    if (current === plugin) {
      // Already installed, unchanged, and now DECLARED, whichever path first brought it.
      this.declared.add(id);

      return false;
    }

    if (current === undefined) {
      if (!this.take(plugin, onRefused)) {
        return false;
      }

      this.declared.add(id);

      return true;
    }

    // Reference equality, not a deep compare. A host holding their declarations still is the
    // case this is tuned for, and a structural walk of every contribution on every host
    // render would cost more than the re-render it saves.
    //
    // Validated BEFORE the incumbent is dropped, against a scope with its own id and its own
    // tool names taken out: otherwise a refused replacement costs the host a working plugin,
    // which is the one outcome neither reporting nor throwing can put right.
    let defects: readonly StudioPluginDefect[];
    try {
      defects = validateStudioPlugin(plugin, this.scope(id, true));
    } catch (error) {
      // The sink would not say what it holds, so nothing could be validated against it. The
      // replacement is refused with the sink's own error and its incumbent stands, as a
      // declaration met for the first time is refused for the same fault.
      this.report(error, plugin, onRefused);

      return false;
    }

    if (defects.length > 0) {
      this.report(new StudioPluginError(defects), plugin, onRefused);

      return false;
    }

    this.drop(id);

    // Validation cannot refuse it now: the scope it just passed is the one this drop
    // produced. A SINK still can, and that leaves the id uninstalled with the reporter told:
    // the one case this method does not make atomic, and the only one where the refusal comes
    // from outside the registry.
    if (this.take(plugin, onRefused)) {
      this.declared.add(id);
    }

    return true;
  }

  /**
   * run invokes a contribution's verb and reports how it ended. It ALWAYS resolves.
   *
   * It re-checks two things the caller cannot, because a menu can outlive both: that the entry is
   * still installed (a plugin uninstalled, or its declaration replaced, while the dropdown was
   * open) and that its gate still passes (an entitlement that lapsed mid-session). Neither is a
   * throw: a stale click is a no-op with a reason, not a crash.
   *
   * `onError` is how the thrown value reaches a caller that has to report it. The outcome alone
   * cannot carry one, and an observer is registered per ENGINE rather than per call, so a
   * binding wanting to hand the failure to a host seam beside the contribution it came from
   * passes this. It is called at most once, before the promise resolves. An `onError` that itself
   * throws leaves the outcome `threw`, and its fault is surfaced on a microtask.
   */
  async run<TSlot extends StudioPluginSlot>(
    entry: StudioSlotEntry<TSlot, TView>,
    ctx: StudioToolContext,
    target: StudioPluginTarget<TSlot>,
    onError?: (error: unknown) => void,
  ): Promise<StudioPluginRunOutcome> {
    const start = performance.now();
    const report = (outcome: StudioPluginRunOutcome, error?: unknown): StudioPluginRunOutcome => {
      this.emit({
        ...(error === undefined ? {} : { error }),
        latencyMs: performance.now() - start,
        outcome,
        pluginId: entry.pluginId,
        qualifiedId: entry.qualifiedId,
        slot: entry.slot,
      });

      return outcome;
    };

    // IDENTITY, not the qualified id, which is what makes the second half of `unknown`'s meaning
    // ("its declaration replaced") actually reachable: a qualified id survives a replacement
    // unchanged, so matching on it would run the OLD closure against the NEW gate's menu. `adopt`
    // builds a fresh entry object every time, so identity is exactly the documented semantics.
    if (!this.index[entry.slot].some((live) => live === entry)) {
      return report("unknown");
    }

    if (!isStudioContributionAvailable(entry, ctx)) {
      return report("gated");
    }

    const verb = entry.run;
    if (verb === undefined) {
      return report("inert");
    }

    try {
      await verb(ctx, target);
    } catch (error) {
      try {
        onError?.(error);
      } catch (fault) {
        // `run` ALWAYS resolves with the verb's own outcome, so a reporter that throws while it
        // reports changes nothing here. Its fault is the caller's defect and is surfaced apart.
        surfaceFault(fault);
      }

      return report("threw", error);
    }

    return report("ran");
  }

  /**
   * dispose uninstalls everything and drops every listener and observer.
   *
   * It leaves an EMPTY engine rather than a poisoned one (installing into it afterwards works),
   * because the alternative breaks React's StrictMode, where an effect's cleanup runs between
   * two runs of the effect itself.
   *
   * An empty engine was told of nothing: a list declared after it is told of its refusals as a
   * list stated for the first time is.
   */
  dispose(): void {
    const had = this.plugins.size > 0;

    for (const id of [...this.plugins.keys()]) {
      this.drop(id);
    }

    this.told = noRefusalsTold();

    // Before the listeners are dropped, and only when a slot actually emptied. A disposal is a
    // change like any other to anything still subscribed: a surface that outlives the registry
    // it was reading has to be told the menu is empty, not left drawing the version it last saw.
    if (had) {
      this.notify();
    }

    this.listeners.clear();
    this.observers.clear();
  }

  /**
   * adopt is install without the notification: validate, register with rollback, then index.
   *
   * The order is the atomicity. Validation reads and changes nothing; tool registration is the
   * only step that can fail, and it unwinds its own partial work; indexing is pure mutation of
   * state this object owns and cannot throw. So a refused install leaves the bus and every slot
   * exactly as they were.
   *
   * A sink that keeps a name it is asked for is the one exception, and {@link register} states
   * what becomes of that name.
   */
  private adopt(plugin: StudioPlugin<TView>): void {
    // The id is read as the validation reads it: a declaration that states none collides with
    // nothing, and the validation below refuses it with the defect that says so.
    const defects = validateStudioPlugin(plugin, this.scope(declaredId(plugin) ?? "", false));
    if (defects.length > 0) {
      throw new StudioPluginError(defects);
    }

    const sink = this.sink;
    const declaredTools = Object.values(plugin.tools ?? {}).map((tool) => tool.name);
    const registered = sink === undefined ? declaredTools : this.register(plugin, sink);

    // Whether or not a sink took them. The map is OWNERSHIP (see its declaration), so a name
    // claimed while `attachTools` has yet to arrive still collides with a second plugin claiming
    // it, and is still the list that gets registered when a sink does arrive.
    for (const name of registered) {
      this.toolNames.set(name, plugin.id);
    }

    this.plugins.set(plugin.id, plugin);
    this.snapshot = null;

    const touched = new Set<StudioPluginSlot>();
    const resolved = (plugin.contributions ?? []).map((contribution) => {
      touched.add(contribution.slot);

      // The first of the two localized casts in this file. The spread is over a UNION of
      // per-slot contribution types, and TypeScript cannot distribute an object spread across
      // one and keep each member's `slot`/`run` pairing: it widens both independently, which
      // makes the result assignable to no member of the entry union. Neither cast is `any`,
      // both are private, and the public `at` is cast-free.
      return {
        ...contribution,
        pluginId: plugin.id,
        qualifiedId: qualifyStudioContributionId(plugin.id, contribution.id),
        sequence: this.sequence++,
      } as StudioPluginEntry<TView>;
    });

    this.entries.set(plugin.id, resolved);
    this.rebuild(touched);
  }

  /**
   * register puts one plugin's tools on a sink, unwinding its own partial work if one is refused.
   *
   * The only step of an adoption that can fail, which is why it is the only one with a rollback
   * (see {@link install}'s note on atomicity). `instanceof Error` here is the narrow question "is
   * this already a throwable with a message", not the class-identity check `isStudioPluginError`
   * exists to avoid: the value is the sink's, and wrapping one that is already an error would
   * bury the bus's own message one `cause` deeper.
   *
   * The rollback asks the sink for each name back through {@link withdraw}, as an uninstall
   * does. A name the sink keeps is remembered as the plugin's own, so the declaration put right
   * meets its tool where the refusal left it.
   *
   * A name the sink kept from the plugin's earlier install ({@link unreleased}) is adopted
   * where it stands, and only while the sink still lists it: the sink is read once, when the
   * first such name is met. A kept name the sink does not list then is forgotten and its tool is
   * registered as any other. So is a kept name under which the sink lists another tool, where
   * the sink lists what it is given ({@link isStillKept}): its owner registered that tool since,
   * the sink is offered the plugin's and answers for the name itself. A sink that throws from
   * that read refuses the plugin, as one that throws from `register` does.
   */
  private register(plugin: StudioPlugin<TView>, sink: StudioPluginToolSink): readonly string[] {
    const kept = this.unreleased.get(sink);
    const registered: string[] = [];
    const adopted: KeptTool[] = [];
    let listed: ReadonlyMap<string, { readonly name: string }> | undefined;

    try {
      for (const tool of Object.values(plugin.tools ?? {})) {
        const held = kept?.get(tool.name);

        if (held?.pluginId === plugin.id) {
          // What the registry remembers is no proof of what the sink holds: its owner may have
          // taken the name off it since, while another sink was attached or the plugin was
          // uninstalled. A tool adopted on the memory alone would be in service on no sink.
          listed ??= new Map(sink.registered().map((entry) => [entry.name, entry]));

          if (isStillKept(held, listed.get(tool.name))) {
            // The sink kept this name from the plugin's earlier install. The tool handed over
            // then is the one in service, so the very same tool is adopted where it stands and
            // any other would be a declaration the sink can never be given.
            if (held.tool !== tool) {
              throw new MountayaElementsError(
                `plugin ${plugin.id} cannot register ${tool.name}: the tool sink kept that name ` +
                  "from an earlier install and would not release it. Install the declaration " +
                  "that registered it, or stop reserving the plugin's vendor segment on the sink.",
              );
            }

            adopted.push(held);
            continue;
          }

          kept?.delete(tool.name);
        }

        sink.register(tool);
        this.placed.set(tool.name, tool);
        registered.push(tool.name);
      }
    } catch (error) {
      for (const name of registered) {
        this.withdraw(name, plugin.id, sink);
      }

      throw error instanceof Error
        ? error
        : new MountayaElementsError(`plugin ${plugin.id} failed to register a tool`, {
            cause: error,
          });
    }

    for (const { tool } of adopted) {
      this.placed.set(tool.name, tool);
      kept?.delete(tool.name);
    }

    return [...adopted.map(({ tool }) => tool.name), ...registered];
  }

  /**
   * take is {@link adopt} with the refusal routed rather than thrown. Reports whether it landed.
   *
   * The one place the two postures meet: with a reporter a refusal is one plugin's problem, and
   * without one it is the caller's. Everything above that wants "apply what you can" goes through
   * here, and the atomicity `adopt` guarantees is untouched either way.
   */
  private take(
    plugin: StudioPlugin<TView>,
    onRefused: StudioPluginRefusalReporter<TView> | undefined,
  ): boolean {
    try {
      this.adopt(plugin);
    } catch (error) {
      this.report(error, plugin, onRefused);

      return false;
    }

    return true;
  }

  /** report hands a refusal to the reporter, or rethrows it when there is none. */
  private report(
    error: unknown,
    plugin: StudioPlugin<TView>,
    onRefused: StudioPluginRefusalReporter<TView> | undefined,
  ): void {
    if (onRefused === undefined) {
      throw error;
    }

    try {
      onRefused(error, plugin);
    } catch (fault) {
      // This path exists so that one refused plugin does not take its caller down, and a
      // reporter throwing while it reports one would put that back. Its fault is the caller's
      // defect, surfaced apart.
      surfaceFault(fault);
    }
  }

  /** drop is uninstall without the notification. Reports whether the plugin was there. */
  private drop(pluginId: string): boolean {
    this.declared.delete(pluginId);

    if (!this.plugins.has(pluginId)) {
      return false;
    }

    const touched = new Set<StudioPluginSlot>(
      (this.entries.get(pluginId) ?? []).map((entry) => entry.slot),
    );

    this.plugins.delete(pluginId);
    this.entries.delete(pluginId);
    this.snapshot = null;
    this.rebuild(touched);

    // The sink last, once the registry's own state says the plugin is gone: nothing the sink
    // does while a name is taken back leaves the plugin half installed.
    for (const [name, owner] of [...this.toolNames]) {
      if (owner === pluginId) {
        this.toolNames.delete(name);

        if (this.sink !== undefined) {
          this.withdraw(name, pluginId, this.sink);
        }
      }
    }

    return true;
  }

  /**
   * withdraw asks a sink for one name back, and remembers a name the sink would not give up.
   *
   * Only a name this registry put there ({@link placed}) is asked for: a name the sink holds
   * for somebody else was never this registry's to take back.
   *
   * `unregister` answers false for a name the sink never held and for one it refuses to release,
   * so the sink is asked whether it still lists the name. A tool left there stays in service
   * with no installed plugin behind it, and is remembered with the tool this registry handed
   * over: see {@link unreleased}. The sink is read by name, since it may hand back another object
   * than it was given.
   *
   * A fault the sink throws here is surfaced on a microtask and leaves through no caller: an
   * uninstall, a reconciliation and a move between sinks each finish what they were doing.
   */
  private withdraw(name: string, pluginId: string, sink: StudioPluginToolSink): void {
    const tool = this.placed.get(name);
    if (tool === undefined) {
      return;
    }

    this.placed.delete(name);

    let listed: { readonly name: string } | undefined;

    try {
      if (sink.unregister(name)) {
        return;
      }

      listed = sink.registered().find((held) => held.name === name);
    } catch (fault) {
      surfaceFault(fault);

      return;
    }

    if (listed === undefined) {
      return;
    }

    const kept = this.unreleased.get(sink) ?? new Map<string, KeptTool>();
    kept.set(name, { listedAsGiven: listed === tool, pluginId, tool });
    this.unreleased.set(sink, kept);
  }

  /**
   * rebuild re-materialises exactly the slots named, and nothing else.
   *
   * Only the touched ones, which is what makes "installing a `segment.menu` plugin leaves
   * `at('map.controls')` referentially identical" true: the property a memo keyed on a slot's
   * array depends on.
   */
  private rebuild(slots: ReadonlySet<StudioPluginSlot>): void {
    for (const slot of slots) {
      const found: StudioPluginEntry<TView>[] = [];

      for (const entries of this.entries.values()) {
        for (const entry of entries) {
          if (entry.slot === slot) {
            found.push(entry);
          }
        }
      }

      // Back to the ONE shared empty array when the last contribution leaves, so a slot that
      // emptied is identical to one that was never filled.
      this.setSlot(
        slot,
        found.length === 0 ? NO_CONTRIBUTIONS : Object.freeze(sortStudioContributions(found)),
      );
    }
  }

  /**
   * setSlot writes one slot of the index.
   *
   * The second localized cast, and it is the mapped type's: writing through a key whose type is
   * the whole union makes TypeScript demand a value assignable to EVERY member's value type at
   * once, which nothing is. Moving the index to a `Map` would trade this cast for one in `at`,
   * the wrong side of the trade, since `at` is the member every render touches.
   */
  private setSlot(slot: StudioPluginSlot, entries: readonly StudioPluginEntry<TView>[]): void {
    (this.index as Record<StudioPluginSlot, readonly StudioPluginEntry<TView>[]>)[slot] = entries;
  }

  /**
   * The collision scope a declaration of `pluginId` is validated against: the ids installed, and
   * every tool name already taken.
   *
   * `replacing` takes the installed plugin of that id back out of it: its id and the names it
   * brought, including the ones the sink is holding for it. That is what lets a replacement be
   * validated while its incumbent is still installed. Without it every re-declaration under an
   * unchanged id would read as `plugin_id_taken` plus one `tool_name_taken` per verb.
   *
   * A name the sink kept from an earlier install of the same id is the plugin's own either way,
   * and taken for every other plugin: see {@link unreleased}. It is the plugin's own only while
   * what the sink lists under it is still the tool it kept ({@link isStillKept}): a name its
   * owner gave another tool since is taken, for this plugin as for any other.
   */
  private scope(pluginId: string, replacing: boolean): StudioPluginValidationScope {
    const own = new Set<string>();
    const tools = new Set<string>();
    const kept = this.sink === undefined ? undefined : this.unreleased.get(this.sink);
    const listed = this.sink?.registered() ?? [];
    const listedByName = new Map(listed.map((tool) => [tool.name, tool]));

    for (const [name, held] of kept ?? []) {
      if (held.pluginId === pluginId && isStillKept(held, listedByName.get(name))) {
        own.add(name);
      }
    }

    for (const [name, owner] of this.toolNames) {
      if (replacing && owner === pluginId) {
        own.add(name);
      } else {
        tools.add(name);
      }
    }

    for (const tool of listed) {
      if (!own.has(tool.name)) {
        tools.add(tool.name);
      }
    }

    const installed = new Set(this.plugins.keys());
    if (replacing) {
      installed.delete(pluginId);
    }

    return { installed, tools };
  }

  /**
   * notify advances the version FIRST, so a listener reading `at` already sees the new list.
   *
   * Every listener is told, by the one rule the package's engines share (`notifyListeners`). A
   * listener that throws skips no listener after it and never leaves through the `install` or
   * `sync` that had already changed the state, which would break, from the outside, the
   * atomicity this class guarantees. Its fault is surfaced on a microtask.
   */
  private notify(): void {
    this.revision += 1;

    notifyListeners(this.listeners);
  }

  /** emit reports one run to every observer, by the rule {@link notify} follows. */
  private emit(event: StudioPluginRunEvent): void {
    notifyListeners(this.observers, event);
  }
}
