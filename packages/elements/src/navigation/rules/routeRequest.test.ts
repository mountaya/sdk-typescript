import { describe, expect, it } from "vite-plus/test";

import {
  type RouteRequestEvent,
  type RouteRequests,
  routeRequestsAfter,
  routeRequestsAtRest,
} from "./routeRequest.js";

/** What a run of events sends and delivers, with each answer naming the ticket it answers. */
const run = (events: readonly RouteRequestEvent<string>[]) => {
  let state: RouteRequests<string> = routeRequestsAtRest;
  const sent: { request: string; ticket: number }[] = [];
  const delivered: number[] = [];

  for (const event of events) {
    const outcome = routeRequestsAfter(state, event);

    state = outcome.state;
    if (outcome.send !== null) {
      sent.push(outcome.send);
    }
    if (outcome.deliver && event.kind === "answer") {
      delivered.push(event.ticket);
    }
  }

  return { delivered, sent, state };
};

describe("routeRequestsAfter", () => {
  it("sends a request at once where none is in flight, and delivers its answer", () => {
    expect(
      run([
        { kind: "request", request: "a" },
        { kind: "answer", ticket: 1 },
      ]),
    ).toEqual({
      delivered: [1],
      sent: [{ request: "a", ticket: 1 }],
      state: { inFlight: null, sent: 1, waiting: null },
    });
  });

  it("holds the newest request made in flight, and sends it in place of the answer it replaced", () => {
    const { delivered, sent, state } = run([
      { kind: "request", request: "a" },
      { kind: "request", request: "b" },
      { kind: "request", request: "c" },
      { kind: "answer", ticket: 1 },
      { kind: "answer", ticket: 2 },
    ]);

    expect(sent).toEqual([
      { request: "a", ticket: 1 },
      { request: "c", ticket: 2 },
    ]);
    expect(delivered).toEqual([2]);
    expect(state.inFlight).toBeNull();
  });

  it("drops the waiting request on a cancel and abandons the one in flight", () => {
    const { delivered, sent } = run([
      { kind: "request", request: "a" },
      { kind: "request", request: "b" },
      { kind: "cancel" },
      { kind: "answer", ticket: 1 },
      { kind: "request", request: "c" },
      { kind: "answer", ticket: 2 },
    ]);

    expect(sent).toEqual([
      { request: "a", ticket: 1 },
      { request: "c", ticket: 2 },
    ]);
    expect(delivered).toEqual([2]);
  });

  it("drops an answer to a ticket nothing sent, and changes nothing", () => {
    const state: RouteRequests<string> = { inFlight: 3, sent: 3, waiting: null };

    expect(routeRequestsAfter(state, { kind: "answer", ticket: 2 })).toEqual({
      deliver: false,
      send: null,
      state,
    });
  });
});
