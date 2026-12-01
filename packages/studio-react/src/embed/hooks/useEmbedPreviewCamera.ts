import { useCallback, useEffect, useMemo, useRef } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import type { CameraPose } from "@mountaya/elements/map-client";
import { cameraMessageSchema, REQUEST_CAMERA_MESSAGE } from "@mountaya/studio";

import { useStudioAppOrigin } from "../../headless/providers/studio.js";

/**
 * CAMERA_REQUEST_TIMEOUT_MS bounds how long a capture waits on the preview iframe's
 * camera reply before resolving null. The preview answers within a
 * frame in practice, so this only guards a preview that has not finished loading
 * (no map yet) or a reply that never arrives: the capture button then falls back to
 * leaving the default view unchanged rather than hanging.
 */
const CAMERA_REQUEST_TIMEOUT_MS = 1500;

/**
 * previewOriginOf answers the origin of the preview iframe: the origin of the studio's app
 * origin, which is what the stage builds the preview's `src` from.
 *
 * The app origin is the page's own wherever the studio and the embed are served together, and
 * another origin wherever a host serves the studio elsewhere. An app origin that is empty (a
 * render outside a browser) or relative resolves against the page, and one that is no URL at all
 * answers the page's origin, so the bridge then speaks to its own page and to nobody else.
 */
const previewOriginOf = (appOrigin: string): string => {
  try {
    return new URL(appOrigin, window.location.href).origin;
  } catch {
    // No URL to read an origin from: the page's own is the one origin known to be safe.
    return window.location.origin;
  }
};

/**
 * EmbedPreviewCamera is the wizard's seam to its preview iframe's live
 * camera. registerPreviewWindow is the iframe ref-callback the stage assigns (the
 * iframe's contentWindow, or null on unmount); requestCamera posts a camera request
 * to that window and resolves the live anchor (center + zoom + bearing + pitch) the
 * publisher framed, or null when no preview is mounted / the reply times out. It is
 * the parent half of the bridge round-trip the embedded studio answers.
 */
interface EmbedPreviewCamera {
  registerPreviewWindow: (win: Window | null) => void;
  requestCamera: () => Promise<CameraPose | null>;
}

/**
 * useEmbedPreviewCamera wires the wizard's "Set current view as default" capture to the preview
 * iframe over postMessage. It holds a ref to the preview's contentWindow (assigned through
 * registerPreviewWindow from the iframe element) and exposes a promise-returning requestCamera:
 * each call posts a REQUEST_CAMERA_MESSAGE to the preview and resolves on the next matching
 * CAMERA_MESSAGE reply (Zod-validated at the boundary, from the registered window alone, at the
 * preview's origin), or null after a short timeout.
 *
 * The bridge speaks to the origin the preview is built from, which is the studio's app origin
 * ({@link previewOriginOf}): a browser delivers a message only to a window of the origin it names,
 * so a request addressed to the page's own origin never reaches a preview served from another. The
 * reply maps to a CameraPose carrying the full anchor (center + zoom + bearing + pitch). It listens
 * on the parent window for the whole mount and routes each reply to the pending capture, so a rapid
 * second capture supersedes the first cleanly. Driving the preview by message (not by reaching into
 * the iframe's map) keeps the wizard within the postMessage transport the embed already speaks; the
 * map is never touched directly across the frame.
 */
export const useEmbedPreviewCamera = (): EmbedPreviewCamera => {
  // The origin the stage builds the preview from. Read when a request is posted and when a
  // reply lands, so a host that moves it is followed with nothing subscribed again.
  const appOrigin = useStudioAppOrigin();
  const appOriginRef = useLatestRef(appOrigin);

  // The preview iframe's contentWindow (null until the stage registers it / after
  // unmount). A ref, not state: it is transport plumbing read inside a callback, never
  // rendered, so a change must not re-render the wizard.
  const previewWindowRef = useRef<Window | null>(null);

  // The resolver of the in-flight capture, so the message listener can settle the
  // pending promise when the reply lands. A ref so the stable listener reads the
  // latest pending resolver without re-subscribing.
  const pendingRef = useRef<((view: CameraPose | null) => void) | null>(null);

  const registerPreviewWindow = useCallback((win: Window | null) => {
    previewWindowRef.current = win;
  }, []);

  // Subscribe once for the mount: route every CAMERA_MESSAGE reply of the preview to the
  // pending capture. Validating here (not per request) keeps a single listener; an
  // unmatched reply (no capture in flight) is ignored.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // The preview's own reply: sent by the window the stage registered, from the origin the
      // preview is built from. Another frame or tab can post the same message, at the same
      // origin even, and none of them is the preview a capture asked.
      if (
        event.source !== previewWindowRef.current ||
        event.origin !== previewOriginOf(appOriginRef.current)
      ) {
        return;
      }

      const parsed = cameraMessageSchema.safeParse(event.data);
      if (!parsed.success) {
        return;
      }

      const resolve = pendingRef.current;
      if (!resolve) {
        return;
      }

      pendingRef.current = null;
      resolve({
        bearing: parsed.data.bearing,
        center: parsed.data.center,
        pitch: parsed.data.pitch,
        zoom: parsed.data.zoom,
      });
    };

    window.addEventListener("message", onMessage);

    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [appOriginRef]);

  const requestCamera = useCallback((): Promise<CameraPose | null> => {
    const previewWindow = previewWindowRef.current;
    if (!previewWindow) {
      return Promise.resolve(null);
    }

    return new Promise<CameraPose | null>((resolve) => {
      // A new capture supersedes any unsettled prior one: resolve the stale pending
      // promise null so a caller awaiting it does not hang, then take the slot.
      pendingRef.current?.(null);

      const timeout = window.setTimeout(() => {
        if (pendingRef.current === settle) {
          pendingRef.current = null;
          resolve(null);
        }
      }, CAMERA_REQUEST_TIMEOUT_MS);

      // Wrap the resolver so the listener's call also clears the timeout: the
      // pendingRef holds this wrapper, so the timeout's identity check matches it.
      const settle = (view: CameraPose | null) => {
        window.clearTimeout(timeout);
        resolve(view);
      };

      pendingRef.current = settle;

      // Post the request to the preview, addressed to the origin the preview is built
      // from; the embed answers with a camera message the listener above routes back to
      // this capture.
      previewWindow.postMessage(
        { type: REQUEST_CAMERA_MESSAGE },
        previewOriginOf(appOriginRef.current),
      );
    });
  }, [appOriginRef]);

  // One object for the wizard's life, so a reader that lists it as a dependency is built once.
  return useMemo(
    () => ({ registerPreviewWindow, requestCamera }),
    [registerPreviewWindow, requestCamera],
  );
};
