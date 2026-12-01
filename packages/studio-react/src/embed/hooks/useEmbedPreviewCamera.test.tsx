// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { CAMERA_MESSAGE, REQUEST_CAMERA_MESSAGE } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useEmbedPreviewCamera } from "./useEmbedPreviewCamera.js";

/**
 * useEmbedPreviewCamera is the parent half of the camera round-trip: it posts a
 * request to the registered preview window and resolves on the matching same-origin
 * reply. These tests drive both ends with a fake preview window and synthetic reply
 * messages.
 */

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A preview window the hook is handed: what it was posted, and the origin each post named. */
interface FakePreview {
  readonly posted: unknown[];
  readonly targets: string[];
  readonly window: Window;
}

/**
 * fakePreview records the messages the hook posts to the preview and the origin it addresses
 * each to, standing in for the iframe's contentWindow.
 */
const fakePreview = (): FakePreview => {
  const posted: unknown[] = [];
  const targets: string[] = [];

  return {
    posted,
    targets,
    window: {
      postMessage: (message: unknown, targetOrigin: string) => {
        posted.push(message);
        targets.push(targetOrigin);
      },
    } as unknown as Window,
  };
};

/** One camera, as a preview reports it. */
interface Camera {
  bearing: number;
  center: [number, number];
  pitch: number;
  zoom: number;
}

/**
 * postReply dispatches a camera reply on the parent window, as the browser delivers one: from
 * `source`, the window that sent it, at `origin`. The reply carries the FULL anchor (center +
 * zoom/bearing/pitch), the shape cameraMessageSchema requires.
 */
const postReply = (camera: Camera, source: Window, origin: string = window.location.origin) => {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { ...camera, type: CAMERA_MESSAGE },
      origin,
      source,
    }),
  );
};

/** under mounts the hook in a studio whose links, the preview's among them, are built from `appOrigin`. */
const under =
  (appOrigin: string) =>
  ({ children }: { children: ReactNode }) => (
    <StudioProvider behavior={{ appOrigin }}>{children}</StudioProvider>
  );

test("requestCamera posts a request to the preview and resolves the reply", async () => {
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());

  result.current.registerPreviewWindow(preview.window);

  const pending = result.current.requestCamera();
  // The request rode to the preview.
  expect(preview.posted).toEqual([{ type: REQUEST_CAMERA_MESSAGE }]);

  // The preview answers; the capture resolves the full anchor (center + zoom/bearing/
  // pitch) the publisher framed.
  postReply({ bearing: 90, center: [6.88, 45.85], pitch: 45, zoom: 12.5 }, preview.window);

  await expect(pending).resolves.toEqual({
    bearing: 90,
    center: [6.88, 45.85],
    pitch: 45,
    zoom: 12.5,
  });
});

test("requestCamera resolves null when no preview window is registered", async () => {
  const { result } = renderHook(() => useEmbedPreviewCamera());

  // No registerPreviewWindow call, so there is nothing to ask.
  await expect(result.current.requestCamera()).resolves.toBeNull();
});

test("a cross-origin reply does not satisfy a pending capture", async () => {
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());

  result.current.registerPreviewWindow(preview.window);
  const pending = result.current.requestCamera();

  // A reply from a foreign origin is ignored by the origin guard.
  postReply(
    { bearing: 90, center: [6.88, 45.85], pitch: 45, zoom: 12.5 },
    preview.window,
    "https://evil.example.com",
  );

  // The real reply still resolves it.
  postReply({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 }, preview.window);

  await expect(pending).resolves.toEqual({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 });
});

test("the request and the reply name the origin the preview is built from", async () => {
  // The stage builds the preview's src from the studio's app origin, which a host serving the
  // studio elsewhere sets to another origin. A browser delivers a message only to a window of
  // the origin it names, and stamps a reply with the origin of the window that sent it.
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera(), {
    wrapper: under("https://app.example.com"),
  });
  result.current.registerPreviewWindow(preview.window);

  const pending = result.current.requestCamera();

  expect(preview.targets).toEqual(["https://app.example.com"]);

  // A message at the page's own origin is not the preview's: it is another frame of this page.
  postReply({ bearing: 1, center: [1, 1], pitch: 1, zoom: 1 }, preview.window);
  postReply(
    { bearing: 90, center: [6.88, 45.85], pitch: 45, zoom: 12.5 },
    preview.window,
    "https://app.example.com",
  );

  await expect(pending).resolves.toEqual({
    bearing: 90,
    center: [6.88, 45.85],
    pitch: 45,
    zoom: 12.5,
  });
});

test("a reply that comes from another window of the preview's origin answers nothing", async () => {
  // Another tab or frame of the same origin can post the same message. Only the window the
  // stage registered is the preview the capture asked.
  const preview = fakePreview();
  const stranger = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());
  result.current.registerPreviewWindow(preview.window);

  const pending = result.current.requestCamera();
  postReply({ bearing: 1, center: [1, 1], pitch: 1, zoom: 1 }, stranger.window);
  postReply({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 }, preview.window);

  await expect(pending).resolves.toEqual({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 });
});

test("a capture nobody answers resolves null once its wait runs out", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());
  result.current.registerPreviewWindow(preview.window);

  const pending = result.current.requestCamera();
  await vi.advanceTimersByTimeAsync(1_500);

  await expect(pending).resolves.toBeNull();
});

test("a second capture supersedes the first, which resolves null", async () => {
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());
  result.current.registerPreviewWindow(preview.window);

  const first = result.current.requestCamera();
  const second = result.current.requestCamera();
  postReply({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 }, preview.window);

  await expect(first).resolves.toBeNull();
  await expect(second).resolves.toEqual({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 });
});

test.each([
  ["a reply with no center", { bearing: 10, pitch: 20, type: CAMERA_MESSAGE, zoom: 13 }],
  [
    "a reply whose zoom is text",
    { bearing: 10, center: [7.1, 46.2], pitch: 20, type: CAMERA_MESSAGE, zoom: "13" },
  ],
  [
    "a camera under another message type",
    { bearing: 10, center: [7.1, 46.2], pitch: 20, type: REQUEST_CAMERA_MESSAGE, zoom: 13 },
  ],
  ["a message that is no object", "camera"],
  ["a message with no data", null],
])("%s answers nothing, and the capture goes on waiting for a camera", async (_what, data) => {
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());
  result.current.registerPreviewWindow(preview.window);
  const pending = result.current.requestCamera();
  const settled = vi.fn();
  void pending.then(settled);

  window.dispatchEvent(
    new MessageEvent("message", { data, origin: window.location.origin, source: preview.window }),
  );
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();

  // The slot is still the capture's: the camera that comes next is its answer.
  postReply({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 }, preview.window);
  await expect(pending).resolves.toEqual({ bearing: 10, center: [7.1, 46.2], pitch: 20, zoom: 13 });
});

test("a capture that ran out frees the slot: the next one posts again and takes the reply", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const preview = fakePreview();
  const { result } = renderHook(() => useEmbedPreviewCamera());
  result.current.registerPreviewWindow(preview.window);

  const first = result.current.requestCamera();
  await vi.advanceTimersByTimeAsync(1_500);
  await expect(first).resolves.toBeNull();

  const second = result.current.requestCamera();
  postReply({ bearing: 0, center: [6, 45], pitch: 0, zoom: 9 }, preview.window);

  await expect(second).resolves.toEqual({ bearing: 0, center: [6, 45], pitch: 0, zoom: 9 });
  expect(preview.posted).toHaveLength(2);
});

test("an unmounted hook listens for no reply", async () => {
  const added = vi.spyOn(window, "addEventListener");
  const removed = vi.spyOn(window, "removeEventListener");
  const preview = fakePreview();
  const hook = renderHook(() => useEmbedPreviewCamera());
  hook.result.current.registerPreviewWindow(preview.window);
  const listened = added.mock.calls.filter(([type]) => type === "message");
  expect(listened).toHaveLength(1);

  hook.unmount();

  // The same function that was added, so the listener is gone and not a second one's.
  expect(removed.mock.calls.filter(([type]) => type === "message")).toEqual([
    ["message", listened[0]?.[1]],
  ]);
});
