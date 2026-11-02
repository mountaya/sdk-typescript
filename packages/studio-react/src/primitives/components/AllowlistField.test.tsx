// @vitest-environment happy-dom

import { type ComboboxData, MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { allowlistForMode, allowlistMode } from "@mountaya/studio";

import { AllowlistField, type AllowlistVariant } from "./AllowlistField.js";

// The studio's two rules under spies that call through, so a case reads what the field asked
// them and may answer in their place: the field states no reading of a list of its own.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio")>();

  return {
    ...actual,
    allowlistForMode: vi.fn(actual.allowlistForMode),
    allowlistMode: vi.fn(actual.allowlistMode),
  };
});

afterEach(() => {
  vi.mocked(allowlistForMode).mockClear();
  vi.mocked(allowlistMode).mockClear();
});

/**
 * mount renders the field under a bare Mantine provider: the theme a licensee has, rather
 * than this package's own.
 *
 * `env="test"` disables Mantine's transitions so the MultiSelect's portal dropdown mounts its
 * content synchronously; happy-dom does not advance the requestAnimationFrame they schedule.
 */
const mount = (ui: ReactElement) => render(<MantineProvider env="test">{ui}</MantineProvider>);

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

// Mantine's SegmentedControl and the MultiSelect dropdown read matchMedia and
// ResizeObserver; happy-dom omits both.
beforeEach(() => {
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

const DATA: ComboboxData = [
  { label: "Slopes", value: "slopes" },
  { label: "Contours", value: "contours" },
];

const capLabels = { all: "All", none: "None", specific: "Specific" };
const displayLabels = { all: "All", specific: "Specific" };

/**
 * renderCap mounts a cap-variant field with the three-mode labels; renderDisplay
 * mounts a display-variant field with the two-mode labels. Both default to an inert
 * change handler so a derivation-only test does not have to supply one.
 */
const renderCap = (value: string[], onChange = vi.fn()) =>
  mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={onChange}
      value={value}
      variant="cap"
    />,
  );

const renderDisplay = (value: string[], onChange = vi.fn()) =>
  mount(
    <AllowlistField
      data={DATA}
      label="Overlays"
      modeLabels={displayLabels}
      onChange={onChange}
      value={value}
      variant="display"
    />,
  );

/**
 * activeSegment reads the checked radio in the SegmentedControl group, which is the
 * segment the field currently shows as selected.
 */
const activeSegment = (): string => {
  const checked = screen
    .getAllByRole("radio")
    .find((input) => (input as HTMLInputElement).checked) as HTMLInputElement | undefined;

  return checked?.value ?? "";
};

/**
 * multiSelectInput reads the MultiSelect's search input (role combobox because the
 * picker is searchable), whose disabled attribute reflects whether it is gated.
 */
const multiSelectInput = (): HTMLInputElement => screen.getByRole("combobox") as HTMLInputElement;

test("the mode the field shows is the studio rule's reading of the list", () => {
  // A list the rule reads as Specific is shown so, whatever the list holds: the wildcard is
  // spelled by the studio alone.
  vi.mocked(allowlistMode).mockReturnValueOnce("specific");

  renderCap(["*"]);

  expect(allowlistMode).toHaveBeenCalledWith(["*"], "cap");
  expect(activeSegment()).toBe("specific");
  expect(multiSelectInput().disabled).toBe(false);
});

test("the mode a reseed shows is the studio rule's reading as well", () => {
  const view = renderDisplay(["slopes"]);
  vi.mocked(allowlistMode).mockClear();

  view.rerender(
    <MantineProvider env="test">
      <AllowlistField
        data={DATA}
        label="Overlays"
        modeLabels={displayLabels}
        onChange={vi.fn()}
        value={[]}
        variant="display"
      />
    </MantineProvider>,
  );

  expect(allowlistMode).toHaveBeenCalledWith([], "display");
  expect(activeSegment()).toBe("all");
});

test("the list the field emits is the studio rule's writing of the mode", () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);
  vi.mocked(allowlistForMode).mockReturnValueOnce(["written-by-the-rule"]);

  fireEvent.click(screen.getByText("All"));

  expect(allowlistForMode).toHaveBeenLastCalledWith("all", "cap", ["slopes"]);
  expect(onChange).toHaveBeenLastCalledWith(["written-by-the-rule"]);
});

test("a cap field derives All from the wildcard", () => {
  renderCap(["*"]);

  // The wildcard reads as all under both variants; the picker is gated off.
  expect(activeSegment()).toBe("all");
  expect(multiSelectInput().disabled).toBe(true);
});

test("a cap field derives All from the wildcard wherever it sits in the list", () => {
  renderCap(["slopes", "*"]);

  // The server reads "*" anywhere in the cap as permitting everything, so a slug ahead of
  // it does not make the list specific: the field shows All and gates the picker off.
  expect(activeSegment()).toBe("all");
  expect(multiSelectInput().disabled).toBe(true);
});

test("a cap field derives None from an empty list", () => {
  renderCap([]);

  // An empty list is an enforced deny-all for a cap field, so it reads as none.
  expect(activeSegment()).toBe("none");
  expect(multiSelectInput().disabled).toBe(true);
});

test("a cap field derives Specific from a concrete list", () => {
  renderCap(["slopes"]);

  // A concrete list reads as specific and enables the picker.
  expect(activeSegment()).toBe("specific");
  expect(multiSelectInput().disabled).toBe(false);
});

test("a display field derives All from an empty list", () => {
  renderDisplay([]);

  // A display field treats empty as show-all, so an empty list reads as all, and it
  // offers no none segment.
  expect(activeSegment()).toBe("all");
  expect(screen.queryByText("None")).toBeNull();
});

test("a display field derives All from the wildcard", () => {
  renderDisplay(["*"]);

  expect(activeSegment()).toBe("all");
});

test("a display field derives All from the wildcard wherever it sits in the list", () => {
  renderDisplay(["contours", "*"]);

  // A display list holding "*" anywhere offers the whole catalog.
  expect(activeSegment()).toBe("all");
  expect(multiSelectInput().disabled).toBe(true);
});

test("a display field derives Specific from a concrete list", () => {
  renderDisplay(["contours"]);

  expect(activeSegment()).toBe("specific");
  expect(multiSelectInput().disabled).toBe(false);
});

test("a cap field emits the wildcard when All is chosen", () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);

  fireEvent.click(screen.getByText("All"));
  expect(onChange).toHaveBeenLastCalledWith(["*"]);
});

test("a display field emits an empty list when All is chosen", () => {
  const onChange = vi.fn();
  renderDisplay(["contours"], onChange);

  // A display field encodes all as empty (empty already reads as show-all there).
  fireEvent.click(screen.getByText("All"));
  expect(onChange).toHaveBeenLastCalledWith([]);
});

test("a cap field emits an empty list when None is chosen", () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);

  fireEvent.click(screen.getByText("None"));
  expect(onChange).toHaveBeenLastCalledWith([]);
});

test("choosing Specific seeds the picker from the current value", () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);

  // Switch to All (clears the emitted value), then back to Specific: the picker
  // re-seeds from the value the field remembered.
  fireEvent.click(screen.getByText("All"));
  fireEvent.click(screen.getByText("Specific"));
  expect(onChange).toHaveBeenLastCalledWith(["slopes"]);
});

test("the picker is disabled unless the mode is Specific", () => {
  renderCap(["*"]);

  // All mode gates the picker off; switching to Specific enables it.
  expect(multiSelectInput().disabled).toBe(true);
  fireEvent.click(screen.getByText("Specific"));
  expect(multiSelectInput().disabled).toBe(false);
});

test("an external reseed re-derives the segment", () => {
  // A harness swaps the value prop the way a parent does on an org switch or a
  // discarded edit; a bare rerender would drop the providers.
  const Harness = () => {
    const [value, setValue] = useState<string[]>(["slopes"]);

    return (
      <>
        <button onClick={() => setValue(["*"])} type="button">
          reseed
        </button>
        <AllowlistField
          data={DATA}
          label="Allowed overlays"
          modeLabels={capLabels}
          onChange={vi.fn()}
          value={value}
          variant="cap"
        />
      </>
    );
  };
  mount(<Harness />);

  // Seeded from a concrete list, the field starts on Specific; an external swap to
  // the wildcard re-derives it to All.
  expect(activeSegment()).toBe("specific");
  fireEvent.click(screen.getByRole("button", { name: "reseed" }));
  expect(activeSegment()).toBe("all");
});

test("a reseed to a value the field emitted earlier is still a reseed", () => {
  // The parent echoes each emission, then reseeds twice from outside: a discarded edit puts
  // the wildcard back, and an organization whose cap denies everything follows. The second
  // value equals what the field emitted for None before the first reseed, and an emission
  // remembered across a reseed would take it for the field's own echo.
  const Harness = () => {
    const [value, setValue] = useState<string[]>(["slopes"]);

    return (
      <>
        <button onClick={() => setValue(["*"])} type="button">
          discard
        </button>
        <button onClick={() => setValue([])} type="button">
          deny all
        </button>
        <button onClick={() => setValue(["contours"])} type="button">
          one overlay
        </button>
        <AllowlistField
          data={DATA}
          label="Allowed overlays"
          modeLabels={capLabels}
          onChange={setValue}
          value={value}
          variant="cap"
        />
      </>
    );
  };
  mount(<Harness />);

  fireEvent.click(screen.getByText("None"));
  expect(activeSegment()).toBe("none");

  fireEvent.click(screen.getByRole("button", { name: "discard" }));
  expect(activeSegment()).toBe("all");

  fireEvent.click(screen.getByRole("button", { name: "deny all" }));
  expect(activeSegment()).toBe("none");

  // The picker's remembered selection follows a reseed too: Specific opens on the reseeded
  // list and never on one the field held before it.
  fireEvent.click(screen.getByRole("button", { name: "one overlay" }));
  expect(activeSegment()).toBe("specific");
  const pills = Array.from(document.querySelectorAll(".mantine-Pill-label")).map(
    (pill) => pill.textContent,
  );
  expect(pills).toEqual(["Contours"]);
});

test("a mid-edit empty selection does not snap the segment away from Specific", () => {
  // A controlled harness echoes the field's emitted value straight back, the way the
  // wizard and the security card do. Clearing the picker to empty must keep the
  // segment on Specific rather than re-deriving to None.
  const Harness = ({ variant }: { variant: AllowlistVariant }) => {
    const [value, setValue] = useState<string[]>(["slopes"]);

    return (
      <AllowlistField
        data={DATA}
        label="Allowed overlays"
        modeLabels={capLabels}
        onChange={setValue}
        value={value}
        variant={variant}
      />
    );
  };
  mount(<Harness variant="cap" />);

  expect(activeSegment()).toBe("specific");

  // Removing the only pill empties the selection; the segment stays on Specific. The
  // pill's remove control is an aria-hidden button, so it is reached by its class.
  const removePill = document.querySelector<HTMLButtonElement>(".mantine-Pill-remove");
  if (!removePill) {
    throw new Error("expected a pill remove button");
  }

  fireEvent.click(removePill);
  expect(activeSegment()).toBe("specific");
  expect(multiSelectInput().disabled).toBe(false);
});

test("readOnly renders the control inert on its effective mode", () => {
  const onChange = vi.fn();
  mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={onChange}
      readOnly
      value={["slopes"]}
      variant="cap"
    />,
  );

  // A read-only field still shows its effective mode and reads its value inertly.
  expect(activeSegment()).toBe("specific");
  expect(multiSelectInput().readOnly).toBe(true);

  // Clicking a segment cannot change the mode or emit a value.
  fireEvent.click(screen.getByText("All"));
  expect(activeSegment()).toBe("specific");
  expect(onChange).not.toHaveBeenCalled();
});

test("an error shows under the picker, which reads it as its description and marks itself invalid", () => {
  // A refusal answered at an entry of the list (an entry the catalogue no longer holds) is read
  // where the entry is, so the sentence belongs to the picker the reader removes it from.
  mount(
    <AllowlistField
      data={DATA}
      error="The allowlist names an overlay the catalogue no longer holds: avalanche."
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      value={["slopes", "avalanche"]}
      variant="cap"
    />,
  );

  const sentence = screen.getByText(
    "The allowlist names an overlay the catalogue no longer holds: avalanche.",
  );
  expect(multiSelectInput().getAttribute("aria-invalid")).toBe("true");
  expect(multiSelectInput().getAttribute("aria-describedby")?.split(" ")).toContain(sentence.id);
  // The entry the catalogue no longer holds stays on the picker under its own spelling, so the
  // reader can find it and remove it.
  expect(screen.getByText("avalanche")).toBeTruthy();
});

test("with no error the picker is neither described by one nor marked invalid", () => {
  renderCap(["slopes"]);

  expect(multiSelectInput().getAttribute("aria-invalid")).not.toBe("true");
  expect(multiSelectInput().getAttribute("aria-describedby")).toBeNull();
});
