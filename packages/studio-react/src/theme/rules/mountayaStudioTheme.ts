import type { MantineThemeOverride } from "@mantine/core";
import { createTheme, Modal, mergeThemeOverrides } from "@mantine/core";

import { densityThemes, type StudioDensity } from "./density.js";

/**
 * STUDIO_PORTAL_CLASS is the class the host puts on the node every portalled surface lands in.
 *
 * A studio's modals, menus and tooltips portal out of the tree that styles them, which is the
 * one thing a scoped design system cannot survive on its own: a `Menu.Dropdown` rendered into
 * `document.body` sits outside `.mtya-studio`, so every token declared there is out of reach and
 * the dropdown paints with whatever the page happens to say. Pointing Mantine's `Portal` at a
 * node the host renders INSIDE its own root is what keeps a portalled surface inside the
 * studio's cascade.
 */
export const STUDIO_PORTAL_CLASS = "mtya-studio-portal";

/**
 * mountayaStudioTheme is the Mantine theme the studio is drawn with, published so a consumer
 * can merge over it rather than guess at it.
 *
 * It is deliberately SMALL. A design system is the consumer's, and everything here is either a
 * fact about the studio's own layout or a default without which a published surface is visibly
 * wrong: the portal target above, the modal chrome every dialog in this package assumes, the
 * names of a dialog's parts, the pointer every action shows, and the `xxs` spacing step and the
 * `xxs` font size the panels rely on, which Mantine's own scales do not carry.
 *
 * A dialog fills the studio, not the window. A studio is often one region of a page, and a
 * dialog it opens belongs to that region: its overlay dims the studio, and a full-screen surface
 * covers the studio and nothing beside it. The theme names the dialog's parts and the package's
 * stylesheet bounds them to the studio's root, so a dialog drawn with this theme outside a studio
 * keeps Mantine's own, which is bounded by the window. Where the root is taller than the window,
 * as a page that scrolls inside one is, the dialog keeps to the part of the root on screen.
 *
 * A consumer merges their brand over it through the host's `theme` prop, which is what
 * {@link resolveStudioTheme} does, so a palette, a radius scale and a font all arrive without
 * any of this being restated. What a consumer should NOT have to restate is the portal target:
 * dropping it is invisible until a menu opens somewhere unstyled.
 *
 * A tree drawn with this theme always holds a node for its portalled surfaces: a
 * `StudioPortalScope` around it, which `<MountayaStudioHost>` mounts, or one element of the
 * class {@link STUDIO_PORTAL_CLASS} in its document. Mantine draws a surface whose target
 * matches nothing in a node it attaches nowhere, so a menu, a modal or a tooltip of a tree with
 * neither shows nothing at all. The class is found in the document alone: inside a shadow root
 * the scope is the one answer.
 */
export const mountayaStudioTheme: MantineThemeOverride = createTheme({
  components: {
    // Every dialog in this package assumes this chrome (see `AppModal`, which restates the
    // radius on its own `Modal.Content` because a compound Modal does not inherit the root's).
    //
    // The class names are the parts the stylesheet bounds to the studio's root. They reach the
    // compound parts too, since `Modal.Root` styles under the `Modal` name.
    Modal: Modal.extend({
      classNames: {
        content: "mtya-modal-content",
        inner: "mtya-modal-inner",
        overlay: "mtya-modal-overlay",
        root: "mtya-modal",
      },
      defaultProps: { centered: true, padding: "md", radius: "md", shadow: "xl" },
    }),
    // The one default a consumer cannot be expected to know about, and the one whose absence is
    // silent: a portalled surface outside `.mtya-studio` reads none of the studio's tokens.
    Portal: { defaultProps: { target: `.${STUDIO_PORTAL_CLASS}` } },
    Tooltip: { defaultProps: { withinPortal: true } },
  },
  /**
   * The cursor over a button, a menu item, a checkbox or a switch: the pointer, as Mountaya's map
   * studio shows it, so an action reads as one.
   *
   * Mantine draws every interactive part with `var(--mantine-cursor-type)`, which is the default
   * arrow unless a theme says otherwise. The host writes the variable on the studio's root from
   * the theme it resolves, so a host that inherits its own design system gets the pointer inside
   * the studio too.
   */
  cursorType: "pointer",
  /**
   * `xxs` is the size below `xs`, and the studio's smallest labels are set in it.
   *
   * Mantine writes `fz="xxs"` as `var(--mantine-font-size-xxs)` only where the theme states the
   * key, and as the bare word otherwise, which is no font size: the label then inherits its
   * parent's. The package's own stylesheet declares the variable, so the reference names a size
   * under a consumer's own provider too.
   */
  fontSizes: { xxs: "0.625rem" },
  /**
   * `xxs` is the step below `xs`, and the studio's rows space by it.
   *
   * Mantine resolves `gap="xxs"` to `var(--mantine-spacing-xxs)` whether or not a theme declares
   * one, so the name compiles and renders either way, and reads as `0` where nothing declares
   * it. The package's own stylesheet declares a fallback for a consumer who mounts no theme at
   * all; stating it here is what makes it survive a consumer who mounts one.
   */
  spacing: { xxs: "0.25rem" },
});

/**
 * resolveStudioTheme folds the studio's published base, the density tier, and a consumer's own
 * override into the one theme the host mounts.
 *
 * Order is the whole contract: the base first, the density over it, the consumer's LAST, so a
 * brand colour beats the studio's defaults and the studio's defaults beat nothing at all. That
 * is the direction a consumer expects and the opposite of what a naive spread gives.
 *
 * `mergeThemeOverrides` rather than a spread, because a theme is nested: a spread of two objects
 * that both carry `components` keeps only the second's, which silently drops the portal target
 * the moment a consumer sets one component default of their own.
 */
export const resolveStudioTheme = (
  override?: MantineThemeOverride,
  density: StudioDensity = "compact",
): MantineThemeOverride =>
  mergeThemeOverrides(mountayaStudioTheme, densityThemes[density].root, override ?? {});
