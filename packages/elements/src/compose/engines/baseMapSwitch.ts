/**
 * The base-map switch of a `MountayaMap`, and what the map does as its WebGL context is lost and
 * returns: the one machine of the map whose state outlives a single call.
 *
 * A switch is a `setStyle` underneath, and MapLibre answers one in more ways than a promise can
 * say: a document that arrives, one that fails, one that arrives after the switch gave up on it,
 * one that is the style already shown and fires nothing, a `transformStyle` that throws, and a
 * WebGL context lost while any of them is on its way. This engine sees each through, asks the
 * map's slot registry for what it needs at each step through {@link BaseMapSwitchHost}, and never
 * draws a slot itself. The map stays the façade: `setTerrain` and `setStyle` decide what to ask
 * for, and {@link BaseMapSwitchEngine.swap} asks.
 */

import type { MapContextEvent, StyleSpecification, TransformStyleFunction } from "maplibre-gl";

import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
import type { RawMap } from "../rules/mapOptions.js";
import type { StatedLayerPatch } from "../rules/patch.js";
import { SWAP_MARKER_SOURCE, withoutSwapMarker } from "../rules/swapMarker.js";
import type { RasterPaint } from "../rules/types.js";
import type { MapEventEngine } from "./events.js";

/** What `styleload` waits on. MapLibre fires `style.load` once per style, `load` once ever. */
const STYLE_LOAD = "style.load";

/** What failed when the base map asked for again as the context returned does not arrive. */
const BASE_MAP_ASKED_AGAIN =
  "The base map asked for again as the WebGL context returned with no style failed. Check what " +
  "the transformStyle handed to setStyle throws.";

/**
 * What failed when the base map asked for again, once its document was refused under a credential
 * the map has replaced since, does not arrive.
 */
const REFUSED_BASE_MAP_ASKED_AGAIN =
  "The base map asked for again under the credential the client sends, its document having been " +
  "refused under one it replaced, failed. Check what the transformStyle handed to setStyle throws.";

/**
 * BaseMapAsk is one base map as a switch asks MapLibre for it: the catalogue terrain it shows,
 * null for a style of the host's own, the document, and the caller's `transformStyle`.
 */
interface BaseMapAsk {
  readonly terrain: string | null;
  readonly style: StyleSpecification | string;
  readonly transformStyle: TransformStyleFunction | undefined;
}

/**
 * LostContext is what the map holds from the loss of its WebGL context until the style MapLibre
 * sets again as the context returns has loaded.
 *
 * MapLibre keeps the style it shows aside as the context is lost, drops the style on the map,
 * and sets the one kept aside again as the context returns. That style holds what was drawn as
 * the context was lost and nothing written since, so the registry is given back from here and
 * the rest is drawn again ({@link BaseMapSwitchHost.returnFromLostContext}).
 *
 * MapLibre keeps a style aside only where it has loaded. Where it kept none it sets none again,
 * and this is held until the context returns.
 *
 * @typeParam Live What the map's registry holds of the style: what each slot drew, and the rank
 *   of every layer placed.
 */
export interface LostContext<Live> {
  /**
   * The paint a Street View coverage asked for since the context was lost is placed under as
   * the style kept aside returns, and undefined where none is asked for: one first shown
   * meanwhile, and one hidden meanwhile and shown again. The style kept aside holds no coverage
   * in the first case and the coverage under the paint it had in the second, which comes off.
   */
  coveragePaint: RasterPaint | undefined;
  /**
   * The edits made since the context was lost to a layer the style kept aside holds, by the
   * layer's id, each the edits made to it merged in turn. That style holds each layer as it was
   * at the loss, so each edit is written onto its layer as that style returns.
   */
  readonly edited: Map<string, StatedLayerPatch>;
  /** The layers hidden as the context was lost, which the style kept aside holds hidden. */
  readonly hidden: ReadonlySet<string>;
  /** What each slot had drawn as the context was lost, and the rank of every layer placed. */
  readonly live: Live;
  /**
   * The layers taken off by id since the context was lost: a layer of the caller's own and the
   * Street View coverage once hidden. The style kept aside holds each still, so each comes off as
   * that style returns.
   */
  readonly removed: Set<string>;
  /**
   * Whether the context is back. Until then a `style.load` is the empty style MapLibre stands
   * up for a write made with none, and from then on it is the style kept aside, returning. A
   * second loss, reported before that style has loaded, lowers it again.
   */
  restored: boolean;
}

/**
 * BaseMapSwitchHost is the map a {@link BaseMapSwitchEngine} switches the base map of: the
 * renderer and its event engine, and the slot registry the switch empties, gives back and
 * draws again.
 *
 * @typeParam Live What the registry holds of the style, which the engine keeps aside and hands
 *   back without reading.
 */
export interface BaseMapSwitchHost<Live> {
  /** The renderer. */
  readonly raw: RawMap;
  /** The map's event engine, whose reloads the switch announces. */
  readonly events: MapEventEngine;
  /** Whether the map is destroyed. */
  readonly isDestroyed: () => boolean;
  /** What the style holds now, as a copy the registry no longer writes to. */
  readonly liveState: () => Live;
  /** Empties the registry as a switch asks for a style that will destroy every layer. */
  readonly emptyLive: () => void;
  /**
   * Gives the registry back to the style a switch left on the map, from what that style held as
   * the switch began: each slot that still asks for what it drew gets it back, and the others
   * come off the style.
   */
  readonly keepLive: (held: Live) => void;
  /** Forgets what the registry held of the style before the one that just loaded. */
  readonly forgetLive: () => void;
  /**
   * Brings the registry in line with the style MapLibre set again as the context returned, and
   * draws what that style does not hold.
   */
  readonly returnFromLostContext: (lost: LostContext<Live>) => void;
  /** The layers the caller has hidden, as a copy. */
  readonly hiddenLayers: () => ReadonlySet<string>;
  /** Draws every slot the style does not hold as it asks, and runs their hooks. */
  readonly replay: () => Promise<void>;
  /** {@link replay}, for a load nobody awaits: a failure is reported on `error`. */
  readonly replayUnawaited: () => void;
  /** Places the layers of the caller's own that waited for a style. */
  readonly placePendingLayers: () => void;
  /**
   * The `transformStyle` that carries the layers of the caller's own over to the style a switch
   * brings in, read as that style lands, or undefined where the map holds none to carry.
   */
  readonly carryOwnLayers: () => TransformStyleFunction | undefined;
  /** Writes the map's label language onto the style that loaded. */
  readonly applyLanguage: () => void;
  /** Shows the Street View coverage under a paint, as the map's own verb does. */
  readonly showCoverage: (paint: RasterPaint) => void;
  /** Reports a style that loaded, as `styleload`. */
  readonly reportStyleLoad: () => void;
  /** Reports a failure nobody awaits, as `error`. */
  readonly reportError: (error: Error) => void;
}

/** ContextWait is how a call that waits for the WebGL context to return is answered. */
interface ContextWait {
  /** Ends the wait with a failure the call rejects with. */
  readonly refuse: (error: MountayaElementsError) => void;
  /** Ends the wait: the context is back, or a later call took the wait over. */
  readonly resume: () => void;
}

/**
 * switchNeverMade is what a base-map switch that waited for a lost WebGL context rejects with
 * where the map is destroyed before the switch is made: while it waits, and between the load
 * of the style the context brings back and the step the switch is made in.
 */
const switchNeverMade = (): MountayaElementsError =>
  new MountayaElementsError(
    "The map was destroyed while a base-map switch waited for its WebGL context to return, " +
      "so the switch was not made. Ask the map built next for the base map.",
  );

/**
 * BaseMapSwitchEngine switches a map's base map and keeps the map whole across a lost WebGL
 * context.
 *
 * Built by the map with the map as its host, before any listener of its own: the map calls
 * {@link bindStyleEvents} and {@link bindContextEvents} in the step its own listeners are
 * attached, so the engine's listeners run ahead of every other listener of the same events.
 *
 * @typeParam Live What the map's registry holds of the style.
 */
export class BaseMapSwitchEngine<Live> {
  /**
   * Whether a style has parsed on this map, which is all a style needs to take a layer: its
   * tiles, its sprite and the sources added since may still be loading. Read off the renderer as
   * the map is built and where no `style.load` has said so yet ({@link hasStyleParsed}).
   */
  private styleParsed: boolean;

  /**
   * The waits on the style the engine holds open, each by the callback that settles it, so a
   * map destroyed first settles them ({@link destroy}).
   */
  private readonly waits = new Set<() => void>();

  /**
   * The base map the latest base-map request asked for, whose terrain `MountayaMap.getTerrain`
   * answers: the one shown, or the one on its way. Null before any is asked for.
   */
  private askedBaseMap: BaseMapAsk | null = null;

  /**
   * The base map on the map: the style the map was built with, then the one a swap last brought
   * in, and null while none is (the style the map was built with failed to load, or went with a
   * lost WebGL context and none came back). A swap given up on hands its terrain back to
   * {@link askedBaseMap}, so the terrain it asked for can be asked for again, and a return of the
   * context with no style kept asks for it again ({@link returnWithNoStyleKept}).
   */
  private shownBaseMap: BaseMapAsk | null = null;

  /** The last swap {@link swap} began. A swap a later one superseded leaves the rest to it. */
  private swapCount = 0;

  /** Whether a `style.load` has been heard since the latest swap began. */
  private styleArrived = false;

  /**
   * Whether MapLibre is building a style from scratch: from the `styledataloading` it reports
   * as it starts to the `style.load` that ends it. On a map no style has loaded on, an `error`
   * ends it as well: the document being built is the one that failed, and no `style.load`
   * follows it.
   *
   * MapLibre applies most switches as a change to the style it holds, which takes a layer
   * throughout. It builds a style from scratch for a switch it cannot apply that way and for the
   * style it sets again as a lost WebGL context returns, and that style refuses every write
   * until it has loaded, in MapLibre's own words. `isStyleLoaded()` answers false there as it
   * does while a tile is in flight, so the window is read off the event that opens it.
   */
  private styleRebuilding = false;

  /**
   * The swap whose `transformStyle` threw, from the throw until the style MapLibre was handed
   * back has loaded ({@link withoutSwapMarker}). The `style.load` heard while this names the
   * latest swap is that style, the one the map already showed, and no arrival. A later swap
   * forgets it.
   */
  private refusedSwap: number | undefined;

  /**
   * The base map of the swap whose style is awaited, and undefined while no swap waits on a
   * style. Read as the style arrives ({@link noteStyleArrival}).
   */
  private awaitedBaseMap: BaseMapAsk | undefined;

  /**
   * The base map of a swap given up on, and undefined when no swap was given up on since the
   * last one began.
   *
   * A swap is given up on when the event engine ends its reload on an error and the idle after
   * it. A document that cannot be fetched ends that way, and so does a slow one while a tile of
   * the style still shown fails, so the style may arrive all the same. A `style.load` heard while
   * this is held is that arrival ({@link noteStyleArrival}). A later swap forgets it, since
   * MapLibre drops the earlier document as it is asked for the next, and so does a lost WebGL
   * context: as the context returns MapLibre sets the style it had again, over a document still
   * on its way.
   */
  private lateBaseMap: BaseMapAsk | undefined;

  /**
   * The base map {@link askAgain} last asked for again, and null before it asks for any: a document
   * of it refused again is not asked for a third time.
   */
  private askedAgain: BaseMapAsk | null = null;

  /**
   * Whether the style the map was built with has loaded, or failed to. The first swap waits for
   * it ({@link whenFirstStyleSettles}), so that style's own `style.load` is heard before a swap
   * awaits one and is never read as the swap's.
   */
  private firstStyleSettled = false;

  /**
   * What ends the wait on the style the map was built with, and undefined while no swap waits on
   * it ({@link whenFirstStyleSettles}). A lost WebGL context calls it: MapLibre drops that style's
   * request with the context and reports nothing, so no load and no error ends the wait.
   */
  private endFirstStyleWait: (() => void) | undefined;

  /**
   * What the style held as the first of a run of swaps began, until one of them arrives or the
   * run fails (the host's live state).
   */
  private liveBeforeSwap: Live | null = null;

  /** What the style held as the WebGL context was lost, and null while the map has its context. */
  private lostContext: LostContext<Live> | null = null;

  /**
   * The base-map switch that waits for the WebGL context to return, by the callbacks that end
   * its wait, and null while none waits ({@link whenContextReturns}).
   *
   * MapLibre sets the style it kept aside again as the context returns, over whatever style was
   * set meanwhile, so a switch asked for with no context is asked of MapLibre once that style
   * has loaded.
   *
   * While one waits the event engine holds a reload open for it, from the step it starts to
   * wait in ({@link keepReloadOpenForSwitch}): work queued through `events.afterStyleLoad`
   * behind the call is held for the style the switch brings in.
   */
  private contextWait: ContextWait | null = null;

  /**
   * The swap whose document was on its way as the WebGL context was lost, from the loss until
   * the swap has read it, and undefined otherwise. MapLibre drops that document as it sets the
   * style it kept aside again, so the swap stops waiting on it at the loss and waits for the
   * context instead, as a switch asked for with no context does ({@link swap}).
   */
  private interruptedSwap: number | undefined;

  /**
   * What ends the wait of the swap on its way for its style, and undefined while no swap waits
   * on one ({@link whenSwapStyleLoaded}). A lost WebGL context calls it, since the document the
   * swap waits on never lands then.
   */
  private endSwapWait: (() => void) | undefined;

  /**
   * @param host The map whose base map this switches.
   * @param shown The base map the map was built on: a style of the host's own, or null where the
   *   map starts on the empty style a catalogue terrain is fetched over.
   */
  constructor(
    private readonly host: BaseMapSwitchHost<Live>,
    shown: BaseMapAsk | null,
  ) {
    this.shownBaseMap = shown;
    this.askedBaseMap = shown;
    // MapLibre parses the style it is built with on a frame of its own, so a real map answers
    // false here and the first `style.load` says otherwise. A renderer handed over with its
    // style already loaded fires none for it.
    this.styleParsed = host.raw.isStyleLoaded() === true;
  }

  /**
   * The catalogue terrain the latest base-map request asked for, as `MountayaMap.getTerrain`
   * answers it: the one shown, or the one on its way, and null under a style of the host's own.
   */
  askedTerrain(): string | null {
    return this.askedBaseMap?.terrain ?? null;
  }

  /**
   * The style of the base map {@link askedTerrain} answers for: the document's URL or the document
   * itself, and null before any request.
   */
  askedStyle(): StyleSpecification | string | null {
    return this.askedBaseMap?.style ?? null;
  }

  /**
   * Whether the latest base-map request is a style of the host's own: false before any request,
   * and under a catalogue terrain shown or on its way.
   */
  asksOwnStyle(): boolean {
    return this.askedBaseMap !== null && this.askedBaseMap.terrain === null;
  }

  /** Records the base map the latest base-map request asks for, ahead of its switch. */
  ask(baseMap: BaseMapAsk): void {
    this.askedBaseMap = baseMap;
  }

  /**
   * Whether the latest request already asks for this terrain in this style, so a request for it
   * again needs no switch: false while a switch given up on may still land
   * ({@link lateBaseMap}), since asked for again MapLibre drops that document.
   */
  isAsking(terrain: string, style: string): boolean {
    const asked = this.askedBaseMap;

    return asked?.terrain === terrain && asked.style === style && this.lateBaseMap === undefined;
  }

  /**
   * askAgain asks MapLibre once more for the base map whose document at `style` was refused under a
   * credential the map has replaced since, so the document is fetched with the one the map sends
   * now: the latest base-map request, or a switch given up on whose document was still on its way.
   * It asks for nothing where neither is that document's.
   *
   * Called by the map's own `error` listener, which tells such a refusal to nobody. The switch is
   * made as {@link swap} makes any: the switch on its way yields to it, and its call settles once
   * this one is made, while {@link askedTerrain} names the base map asked for again. A base map is
   * asked for again once, so a refusal of the document asked for again asks for nothing more, and a
   * base-map request made since is asked as any is. The switch is awaited by nobody, so a failure of
   * it is reported on `error`.
   *
   * @param style The address of the refused document, as the map asked MapLibre for it.
   */
  askAgain(style: string): void {
    const refused = [this.askedBaseMap, this.lateBaseMap].find(
      (baseMap) => baseMap?.style === style,
    );
    if (refused === undefined || refused === null || refused === this.askedAgain) {
      return;
    }

    this.askedAgain = refused;
    this.askedBaseMap = refused;
    this.swap(refused.style, refused.transformStyle, refused.terrain).catch((error: unknown) => {
      this.host.reportError(errorFrom(error, REFUSED_BASE_MAP_ASKED_AGAIN));
    });
  }

  /**
   * What the style held as the first of a run of switches began, while it is held aside: the
   * style before the switch still stands while the document is fetched.
   */
  heldLive(): Live | null {
    return this.liveBeforeSwap;
  }

  /** What the style held as the WebGL context was lost, and null while the map has its context. */
  lost(): LostContext<Live> | null {
    return this.lostContext;
  }

  /** Whether MapLibre is building a style from scratch, which takes no write until it loads. */
  isRebuilding(): boolean {
    return this.styleRebuilding;
  }

  /**
   * noteError reads an error the renderer reported for what it says of the style.
   *
   * Called by the map's own `error` listener before anyone is told. An error heard before the
   * first `style.load` is the style the map was built with failing, and MapLibre fires nothing
   * more for a style that never loaded: recorded here, a switch asked for from an `error` handler
   * waits on nothing. On a map no style has loaded on, it is as well the document of a style
   * built from scratch failing: that style never loads either, so none is on its way from here,
   * and the next switch under a `transformStyle` drops it ({@link makeSwap}).
   */
  noteError(): void {
    if (!this.hasFirstStyleSettled()) {
      this.firstStyleSettled = true;
      this.shownBaseMap = null;
    }
    if (!this.hasStyleParsed()) {
      this.styleRebuilding = false;
    }
  }

  /**
   * destroy settles every wait the engine holds open, and refuses a switch that waits for the
   * WebGL context to return: it was never asked of the renderer. Called by the map as it is
   * destroyed, once the event engine is disposed.
   */
  destroy(): void {
    for (const settle of [...this.waits]) {
      settle();
    }

    const wait = this.contextWait;
    this.contextWait = null;
    wait?.refuse(switchNeverMade());
  }

  /**
   * swap runs the style-reload sequence `setTerrain` and `setStyle` share, and settles once the
   * switch it asks for is made, given up on or superseded.
   *
   * The order is the whole content. Live state is cleared BEFORE the swap, not after:
   * MapLibre destroys these layers synchronously, and an anchor resolved against an id that
   * no longer exists throws from inside MapLibre with an error naming the anchor rather than
   * the swap that removed it. The event engine is told before it for the same kind of
   * reason: in the window between `setStyle` and the new style's load, `isStyleLoaded`
   * still reports the OLD style as loaded, so anything deferring on readiness would run
   * against the style being torn down and the incoming one would wipe what it added.
   *
   * The announcement is also what makes the throw below worth catching. `setStyle` rejects a
   * style document it cannot parse synchronously, before it fires anything, so a reload
   * announced a statement earlier would otherwise stay open for a `style.load` that is never
   * coming, and the promise this returns would never settle either. Cancelling first turns
   * that into a rejection the caller can see.
   *
   * A swap asked for before the style the map was built with has loaded, or failed to, waits
   * for that style ({@link whenFirstStyleSettles}), and a later swap asked for meanwhile is the
   * one made.
   *
   * A swap asked for while the WebGL context is lost waits for the style MapLibre sets again as
   * the context returns ({@link whenContextReturns}), since that style would replace the one
   * asked for. It is made then, unless the terrain it asked for is the one that style shows. A
   * swap whose document was on its way as the context was lost is made again the same way.
   * Where MapLibre sets no style again, the swap is made as the context returns
   * ({@link returnWithNoStyleKept}). The latest swap is the one that waits: a swap the loss
   * interrupted yields to one asked for since, without taking its wait.
   *
   * The reload of such a swap is announced as it starts to wait, and stays open until the style
   * the swap brings in has loaded ({@link keepReloadOpenForSwitch}). So work a caller queues
   * through `events.afterStyleLoad` right behind the call runs on that style, and never on the
   * style the context brings back, which the swap replaces a step later.
   *
   * @throws {MountayaElementsError} When the map is destroyed before a swap that waited for the
   *   context to return is made.
   */
  async swap(
    style: StyleSpecification | string,
    transformStyle: TransformStyleFunction | undefined,
    terrain: string | null,
  ): Promise<void> {
    const swap = ++this.swapCount;
    if (!this.hasFirstStyleSettled()) {
      await this.whenFirstStyleSettles();
      if (this.host.isDestroyed() || swap !== this.swapCount) {
        return;
      }
    }

    for (;;) {
      if (this.lostContext !== null) {
        // A swap the loss interrupted comes back here some steps after it. A later swap asked
        // for in between holds the wait already, and this one yields to it without taking the
        // wait over. A map destroyed in between is asked for no style, and the call is told so.
        if (swap !== this.swapCount) {
          return;
        }

        if (this.host.isDestroyed()) {
          throw switchNeverMade();
        }

        // Only the switch's own style ends this reload: an error and an idle heard with no
        // context say nothing of a style no renderer has been asked for yet.
        this.host.events.beginStyleReload({ endsOnFailure: false });
        await this.whenContextReturns();
        // A later swap is the one made, and the reload is its own from here on. The call that
        // yielded to it resolves, as it does on a map that holds its context.
        if (swap !== this.swapCount) {
          return;
        }

        // The wait ends a step ahead of the `styleload` that reports the style the context brought
        // back, so a map destroyed from a handler of it is read here: the switch was asked of no
        // renderer, and its call is told so as `MountayaMap.destroy` tells one that waits.
        if (this.host.isDestroyed()) {
          throw switchNeverMade();
        }

        // None is made where the style that returned shows the terrain asked for: there is
        // nothing to switch, and the work held for the switch runs on that style.
        const shown = this.shownBaseMap;
        if (terrain !== null && terrain === shown?.terrain && style === shown.style) {
          this.host.events.cancelStyleReload();

          return;
        }
      }

      if (await this.makeSwap(swap, style, transformStyle, terrain)) {
        return;
      }
    }
  }

  /**
   * makeSwap asks MapLibre for a style and sees the switch through, on a map that holds its
   * WebGL context ({@link swap}).
   *
   * @returns Whether the swap ended: false where the context was lost while the document was on
   *   its way, which leaves the swap to be made again as the context returns.
   * @throws What `transformStyle` threw, as thrown, and what MapLibre throws for a style it
   *   refuses as it is handed over.
   */
  private async makeSwap(
    swap: number,
    style: StyleSpecification | string,
    transformStyle: TransformStyleFunction | undefined,
    terrain: string | null,
  ): Promise<boolean> {
    // Kept from the first swap of a run: a swap begun while another is on its way finds the
    // registry already emptied.
    this.liveBeforeSwap ??= this.host.liveState();
    this.host.emptyLive();
    this.styleArrived = false;
    // MapLibre drops the request of an earlier swap as it is asked for this one, so a hook of
    // that swap is not called again.
    this.refusedSwap = undefined;
    // What the caller's `transformStyle` threw, which this call rejects with once the map is
    // settled on the style it kept.
    let refusal: { readonly thrown: unknown } | undefined;
    // The swap whose document may still be on its way: the one awaited, or one given up on.
    const earlier = this.awaitedBaseMap ?? this.lateBaseMap;
    const asked: BaseMapAsk = { style, terrain, transformStyle };
    this.awaitedBaseMap = asked;
    // MapLibre drops the document of a swap given up on as it is asked for this one.
    this.lateBaseMap = undefined;

    this.host.events.beginStyleReload();
    try {
      this.markSwap();
      if (transformStyle !== undefined && !this.hasStyleParsed() && !this.styleRebuilding) {
        // MapLibre calls a `transformStyle` once the style it holds has loaded, so it can hand
        // that style over, and no style has loaded on this map: the one it was built with
        // failed to, and fires nothing more. MapLibre would wait on it for good. With that
        // style dropped it builds the next from the document alone, and the hook reads no
        // style before it.
        this.host.raw.setStyle(null);
      }

      const callers =
        transformStyle === undefined
          ? undefined
          : withoutSwapMarker(transformStyle, (thrown, handedBack) => {
              refusal ??= { thrown };
              if (handedBack && swap === this.swapCount) {
                this.refusedSwap = swap;
              }
            });
      // The layers of the caller's own are carried over to what the caller's hook answers, and
      // none where it hands the style before back: that style holds them still. A style that has
      // not parsed, or one MapLibre builds from scratch, holds none, and MapLibre would hold a
      // hook back until it loads.
      const carry =
        this.hasStyleParsed() && !this.styleRebuilding ? this.host.carryOwnLayers() : undefined;
      const hook: TransformStyleFunction | undefined =
        carry === undefined || callers === undefined
          ? (callers ?? carry)
          : (previous, next) => {
              const answer = callers(previous, next);

              return answer.layers === previous?.layers ? answer : carry(previous, answer);
            };
      this.host.raw.setStyle(style, hook === undefined ? undefined : { transformStyle: hook });
    } catch (error) {
      this.keepStyle();
      // A guard for a renderer that refuses a style before it drops the request made before
      // it: the document of an earlier swap would then still be its to deliver, and is watched
      // for as a late arrival. MapLibre 6.10 is no such renderer. Both of its roads out of
      // `setStyle` drop the earlier request first, so there the document never lands.
      this.lateBaseMap = earlier;
      this.host.events.cancelStyleReload();

      throw error;
    }

    await this.whenSwapStyleLoaded();
    // A destroyed map draws nothing, and a later swap answers for the style that arrives. The
    // call whose hook threw rejects all the same: the fault is its own.
    if (this.host.isDestroyed() || swap !== this.swapCount) {
      if (refusal !== undefined) {
        throw refusal.thrown;
      }

      return true;
    }

    if (this.interruptedSwap === swap) {
      // The context was lost while the document was on its way, and the loss ended the wait:
      // no style arrived. The registry is given back as the style MapLibre sets again returns,
      // and the terrain asked for stays the one `MountayaMap.getTerrain` names.
      this.interruptedSwap = undefined;

      return false;
    }

    if (refusal !== undefined) {
      if (!this.styleArrived) {
        // The style the map showed is the one that loaded, and nothing more is on its way.
        this.keepStyle();
      }

      await this.host.replay();

      throw refusal.thrown;
    }

    if (!this.styleArrived) {
      // The reload ended on an error and the idle after it, with no style behind it. The style
      // that was there stays, and the one asked for is still watched for, as `lateBaseMap`.
      this.keepStyle();
      this.lateBaseMap = asked;
    }

    await this.host.replay();

    return true;
  }

  /**
   * whenContextReturns resolves once the style MapLibre sets again as the lost WebGL context
   * returns has loaded, as the context returns where MapLibre sets none again, and as a later
   * call takes the wait over: the latest base-map request is the one that waits.
   *
   * @throws {MountayaElementsError} When the map is destroyed first.
   */
  private whenContextReturns(): Promise<void> {
    this.contextWait?.resume();

    return new Promise<void>((resolve, reject) => {
      this.contextWait = { refuse: reject, resume: resolve };
    });
  }

  /**
   * whenSwapStyleLoaded is the map's wait on its style for the swap on its way, whose wait a lost
   * WebGL context ends as well ({@link endSwapWait}).
   *
   * MapLibre drops the document a swap waits on as it sets the style it kept aside again, so
   * the swap has nothing to wait on from the loss, and waits for the context instead.
   */
  private whenSwapStyleLoaded(): Promise<void> {
    if (this.host.isDestroyed()) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      // Held until it runs, so a map destroyed first settles it.
      const settle = (): void => {
        this.waits.delete(settle);
        // A later swap's wait is its own to end.
        if (this.endSwapWait === settle) {
          this.endSwapWait = undefined;
        }

        resolve();
      };

      this.endSwapWait = settle;
      this.waits.add(settle);
      this.host.events.afterStyleLoad(settle);
    });
  }

  /**
   * keepReloadOpenForSwitch announces once more the reload of a base-map switch that waits for
   * the WebGL context, as a style that is not the switch's own loads: the empty style MapLibre
   * stands up for a write made with no context, and the style it sets again as the context
   * returns. It does nothing where no switch waits.
   *
   * The event engine ends a reload on the next `style.load` and runs the work it held for the
   * incoming style then. Either of those two styles goes before the switch's own arrives, so
   * work released onto it is wiped with it, and nothing draws it again: the replays an editor
   * queues behind its base-map switch, a caller's own layers. Called from this map's listener
   * of the load, which is attached as the map is built and runs ahead of the engine's, the
   * announcement makes the reload a later one than the one that load ends, and the work stays
   * held until the switch's style has loaded, or the switch is given up on.
   */
  private keepReloadOpenForSwitch(): void {
    // A swap the loss interrupted waits for the context from its next step on.
    const interrupted =
      this.interruptedSwap !== undefined && this.interruptedSwap === this.swapCount;
    if (this.contextWait !== null || interrupted) {
      this.host.events.beginStyleReload({ endsOnFailure: false });
    }
  }

  /**
   * markSwap writes {@link SWAP_MARKER_SOURCE} onto the style a switch is about to leave, so the
   * document asked for always differs from it and MapLibre says when it has arrived.
   *
   * A style that never loaded takes no source, and needs none: MapLibre has nothing to diff the
   * next document against, builds the style anew and fires `style.load` as it loads. A marker
   * left by a switch whose document did not arrive is found here and kept, since it still
   * differs from whatever is asked for next.
   *
   * A map that holds no style takes none either: the style went with a lost WebGL context that
   * brought none back. Asked for a source there, MapLibre stands up an empty style and reports
   * its load, which would be read as the arrival of the document asked for.
   */
  private markSwap(): void {
    if (this.host.raw.isStyleLoaded() === undefined) {
      return;
    }

    try {
      if (this.host.raw.getSource(SWAP_MARKER_SOURCE) === undefined) {
        this.host.raw.addSource(SWAP_MARKER_SOURCE, {
          data: { features: [], type: "FeatureCollection" },
          type: "geojson",
        });
      }
    } catch {
      // The style on the map never loaded, so MapLibre rebuilds from the next document.
    }
  }

  /**
   * unmarkSwap takes {@link SWAP_MARKER_SOURCE} off a style that stayed, so a switch whose
   * document did not arrive leaves the style as it found it.
   */
  private unmarkSwap(): void {
    try {
      if (this.host.raw.getSource(SWAP_MARKER_SOURCE) !== undefined) {
        this.host.raw.removeSource(SWAP_MARKER_SOURCE);
      }
    } catch {
      // A style that never loaded holds no marker to take off.
    }
  }

  /**
   * hasFirstStyleSettled reports whether the style the map was built with has loaded or failed
   * to, reading the renderer where no event has said so yet.
   */
  private hasFirstStyleSettled(): boolean {
    this.firstStyleSettled ||= this.host.raw.isStyleLoaded() === true;

    return this.firstStyleSettled;
  }

  /**
   * whenFirstStyleSettles resolves once the style the map was built with has loaded, or has
   * failed to.
   *
   * MapLibre loads that style on a frame of its own, after the constructor has returned, so a swap
   * begun before it would await a `style.load` and hear this one. An `error` heard meanwhile ends
   * the wait as well: a style that failed to load fires no `style.load`, and the swap is then the
   * way the map gets a style at all. An `error` heard before any swap waited is recorded where it
   * is heard, by the map's own `error` listener ({@link noteError}), so no wait begins after it.
   */
  private async whenFirstStyleSettles(): Promise<void> {
    await new Promise<void>((resolve) => {
      let stopListening = (): void => {};
      // Held until it runs, so a map destroyed first settles it.
      const settle = (): void => {
        stopListening();
        this.waits.delete(settle);
        if (this.endFirstStyleWait === settle) {
          this.endFirstStyleWait = undefined;
        }
        resolve();
      };

      this.endFirstStyleWait = settle;
      stopListening = this.host.events.on("error", settle);
      this.waits.add(settle);
      this.host.events.afterStyleLoad(settle);
    });

    this.firstStyleSettled = true;
  }

  /**
   * noteStyleArrival records that the style a swap asked for has loaded: its terrain is the one
   * shown from here on, and what the style before it held is gone with that style.
   *
   * Recorded as the style loads and never as the swap resumes, a microtask later: a swap begun
   * in between, from a `styleload` handler, would otherwise find the map still accounted for as
   * it stood before this style. The listener that calls it is attached as the map is built, so
   * it runs ahead of every other listener of the load.
   *
   * A style that loads after its swap was given up on is recorded the same way
   * ({@link lateBaseMap}), and more is undone: {@link keepStyle} gave the terrain's name and the
   * registry back to the style that was still shown, and that style is the one gone now.
   *
   * @returns Whether the arrival is a late one, whose content nobody is waiting to replay.
   */
  private noteStyleArrival(): boolean {
    const late = this.awaitedBaseMap === undefined;
    const arrived = late ? this.lateBaseMap : this.awaitedBaseMap;
    if (arrived === undefined) {
      return false;
    }

    this.shownBaseMap = arrived;
    this.awaitedBaseMap = undefined;
    this.lateBaseMap = undefined;
    this.liveBeforeSwap = null;
    this.styleArrived = true;
    // Whatever was on the style before this one is gone, a slot mounted while the document was
    // fetched included.
    this.host.forgetLive();
    if (late) {
      this.askedBaseMap = arrived;
    }

    return late;
  }

  /**
   * keepStyle gives the registry back to the style a swap left on the map, when the style it
   * asked for did not arrive: an unreachable document, one MapLibre refused outright, or one
   * that is only late ({@link lateBaseMap}).
   *
   * Every layer that was drawn is still drawn, so each slot gets back what it had on the style
   * and each layer its rank. Left empty, the registry would answer no feature for a layer the
   * reader is looking at, and a clear would remove nothing. A slot that stopped asking for what
   * it had drawn while the swap was on its way is the exception: its old layers come off the
   * style here, and the replay that follows draws what it asks for instead.
   *
   * The terrain asked for is given back too ({@link shownBaseMap}), so `MountayaMap.getTerrain`
   * names the base map the reader still sees, and the one that failed can be asked for again.
   */
  private keepStyle(): void {
    const held = this.liveBeforeSwap;
    this.liveBeforeSwap = null;
    this.awaitedBaseMap = undefined;
    this.askedBaseMap = this.shownBaseMap;
    this.unmarkSwap();
    if (held === null) {
      return;
    }

    this.host.keepLive(held);
  }

  /**
   * returnFromLostContext ends the run of switches the loss interrupted, as the style MapLibre set
   * again on the context's return has loaded, and hands the registry to the host to bring in line
   * with that style ({@link BaseMapSwitchHost.returnFromLostContext}).
   */
  private returnFromLostContext(lost: LostContext<Live>): void {
    this.liveBeforeSwap = null;
    this.host.returnFromLostContext(lost);
  }

  /**
   * bindStyleEvents attaches what the map does as a style parses and loads: it counts the style
   * as parsed, records the arrival a swap waits on, relabels the base map, places the layers of
   * the caller's own that waited, and emits `styleload`.
   *
   * Called as the map is built, so these listeners run ahead of every other listener of the
   * same events.
   */
  bindStyleEvents(): void {
    // The event engine releases the work it holds for a first style on a `styledata` that finds
    // the style loaded, and MapLibre fires that ahead of `style.load`. The style is read here on
    // the same terms, by a listener attached as the map is built, which therefore runs ahead of
    // that release: a layer added from the released work finds the style counted as parsed,
    // whatever that work added to it first. The listener goes once a style has parsed.
    let stopReadingStyle = (): void => {};
    if (!this.styleParsed) {
      stopReadingStyle = this.host.events.on("styledata", () => {
        if (!this.host.events.isStyleReloading() && this.hasStyleParsed()) {
          stopReadingStyle();
        }
      });
    }

    this.host.events.on("styledataloading", () => {
      this.styleRebuilding = true;
      // A style MapLibre builds outside a switch of this map's: the one it sets again as a lost
      // WebGL context returns. Announced as a reload, so a drawing asked for until it has loaded
      // is held for it, where written at once it would be refused in MapLibre's own words.
      if (!this.host.events.isStyleReloading()) {
        this.host.events.beginStyleReload();
      }
    });

    this.host.events.on(STYLE_LOAD, () => {
      this.firstStyleSettled = true;
      this.styleParsed = true;
      this.styleRebuilding = false;
      stopReadingStyle();
      const lost = this.lostContext;
      if (lost !== null) {
        if (!lost.restored) {
          // The empty style MapLibre stands up for a source or a layer added while the context
          // is lost. It goes as the context returns, and the reader never sees it.
          this.keepReloadOpenForSwitch();

          return;
        }

        // The style the map had, set again as the context returned. MapLibre dropped the
        // document of a switch still on its way as it set it, so this is no arrival of one.
        this.lostContext = null;
        this.lateBaseMap = undefined;
        this.refusedSwap = undefined;
        this.returnFromLostContext(lost);
        // The base-map switch asked for while the context was lost is made from here: its call
        // resumes once this load has been reported, on a style the registry answers for.
        this.keepReloadOpenForSwitch();
        const wait = this.contextWait;
        this.contextWait = null;
        wait?.resume();
      }

      if (this.refusedSwap !== undefined) {
        const stayed = this.refusedSwap === this.swapCount;
        this.refusedSwap = undefined;
        if (stayed) {
          // The style that loaded is the one the map showed, handed back to MapLibre under a
          // `transformStyle` that throws. Everything drawn on it is still drawn, so the
          // registry goes back to it ahead of the work held for this load, and no `styleload`
          // reports a style the reader already had.
          this.keepStyle();
          this.host.placePendingLayers();

          return;
        }
      }

      const late = lost === null && this.noteStyleArrival();
      this.host.applyLanguage();
      // Ahead of `styleload`, so a handler of it reads the layers that waited on the style.
      this.host.placePendingLayers();
      if (late) {
        // The swap that asked for this style resolved as it was given up on, so nobody awaits
        // the replay, and a failure of it is reported where a failure nobody awaits goes.
        this.host.replayUnawaited();
      }
      this.host.reportStyleLoad();
    });
  }

  /**
   * bindContextEvents attaches what the map does as its WebGL context is lost and as it returns:
   * it reports the loss, and keeps what the style held then until the style MapLibre sets again
   * has loaded ({@link LostContext}), or until the context returns where MapLibre sets none
   * again ({@link returnWithNoStyleKept}).
   */
  bindContextEvents(): void {
    // MapLibre reports a lost context as an event of its own and never on `error`, so a host
    // listening for failures alone would hear nothing as the canvas goes blank.
    this.host.events.on("webglcontextlost", (event: MapContextEvent) => {
      // As the context returns MapLibre sets the style it had again, over a document still on
      // its way: the `style.load` that follows is no late arrival.
      this.lateBaseMap = undefined;
      // The style the map was built with goes with the context where it had not loaded, and
      // MapLibre reports neither its load nor its failure. A swap waiting on it waits for the
      // context instead, as one asked for from here on does.
      if (!this.firstStyleSettled) {
        this.firstStyleSettled = true;
        this.endFirstStyleWait?.();
      }
      // A swap that awaits its document is made again once that style has loaded, so the base
      // map asked for last is the one the reader ends on. Its wait on the document ends here,
      // and it waits for the context from its next step on, with its reload still open.
      if (this.awaitedBaseMap !== undefined) {
        this.awaitedBaseMap = undefined;
        this.interruptedSwap = this.swapCount;
        this.endSwapWait?.();
      }
      // Kept from the first loss, should a second be reported before the style is back. A
      // base-map switch on its way has emptied the registry, and what the style holds is what
      // the switch set aside.
      this.lostContext ??= {
        coveragePaint: undefined,
        edited: new Map(),
        hidden: this.host.hiddenLayers(),
        live: this.liveBeforeSwap ?? this.host.liveState(),
        removed: new Set(),
        restored: false,
      };
      // A second loss finds the context gone again, whatever the first return had reported.
      this.lostContext.restored = false;
      // MapLibre drops the style on the map with the context, one it was building included, and
      // reports no end of that build.
      this.styleRebuilding = false;
      this.host.reportError(
        new MountayaElementsError(
          "The map lost its WebGL context, so its canvas is blank. The browser restores a lost " +
            "context on its own when it can, and the map redraws then; if it stays blank, " +
            "destroy the map and build it again.",
          { cause: event.originalEvent },
        ),
      );
    });

    this.host.events.on("webglcontextrestored", () => {
      const lost = this.lostContext;
      if (lost === null) {
        return;
      }

      lost.restored = true;
      // MapLibre sets the style it kept aside again a step ahead of this event, which the
      // `styledataloading` of that style has just said, and the lost state ends as that style
      // loads. It kept none where the style on the map had not loaded at the loss, and sets
      // none again then: no load follows, so the lost state ends here.
      if (!this.styleRebuilding) {
        this.returnWithNoStyleKept(lost);
      }
    });
  }

  /**
   * returnWithNoStyleKept ends the lost state as the WebGL context returns and MapLibre sets no
   * style again, where {@link returnFromLostContext} ends it on the load of the style set again.
   *
   * MapLibre keeps a style aside at the loss only where the style on the map has loaded. A map
   * that lost its context while the style it was built with had failed to load, while a style
   * was being built from scratch, or while the style kept aside at an earlier loss was still
   * being set again, gets none back, and no `style.load` follows the return.
   *
   * Nothing of the style that went is on the map. What it held as the context was lost is given
   * up. A Street View coverage asked for meanwhile is asked for again, as on a map that holds
   * its context.
   *
   * The base-map switch that waits for the context is made from here: its call resumes, asks
   * the renderer for its style, and its reload ends as that style loads. Where no switch waits,
   * the base map the reader saw ({@link shownBaseMap}) is asked for again, under its
   * `transformStyle`, and `MountayaMap.getTerrain` keeps naming its terrain: the work held for the
   * style that never came back runs on it, and the replay draws every slot onto it. Where the
   * map showed no base map (the style it was built with failed to load), the reload left open
   * ends here, and the work held runs on the style MapLibre stood up for a write made with no
   * context, if any.
   */
  private returnWithNoStyleKept(lost: LostContext<Live>): void {
    // The renderer holds no loaded style, and draws no frame over none: a reload from here ends
    // on its first error rather than on an idle that never comes.
    this.host.events.noteStyleDropped();
    this.lostContext = null;
    this.lateBaseMap = undefined;
    this.refusedSwap = undefined;
    this.liveBeforeSwap = null;
    const shown = this.shownBaseMap;
    this.shownBaseMap = null;

    // A swap the loss interrupted reads the return from its next step, and is made then.
    const interrupted =
      this.interruptedSwap !== undefined && this.interruptedSwap === this.swapCount;
    const wait = this.contextWait;
    this.contextWait = null;
    if (wait === null && !interrupted) {
      if (shown === null) {
        this.host.events.cancelStyleReload();
      } else {
        // The base map the reader saw went with the context, and nothing else is on its way, so
        // it is asked for again. The swap announces its reload in this step, so the work held
        // for the style that never came back runs on the base map, as the coverage below does.
        this.swap(shown.style, shown.transformStyle, shown.terrain).catch((error: unknown) => {
          this.host.reportError(errorFrom(error, BASE_MAP_ASKED_AGAIN));
        });
      }
    }

    if (lost.coveragePaint !== undefined) {
      // Behind a switch that waits, this is held for the style the switch brings in.
      this.host.showCoverage(lost.coveragePaint);
    }

    wait?.resume();
  }

  /**
   * hasStyleParsed reports whether a style has parsed on this map, reading the renderer where no
   * `style.load` has said so yet: a style that reports loaded has parsed.
   *
   * A weaker question than `isStyleLoaded()`, on purpose. That one answers false whenever a tile
   * is in flight, which says nothing of whether the style takes a layer.
   */
  hasStyleParsed(): boolean {
    this.styleParsed ||= this.host.raw.isStyleLoaded() === true;

    return this.styleParsed;
  }
}
