import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { useOpenerFocus } from "./useOpenerFocus.js";

afterEach(cleanup);

/**
 * Dialog is a dialog's shell as a consumer writes one: it calls the hook with its open state and
 * draws the dialog while `shown`. `shown` defaults to `opened`; a shell that fades its dialog out
 * keeps it shown past the close.
 */
const Dialog = ({
  children,
  label,
  opened,
  shown = opened,
}: {
  children: ReactNode;
  label: string;
  opened: boolean;
  shown?: boolean | undefined;
}) => {
  useOpenerFocus(opened);

  // A dialog's focus trap moves the focus inside as it opens, before the hook reads anything
  // again: the opener has been read by then, as the shell rendered open.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown) {
      box.current?.querySelector("button")?.focus();
    }
  }, [shown]);

  return shown ? (
    <div aria-label={label} aria-modal="true" ref={box} role="dialog">
      {children}
    </div>
  ) : null;
};

/** press focuses a control and clicks it, as a pointer or the keyboard does. */
const press = (name: string, role: "button" | "menuitem" = "button"): HTMLElement => {
  const control = screen.getByRole(role, { name });
  control.focus();
  fireEvent.click(control);

  return control;
};

/**
 * handedBack waits out the task the hand-back is scheduled in. A task queued after the close
 * runs after it, so what the focus holds then is what the hook left it on.
 */
const handedBack = async (): Promise<void> => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};

/** Page mounts its dialog while it is open, opened from a button or from a menu's item. */
const Page = () => {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Rename
      </button>
      <button id="row-actions" onClick={() => setMenuOpen(true)} type="button">
        Row actions
      </button>
      {menuOpen ? (
        // The one thing the hook reads of a menu: it names the button that opened it.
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
      {open ? (
        <Dialog label="Rename" opened>
          <button onClick={() => setOpen(false)} type="button">
            Leave
          </button>
        </Dialog>
      ) : null}
    </>
  );
};

test("a dialog mounted while it is open hands the focus back to the button that opened it", async () => {
  render(<Page />);
  const opener = press("Rename");
  expect(screen.getByRole("dialog", { name: "Rename" })).toBeDefined();

  // The dialog's focus trap moves the focus inside it, and the reader leaves from there.
  press("Leave");
  await handedBack();

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("a dialog held mounted and toggled closed hands it back too", async () => {
  const Kept = () => {
    const [open, setOpen] = useState(false);

    return (
      <>
        <button onClick={() => setOpen(true)} type="button">
          Rename
        </button>
        <Dialog label="Rename" opened={open}>
          <button onClick={() => setOpen(false)} type="button">
            Leave
          </button>
        </Dialog>
      </>
    );
  };
  render(<Kept />);
  const opener = press("Rename");
  expect(screen.getByRole("dialog", { name: "Rename" })).toBeDefined();

  press("Leave");
  await handedBack();

  expect(document.activeElement).toBe(opener);

  // And again: a held dialog reads its opener at each opening, not once at mount.
  const again = press("Rename");
  press("Leave");
  await handedBack();

  expect(document.activeElement).toBe(again);
});

test("a dialog that fades out hands the focus back from its own control", async () => {
  // Closed, it stays on the page while it fades, and so does the control that held the focus:
  // that control is about to go, so the focus is handed back from it.
  const Fading = () => {
    const [open, setOpen] = useState(false);
    const [fading, setFading] = useState(false);

    return (
      <>
        <button
          onClick={() => {
            setOpen(true);
            setFading(true);
          }}
          type="button"
        >
          Rename
        </button>
        <Dialog label="Rename" opened={open} shown={open || fading}>
          <button onClick={() => setOpen(false)} type="button">
            Leave
          </button>
        </Dialog>
      </>
    );
  };
  render(<Fading />);
  const opener = press("Rename");

  const leave = press("Leave");
  expect(document.activeElement).toBe(leave);
  await handedBack();

  expect(leave.isConnected).toBe(true);
  expect(document.activeElement).toBe(opener);
});

test("opened from an item of a menu, it hands the focus to the menu's own button", async () => {
  // The item is gone as soon as the menu closes, so there is no going back to it. The menu
  // names its button, and that is where a reader who dismisses the dialog was.
  render(<Page />);
  const actions = press("Row actions");
  press("Rename from the menu", "menuitem");
  expect(screen.queryByRole("menu")).toBeNull();

  press("Leave");
  await handedBack();

  expect(document.activeElement).toBe(actions);
});

test("a dialog that replaces another takes over what the first one was opened from", async () => {
  // A place read, then edited: the second dialog is opened from a control of the first, which
  // leaves with it. Closing the second puts the reader where they were before either.
  const Place = () => {
    const [shown, setShown] = useState<"none" | "read" | "edit">("none");

    return (
      <>
        <button onClick={() => setShown("read")} type="button">
          Col de Voza
        </button>
        {shown === "read" ? (
          <Dialog label="Col de Voza" opened>
            <button onClick={() => setShown("edit")} type="button">
              Edit
            </button>
          </Dialog>
        ) : null}
        {shown === "edit" ? (
          <Dialog label="Edit Col de Voza" opened>
            <button onClick={() => setShown("none")} type="button">
              Leave
            </button>
          </Dialog>
        ) : null}
      </>
    );
  };
  render(<Place />);
  const opener = press("Col de Voza");
  press("Edit");
  expect(screen.getByRole("dialog", { name: "Edit Col de Voza" })).toBeDefined();
  // A reader takes longer than a task to leave: the first dialog's own hand-back has run, and
  // found the focus in the second.
  await handedBack();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Leave" }));

  press("Leave");
  await handedBack();

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("a question that closes with the dialog under it hands the focus to that dialog's opener", async () => {
  // The dialog under the question fades out, so the control the question was opened from is
  // still on the page as both close. Handing the focus to it would leave the reader on a control
  // that is about to go, and then on the page's body.
  const Guarded = () => {
    const [open, setOpen] = useState(false);
    const [asking, setAsking] = useState(false);
    // Once opened, the dialog under the question stays on the page: a closed dialog fades out,
    // and this one is held mid-fade.
    const [fading, setFading] = useState(false);

    return (
      <>
        <button
          onClick={() => {
            setOpen(true);
            setFading(true);
          }}
          type="button"
        >
          Rename
        </button>
        <Dialog label="Rename" opened={open} shown={open || fading}>
          <button onClick={() => setAsking(true)} type="button">
            Leave
          </button>
        </Dialog>
        {asking ? (
          <Dialog label="Unsaved changes" opened>
            <button
              onClick={() => {
                setAsking(false);
                setOpen(false);
              }}
              type="button"
            >
              Discard
            </button>
          </Dialog>
        ) : null}
      </>
    );
  };
  render(<Guarded />);
  const opener = press("Rename");
  const asked = press("Leave");
  expect(screen.getByRole("dialog", { name: "Unsaved changes" })).toBeDefined();

  press("Discard");
  await handedBack();

  expect(document.activeElement).toBe(opener);
  // The control the question was opened from is still there, and was passed over.
  expect(asked.isConnected).toBe(true);
});

test("focus that went somewhere of its own accord is left where it is", async () => {
  render(<Page />);
  press("Rename");
  const search = screen.getByLabelText("Search");

  press("Leave");
  // What the next view, or the dialog that follows, does as this one goes.
  search.focus();
  await handedBack();

  expect(document.activeElement).toBe(search);
});

test("a control the page focused as it closed the dialog keeps the focus", async () => {
  // The page decides where the reader goes next, in the handler that closes the dialog: the
  // field is focused before the dialog has left, and is not one of the dialog's own.
  const Moved = () => {
    const [open, setOpen] = useState(false);

    return (
      <>
        <button onClick={() => setOpen(true)} type="button">
          Rename
        </button>
        <input aria-label="Search" />
        {open ? (
          <Dialog label="Rename" opened>
            <button
              onClick={() => {
                screen.getByLabelText("Search").focus();
                setOpen(false);
              }}
              type="button"
            >
              Search instead
            </button>
          </Dialog>
        ) : null}
      </>
    );
  };
  render(<Moved />);
  press("Rename");

  press("Search instead");
  await handedBack();

  expect(document.activeElement).toBe(screen.getByLabelText("Search"));
});

test("a dialog nothing opened leaves the focus alone", async () => {
  // Opened by the page itself (a link followed, an agent's step), with the focus on the body:
  // there is nothing to go back to, and nothing is focused in its place.
  const Opened = () => {
    const [open, setOpen] = useState(true);

    return (
      <>
        <input aria-label="Search" />
        {open ? (
          <Dialog label="Rename" opened>
            <button onClick={() => setOpen(false)} type="button">
              Leave
            </button>
          </Dialog>
        ) : null}
      </>
    );
  };
  render(<Opened />);

  press("Leave");
  await handedBack();

  expect(document.activeElement).toBe(document.body);
});

test("an opener that has left the page gets nothing in its place", async () => {
  const Gone = () => {
    const [open, setOpen] = useState(false);
    const [buttonShown, setButtonShown] = useState(true);

    return (
      <>
        {buttonShown ? (
          <button onClick={() => setOpen(true)} type="button">
            Rename
          </button>
        ) : null}
        <input aria-label="Search" />
        {open ? (
          <Dialog label="Rename" opened>
            <button
              onClick={() => {
                // The row the dialog was opened from goes with what the dialog did.
                setButtonShown(false);
                setOpen(false);
              }}
              type="button"
            >
              Delete
            </button>
          </Dialog>
        ) : null}
      </>
    );
  };
  render(<Gone />);
  press("Rename");

  press("Delete");
  await handedBack();

  expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  expect(document.activeElement).toBe(document.body);
});
