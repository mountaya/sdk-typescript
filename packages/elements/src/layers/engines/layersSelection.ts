import type { RestSchema } from "@mountaya/client";

import { errorFrom } from "../../errors/rules/errors.js";
import { notifyListeners } from "../../rules/listeners.js";
import { isEnrichmentCategory } from "../rules/enrichment.js";

/**
 * LayersSelectionTarget is the map a {@link LayersSelectionEngine} drives: the layers manifest,
 * the terrain, overlay and enrichment slots a selection draws into, and the instant it draws the
 * time-aware overlays for.
 *
 * Structural, so `MountayaMap` satisfies it without being named and a double satisfies it with no
 * renderer behind it. That is also what keeps `@mountaya/elements/layers` free of `maplibre-gl`:
 * the entry names the members a selection calls, never the map class. The test beside this
 * module asserts that the map satisfies it, so a slot signature that drifts fails there.
 */
export interface LayersSelectionTarget {
  /** Reads the layers manifest: every terrain and overlay the credential may draw. */
  readonly loadLayers: () => Promise<RestSchema.Layers>;
  /** Switches the base map to the terrain with this slug. */
  readonly setTerrain: (slug: string) => Promise<void>;
  /** Draws the classic overlay with this slug in place of the one drawn before; null clears it. */
  readonly setOverlay: (slug: string | null) => Promise<void>;
  /** Draws the enrichment overlay with this slug on top of whatever is drawn. */
  readonly addEnrichment: (slug: string) => Promise<void>;
  /** Removes the enrichment overlay with this slug. */
  readonly removeEnrichment: (slug: string) => void;
  /**
   * Pins the instant the map draws the classic overlay the server stamps for, or none with null,
   * which draws the catalogue's own addresses, the server's present.
   */
  readonly setInstant: (instant: Date | null) => Promise<void>;
  /**
   * Reports the slug of the catalogue terrain the map shows, or null when it shows none: before
   * one is up, or under a style of the host's own. Read once per manifest, as it lands, and
   * never to drive the map.
   *
   * Optional, because a target with no way to report a terrain is a target that reports none:
   * the selection then states no terrain until one is selected.
   */
  readonly getTerrain?: (() => string | null) | undefined;
}

/** LayersSelectionEngineOptions names the map a {@link LayersSelectionEngine} drives. */
export interface LayersSelectionEngineOptions {
  /**
   * The map the selection draws into, or null while there is none. Without a map the commands
   * still record what was asked for and drive nothing, and no manifest is read.
   */
  readonly map: LayersSelectionTarget | null;
}

/**
 * LayersSelectionSnapshot is what a {@link LayersSelectionEngine} holds: the manifest, the
 * catalogue split into the categories that replace and the ones that stack, the current
 * selection, and the instant pinned.
 */
export interface LayersSelectionSnapshot {
  /** The manifest, or null until it has been read from the current map. */
  readonly manifest: RestSchema.Layers | null;
  /** The manifest's terrains, in its order; empty until it has been read. */
  readonly terrains: readonly RestSchema.Terrain[];
  /** The categories whose overlays replace one another, in the manifest's order. */
  readonly classicCategories: readonly RestSchema.CategoryOverlays[];
  /** The categories whose overlays stack, in the manifest's order. */
  readonly enrichmentCategories: readonly RestSchema.CategoryOverlays[];
  /**
   * The selected terrain's slug, or null while none is selected. When the manifest is read and
   * nothing is selected yet, it states the terrain the map reports it shows
   * ({@link LayersSelectionTarget.getTerrain}), and stays null for a map that reports none, so a
   * picker marks what the map draws and never a guess; a terrain selected earlier is kept.
   */
  readonly terrain: string | null;
  /** The selected classic overlay's slug, or null while none is selected. */
  readonly overlay: string | null;
  /** The selected enrichments' slugs, in the order they were turned on. */
  readonly enrichments: readonly string[];
  /**
   * The instant pinned for the time-aware overlays, or null with none pinned, which is the clock's
   * reading. A replaced map starts with none.
   */
  readonly instant: Date | null;
  /**
   * The outcome of the latest manifest read or command to settle: the failure it met, or null
   * once one succeeds, and null while none has settled since the current map was configured. A
   * failure is the `Error` the map rejected or threw with, or, for a failure that is no `Error`,
   * a `MountayaElementsRejectionError` that names what failed and holds the value as its `cause`.
   */
  readonly error: Error | null;
}

/** The selection a map starts with: nothing read, nothing selected, nothing failed. */
const emptySelection: LayersSelectionSnapshot = {
  classicCategories: [],
  enrichmentCategories: [],
  enrichments: [],
  error: null,
  instant: null,
  manifest: null,
  overlay: null,
  terrain: null,
  terrains: [],
};

/**
 * readManifest asks a map for its manifest, turning a read that throws before it returns a promise
 * into a rejection, so a failure reaches the snapshot's `error` by one path however the map reports
 * it.
 */
const readManifest = (map: LayersSelectionTarget): Promise<RestSchema.Layers> =>
  new Promise((resolve) => {
    resolve(map.loadLayers());
  });

/**
 * withManifest folds a manifest into a selection: the terrains, the catalogue split once rather
 * than on every read, and `shown`, the terrain the map reports it shows, unless a terrain is
 * already selected.
 */
const withManifest = (
  selection: LayersSelectionSnapshot,
  layers: RestSchema.Layers,
  shown: string | null,
): LayersSelectionSnapshot => ({
  ...selection,
  classicCategories: layers.overlays.filter((category) => !isEnrichmentCategory(category)),
  enrichmentCategories: layers.overlays.filter(isEnrichmentCategory),
  manifest: layers,
  terrain: selection.terrain ?? shown,
  terrains: layers.terrains,
});

/**
 * LayersSelectionEngine is the terrain, overlay and enrichment selection behind a layers picker:
 * it reads the manifest, holds what the user asked for, and drives the map's slots by the
 * catalogue's composition rules.
 *
 *  - **Classic overlays are exclusive.** Slope, snow depth and avalanche risk each repaint the same
 *    ground, so selecting one replaces the last, and a second press on the selected one clears it.
 *  - **Enrichment overlays stack.** Hillshade under a slope overlay under an itinerary is a
 *    legitimate composition, so each toggles on its own.
 *  - **One instant is pinned, or none.** The map draws the classic overlay the server stamps for
 *    the instant pinned last, and the pin stands through every other command.
 *
 * Which category is which is {@link isEnrichmentCategory}'s answer, read once per manifest.
 *
 * The selection is never mirrored into the map or back. The map is the source of truth for what
 * is drawn and this engine for what was asked for, so a command the map refuses keeps its
 * selection and reports the refusal as the snapshot's `error`: the two disagree honestly rather
 * than a picker snapping back with no explanation. A command drives the map at once whether or
 * not anything subscribes. Nothing here throws: a map that throws rather than rejects, on a
 * command or on the manifest read, is reported through `error` the same way.
 *
 * Every listener is told of every change. One that throws stops neither the engine nor the
 * listeners after it, and its error is no outcome of a command: it is thrown again on a
 * microtask, as the program's own uncaught error, and never reaches `error`.
 *
 * The lifecycle is the listeners, as for every engine here. Constructing one reads nothing; the
 * first subscriber reads the manifest and states the terrain the map reports it shows, without
 * asking the map to switch to it; the last unsubscribe parks, and an answer landing while parked
 * reaches no snapshot. A resume joins the read already made, so React's StrictMode, which
 * subscribes, unsubscribes and subscribes again, costs one read. A failed read is not kept: the
 * next resume asks again, and so does the same map handed to
 * {@link LayersSelectionEngine.configure} again.
 * {@link LayersSelectionEngine.dispose} is the latch, for an owner that is not a component.
 *
 * A replaced map starts a fresh selection: it draws nothing the previous one did, so an overlay
 * still marked selected would read as drawn, and the next press on it would clear rather than
 * draw. A manifest or a refusal owed to an earlier selection never lands, even when a later
 * replacement brings the same map back.
 *
 * Nothing here keeps time, so the engine takes no clock and no debounce.
 *
 * @example
 * ```ts
 * import {
 *   LayersSelectionEngine,
 *   type LayersSelectionSnapshot,
 *   type LayersSelectionTarget,
 * } from "@mountaya/elements/layers";
 *
 * declare const map: LayersSelectionTarget;
 * declare const render: (snapshot: LayersSelectionSnapshot) => void;
 *
 * const layers = new LayersSelectionEngine({ map });
 * const release = layers.subscribe(() => render(layers.getSnapshot()));
 *
 * layers.setOverlay("slopes");
 * layers.toggleEnrichment("hillshade");
 * release();
 * ```
 */
export class LayersSelectionEngine {
  private map: LayersSelectionTarget | null;

  private snapshot: LayersSelectionSnapshot = emptySelection;
  private readonly listeners = new Set<() => void>();

  /**
   * The manifest read made for the current map, kept so a resume joins it rather than reading
   * twice. Cleared when it fails and when the map is replaced.
   */
  private manifestRead: Promise<RestSchema.Layers> | null = null;
  /**
   * The token of the resume whose read may still land. A park or a replaced map clears it, which
   * is what keeps an answer nobody is waiting for out of the snapshot.
   */
  private watching: object | null = null;
  /**
   * The token of the selection a command is issued under. Every fresh selection replaces it, so a
   * refusal owed to an earlier one is told apart even when the same map comes back.
   */
  private selection: object = {};

  /** Whether nobody is watching. A parked engine reads nothing. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the map and does nothing else. A binding constructs during a render
   * its framework is free to throw away, and a constructor that read the manifest would leave the
   * discarded copy reading. Omitted options mean no map.
   */
  constructor(options: LayersSelectionEngineOptions = { map: null }) {
    this.map = options.map;
  }

  /** getSnapshot returns the current selection, by reference and stable between changes. */
  getSnapshot(): LayersSelectionSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe.
   *
   * The first listener resumes the engine and the last one leaving parks it, the one lifecycle a
   * component can express correctly: React tears an effect down and sets it up again with the same
   * object under StrictMode, so a latch here would leave a live picker bound to a dead engine. A
   * binding hands its framework a STABLE `subscribe`; a fresh closure per render parks and resumes
   * on every render.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    if (this.parked && !this.disposed) {
      this.parked = false;
      this.resume();
    }

    return () => {
      this.listeners.delete(listener);

      if (this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
      this.watching = null;
    };
  }

  /**
   * configure replaces the map the selection drives.
   *
   * The map it drives already changes nothing, except that, while anything subscribes, it is asked
   * for its manifest again where its read failed: handing the map again is how a failed read is
   * retried, and the failure stays the snapshot's `error` until the new read settles. A binding
   * that hands the map on every render retries a failed read on each one. A different map, null
   * included, starts a fresh selection and, while anything subscribes, reads its manifest.
   */
  configure(options: LayersSelectionEngineOptions): void {
    if (this.disposed) {
      return;
    }

    if (options.map === this.map) {
      // A failed read is dropped as it fails (see `resume`), so while anything subscribes, no
      // manifest held and no read in flight means this map's read failed.
      if (!this.parked && this.manifestRead === null && this.snapshot.manifest === null) {
        this.resume();
      }

      return;
    }

    this.map = options.map;
    this.manifestRead = null;
    this.watching = null;
    this.selection = {};
    this.commit(emptySelection);

    if (!this.parked) {
      this.resume();
    }
  }

  /**
   * setTerrain selects the terrain with this slug and switches the map's base to it. The map is
   * asked even for the terrain already selected, which is how a switch it refused is retried.
   */
  setTerrain(slug: string): void {
    if (this.disposed) {
      return;
    }

    if (this.snapshot.terrain !== slug) {
      this.commit({ ...this.snapshot, terrain: slug });
    }

    this.drive((map) => map.setTerrain(slug));
  }

  /**
   * setOverlay selects the classic overlay with this slug, replacing the one selected before, and
   * draws it. Passing the slug already selected clears it, which is what a second press means;
   * null clears whatever is selected.
   */
  setOverlay(slug: string | null): void {
    if (this.disposed) {
      return;
    }

    const next = this.snapshot.overlay === slug ? null : slug;

    if (this.snapshot.overlay !== next) {
      this.commit({ ...this.snapshot, overlay: next });
    }

    this.drive((map) => map.setOverlay(next));
  }

  /**
   * toggleEnrichment turns the enrichment overlay with this slug on when it is off and off when it
   * is on, leaving every other overlay as it is.
   */
  toggleEnrichment(slug: string): void {
    if (this.disposed) {
      return;
    }

    const current = this.snapshot.enrichments;
    const active = current.includes(slug);

    this.commit({
      ...this.snapshot,
      enrichments: active ? current.filter((entry) => entry !== slug) : [...current, slug],
    });
    this.drive((map) => (active ? map.removeEnrichment(slug) : map.addEnrichment(slug)));
  }

  /**
   * setInstant pins the instant the map draws the time-aware overlays for, and asks the map for it
   * at once; null pins none, which is the clock's reading. An Invalid Date names no instant and
   * pins none.
   *
   * The map is asked even for the instant already pinned, which is how a pin it refused is
   * retried, and the pin stands through every other command until the map is replaced. Without a
   * map the pin is held and drives nothing, so a selection with no map is a store of the time a
   * host drives its own map from.
   */
  setInstant(instant: Date | null): void {
    if (this.disposed) {
      return;
    }

    const pinnedMs = instant === null ? Number.NaN : instant.getTime();
    const pinned = Number.isNaN(pinnedMs) ? null : new Date(pinnedMs);

    if ((this.snapshot.instant?.getTime() ?? null) !== (pinned?.getTime() ?? null)) {
      this.commit({ ...this.snapshot, instant: pinned });
    }

    // A date of the map's own, so the snapshot's stays the selection's.
    this.drive((map) => map.setInstant(pinned === null ? null : new Date(pinnedMs)));
  }

  /**
   * dispose drops every listener and every answer still to land, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down
   * mid-press should not have to guard the calls it already queued.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.watching = null;
    this.manifestRead = null;
    this.listeners.clear();
  }

  /**
   * resume reads the current map's manifest when the snapshot does not hold it yet, joining the
   * read already made for this map when there is one.
   */
  private resume(): void {
    const map = this.map;

    if (map === null || this.snapshot.manifest !== null) {
      return;
    }

    const read = this.manifestRead ?? readManifest(map);
    const token = {};
    this.manifestRead = read;
    this.watching = token;

    read.then(
      (layers) => {
        if (this.watching !== token) {
          return;
        }

        this.watching = null;

        // The map is asked what it shows only while nothing is selected, and as the manifest
        // lands, so the answer is the map's own at the moment a picker first draws. A map that
        // throws on the question reports through `error`, as on any command.
        let shown: string | null = null;
        let error: Error | null = null;

        if (this.snapshot.terrain === null) {
          try {
            shown = map.getTerrain?.() ?? null;
          } catch (cause) {
            error = errorFrom(
              cause,
              "The terrain the map shows could not be read. Check what the map's getTerrain throws.",
            );
          }
        }

        this.commit({ ...withManifest(this.snapshot, layers, shown), error });
      },
      (cause: unknown) => {
        // A failed read is dropped whoever is watching, so the next resume asks again rather than
        // joining a failure.
        if (this.manifestRead === read) {
          this.manifestRead = null;
        }

        if (this.watching !== token) {
          return;
        }

        this.watching = null;
        this.commit({
          ...this.snapshot,
          error: errorFrom(
            cause,
            "The layers manifest read failed. Check what the map's transport rejects with.",
          ),
        });
      },
    );
  }

  /**
   * drive runs one command against the current map and reports its outcome: its failure, whether
   * the map rejects or throws, and its success by clearing the failure an earlier command
   * reported. An outcome owed to an earlier selection describes a drawing the current one never
   * asked for, so it is dropped, the same map brought back included.
   */
  private drive(command: (map: LayersSelectionTarget) => Promise<void> | void): void {
    const map = this.map;

    if (map === null) {
      return;
    }

    const selection = this.selection;
    const refused = (cause: unknown): void => {
      if (this.selection === selection) {
        this.commit({
          ...this.snapshot,
          error: errorFrom(
            cause,
            "A layers command failed on the map. Check what the map rejects or throws with.",
          ),
        });
      }
    };

    const settled = (): void => {
      if (this.selection === selection && this.snapshot.error !== null) {
        this.commit({ ...this.snapshot, error: null });
      }
    };

    try {
      Promise.resolve(command(map)).then(settled, refused);
    } catch (cause) {
      refused(cause);
    }
  }

  /**
   * commit publishes a snapshot and tells every listener, whatever one of them does: the first
   * fault a listener throws is surfaced once they have all been told ({@link notifyListeners}),
   * so no caller here has to decide what a listener's exception does to a command or to a read.
   */
  private commit(snapshot: LayersSelectionSnapshot): void {
    if (this.disposed || snapshot === this.snapshot) {
      return;
    }

    this.snapshot = snapshot;

    notifyListeners(this.listeners);
  }
}
