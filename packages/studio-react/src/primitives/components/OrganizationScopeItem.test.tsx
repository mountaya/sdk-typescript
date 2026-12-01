// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { OrganizationScopeItem, OrganizationScopeOptionRow } from "./OrganizationScopeItem.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

const renderScope = (node: ReactNode) =>
  render(
    <MountayaElementsProvider>
      <MantineProvider>{node}</MantineProvider>
    </MountayaElementsProvider>,
  );

/**
 * glyphMarkup renders one glyph on its own and returns its markup, so a test can assert WHICH
 * glyph a row drew rather than merely that it drew one.
 *
 * The reference is a ROLE resolved through the same provider the rows draw from, not a
 * component imported from an icon package. Reading the oracle out of the provider is what keeps
 * the assertion honest for a licensee's own table too: a test holding its own copy of the
 * artwork would go on passing while the row it checks drew from a different set entirely.
 */
const glyphMarkup = (icon: ReactElement): string => {
  const { container, unmount } = render(icon);
  const markup = container.innerHTML;
  unmount();

  return markup;
};

test("captions an organization with the role the user holds in it", () => {
  renderScope(<OrganizationScopeItem membershipRole="contributor" name="Trail Team" />);

  // Two lines: the organization's name, and beneath it the user's standing there. The role
  // label is the copy bundle's, so every scope row in a studio says the same word for one role.
  expect(screen.getByText("Trail Team")).toBeTruthy();
  expect(screen.getByText("Contributor")).toBeTruthy();
});

test("captions a null role as the user's own space rather than leaving the line blank", () => {
  renderScope(<OrganizationScopeItem membershipRole={null} name="Personal space" />);

  // A null role is the single spelling of "this is the personal space": nobody holds a
  // membership in their own space. The caption slot still fills: a row whose second line
  // vanished would read as a row whose role failed to load.
  expect(screen.getByText("Your personal space")).toBeTruthy();
});

test("lets the picker that mounted it decide how big the name reads", () => {
  renderScope(<OrganizationScopeItem membershipRole="contributor" name="Trail Team" />);

  // The row is placed inside a Combobox option and inside a Menu.Item, and both have already
  // sized the box around it. A size of its own here is the row overruling its picker: bare, it
  // would resolve to Mantine's `md`, and the owning-organization picker's options would read
  // larger than the closed input they drop out of.
  const name = screen.getByText("Trail Team");
  expect(name.getAttribute("data-inherit")).toBe("true");
  expect(name.getAttribute("style") ?? "").not.toContain("--text-fz");

  // The caption is the exception and stays explicit: it is a second line rather than the row's
  // label, so it reads a step down from whatever the picker chose.
  expect(screen.getByText("Contributor").getAttribute("data-size")).toBe("xs");
});

test("pairs each scope with the glyph for its kind", () => {
  const personalGlyph = glyphMarkup(
    <MountayaElementsProvider>
      <Glyph name="scope-personal" size={iconSizes.sm} />
    </MountayaElementsProvider>,
  );
  const organizationGlyph = glyphMarkup(
    <MountayaElementsProvider>
      <Glyph name="scope-organization" size={iconSizes.sm} />
    </MountayaElementsProvider>,
  );

  // The two glyphs must also DIFFER: a provider answering the same artwork for both roles
  // would satisfy every containment below while the rows said nothing about their kind.
  expect(personalGlyph).not.toBe(organizationGlyph);

  const personal = renderScope(
    <OrganizationScopeOptionRow membershipRole={null} name="Personal space" />,
  );
  expect(personal.container.innerHTML).toContain(personalGlyph);
  cleanup();

  const organization = renderScope(
    <OrganizationScopeOptionRow membershipRole="owner" name="Trail Team" />,
  );
  expect(organization.container.innerHTML).toContain(organizationGlyph);
});
