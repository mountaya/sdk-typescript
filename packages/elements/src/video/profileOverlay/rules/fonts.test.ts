import { describe, expect, it, vi } from "vite-plus/test";

import { ensureOverlayFonts, OVERLAY_FONT_FACES } from "./fonts.js";

/**
 * ensureOverlayFonts preloads any self-hosted overlay face before a record run or a
 * preview redraw, and is guarded so it never throws or rejects on a hot path. The overlay
 * draws in the always-available system sans, so the face list is empty and there is
 * nothing to preload, but the guards still hold for a future self-hosted face. These
 * node-environment tests pin each: no document resolves at once; a document whose
 * FontFaceSet has a `load` method requests nothing (the empty face list); and a
 * document.fonts that is a bare EventTarget (happy-dom's stub, no `load`) resolves
 * without calling anything. The document global is stubbed per case since node carries none.
 */

describe("ensureOverlayFonts", () => {
  it("resolves immediately when there is no document (node / recorder orchestration)", async () => {
    expect(typeof document).toBe("undefined");
    await expect(ensureOverlayFonts()).resolves.toBeUndefined();
  });

  it("requests no self-hosted face for the always-available system stack", async () => {
    const load = vi.fn(() => Promise.resolve());
    vi.stubGlobal("document", { fonts: { load } });

    await ensureOverlayFonts();

    // The overlay draws in the always-resident system sans, so there is nothing to
    // preload: the face list is empty and the FontFaceSet's load is never called even
    // when it is available.
    expect(OVERLAY_FONT_FACES).toHaveLength(0);
    expect(load).not.toHaveBeenCalled();
  });

  it("resolves without throwing when document.fonts is a bare EventTarget (no load)", async () => {
    // happy-dom stubs document.fonts as an EventTarget with no `load`; the guard must
    // tolerate that and resolve rather than calling a missing method.
    vi.stubGlobal("document", { fonts: new EventTarget() });

    await expect(ensureOverlayFonts()).resolves.toBeUndefined();
  });

  it("resolves without throwing when document carries no fonts set at all", async () => {
    vi.stubGlobal("document", {});

    await expect(ensureOverlayFonts()).resolves.toBeUndefined();
  });
});
