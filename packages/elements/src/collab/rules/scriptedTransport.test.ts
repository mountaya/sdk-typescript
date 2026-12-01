import { getEventListeners } from "node:events";

import { describe, expect, test } from "vite-plus/test";

import type { CollabEvent, CollabStreamFrame, CollabStreamResource } from "@mountaya/client/events";

import { eventually } from "../../../test/eventually.js";
import { createCollabScriptedTransport } from "./scriptedTransport.js";

/**
 * join builds a presence-join frame for a user, the simplest ephemeral frame to
 * drive the scripted stream with.
 */
const join = (userId: string): CollabStreamFrame => ({
  event: {
    connected_at: new Date("2026-07-09T10:00:00Z"),
    type: "presence.join",
    user_id: userId,
  } satisfies CollabEvent,
});

/** itin builds the itineraries resource the editor-stream controls address by. */
const itin = (id: string): CollabStreamResource => ({ id, kind: "itineraries" });

/**
 * collectEditor subscribes to a resource's editor stream and resolves the ordered
 * event types it delivered once it closes.
 */
const collectEditor = (
  transport: ReturnType<typeof createCollabScriptedTransport>,
  resource: CollabStreamResource,
): Promise<string[]> =>
  new Promise((resolve) => {
    const types: string[] = [];
    transport.subscribeEditor(resource, {
      onClose: () => resolve(types),
      onError: () => {},
      onFrame: (frame) => {
        types.push(frame.event.type);
      },
    });
  });

describe("the collab scripted transport", () => {
  test("delivers pushed editor frames in order, then closes", async () => {
    const transport = createCollabScriptedTransport();
    const drained = collectEditor(transport, itin("itin-1"));

    transport.pushEditor(itin("itin-1"), [
      join("u1"),
      { event: { position: null, type: "cursor", user_id: "u1" } },
    ]);
    transport.closeEditor(itin("itin-1"));

    expect(await drained).toEqual(["presence.join", "cursor"]);
  });

  test("reopens on a fresh subscribe so a reconnect gets a live drain", async () => {
    const transport = createCollabScriptedTransport();

    const first = collectEditor(transport, itin("itin-1"));
    transport.pushEditor(itin("itin-1"), [join("u1")]);
    transport.closeEditor(itin("itin-1"));
    expect(await first).toEqual(["presence.join"]);

    const second = collectEditor(transport, itin("itin-1"));
    transport.pushEditor(itin("itin-1"), [join("u2")]);
    transport.closeEditor(itin("itin-1"));
    expect(await second).toEqual(["presence.join"]);
  });

  test("keys editor streams by resource, so an itinerary and a zone sharing an id stay independent", async () => {
    // A zone and an itinerary can carry the same id; each owns its own stream keyed
    // "{kind}/{id}", so a frame pushed to one is never delivered to the other's
    // subscriber.
    const transport = createCollabScriptedTransport();
    const itinerary = collectEditor(transport, { id: "shared", kind: "itineraries" });
    const zone = collectEditor(transport, { id: "shared", kind: "zones" });

    transport.pushEditor({ id: "shared", kind: "itineraries" }, [join("u1")]);
    transport.pushEditor({ id: "shared", kind: "zones" }, [
      { event: { position: null, type: "cursor", user_id: "u2" } },
    ]);
    transport.closeEditor({ id: "shared", kind: "itineraries" });
    transport.closeEditor({ id: "shared", kind: "zones" });

    expect(await itinerary).toEqual(["presence.join"]);
    expect(await zone).toEqual(["cursor"]);
  });

  test("delivers pushed frames to the org list stream", async () => {
    const transport = createCollabScriptedTransport();
    const types: string[] = [];
    transport.subscribeList("org-1", {
      onClose: () => {},
      onError: () => {},
      onFrame: (frame) => {
        types.push(frame.event.type);
      },
    });

    transport.pushList([
      {
        event: {
          action: "created",
          actor_id: "u1",
          id: "itin-9",
          itinerary_id: "itin-9",
          kind: "itinerary",
          occurred_at: new Date("2026-07-09T10:00:00Z"),
          organization_id: "org-1",
          revision: 0,
          type: "itinerary.changed",
        },
      },
    ]);

    await eventually(() => expect(types).toEqual(["itinerary.changed"]));
  });

  test("closing the org list stream settles its subscriber, so a list session reconnects", async () => {
    const transport = createCollabScriptedTransport();
    const types: string[] = [];
    const drained = new Promise<void>((resolve) => {
      transport.subscribeList("org-1", {
        onClose: () => resolve(),
        onError: () => {},
        onFrame: (frame) => {
          types.push(frame.event.type);
        },
      });
    });

    transport.pushList([join("u1")]);
    transport.closeList();
    await drained;

    // The buffered frame drains before the close lands, mirroring a body that
    // finishes after its last record rather than swallowing it.
    expect(types).toEqual(["presence.join"]);
  });

  test("records posted signals with the resource they targeted and returns the default ok result", async () => {
    const transport = createCollabScriptedTransport();

    const result = await transport.sendSignal(itin("itin-1"), { position: null, type: "cursor" });

    expect(result).toEqual({ ok: true });
    expect(transport.signals).toEqual([
      {
        resource: { id: "itin-1", kind: "itineraries" },
        signal: { position: null, type: "cursor" },
      },
    ]);
  });

  test("a scripted responder overrides the signal outcome (a lock contention)", async () => {
    const transport = createCollabScriptedTransport();
    transport.setSignalResponder(() => ({ holderId: "peer-1", ok: false }));

    const result = await transport.sendSignal(itin("itin-1"), {
      entity: { id: "seg-1", kind: "segment" },
      type: "lock.acquire",
    });

    expect(result).toEqual({ holderId: "peer-1", ok: false });
  });

  test("the returned unsubscribe stops the drain and fires no callback", async () => {
    const transport = createCollabScriptedTransport();
    let closed = false;
    const seen: string[] = [];
    const unsubscribe = transport.subscribeEditor(itin("itin-1"), {
      onClose: () => {
        closed = true;
      },
      onError: () => {},
      onFrame: (frame) => {
        seen.push(frame.event.type);
      },
    });

    transport.pushEditor(itin("itin-1"), [join("u1")]);
    await eventually(() => expect(seen).toEqual(["presence.join"]));

    unsubscribe();
    transport.pushEditor(itin("itin-1"), [join("u2")]);
    await Promise.resolve();

    // The teardown stopped the drain: the post-unsubscribe frame is not delivered
    // and no close fires (the subscriber asked for it).
    expect(seen).toEqual(["presence.join"]);
    expect(closed).toBe(false);
  });

  test("captures the resource key and Last-Event-ID each subscribe resumes from", () => {
    const transport = createCollabScriptedTransport();
    const noop = { onClose: () => {}, onError: () => {}, onFrame: () => {} };

    // A fresh open carries no resume position; a reconnect passes the last seen id.
    transport.subscribeEditor(itin("itin-1"), noop);
    transport.subscribeEditor(itin("itin-1"), noop, { lastEventId: "42" });
    transport.subscribeList("org-1", noop, { lastEventId: "7" });

    expect(transport.editorSubscribes).toEqual([
      { lastEventId: undefined, target: "itineraries/itin-1" },
      { lastEventId: "42", target: "itineraries/itin-1" },
    ]);
    expect(transport.listSubscribes).toEqual([{ lastEventId: "7", target: "org-1" }]);
  });

  test("a subscribe whose signal is already aborted never opens the drain", async () => {
    // A session torn down between building its subscribe options and reaching the
    // transport must not get a live stream: the drain never starts, so a frame
    // pushed afterwards is not delivered and no close fires.
    const transport = createCollabScriptedTransport();
    const controller = new AbortController();
    controller.abort();

    let closed = false;
    const seen: string[] = [];
    transport.subscribeEditor(
      itin("itin-1"),
      {
        onClose: () => {
          closed = true;
        },
        onError: () => {},
        onFrame: (frame) => {
          seen.push(frame.event.type);
        },
      },
      { signal: controller.signal },
    );

    transport.pushEditor(itin("itin-1"), [join("u1")]);
    await Promise.resolve();

    expect(seen).toEqual([]);
    expect(closed).toBe(false);
  });

  test("an aborted subscribe signal tears the subscription down and fires no callback", async () => {
    const transport = createCollabScriptedTransport();
    const controller = new AbortController();
    let closed = false;
    const seen: string[] = [];
    transport.subscribeEditor(
      itin("itin-1"),
      {
        onClose: () => {
          closed = true;
        },
        onError: () => {},
        onFrame: (frame) => {
          seen.push(frame.event.type);
        },
      },
      { signal: controller.signal },
    );

    transport.pushEditor(itin("itin-1"), [join("u1")]);
    await eventually(() => expect(seen).toEqual(["presence.join"]));

    // Aborting the passed signal is an equivalent teardown to the returned unsubscribe:
    // the drain stops, the post-abort frame is not delivered, and no close fires.
    controller.abort();
    transport.pushEditor(itin("itin-1"), [join("u2")]);
    await Promise.resolve();

    expect(seen).toEqual(["presence.join"]);
    expect(closed).toBe(false);
  });

  test.each([
    [
      "closed",
      (transport: ReturnType<typeof createCollabScriptedTransport>) =>
        transport.closeEditor(itin("itin-1")),
    ],
    [
      "unsubscribed",
      (_transport: ReturnType<typeof createCollabScriptedTransport>, release: () => void) =>
        release(),
    ],
  ])("a read %s leaves no listener on the caller's signal", async (_label, end) => {
    // A session keeps one signal for as long as it lives; a hook left on it holds the read's
    // closure for as long.
    const transport = createCollabScriptedTransport();
    const controller = new AbortController();
    const release = transport.subscribeEditor(
      itin("itin-1"),
      { onClose: () => {}, onError: () => {}, onFrame: () => {} },
      { signal: controller.signal },
    );

    end(transport, release);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });
});
