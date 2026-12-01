// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { EmbedElement, PublishableKeySeam } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/** One embeddable key, already filtered and mapped by the host's seam binding. */
const websiteKey = { key: "pk_live_embed_abcd", name: "Website key" };

const { EmbedKeyPanel } = await import("./EmbedKeyPanel.js");

/** The host's own destinations, as this application's binding supplies them. */
const hostKeys: PublishableKeySeam = {
  createKeyHref: "/organizations/org-1/api-keys",
  keys: [websiteKey],
  sessionTokenHref: "/organizations/org-1/security",
};

const renderPanel = (props: {
  element?: EmbedElement;
  keys?: PublishableKeySeam;
  onChange?: (key: string | null) => void;
  requireSessionToken: boolean;
  value?: string | null;
}) =>
  render(
    <MantineProvider>
      <EmbedKeyPanel
        element={props.element ?? "map"}
        keys={props.keys ?? hostKeys}
        onChange={props.onChange ?? (() => {})}
        requireSessionToken={props.requireSessionToken}
        value={props.value === undefined ? websiteKey.key : props.value}
      />
    </MantineProvider>,
  );

test("an organization that requires no token sees no session token note", async () => {
  renderPanel({ requireSessionToken: false });

  // The key Select renders (proving the panel mounted). Mantine's Select duplicates
  // its label node under happy-dom, so assert via its unique placeholder rather than
  // the label.
  expect(await screen.findByPlaceholderText("Choose a key")).not.toBeNull();
  expect(screen.queryByText(/requires a session token/)).toBeNull();
});

test("an organization that requires a token reads the note and where to change the rule", async () => {
  renderPanel({ requireSessionToken: true });

  expect(await screen.findByText(/requires a session token/)).not.toBeNull();
  expect(screen.getByRole("link", { name: "Open security settings" })).not.toBeNull();
});

test("the panel asks for no session token, whatever the organization requires", async () => {
  // The preview reads over the publisher's own session, so a token would change nothing it
  // shows: the panel offers no field to paste one into, masked or not.
  const { container } = renderPanel({ requireSessionToken: true });

  expect(await screen.findByText(/requires a session token/)).not.toBeNull();
  expect(container.querySelector('input[type="password"]')).toBeNull();
  expect(screen.queryByLabelText(/session token/i)).toBeNull();
  expect(screen.queryByPlaceholderText(/session token/i)).toBeNull();
});

test("an empty seam shows the access-neutral note and never selects a key", async () => {
  // One empty list covers every way of having nothing to offer: a reader the host denies
  // its keys, an organization with no embeddable key, and a list still in flight. The panel cannot
  // tell them apart, deliberately: there is nothing in the seam to tell them apart with.
  const onChange = vi.fn();

  renderPanel({
    keys: { ...hostKeys, keys: [] },
    onChange,
    requireSessionToken: false,
    value: null,
  });

  // It asks an admin to create a key and offers the host's own destination for doing so,
  // instead of stating that this reader was refused.
  expect(await screen.findByText(/No publishable key available/)).not.toBeNull();
  expect(screen.getByText(/Ask an organization admin/)).not.toBeNull();
  const create = screen.getByRole("link", { name: "Create a publishable key" });
  expect(create.getAttribute("href")).toBe("/organizations/org-1/api-keys");
  // A new tab, because the wizard holds unsaved configuration.
  expect(create.getAttribute("target")).toBe("_blank");

  // No Select renders, so there is no chosen key, and the panel reports none: the chosen
  // key stays null and the wizard keeps working (its preview is decoupled from the key).
  expect(screen.queryByPlaceholderText("Choose a key")).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

test("the panel seeds no key: which one stands selected is the wizard's to say", async () => {
  // The code is built on the key whether or not this panel is on screen, so the wizard derives
  // it. A panel that chose one on mount would choose it only once a publisher reached the
  // section that holds it, and the code beside the other sections would stand withheld.
  const onChange = vi.fn();

  renderPanel({ onChange, requireSessionToken: false, value: null });

  expect(await screen.findByPlaceholderText("Choose a key")).not.toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

test("the key is the same for every element, and reads the same", async () => {
  for (const element of ["map", "segment-table", "waypoint-table"] as const) {
    renderPanel({ element, requireSessionToken: false });

    expect(await screen.findByPlaceholderText("Choose a key")).toHaveProperty(
      "value",
      websiteKey.name,
    );
    expect(screen.getAllByText(studioStrings.en.embed.key.description).length).toBeGreaterThan(0);
    cleanup();
  }
});

test("the session-token note follows the element: a table's code keeps the token itself", () => {
  const words = studioStrings.en.embed.key;

  // The hosted map's snippet answers the embed with a script.
  renderPanel({ element: "map", requireSessionToken: true });
  expect(screen.getByText(words.sessionToken)).not.toBeNull();
  expect(screen.queryByText(words.sessionTokenTable)).toBeNull();
  cleanup();

  // A table's module asks the integrator's endpoint and keeps the token fresh, so the sentence
  // names the code and no script.
  for (const element of ["segment-table", "waypoint-table"] as const) {
    renderPanel({ element, requireSessionToken: true });

    expect(screen.getByText(words.sessionTokenTable)).not.toBeNull();
    expect(screen.queryByText(words.sessionToken)).toBeNull();
    // Where the rule is changed is the same place either way.
    expect(screen.getByRole("link", { name: words.sessionTokenLink }).getAttribute("href")).toBe(
      "/organizations/org-1/security",
    );
    cleanup();
  }
});

test("a host with nowhere to send a publisher still gets the note", () => {
  // The seam's defined absence. A link is the only part of this the host owns; the sentence
  // that says a key is needed is the studio's, and it has to survive on its own.
  renderPanel({ keys: { keys: [] }, requireSessionToken: false, value: null });

  expect(screen.getByText(/Ask an organization admin/)).not.toBeNull();
  expect(screen.queryByRole("link", { name: "Create a publishable key" })).toBeNull();
});

test("the session-token requirement names where to change it, and reads without one", () => {
  renderPanel({ requireSessionToken: true });

  const link = screen.getByRole("link", { name: "Open security settings" });
  expect(link.getAttribute("href")).toBe("/organizations/org-1/security");

  cleanup();
  renderPanel({ keys: { keys: [websiteKey] }, requireSessionToken: true });

  expect(screen.queryByRole("link", { name: "Open security settings" })).toBeNull();
});

test("choosing the key that is already chosen changes nothing", async () => {
  // A list that lets its selection be clicked away would hand the wizard no key, and the
  // wizard would then fall back to the first one offered: the snippet's key would move to a key
  // the publisher never picked.
  const onChange = vi.fn();
  const second = { key: "pk_live_embed_wxyz", name: "Docs key" };

  render(
    <MantineProvider env="test">
      <EmbedKeyPanel
        element="map"
        keys={{ ...hostKeys, keys: [websiteKey, second] }}
        onChange={onChange}
        requireSessionToken={false}
        value={second.key}
      />
    </MantineProvider>,
  );

  fireEvent.click(await screen.findByPlaceholderText("Choose a key"));
  fireEvent.click(await screen.findByRole("option", { name: /Docs key/ }));

  expect(onChange).not.toHaveBeenCalled();

  // The control: another key is still a choice.
  fireEvent.click(screen.getByPlaceholderText("Choose a key"));
  fireEvent.click(await screen.findByRole("option", { name: /Website key/ }));

  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(websiteKey.key, expect.anything());
});
