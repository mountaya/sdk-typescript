// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { FullscreenModal } from "../../fullscreen/components/FullscreenModal.js";
import { AppModal } from "./AppModal.js";

// The dialog shells hand the focus back to what opened them, through `useOpenerFocus` from
// `@mountaya/elements-react/headless`. The hook's own suite holds its rules over plain dialogs;
// this one holds them over the shells as they mount under Mantine, with Mantine's own return of
// the focus turned off, and through its transitions where a closed dialog fades out.

afterEach(cleanup);

/** A dialog as the package mounts one: there while it is open, gone when it is not. */
const RenameDialog = ({ children, onClose }: { children?: ReactNode; onClose: () => void }) => (
  <AppModal
    closeLabel="Close"
    description="The name a reader sees."
    onClose={onClose}
    opened
    title="Rename"
  >
    <button onClick={onClose} type="button">
      Leave
    </button>
    {children}
  </AppModal>
);

/**
 * A row with a button that opens the dialog, a menu whose item opens it too, and a field beside
 * them. The menu is written out rather than mounted from Mantine's so the test states the one
 * thing the hook reads of it: a menu names the button that opened it.
 */
const Page = ({ surface = "dialog" }: { surface?: "dialog" | "fullscreen" }) => {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <MantineProvider env="test">
      <button onClick={() => setOpen(true)} type="button">
        Rename
      </button>
      <button id="row-actions" onClick={() => setMenuOpen(true)} type="button">
        Row actions
      </button>
      {menuOpen ? (
        <div aria-labelledby="row-actions" role="menu">
          <button
            onClick={() => {
              // The item leaves in the commit that mounts the dialog, as a menu with no closing
              // animation takes it away.
              setMenuOpen(false);
              setOpen(true);
            }}
            role="menuitem"
            type="button"
          >
            Rename from the menu
          </button>
        </div>
      ) : null}
      <input aria-label="Search" />
      {open && surface === "dialog" ? <RenameDialog onClose={() => setOpen(false)} /> : null}
      {open && surface === "fullscreen" ? (
        <FullscreenModal ariaLabel="Export as video" onClose={() => setOpen(false)}>
          <button onClick={() => setOpen(false)} type="button">
            Leave
          </button>
        </FullscreenModal>
      ) : null}
    </MantineProvider>
  );
};

/** press focuses a control and clicks it, as a pointer or the keyboard does. */
const press = (name: string, role: "button" | "menuitem" = "button"): HTMLElement => {
  const control = screen.getByRole(role, { name });
  control.focus();
  fireEvent.click(control);

  return control;
};

/** leave moves the focus into the dialog, as its focus trap does, and dismisses it from there. */
const leave = (): void => {
  press("Leave");
};

test("a dialog mounted while it is open hands the focus back to the button that opened it", async () => {
  render(<Page />);
  const opener = press("Rename");
  await screen.findByRole("dialog", { name: "Rename" });

  leave();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(opener));
});

test("a full-screen surface hands it back as a dialog does", async () => {
  render(<Page surface="fullscreen" />);
  const opener = press("Rename");
  await screen.findByRole("dialog", { name: "Export as video" });

  leave();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(opener));
});

test("opened from an item of a menu, it hands the focus to the menu's own button", async () => {
  // The item is gone as soon as the menu closes, so there is no going back to it. The menu
  // names its button, and that is where a reader who dismisses the dialog was.
  render(<Page />);
  const actions = press("Row actions");
  press("Rename from the menu", "menuitem");
  await screen.findByRole("dialog", { name: "Rename" });
  expect(screen.queryByRole("menu")).toBeNull();

  leave();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(actions));
});

test("a dialog that stays mounted hands the focus back when it closes", async () => {
  // The other way a dialog is held: always there, opened and closed by its prop.
  const Kept = () => {
    const [open, setOpen] = useState(false);

    return (
      <MantineProvider env="test">
        <button onClick={() => setOpen(true)} type="button">
          Rename
        </button>
        <AppModal
          closeLabel="Close"
          description="The name a reader sees."
          onClose={() => setOpen(false)}
          opened={open}
          title="Rename"
        >
          <button onClick={() => setOpen(false)} type="button">
            Leave
          </button>
        </AppModal>
      </MantineProvider>
    );
  };
  render(<Kept />);
  const opener = press("Rename");
  await screen.findByRole("dialog", { name: "Rename" });

  leave();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(opener));
});

test("a dialog that replaces another takes over what the first one was opened from", async () => {
  // A place read, then edited: the second dialog is opened from a control of the first, which
  // leaves with it. Closing the second puts the reader where they were before either.
  const Place = () => {
    const [shown, setShown] = useState<"none" | "read" | "edit">("none");

    return (
      <MantineProvider env="test">
        <button onClick={() => setShown("read")} type="button">
          Col de Voza
        </button>
        {shown === "read" ? (
          <AppModal
            closeLabel="Close"
            description="A pass."
            onClose={() => setShown("none")}
            opened
            title="Col de Voza"
          >
            <button onClick={() => setShown("edit")} type="button">
              Edit
            </button>
          </AppModal>
        ) : null}
        {shown === "edit" ? (
          <FullscreenModal ariaLabel="Edit Col de Voza" onClose={() => setShown("none")}>
            <button onClick={() => setShown("none")} type="button">
              Leave
            </button>
          </FullscreenModal>
        ) : null}
      </MantineProvider>
    );
  };
  render(<Place />);
  const opener = press("Col de Voza");
  await screen.findByRole("dialog", { name: "Col de Voza" });
  press("Edit");
  await screen.findByRole("dialog", { name: "Edit Col de Voza" });

  leave();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(opener));
});

test("a question that closes with the dialog under it leaves the focus to that dialog's opener", async () => {
  // The dialog under the question stays mounted and fades out, so the control the question was
  // opened from is still on the page as both close. Handing the focus to it would leave the
  // reader on a control that is about to go, and then on the page's body.
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  const Guarded = () => {
    const [open, setOpen] = useState(false);
    const [asking, setAsking] = useState(false);

    return (
      // Transitions left on: a closed dialog is still in the document while it fades.
      <MantineProvider>
        <button onClick={() => setOpen(true)} type="button">
          Rename
        </button>
        <AppModal
          closeLabel="Close"
          description="The name a reader sees."
          onClose={() => setAsking(true)}
          opened={open}
          title="Rename"
        >
          <button onClick={() => setAsking(true)} type="button">
            Leave
          </button>
        </AppModal>
        {asking ? (
          <AppModal
            closeLabel="Close"
            description="Discarding clears the changes you were making."
            onClose={() => setAsking(false)}
            opened
            title="Unsaved changes"
          >
            <button
              onClick={() => {
                setAsking(false);
                setOpen(false);
              }}
              type="button"
            >
              Discard
            </button>
          </AppModal>
        ) : null}
      </MantineProvider>
    );
  };
  render(<Guarded />);
  const opener = press("Rename");
  await screen.findByRole("dialog", { name: "Rename" });
  const asked = press("Leave");
  await screen.findByRole("dialog", { name: "Unsaved changes" });

  press("Discard");

  await waitFor(() => expect(document.activeElement).toBe(opener));
  // The control the question was opened from is still there, and was passed over.
  expect(asked.isConnected).toBe(true);
});

test("focus that went somewhere of its own accord is left where it is", async () => {
  render(<Page />);
  press("Rename");
  await screen.findByRole("dialog", { name: "Rename" });
  const search = screen.getByLabelText("Search");

  leave();
  // What the next page, or the dialog that follows, does as this one goes.
  search.focus();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Past the task the hand-back waits for.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(document.activeElement).toBe(search);
});

test("a control the page focused as it closed the dialog keeps the focus", async () => {
  // The page decides where the reader goes next, in the handler that closes the dialog: the
  // field is focused before the dialog has left, and is not one of the dialog's own.
  const Moved = () => {
    const [open, setOpen] = useState(false);

    return (
      <MantineProvider env="test">
        <button onClick={() => setOpen(true)} type="button">
          Rename
        </button>
        <input aria-label="Search" />
        {open ? (
          <AppModal
            closeLabel="Close"
            description="The name a reader sees."
            onClose={() => setOpen(false)}
            opened
            title="Rename"
          >
            <button
              onClick={() => {
                screen.getByLabelText("Search").focus();
                setOpen(false);
              }}
              type="button"
            >
              Search instead
            </button>
          </AppModal>
        ) : null}
      </MantineProvider>
    );
  };
  render(<Moved />);
  press("Rename");
  await screen.findByRole("dialog", { name: "Rename" });

  press("Search instead");

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(document.activeElement).toBe(screen.getByLabelText("Search"));
});

test("a dialog nothing opened, or whose opener is gone, leaves the focus alone", async () => {
  // Opened by the page itself (a link followed, an agent's step), with the focus on the body:
  // there is nothing to go back to, and nothing is focused in its place.
  const Opened = () => {
    const [open, setOpen] = useState(true);

    return (
      <MantineProvider env="test">
        <input aria-label="Search" />
        {open ? <RenameDialog onClose={() => setOpen(false)} /> : null}
      </MantineProvider>
    );
  };
  render(<Opened />);
  await screen.findByRole("dialog", { name: "Rename" });

  leave();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(document.activeElement).toBe(document.body);
});
