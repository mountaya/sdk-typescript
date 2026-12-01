// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { displayNameSchema } from "@mountaya/studio";

import { useInlineRename } from "../../headless/hooks/useInlineRename.js";
import { ItineraryHeaderTitle } from "./ItineraryHeaderTitle.js";

/**
 * What this suite owns, beside the published `useInlineRename` that holds the rename machine.
 *
 * The machine's own edges (the latch that stops an Enter commit's blur from cancelling it,
 * blur abandoning rather than saving, an empty or unchanged name writing nothing, a rejected
 * name holding the field open, a lock discarding an open edit) are asserted against the hook
 * directly in its own suite. Restating them here would be the same assertions run through
 * more layers, and they would keep passing if this component stopped using the hook at all.
 *
 * What is left is this component's own contract, which nothing else covers: it renders the
 * name, it opens on double-click, and while editing it renders the field wired to the hook's
 * `inputProps` at the HEADER's type rather than the list rows'. The hook is real rather than
 * mocked, so a component that stopped spreading `inputProps` fails here even though every
 * hook test still passes.
 */

// Built once: a fresh instance per render would push a new context value on every mount.

/**
 * The composition the header performs, with the rename resolved above the title as the host's
 * sidenav resolves it: the machine is the surface's, because both of its entry points (this
 * heading, and the actions menu's Rename item) live there.
 */
const Harness = ({
  locked = false,
  name,
  onCommit,
}: {
  locked?: boolean;
  name: string;
  onCommit: (next: string) => void;
}) => {
  const rename = useInlineRename({
    locked,
    name,
    onCommit,
    validate: (next) => displayNameSchema.safeParse(next).success,
  });

  return <ItineraryHeaderTitle name={name} rename={rename} />;
};

const mount = (name = "Alpine crossing") => {
  const onCommit = vi.fn();
  const view = render(
    <MountayaElementsProvider>
      <MantineProvider>
        <Harness name={name} onCommit={onCommit} />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  const open = () => fireEvent.doubleClick(screen.getByText(name));

  return { onCommit, open, view };
};

/** field is the rename input, found by the aria-label it carries in place of a label. */
const field = (): HTMLInputElement => screen.getByRole("textbox") as HTMLInputElement;

afterEach(cleanup);

test("the heading shows the name and opens the field on a double-click", () => {
  const { open } = mount();

  expect(screen.queryByRole("textbox")).toBeNull();

  open();

  expect(field().value).toBe("Alpine crossing");
});

test("the field renders at the header's own type, not the list rows'", () => {
  // The header is the one caller whose name does not rest at `xs`, and the field has to
  // match it: a name that changes size on the way into edit mode moves the header under
  // the user's cursor. The tokens travel as custom properties on the column.
  const { open, view } = mount();
  open();

  const column = view.container.querySelector(".mantine-Stack-root") as HTMLElement;

  expect(column.style.getPropertyValue("--mtya-rename-fz")).toBe("var(--mantine-font-size-sm)");
  expect(column.style.getPropertyValue("--mtya-rename-fw")).toBe("500");
});

test("the field is wired to the rename, so typing and committing reach the caller", () => {
  // The seam this component actually owns: spreading `inputProps` onto the field. A version
  // that rendered the field and forgot them would still show the right value on open and
  // fail here on the first keystroke.
  const { onCommit, open } = mount();
  open();

  fireEvent.change(field(), { target: { value: "  Haute Route  " } });

  expect(field().value).toBe("  Haute Route  ");

  fireEvent.keyDown(field(), { key: "Enter" });

  expect(onCommit).toHaveBeenCalledExactlyOnceWith("Haute Route");
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a name the shared schema rejects keeps the field open", () => {
  // The reason `validate` is passed at all rather than checked inside `onCommit`: by the
  // time a commit handler runs the field has closed, so the user watches their name vanish.
  const { onCommit, open } = mount();
  open();

  fireEvent.change(field(), { target: { value: "x" } });
  fireEvent.keyDown(field(), { key: "Enter" });

  expect(onCommit).not.toHaveBeenCalled();
  expect(field().value).toBe("x");
});
