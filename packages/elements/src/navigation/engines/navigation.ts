import type { LineString } from "geojson";

import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import { followedRouteOf } from "../rules/followedRoute.js";
import { isOffRouteAt } from "../rules/offRoute.js";
import type { NavigationProgress, NavigationRemainder } from "../rules/progress.js";
import { navigationProgressAt } from "../rules/progress.js";
import {
  type RouteRequestEvent,
  type RouteRequests,
  routeRequestsAfter,
  routeRequestsAtRest,
} from "../rules/routeRequest.js";
import { type NavigationStatus, navigationStatusAfter } from "../rules/status.js";
import type { FollowedRoute, LngLat, NavigationRoute } from "../rules/types.js";

/**
 * NavigationRouteSource is how a navigation asks for a route, and it is the seam that keeps this
 * package from calling the network.
 *
 * The engine has no default: a host hands it the call that reaches its own route source, the Data
 * API's `directions` through its client or a saved itinerary's segment, and answers the route as
 * {@link NavigationRoute} states it, its steps read by the adapter of the surface they came from.
 * The signal aborts when the navigation stops or is disposed, and the answer to an aborted request
 * is dropped whatever it is.
 *
 * @typeParam Request What the host asks a route for: a destination, a list of waypoints, a
 * segment's id.
 */
export type NavigationRouteSource<Request> = (
  request: Request,
  options: { readonly signal: AbortSignal },
) => Promise<NavigationRoute>;

/** NavigationEngineOptions is what a {@link NavigationEngine} is built with. */
export interface NavigationEngineOptions<Request> {
  /** How a route is asked for. See {@link NavigationRouteSource}. */
  readonly route: NavigationRouteSource<Request>;
}

/** NavigationSnapshot is what a navigation reports: the status it is in, and what it follows. */
export interface NavigationSnapshot {
  /**
   * Why the last route request the navigation acted on failed, or null. A first route that fails
   * leaves the navigation `failed`, and a new one leaves it `off-route` on the route it holds. It is
   * always an `Error`: a value the route source rejects with that is none arrives as a
   * `MountayaElementsRejectionError`, with that value as its `cause`.
   */
  readonly error: Error | null;
  /** Where the traveller stands on the route, from the last position read on it, or null. */
  readonly progress: NavigationProgress | null;
  /** The route followed, or null where the navigation holds none. */
  readonly route: FollowedRoute | null;
  /** The status the navigation is in. */
  readonly status: NavigationStatus;
}

/** What one request in flight holds: the ticket it was sent under, and how to abandon it. */
interface Flight {
  readonly controller: AbortController;
  readonly ticket: number;
}

/** A request's answer: the route, or what the source rejected with. */
type Answer = { readonly route: NavigationRoute } | { readonly thrown: unknown };

/** The snapshot of a navigation that holds nothing: `idle`, with no route. */
const idleSnapshot: NavigationSnapshot = {
  error: null,
  progress: null,
  route: null,
  status: "idle",
};

/** sameRemainder compares two remainders by what they state. */
const sameRemainder = (a: NavigationRemainder, b: NavigationRemainder): boolean =>
  a.distance === b.distance && a.duration === b.duration;

/** sameProgress compares two progress readings by what they state, so an unmoved one is no change. */
const sameProgress = (a: NavigationProgress | null, b: NavigationProgress | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.along === b.along &&
    a.step === b.step &&
    a.next === b.next &&
    sameRemainder(a.toArrival, b.toArrival) &&
    sameRemainder(a.toManeuver, b.toManeuver));

/**
 * The whole of following a route: the route requests, the status, the progress and the arrival,
 * and the snapshot a renderer draws.
 *
 * Every decision it makes is a rule of the contract's, read where it is stated: which request is
 * sent and which answer is acted on, the status each event moves it to, the steps a route is
 * followed by ({@link followedRouteOf}), where the traveller stands and what is left
 * ({@link navigationProgressAt}), and whether they are off the route. The engine holds the state
 * those rules are handed and nothing they do not decide, so the React binding over it, or a Vue or
 * Svelte one, is a binding and never a second implementation.
 *
 * `getSnapshot` and `subscribe` are `useSyncExternalStore`'s two arguments exactly; the commands are
 * what a surface calls. Its location source and its clock are the host's: a host hands it each
 * position as it has one, from the platform, a replay or a test.
 *
 * - **A route is asked for by {@link NavigationEngine.start}**, and at most one request is in
 *   flight: one made meanwhile waits, the newest in the place of any already waiting, and the
 *   answer to a request something waits behind is dropped.
 * - **A position moves the status.** More than 50 m from the route is `off-route`, the distance
 *   every SDK holds a traveller to, and back within it is `navigating`. A traveller on the route
 *   whose progress stands at its end has arrived.
 * - **A new route is asked for by {@link NavigationEngine.reroute}**, which the status table takes
 *   only off the route and never while a new route is awaited, so the host decides when to ask and
 *   the engine asks at most once per answer. A new route that fails leaves the traveller
 *   `off-route` on the route they hold.
 *
 * @typeParam Request What the host asks a route for, handed to its route source as it is.
 *
 * @example
 * ```ts
 * import { NavigationEngine, type NavigationRoute } from "@mountaya/elements/navigation";
 *
 * declare const directions: (
 *   to: [number, number],
 *   signal: AbortSignal,
 * ) => Promise<NavigationRoute>;
 * declare const render: (status: string) => void;
 *
 * const navigation = new NavigationEngine({
 *   route: (to: [number, number], { signal }) => directions(to, signal),
 * });
 * const release = navigation.subscribe(() => render(navigation.getSnapshot().status));
 *
 * navigation.start([6.8652, 45.9237]);
 * navigation.setPosition([6.8601, 45.9212]);
 * release();
 * ```
 */
export class NavigationEngine<Request> {
  private readonly source: NavigationRouteSource<Request>;
  private readonly listeners = new Set<() => void>();
  private snapshot: NavigationSnapshot = idleSnapshot;

  /** The route requests, as `routeRequestsAfter` leaves them. */
  private requests: RouteRequests<Request> = routeRequestsAtRest;
  /** The request in flight, or null where none is. */
  private flight: Flight | null = null;

  /** The route followed, as the line a corridor is measured to. Empty where none is held. */
  private lines: LineString[] = [];
  /** The last position the host stated, read again against a route that lands after it. */
  private position: LngLat | null = null;

  private disposed = false;

  /**
   * Constructing one has no effect beyond holding the route source: no request and no
   * subscription. A React binding constructs during a render that React is free to throw away,
   * and a constructor with a side effect would leave the discarded copy running.
   */
  constructor(options: NavigationEngineOptions<Request>) {
    this.source = options.route;
  }

  // -----------------------------------------------------------------------------------------
  // State
  // -----------------------------------------------------------------------------------------

  /** getSnapshot returns the current snapshot, by reference and stable between changes. */
  getSnapshot(): NavigationSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change, and returns its own unsubscribe.
   *
   * A listener that throws stops nothing: every listener is told of every change, and no command
   * throws what a listener threw. The first fault of a notification reaches the runtime as an
   * uncaught error, on a microtask.
   */
  subscribe(listener: () => void): () => void {
    // A disposed engine publishes nothing, so it keeps no listener to hold a surface alive by.
    if (this.disposed) {
      return () => {};
    }

    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  // -----------------------------------------------------------------------------------------
  // Commands
  // -----------------------------------------------------------------------------------------

  /**
   * start asks for a route and follows it once it lands. The navigation is `routing` until the
   * answer, and drops the route it held: a new start is a new destination.
   *
   * Where a request is in flight, this one waits for its answer and is sent in its place, and a
   * later start takes its place again, so only the newest is ever followed.
   *
   * @param request What to ask the route source for, handed to it as it is.
   */
  start(request: Request): void {
    if (this.disposed) {
      return;
    }

    this.lines = [];
    this.commit({
      error: null,
      progress: null,
      route: null,
      status: navigationStatusAfter(this.snapshot.status, "start"),
    });
    this.ask({ kind: "request", request });
  }

  /**
   * reroute asks for a new route from where the traveller is, where the navigation is `off-route`,
   * and does nothing in every other status: on the route there is nothing to replace, and while a
   * new route is awaited the answer decides. The route held stays followed until the new one
   * lands, and stays where the new one fails.
   *
   * @param request What to ask the route source for, handed to it as it is.
   */
  reroute(request: Request): void {
    if (this.disposed) {
      return;
    }

    const { status } = this.snapshot;
    const rerouting = navigationStatusAfter(status, "reroute");

    // The table moves the status only off the route, which is the one place a request is owed.
    if (rerouting === status) {
      return;
    }

    this.commit({ ...this.snapshot, status: rerouting });
    this.ask({ kind: "request", request });
  }

  /**
   * setPosition states where the traveller is, and reads it against the route followed: the
   * progress, whether they are off the route, and whether they have arrived. With no route held it
   * is kept, and read against the route that lands next.
   *
   * @param position The traveller's `[longitude, latitude]`, in degrees.
   * @throws {MountayaElementsError} When either coordinate is not a finite number. No distance is
   * measured from a position that names no place.
   */
  setPosition(position: LngLat): void {
    if (this.disposed) {
      return;
    }

    const [longitude, latitude] = position;

    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      throw new MountayaElementsError(
        `NavigationEngine.setPosition: position is ${printValue(position)}; pass a ` +
          "[longitude, latitude] of two finite numbers, in degrees.",
      );
    }

    // A copy, so a host that reuses one array for every fix moves nothing held here.
    this.position = [longitude, latitude];
    this.read(this.position);
  }

  /**
   * stop ends the navigation: it is `idle` again, holds no route, and abandons the route request
   * in flight and the one waiting, so the next start is sent at once and a late answer is dropped.
   */
  stop(): void {
    if (this.disposed) {
      return;
    }

    this.cancel();
    this.lines = [];
    this.commit({ ...idleSnapshot, status: navigationStatusAfter(this.snapshot.status, "stop") });
  }

  /**
   * dispose abandons the route requests and drops every listener.
   *
   * Idempotent. After it, a command is a no-op rather than an error, and {@link subscribe} keeps no
   * listener and answers an unsubscribe that does nothing.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.cancel();
    this.listeners.clear();
  }

  // -----------------------------------------------------------------------------------------
  // Internals
  // -----------------------------------------------------------------------------------------

  /** cancel drops the waiting request and abandons the one in flight. */
  private cancel(): void {
    this.requests = routeRequestsAfter(this.requests, { kind: "cancel" }).state;
    this.flight?.controller.abort();
    this.flight = null;
  }

  /** ask tells the route requests a request was made, and sends what they say to send. */
  private ask(event: RouteRequestEvent<Request>): void {
    const { send, state } = routeRequestsAfter(this.requests, event);

    this.requests = state;

    if (send !== null) {
      this.send(send.request, send.ticket);
    }
  }

  /**
   * send asks the route source, under the ticket the route requests gave. A source that throws
   * rather than rejecting is read as one that rejected, so a failure has one path.
   */
  private send(request: Request, ticket: number): void {
    const controller = new AbortController();
    let answer: Promise<NavigationRoute>;

    this.flight = { controller, ticket };

    try {
      answer = Promise.resolve(this.source(request, { signal: controller.signal }));
    } catch (thrown) {
      answer = Promise.reject(thrown);
    }

    // Both outcomes are handled, so a source that rejects leaves nothing unhandled, and a fault
    // of the engine's own reaches the runtime as one rather than as a rejection nobody holds.
    void answer
      .then(
        (route) => {
          this.answered(ticket, { route });
        },
        (thrown: unknown) => {
          this.answered(ticket, { thrown });
        },
      )
      .catch(surfaceFault);
  }

  /** answered acts on an answer the route requests deliver, and sends what they say to send. */
  private answered(ticket: number, answer: Answer): void {
    if (this.disposed) {
      return;
    }

    const { deliver, send, state } = routeRequestsAfter(this.requests, { kind: "answer", ticket });

    this.requests = state;

    if (this.flight?.ticket === ticket) {
      this.flight = null;
    }

    if (send !== null) {
      this.send(send.request, send.ticket);

      return;
    }

    if (!deliver) {
      return;
    }

    if ("route" in answer) {
      this.receive(answer.route);
    } else {
      this.fail(
        errorFrom(
          answer.thrown,
          "NavigationEngine: the route source rejected with a value that is no Error. Reject " +
            "with an Error that says why no route was found.",
        ),
      );
    }
  }

  /**
   * receive follows a route that landed, where the status table says it was awaited, and reads
   * the last position against it at once.
   */
  private receive(answer: NavigationRoute): void {
    const { status } = this.snapshot;
    const navigating = navigationStatusAfter(status, "route-received");

    // An answer the navigation is not awaiting moves nothing.
    if (navigating === status) {
      return;
    }

    let route: FollowedRoute | null;

    try {
      route = followedRouteOf(answer);
    } catch (thrown) {
      // An answer of no route's shape, from a source no type checked, is a route that failed.
      this.fail(
        errorFrom(
          thrown,
          "NavigationEngine: the route source answered something that is no route. Answer a " +
            "duration, a line and its steps.",
        ),
      );

      return;
    }

    if (route === null) {
      this.fail(
        new MountayaElementsError(
          "NavigationEngine: the route source answered a route whose line holds no vertex, which " +
            "is no route to follow. Answer a line of one vertex or more, or reject.",
        ),
      );

      return;
    }

    this.lines = [{ coordinates: [...route.line], type: "LineString" }];
    this.commit({ error: null, progress: null, route, status: navigating });

    if (this.position !== null) {
      this.read(this.position);
    }
  }

  /** fail records a route request that failed, where the status table says it was awaited. */
  private fail(error: Error): void {
    const { status } = this.snapshot;
    const failed = navigationStatusAfter(status, "route-failed");

    // An answer the navigation is not awaiting moves nothing.
    if (failed === status) {
      return;
    }

    this.commit({ ...this.snapshot, error, status: failed });
  }

  /**
   * read reads a position against the route followed: the progress from the last one, whether
   * the traveller is off the route, and, on it, whether their progress stands at its end.
   */
  private read(position: LngLat): void {
    const { progress, route, status } = this.snapshot;

    if (route === null) {
      return;
    }

    const reading = navigationProgressAt(route, position, progress?.along ?? 0);
    const off = isOffRouteAt(position, this.lines);
    const placed = navigationStatusAfter(status, off ? "off-route" : "on-route");
    const next =
      !off && reading.toArrival.distance === 0 ? navigationStatusAfter(placed, "arrived") : placed;

    this.commit({ ...this.snapshot, progress: reading, status: next });
  }

  /** commit publishes a snapshot that differs from the one held, and tells every listener. */
  private commit(next: NavigationSnapshot): void {
    const held = this.snapshot;

    if (
      held.status === next.status &&
      held.route === next.route &&
      held.error === next.error &&
      sameProgress(held.progress, next.progress)
    ) {
      return;
    }

    this.snapshot = next;
    notifyListeners(this.listeners);
  }
}
