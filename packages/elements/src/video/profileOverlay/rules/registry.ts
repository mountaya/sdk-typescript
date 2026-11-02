import type { ProfileDesign } from "../../../camera/rules/vocabulary.js";
import { graph } from "./graphDesign.js";
import { minimal } from "./minimalDesign.js";
import { strip } from "./stripDesign.js";
import type { ProfileRenderer } from "./types.js";

/**
 * profileOverlayDesigns is the live profile overlay's design registry: it maps
 * each ProfileDesign to the pure Canvas2D renderer that draws it, so the recorder
 * composite and the live-preview canvas both resolve a renderer by the user's
 * chosen design from one table. The Record key type is ProfileDesign, so adding a
 * future design is a single entry here (plus its renderer and its enum member in
 * core) and the compiler flags the gap until the entry lands.
 */
export const profileOverlayDesigns: Record<ProfileDesign, ProfileRenderer> = {
  graph,
  minimal,
  strip,
};

export { buildProfileCurve } from "./curve.js";
export { ensureOverlayFonts } from "./fonts.js";
export type { ProfileCurve } from "./types.js";
