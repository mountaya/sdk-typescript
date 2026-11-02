/**
 * The profile overlay draws its readouts in the product's system-ui sans so the panel
 * reads as part of Mountaya rather than a broadcast graphic in a foreign face. The
 * system stack is always present at draw time (no self-hosted asset to load), so a
 * record run never waits on a network font and a cold first frame draws in the final
 * face. Every numeric field the renderers draw is anchored to a fixed slot (a left
 * edge or a right edge), so the proportional face shifts only a string's free end and
 * never the layout: the panel reads the same width across platforms.
 */

/**
 * OVERLAY_FONT_FAMILY is the CSS font-family stack every overlay label draws with: the
 * product's system-ui sans, leading with `system-ui` and falling through the platform
 * defaults to a generic sans so a glyph is guaranteed everywhere. Because the stack is
 * always available, the overlay never swaps faces mid-recording. Canvas cannot express
 * font-variant-numeric, so the face's own figures carry the digits; the fixed anchors
 * absorb their proportional widths.
 */
export const OVERLAY_FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/**
 * OVERLAY_FONT_FACES are the CSS font shorthands the overlay would ask the document's
 * FontFaceSet to preload before a record run. The system-ui sans OVERLAY_FONT_FAMILY
 * draws with is always resident, so there is nothing to preload and the list is empty;
 * it remains the single seam a future self-hosted product face would populate.
 */
export const OVERLAY_FONT_FACES: readonly string[] = [];

/**
 * ensureOverlayFonts asks the document's FontFaceSet to load every OVERLAY_FONT_FACES
 * entry and resolves once they are ready (or immediately when the environment cannot
 * load them or there is nothing to load). With the always-resident system-ui stack the
 * face list is empty, so it resolves at once, but it stays on the hot path (the
 * recorder and the preview await it) and stays triple-guarded so a future self-hosted
 * face never throws or rejects here: it resolves when there is no `document` (a node
 * test or the recorder orchestration), when the document's `fonts` set has no `load`
 * method (happy-dom stubs `document.fonts` as a bare EventTarget), and it swallows a
 * rejected load so the overlay falls back to the system stack silently. The faces are
 * jitter-safe either way (the numeric fields are fixed-anchored), so a no-op here only
 * changes the typeface, never the layout.
 */
export const ensureOverlayFonts = async (): Promise<void> => {
  if (typeof document === "undefined") {
    return;
  }

  const fonts = (document as Document & { fonts?: FontFaceSet | undefined }).fonts;
  if (typeof fonts?.load !== "function") {
    return;
  }

  await Promise.all(OVERLAY_FONT_FACES.map((face) => fonts.load(face))).catch(() => {});
};
