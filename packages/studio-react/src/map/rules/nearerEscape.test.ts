// @vitest-environment happy-dom

import { afterEach, expect, test } from "vite-plus/test";

import { keyTakenNearer, watchNearerEscape } from "./nearerEscape.js";

/**
 * Which presses a binding on the window leaves to a surface nearer the reader, read as the
 * window's bubble phase hears them.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

/** pressOn dispatches a key on `target` and answers what a window binding read of it. */
const pressOn = (target: EventTarget, key: string): boolean => {
  let taken: boolean | null = null;
  const onKeyDown = (event: KeyboardEvent): void => {
    taken = keyTakenNearer(event);
  };
  window.addEventListener("keydown", onKeyDown);
  try {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, key }),
    );
  } finally {
    window.removeEventListener("keydown", onKeyDown);
  }
  if (taken === null) {
    throw new Error("the window heard no press");
  }

  return taken;
};

/** element appends an element with the given attributes to the body. */
const element = (tag: string, attributes: Record<string, string>): HTMLElement => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  document.body.append(node);

  return node;
};

test("an Escape on the page is the binding's", () => {
  expect(pressOn(document.body, "Escape")).toBe(false);
});

test("an Escape that closed an open list is the list's, read ahead of the close", () => {
  watchNearerEscape();
  const trigger = element("input", { "aria-expanded": "true", "aria-haspopup": "listbox" });
  trigger.addEventListener("keydown", () => trigger.setAttribute("aria-expanded", "false"));

  expect(pressOn(trigger, "Escape")).toBe(true);
});

test("an Escape on an expanded disclosure, which holds no list, is the binding's", () => {
  const disclosure = element("button", { "aria-expanded": "true" });

  expect(pressOn(disclosure, "Escape")).toBe(false);
});

test("an Escape inside a dialog drawn in a shadow root is the dialog's", () => {
  const host = element("div", {});
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  host.attachShadow({ mode: "open" }).append(dialog);

  expect(pressOn(dialog, "Escape")).toBe(true);
});

test("a key whose default a nearer surface prevented is that surface's, whichever key", () => {
  const search = element("input", {});
  search.addEventListener("keydown", (event) => event.preventDefault());

  expect(pressOn(search, "Enter")).toBe(true);
  expect(pressOn(search, "Escape")).toBe(true);
});

test("a key other than Escape inside a dialog is the binding's", () => {
  const dialog = element("div", { role: "dialog" });

  expect(pressOn(dialog, "Enter")).toBe(false);
});

test.each([
  ["menu", "menuitem"],
  ["listbox", "option"],
])("an Escape on an item of an open %s that closes on it is the list's", (listRole, itemRole) => {
  // A popup's list that holds focus states no trigger on the press's path, and it leaves the
  // page as the press lands.
  watchNearerEscape();
  const list = element("div", { role: listRole });
  const item = document.createElement("button");
  item.setAttribute("role", itemRole);
  list.append(item);
  item.addEventListener("keydown", () => list.remove());

  expect(pressOn(item, "Escape")).toBe(true);
});

test("an Escape inside a studio that a host's dialog holds is the studio's", () => {
  // The dialogs nearer than the studio's root take the key; the one the studio stands in does
  // not.
  const dialog = element("div", { role: "dialog" });
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  const field = document.createElement("input");
  root.append(field);
  dialog.append(root);

  expect(pressOn(field, "Escape")).toBe(false);
});

test("an Escape inside a dialog of the studio's own, within a host's dialog, is its dialog's", () => {
  const hostDialog = element("div", { role: "dialog" });
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  const prompt = document.createElement("div");
  prompt.setAttribute("role", "alertdialog");
  const button = document.createElement("button");
  prompt.append(button);
  root.append(prompt);
  hostDialog.append(root);

  expect(pressOn(button, "Escape")).toBe(true);
});

test("an Escape in the sidenav of a host that a host's dialog holds is the studio's", () => {
  const dialog = element("div", { role: "dialog" });
  const host = document.createElement("div");
  host.className = "mtya-studio";
  const field = document.createElement("input");
  host.append(field);
  dialog.append(host);

  expect(pressOn(field, "Escape")).toBe(false);
});
