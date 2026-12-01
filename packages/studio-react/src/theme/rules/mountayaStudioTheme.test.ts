import { createTheme } from "@mantine/core";
import { expect, test } from "vite-plus/test";

import { densityThemes } from "./density.js";
import {
  mountayaStudioTheme,
  resolveStudioTheme,
  STUDIO_PORTAL_CLASS,
} from "./mountayaStudioTheme.js";

/**
 * What a consumer's theme may and may not take away.
 *
 * A Mantine theme is a deep object, and the ordinary way to combine two is a spread, which
 * keeps only the second's `components` and silently drops every default the first stated. The
 * one that matters is the portal target: lose it and every menu, tooltip and modal renders
 * outside `.mtya-studio`, reading none of its tokens and none of its colour scheme. Nothing
 * throws, and it only shows on the surfaces that portal.
 */

test("a consumer's own component default does not drop the studio's", () => {
  // The spread bug, stated as a test. The consumer states a `Button` default and nothing else;
  // the portal target and the modal chrome have to survive it.
  const resolved = resolveStudioTheme(
    createTheme({ components: { Button: { defaultProps: { radius: "xl" } } } }),
  );

  expect(resolved.components?.Button?.defaultProps).toEqual({ radius: "xl" });
  expect(resolved.components?.Portal?.defaultProps).toEqual({ target: `.${STUDIO_PORTAL_CLASS}` });
  expect(resolved.components?.Modal?.defaultProps).toMatchObject({ centered: true });
});

test("a consumer's own value for a key the studio states wins", () => {
  // The other direction, and the one a consumer expects: the base is a DEFAULT, not a floor.
  const resolved = resolveStudioTheme(
    createTheme({ components: { Modal: { defaultProps: { centered: false } } } }),
  );

  expect(resolved.components?.Modal?.defaultProps).toMatchObject({ centered: false });
});

test("a dialog's parts carry the names the stylesheet bounds to the studio", () => {
  // A dialog fills the studio rather than the window, and the bound is the package sheet's,
  // scoped under `.mtya-studio`. The theme is what names the parts the sheet reaches, so a
  // consumer's own Modal default, or a class of their own on a part the studio names none for,
  // has to leave the studio's names standing.
  const studioParts = {
    content: "mtya-modal-content",
    inner: "mtya-modal-inner",
    overlay: "mtya-modal-overlay",
    root: "mtya-modal",
  };

  expect(mountayaStudioTheme.components?.Modal?.classNames).toEqual(studioParts);

  const resolved = resolveStudioTheme(
    createTheme({
      components: {
        Modal: { classNames: { body: "brand-modal-body" }, defaultProps: { radius: "xl" } },
      },
    }),
  );

  expect(resolved.components?.Modal?.classNames).toEqual({
    ...studioParts,
    body: "brand-modal-body",
  });
  expect(resolved.components?.Modal?.defaultProps).toMatchObject({ centered: true, radius: "xl" });
});

test("the published base states only what the studio cannot work without", () => {
  // A design system is the consumer's. What is here is a portal target they cannot be expected
  // to know about, the modal chrome every dialog in this package assumes and the names of its
  // parts, the tooltip's portal, the pointer over an action as the map studio shows it, and the
  // one spacing step and the one font-size step Mantine's scale does not carry: nothing about
  // colour, radius or typeface, all of which a consumer states and this must not pre-empt.
  expect(Object.keys(mountayaStudioTheme.components ?? {}).sort()).toEqual([
    "Modal",
    "Portal",
    "Tooltip",
  ]);
  expect(mountayaStudioTheme.cursorType).toBe("pointer");
  expect(mountayaStudioTheme.spacing).toEqual({ xxs: "0.25rem" });
  expect(mountayaStudioTheme.fontSizes).toEqual({ xxs: "0.625rem" });
  expect(mountayaStudioTheme.colors).toBeUndefined();
  expect(mountayaStudioTheme.primaryColor).toBeUndefined();
  expect(mountayaStudioTheme.fontFamily).toBeUndefined();
});

test("the density tiers differ in size and in nothing else", () => {
  // A density is a SIZE decision. One that carried a colour, a radius or a font would be a
  // second theme competing with the consumer's, applied to a subtree they cannot see.
  for (const tier of Object.values(densityThemes)) {
    for (const region of [tier.conversation, tier.form, tier.panel, tier.lockedPanel]) {
      expect(region.colors).toBeUndefined();
      expect(region.primaryColor).toBeUndefined();
      expect(region.fontFamily).toBeUndefined();
      expect(region.radius).toBeUndefined();
    }
  }
});

test("the locked panel keeps the panel's own density and only goes inert", () => {
  // Merged over rather than replacing, so a locked panel stays the same shape: the user still
  // sees what the run is working over, at the size they were reading it at.
  const { lockedPanel, panel } = densityThemes.compact;

  expect(panel.components?.Select?.defaultProps).toMatchObject({ size: "xs" });
  expect(lockedPanel.components?.Select?.defaultProps).toMatchObject({
    disabled: true,
    size: "xs",
  });
  expect(lockedPanel.components?.Tooltip?.defaultProps).toMatchObject({ position: "left" });
});

test("a tier's text fields carry the password-manager opt-out", () => {
  // It rides the THEME so a field added later inherits it, rather than shipping with a manager
  // popover over a route name nobody meant to save.
  expect(densityThemes.compact.form.components?.TextInput?.defaultProps).toMatchObject({
    "data-1p-ignore": "true",
  });
  // And never on a credential field: a manager must still save and fill one.
  expect(densityThemes.compact.form.components?.PasswordInput?.defaultProps).not.toHaveProperty(
    "data-1p-ignore",
  );
});
