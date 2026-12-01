import { describe, expect, it, vi } from "vite-plus/test";

import type { RecordOutput } from "../editor/rules/camera.js";
import { createMapClientSpy, createMapClientStub } from "./mapClient.js";

/** An output of the given container, at the smallest frame the vocabulary names. */
const outputOf = (format: RecordOutput["format"]): RecordOutput => ({
  aspect: "16:9",
  format,
  fps: 30,
  resolution: "720p",
});

describe("createMapClientStub, recordPoses", () => {
  it.each([
    ["mp4", "mp4"],
    ["webm-vp9", "webm"],
    ["webm-vp8", "webm"],
  ] as const)(
    "answers a %s run as a map with no recorder does: it could not start",
    async (format, extension) => {
      const { signal } = new AbortController();

      await expect(
        createMapClientStub().recordPoses([], outputOf(format), { signal }),
      ).resolves.toEqual({ blob: null, cancelled: true, extension, reason: "unavailable" });
    },
  );

  it("yields to the recording a test supplies", async () => {
    const { signal } = new AbortController();
    const blob = new Blob(["frames"]);
    const client = createMapClientStub({
      recordPoses: () => Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
    });

    await expect(client.recordPoses([], outputOf("mp4"), { signal })).resolves.toEqual({
      blob,
      cancelled: false,
      extension: "mp4",
    });
  });
});

describe("createMapClientSpy, recordPoses", () => {
  it("records the call and keeps the stub's answer", async () => {
    const { signal } = new AbortController();
    const client = createMapClientSpy(vi.fn);

    await expect(client.recordPoses([], outputOf("webm-vp9"), { signal })).resolves.toEqual({
      blob: null,
      cancelled: true,
      extension: "webm",
      reason: "unavailable",
    });
    expect(client.recordPoses).toHaveBeenCalledOnce();
  });
});

describe("createMapClientStub, onViewportSettle", () => {
  it("answers the end of a camera move as it answers every other subscription: an unsubscribe that does nothing", () => {
    const settled = vi.fn();
    const unsubscribe = createMapClientStub().onViewportSettle(settled);

    expect(() => unsubscribe()).not.toThrow();
    expect(settled).not.toHaveBeenCalled();
  });

  it("is spied like every other member, so a test asserts that a surface subscribed", () => {
    const client = createMapClientSpy(vi.fn);
    const settled = vi.fn();

    client.onViewportSettle(settled);

    expect(client.onViewportSettle).toHaveBeenCalledExactlyOnceWith(settled);
  });

  it("hands a test's own override the listener, to settle the camera by hand", () => {
    const listeners: ((viewport: {
      bearing: number;
      center: [number, number];
      zoom: number;
    }) => void)[] = [];
    const client = createMapClientStub({
      onViewportSettle: (cb) => {
        listeners.push(cb);

        return () => {};
      },
    });
    const settled = vi.fn();

    client.onViewportSettle(settled);
    listeners[0]?.({ bearing: 0, center: [6.86, 45.83], zoom: 12 });

    expect(settled).toHaveBeenCalledExactlyOnceWith({
      bearing: 0,
      center: [6.86, 45.83],
      zoom: 12,
    });
  });
});

describe("createMapClientStub, waitForCategoryOverlay", () => {
  it("answers that the overlay is drawn, as waitForRender answers that the map has rendered", async () => {
    await expect(createMapClientStub().waitForCategoryOverlay("slope")).resolves.toBe(true);
  });

  it("is spied like every other member, so a test asserts which overlay a tool waited for", async () => {
    const client = createMapClientSpy(vi.fn);
    const { signal } = new AbortController();

    await client.waitForCategoryOverlay("slope", { signal });

    expect(client.waitForCategoryOverlay).toHaveBeenCalledExactlyOnceWith("slope", { signal });
  });

  it("yields to a test's own answer, for a wait that ends before the overlay is drawn", async () => {
    const client = createMapClientStub({ waitForCategoryOverlay: () => Promise.resolve(false) });

    await expect(client.waitForCategoryOverlay("slope")).resolves.toBe(false);
  });
});
