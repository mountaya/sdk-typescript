/**
 * Which route requests a navigation sends, and which answers it acts on.
 *
 * This is the contract's `geo.navigation.route-request`. A route request spends the traveller's
 * data and the caller's allowance, and two answers in flight can land in either order, so at most
 * one is in flight. A request made while one is in flight waits for that one's answer, and a later
 * request takes its place, so only the newest waits: dropping it instead would lose the newest
 * destination a traveller asked for. An answer is acted on only where nothing waits behind it,
 * since what waits replaced the question it answers, and the waiting request is sent in its place.
 * A cancel drops the waiting request and abandons the one in flight, so the next request is sent at
 * once and a late answer to the abandoned one is dropped.
 *
 * Stated as a pure transition over a value, so the machine that sends the requests holds one
 * field and decides nothing of this itself.
 */

/**
 * RouteRequests is what a navigation holds of its route requests: the one in flight, under the
 * ticket it was sent with, and the one waiting behind it.
 */
export interface RouteRequests<Request> {
  /** The ticket of the request in flight, or null where none is. */
  readonly inFlight: number | null;
  /** How many requests have been sent, which is the ticket the last one was sent under. */
  readonly sent: number;
  /** The request waiting for the one in flight to answer, or null where none waits. */
  readonly waiting: { readonly request: Request } | null;
}

/** routeRequestsAtRest is a navigation that has sent nothing and holds nothing waiting. */
export const routeRequestsAtRest: RouteRequests<never> = { inFlight: null, sent: 0, waiting: null };

/**
 * RouteRequestEvent is what happens to a navigation's route requests: one is made, the request
 * sent under a ticket is answered (with a route or a failure alike), or everything is cancelled.
 */
export type RouteRequestEvent<Request> =
  | { readonly kind: "answer"; readonly ticket: number }
  | { readonly kind: "cancel" }
  | { readonly kind: "request"; readonly request: Request };

/** RouteRequestOutcome is what an event leaves: the requests held, and what to do now. */
interface RouteRequestOutcome<Request> {
  /** Whether the answer the event carries is acted on. Only an answer is ever delivered. */
  readonly deliver: boolean;
  /** The request to send now, under its ticket, or null where none leaves. */
  readonly send: { readonly request: Request; readonly ticket: number } | null;
  /** The requests held after the event. */
  readonly state: RouteRequests<Request>;
}

/** sending sends `request` under the next ticket, with nothing left waiting. */
const sending = <Request>(
  state: RouteRequests<Request>,
  request: Request,
): RouteRequestOutcome<Request> => {
  const ticket = state.sent + 1;

  return {
    deliver: false,
    send: { request, ticket },
    state: { inFlight: ticket, sent: ticket, waiting: null },
  };
};

/**
 * routeRequestsAfter answers what an event leaves of a navigation's route requests: the requests
 * held, the one to send now, and whether the answer the event carries is acted on.
 *
 * A request is sent at once where none is in flight, and waits otherwise, in the place of any
 * already waiting. An answer to the request in flight is acted on where nothing waits, and where a
 * request waits it is dropped and the waiting one is sent. An answer to any other ticket, one a
 * cancel abandoned, is dropped. A cancel drops the waiting request and abandons the one in flight.
 *
 * @param state The requests held.
 * @param event What happened.
 */
export const routeRequestsAfter = <Request>(
  state: RouteRequests<Request>,
  event: RouteRequestEvent<Request>,
): RouteRequestOutcome<Request> => {
  switch (event.kind) {
    case "request":
      return state.inFlight === null
        ? sending(state, event.request)
        : { deliver: false, send: null, state: { ...state, waiting: { request: event.request } } };
    case "answer":
      if (event.ticket !== state.inFlight) {
        return { deliver: false, send: null, state };
      }

      return state.waiting === null
        ? { deliver: true, send: null, state: { ...state, inFlight: null } }
        : sending(state, state.waiting.request);
    case "cancel":
      return { deliver: false, send: null, state: { ...state, inFlight: null, waiting: null } };
  }
};
