import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import type { GeolocationPermission, GeolocationSeam } from "../rules/geolocation.js";

/**
 * GeolocateControlTarget is the map a {@link GeolocateControlEngine} stands over: the seam it reads
 * the standing permission through, and the fix a press asks for.
 *
 * Structural, so `MountayaMap` satisfies it without being named and a double satisfies it with no
 * renderer behind it. That is also what keeps `@mountaya/elements/seams` free of `maplibre-gl`.
 */
export interface GeolocateControlTarget {
  /** The seam the standing permission is read through. Reading it prompts nobody. */
  readonly geolocation: GeolocationSeam;
  /** Asks for one fix and frames it, and rejects where no fix is framed. */
  readonly locate: () => Promise<unknown>;
}

/** GeolocateControlEngineOptions names the map a {@link GeolocateControlEngine} stands over. */
export interface GeolocateControlEngineOptions {
  /** The map, or null while there is none: a control with no map has nothing to locate. */
  readonly map: GeolocateControlTarget | null;
}

/** GeolocateControlSnapshot is what a locate control shows. */
export interface GeolocateControlSnapshot {
  /** Whether a fix the control asked for is still out: from a press until its fix settles. */
  readonly busy: boolean;
  /**
   * Whether the control says location is blocked: while the latest read of the standing
   * permission, through the map the control stands over, answers refused.
   */
  readonly blocked: boolean;
  /** Whether a press has a map to ask, which no refusal changes. */
  readonly live: boolean;
}

/**
 * standingPermission reads what asking for the location would do, without asking.
 *
 * A seam is the host's to write, and only its `locate` promises never to reject. A read that
 * throws or rejects says nothing about the permission, so it answers `"unknown"`, as a browser
 * with no way to say does.
 */
const standingPermission = async (seam: GeolocationSeam): Promise<GeolocationPermission> => {
  try {
    return await seam.permission();
  } catch {
    return "unknown";
  }
};

/**
 * GeolocateControlEngine is the state of a control that centres the map on the device: whether a
 * fix is out, whether location stands refused, and whether a press has a map to ask.
 *
 * - **Busy from a press until its fix settles.** Each press asks the map for one fix, and the
 *   control is busy while any fix it asked for is out, a map replaced meanwhile included.
 * - **Live after a refusal.** A refusal changes nothing a press needs, so the control stays
 *   pressable: a disabled control offers no way back, where a live one can say where the setting
 *   is and be pressed again once it changed.
 * - **Blocked only on the permission's word.** The standing permission is read through the
 *   seam, which prompts nobody, when the control comes to stand over a map and again once each fix
 *   asked of that map has settled, and the control says location is blocked while the latest read
 *   answers refused. A fix that timed out or found no signal fails with location still allowed and
 *   is no refusal of the permission. A read that throws or rejects answers that it cannot say, and
 *   one that never settles leaves what was said as it stood. An answer that lands after a later
 *   read was made, or from a map the control no longer stands over, lands nowhere, and a control
 *   whose map is replaced says nothing is blocked until its new map's permission is read.
 *
 * The lifecycle is the listeners, as for every engine here. Constructing one reads nothing; the
 * first subscriber reads the permission of the map it stands over; the last unsubscribe parks, and
 * an answer that lands while parked, or a failure of a fix that settles then, reaches nobody.
 * {@link GeolocateControlEngine.dispose} is the latch, for an owner that is not a component.
 *
 * Nothing here keeps time, so the engine takes no clock.
 *
 * @example
 * ```ts
 * import { GeolocateControlEngine, type GeolocateControlTarget } from "@mountaya/elements/seams";
 *
 * declare const map: GeolocateControlTarget;
 * declare const render: (busy: boolean, blocked: boolean) => void;
 * declare const report: (cause: unknown) => void;
 *
 * const control = new GeolocateControlEngine({ map });
 * const release = control.subscribe(() => {
 *   const { blocked, busy } = control.getSnapshot();
 *   render(busy, blocked);
 * });
 *
 * control.locate(report);
 * release();
 * ```
 */
export class GeolocateControlEngine {
  private map: GeolocateControlTarget | null;

  private snapshot: GeolocateControlSnapshot;
  private readonly listeners = new Set<() => void>();

  /** How many fixes the control asked for are still out. */
  private fixesOut = 0;
  /**
   * The number of the latest permission read. A read writes its answer only while it is still the
   * latest, and a replaced map or a park moves it on, so an answer nobody is waiting for lands
   * nowhere.
   */
  private latestRead = 0;

  /** Whether nobody is watching. A parked engine reads nothing and reports nothing. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the map and does nothing else. A binding constructs during a render
   * its framework is free to throw away, and a constructor that read the permission would leave
   * the discarded copy reading.
   */
  constructor(options: GeolocateControlEngineOptions) {
    this.map = options.map;
    this.snapshot = { blocked: false, busy: false, live: options.map !== null };
  }

  /** getSnapshot returns what the control shows, by reference and stable between changes. */
  getSnapshot(): GeolocateControlSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe.
   *
   * The first listener resumes the engine, which reads the permission of the map it stands over,
   * and the last one leaving parks it. A binding hands its framework a STABLE `subscribe`; a fresh
   * closure per render parks and resumes on every render.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    if (this.parked && !this.disposed) {
      this.parked = false;
      this.readPermission();
    }

    return () => {
      this.listeners.delete(listener);

      if (this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
      this.latestRead += 1;
    };
  }

  /**
   * configure replaces the map the control stands over.
   *
   * A binding calls it on every render, so the same map is no change at all. Another one, null
   * included, drops every read still out, says nothing is blocked, and, while anything
   * subscribes, reads the new map's permission. A fix still out stays the control's own.
   */
  configure(options: GeolocateControlEngineOptions): void {
    if (this.disposed || options.map === this.map) {
      return;
    }

    this.map = options.map;
    this.latestRead += 1;
    this.commit({ ...this.snapshot, blocked: false, live: options.map !== null });

    if (!this.parked) {
      this.readPermission();
    }
  }

  /**
   * locate asks the map the control stands over for one fix, and does nothing with no map.
   *
   * Once the fix settles the permission is read again through that map, while the control still
   * stands over it, and a fix that failed is handed to `onFailure` with what the map rejected
   * with, while anything subscribes.
   *
   * @param onFailure Told what a fix that failed rejected with. A failure it throws reaches the
   *   program as its own uncaught error and never the engine.
   */
  locate(onFailure?: (cause: unknown) => void): void {
    const map = this.map;

    if (this.disposed || map === null) {
      return;
    }

    this.fixesOut += 1;
    this.commit({ ...this.snapshot, busy: true });

    // A map that throws rather than rejects fails the same way, through the promise.
    new Promise((resolve) => {
      resolve(map.locate());
    })
      .then(
        () => null,
        (cause: unknown) => ({ cause }),
      )
      .then((failure) => {
        this.fixesOut -= 1;
        this.commit({ ...this.snapshot, busy: this.fixesOut > 0 });

        // A fix that settled may have changed the standing answer: a prompt the reader refused now
        // stands refused, and a setting they changed back stands allowed. Read through the map the
        // fix was asked of, and only while the control still stands over it.
        if (this.map === map && !this.parked) {
          this.readPermission();
        }

        if (failure === null || this.parked || this.disposed || onFailure === undefined) {
          return;
        }

        try {
          onFailure(failure.cause);
        } catch (fault) {
          surfaceFault(fault);
        }
      });
  }

  /**
   * dispose drops every listener and every answer still to land, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.latestRead += 1;
    this.listeners.clear();
  }

  /**
   * readPermission reads the standing permission of the map the control stands over, and writes
   * its answer while the read is still the latest.
   */
  private readPermission(): void {
    const map = this.map;

    if (map === null) {
      return;
    }

    this.latestRead += 1;
    const read = this.latestRead;

    void standingPermission(map.geolocation).then((permission) => {
      if (this.latestRead === read) {
        this.commit({ ...this.snapshot, blocked: permission === "denied" });
      }
    });
  }

  /**
   * commit publishes a snapshot and tells every listener, and does nothing for one that shows
   * what the current one does.
   */
  private commit(snapshot: GeolocateControlSnapshot): void {
    const current = this.snapshot;

    if (
      this.disposed ||
      (snapshot.blocked === current.blocked &&
        snapshot.busy === current.busy &&
        snapshot.live === current.live)
    ) {
      return;
    }

    this.snapshot = snapshot;

    notifyListeners(this.listeners);
  }
}
