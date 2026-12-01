// @vitest-environment happy-dom

import { type ComboboxData, MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { useState } from "react";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vite-plus/test";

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
 * modeSelect reads the select of the field's mode, the first of its comboboxes: the picker of the
 * specific set follows it.
 */
const modeSelect = (): HTMLInputElement => screen.getAllByRole("combobox")[0] as HTMLInputElement;

/** activeMode reads the mode the select shows, by the label it reads. */
const activeMode = (): string =>
  Object.entries(capLabels).find(([, text]) => text === modeSelect().value)?.[0] ?? "";

/**
 * picker reads the MultiSelect's search input (role combobox because the picker is searchable),
 * the second combobox of the field, or null while the mode is not Specific and it is away.
 */
const picker = (): HTMLInputElement | null =>
  (screen.getAllByRole("combobox")[1] as HTMLInputElement | undefined) ?? null;

/**
 * summary reads the picker's one-line summary of its selection, titled with the whole list, or
 * null where the picker holds nothing (or is away).
 */
const summary = (): HTMLElement | null => document.querySelector<HTMLElement>("[title]");

/** uncheck opens the picker's dropdown and clicks a picked entry, which takes it out. */
const uncheck = async (label: string) => {
  const input = picker();
  if (!input) {
    throw new Error("expected the picker of a specific set");
  }

  fireEvent.click(input);
  fireEvent.click(await screen.findByRole("option", { name: label }));
};

/** chooseMode opens the mode select and picks the mode its label names. */
const chooseMode = async (label: string) => {
  fireEvent.click(modeSelect());
  fireEvent.click(await screen.findByRole("option", { name: label }));
};

test("the mode the field shows is the studio rule's reading of the list", () => {
  // A list the rule reads as Specific is shown so, whatever the list holds: the wildcard is
  // spelled by the studio alone.
  vi.mocked(allowlistMode).mockReturnValueOnce("specific");

  renderCap(["*"]);

  expect(allowlistMode).toHaveBeenCalledWith(["*"], "cap");
  expect(activeMode()).toBe("specific");
  expect(picker()?.disabled).toBe(false);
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
  expect(activeMode()).toBe("all");
});

test("the list the field emits is the studio rule's writing of the mode", async () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);
  vi.mocked(allowlistForMode).mockReturnValueOnce(["written-by-the-rule"]);

  await chooseMode("All");

  expect(allowlistForMode).toHaveBeenLastCalledWith("all", "cap", ["slopes"]);
  expect(onChange).toHaveBeenLastCalledWith(["written-by-the-rule"]);
});

test("a cap field derives All from the wildcard", () => {
  renderCap(["*"]);

  // The wildcard reads as all under both variants; the picker of a specific set is away.
  expect(activeMode()).toBe("all");
  expect(picker()).toBeNull();
});

test("a cap field derives All from the wildcard wherever it sits in the list", () => {
  renderCap(["slopes", "*"]);

  // The server reads "*" anywhere in the cap as permitting everything, so a slug ahead of
  // it does not make the list specific: the field shows All and no picker.
  expect(activeMode()).toBe("all");
  expect(picker()).toBeNull();
});

test("a cap field derives None from an empty list", () => {
  renderCap([]);

  // An empty list is an enforced deny-all for a cap field, so it reads as none.
  expect(activeMode()).toBe("none");
  expect(picker()).toBeNull();
});

test("a cap field derives Specific from a concrete list", () => {
  renderCap(["slopes"]);

  // A concrete list reads as specific and shows the picker beside the select, enabled.
  expect(activeMode()).toBe("specific");
  expect(picker()?.disabled).toBe(false);
});

test("a display field derives All from an empty list, and offers no None", async () => {
  renderDisplay([]);

  // A display field treats empty as show-all, so an empty list reads as all, and it
  // offers no none choice.
  expect(activeMode()).toBe("all");
  fireEvent.click(modeSelect());
  expect(await screen.findByRole("option", { name: "Specific" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "None" })).toBeNull();
});

test("a cap field offers None beside All and Specific", async () => {
  renderCap(["slopes"]);

  fireEvent.click(modeSelect());
  const options = await screen.findAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["All", "None", "Specific"]);
});

test("a display field derives All from the wildcard", () => {
  renderDisplay(["*"]);

  expect(activeMode()).toBe("all");
});

test("a display field derives All from the wildcard wherever it sits in the list", () => {
  renderDisplay(["contours", "*"]);

  // A display list holding "*" anywhere offers the whole catalog.
  expect(activeMode()).toBe("all");
  expect(picker()).toBeNull();
});

test("a display field derives Specific from a concrete list", () => {
  renderDisplay(["contours"]);

  expect(activeMode()).toBe("specific");
  expect(picker()?.disabled).toBe(false);
});

test("a cap field emits the wildcard when All is chosen", async () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);

  await chooseMode("All");
  expect(onChange).toHaveBeenLastCalledWith(["*"]);
});

test("a display field emits an empty list when All is chosen", async () => {
  const onChange = vi.fn();
  renderDisplay(["contours"], onChange);

  // A display field encodes all as empty (empty already reads as show-all there).
  await chooseMode("All");
  expect(onChange).toHaveBeenLastCalledWith([]);
});

test("a cap field emits an empty list when None is chosen", async () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);

  await chooseMode("None");
  expect(onChange).toHaveBeenLastCalledWith([]);
});

test("choosing Specific seeds the picker from the current value", async () => {
  const onChange = vi.fn();
  renderCap(["slopes"], onChange);

  // Switch to All (clears the emitted value), then back to Specific: the picker
  // re-seeds from the value the field remembered.
  await chooseMode("All");
  await chooseMode("Specific");
  expect(onChange).toHaveBeenLastCalledWith(["slopes"]);
});

test("the picker shows beside the select only while the mode is Specific", async () => {
  renderCap(["*"]);

  // All needs no list, so only the select shows; Specific adds the picker beside it, named by
  // the field's label as the select is.
  expect(picker()).toBeNull();
  await chooseMode("Specific");
  expect(picker()?.disabled).toBe(false);
  expect(screen.getAllByRole("combobox", { name: "Allowed overlays" })).toHaveLength(2);

  await chooseMode("None");
  expect(picker()).toBeNull();
});

test("an external reseed re-derives the mode", () => {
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
  expect(activeMode()).toBe("specific");
  fireEvent.click(screen.getByRole("button", { name: "reseed" }));
  expect(activeMode()).toBe("all");
});

test("a reseed to a value the field emitted earlier is still a reseed", async () => {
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

  await chooseMode("None");
  expect(activeMode()).toBe("none");

  fireEvent.click(screen.getByRole("button", { name: "discard" }));
  expect(activeMode()).toBe("all");

  fireEvent.click(screen.getByRole("button", { name: "deny all" }));
  expect(activeMode()).toBe("none");

  // The picker's remembered selection follows a reseed too: Specific opens on the reseeded
  // list and never on one the field held before it.
  fireEvent.click(screen.getByRole("button", { name: "one overlay" }));
  expect(activeMode()).toBe("specific");
  expect(summary()?.title).toBe("Contours");
});

test("a mid-edit empty selection does not snap the mode away from Specific", async () => {
  // A controlled harness echoes the field's emitted value straight back, the way the
  // wizard and the security card do. Clearing the picker to empty must keep the
  // mode on Specific rather than re-deriving to None.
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

  expect(activeMode()).toBe("specific");

  // Unchecking the only entry in the dropdown empties the selection; the mode stays on
  // Specific.
  await uncheck("Slopes");
  expect(activeMode()).toBe("specific");
  expect(picker()?.disabled).toBe(false);
});

test("readOnly renders the control inert on its effective mode", async () => {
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
  expect(activeMode()).toBe("specific");
  expect(picker()?.readOnly).toBe(true);

  // The inert select offers no mode to choose, so nothing changes and no value is emitted.
  fireEvent.click(modeSelect());
  await act(async () => {});
  expect(screen.queryAllByRole("option")).toEqual([]);
  expect(activeMode()).toBe("specific");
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
  expect(picker()?.getAttribute("aria-invalid")).toBe("true");
  expect(picker()?.getAttribute("aria-describedby")?.split(" ")).toContain(sentence.id);
  // The entry the catalogue no longer holds stays on the picker under its own spelling, so the
  // reader can find it and remove it.
  expect(screen.getByText("avalanche")).toBeTruthy();
});

test("with no error the picker is neither described by one nor marked invalid", () => {
  renderCap(["slopes"]);

  expect(picker()?.getAttribute("aria-invalid")).not.toBe("true");
  expect(picker()?.getAttribute("aria-describedby")).toBeNull();
});

test("an error with the picker away shows under the select, which reads it as its description", () => {
  // A list the field reads as All while a refusal names one of its entries: the sentence is not
  // lost with the picker, the select states it.
  mount(
    <AllowlistField
      data={DATA}
      error="The allowlist names an overlay the catalogue no longer holds: avalanche."
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      value={["avalanche", "*"]}
      variant="cap"
    />,
  );

  const sentence = screen.getByText(
    "The allowlist names an overlay the catalogue no longer holds: avalanche.",
  );
  expect(picker()).toBeNull();
  expect(modeSelect().getAttribute("aria-invalid")).toBe("true");
  expect(modeSelect().getAttribute("aria-describedby")?.split(" ")).toContain(sentence.id);
});

test("the field's label names the select", () => {
  renderCap(["*"]);

  expect(screen.getByRole("combobox", { name: "Allowed overlays" })).toBe(modeSelect());
});

test("the picker sums its selection up on one line: two names, then the count of the rest", () => {
  // Two entries the catalogue lists, under their labels, and two it no longer lists, under their
  // own spelling: the line names the first two and counts the other two, and its title lists all.
  renderCap(["slopes", "contours", "avalanche", "glacier"]);

  expect(summary()?.textContent).toBe("Slopes, Contours,\u00a0+ 2");
  expect(summary()?.title).toBe("Slopes, Contours, avalanche, glacier");
  expect(document.querySelector(".mantine-Pill-root")).toBeNull();
});

/**
 * measuredLine lays the picker's line out `room` pixels wide, every character of its text ten
 * pixels, as a browser would measure them, for the rest of the test.
 */
const measuredLine = (room: number) => {
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    font: "",
    measureText: (text: string) => ({ width: text.length * 10 }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    // The line is the summary's parent; nothing else has a width the field reads.
    return this.querySelector(":scope > [title]") ? room : 0;
  });
};

test("a line wide enough names every entry whole, with no count", () => {
  measuredLine(400);
  renderCap(["slopes", "contours", "avalanche", "glacier"]);

  expect(summary()?.textContent).toBe("Slopes, Contours, avalanche, glacier");
});

test("a line names as many entries as it holds whole, then counts the rest", () => {
  // "Slopes, Contours, avalanche" and the count of one after it run past 299 pixels (the line
  // less the search field's least width): the third name is counted, not cut.
  measuredLine(300);
  renderCap(["slopes", "contours", "avalanche", "glacier"]);

  expect(summary()?.textContent).toBe("Slopes, Contours,\u00a0+ 2");
});

test("a line too narrow for even one name whole beside the count counts every entry instead", () => {
  measuredLine(100);
  mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      selectionCountLabel={(count) => `${count} selected`}
      value={["slopes", "contours", "avalanche", "glacier"]}
      variant="cap"
    />,
  );

  expect(summary()?.textContent).toBe("4 selected");
  // The names are still read on hover.
  expect(summary()?.title).toBe("Slopes, Contours, avalanche, glacier");
});

test("a name that would fill the line to its last pixel is counted, so no fraction of it is cut", () => {
  // "Slopes" and ", + 3" take 110 pixels, all the line holds once the search field has its
  // least width: the browser lays text out to fractions of a pixel, so that is no room.
  measuredLine(111);
  mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      selectionCountLabel={(count) => `${count} selected`}
      value={["slopes", "contours", "avalanche", "glacier"]}
      variant="cap"
    />,
  );

  expect(summary()?.textContent).toBe("4 selected");
});

test("one entry too long for the line is counted too, rather than cut short", () => {
  measuredLine(50);
  mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      selectionCountLabel={(count) => `${count} selected`}
      value={["contours"]}
      variant="cap"
    />,
  );

  expect(summary()?.textContent).toBe("1 selected");
});

test("with no words to count in, a line too narrow for two names keeps the first, cut short, and the count whole", () => {
  measuredLine(100);
  renderCap(["slopes", "contours", "avalanche", "glacier"]);

  expect(summary()?.textContent).toBe("Slopes,\u00a0+ 3");
  expect(summary()?.title).toBe("Slopes, Contours, avalanche, glacier");
});

test("a selection of two or fewer is named whole, with no count", () => {
  renderCap(["slopes", "contours"]);

  expect(summary()?.textContent).toBe("Slopes, Contours");
});

test("entries are named under their labels in grouped options too", () => {
  mount(
    <AllowlistField
      data={[{ group: "Winter", items: [{ label: "Avalanche risk", value: "avalanche" }] }]}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      value={["avalanche"]}
      variant="cap"
    />,
  );

  expect(summary()?.textContent).toBe("Avalanche risk");
});

test("a typed search takes the summary's place, and a pick brings it back", async () => {
  const Harness = () => {
    const [value, setValue] = useState<string[]>(["slopes"]);

    return (
      <AllowlistField
        data={DATA}
        label="Allowed overlays"
        modeLabels={capLabels}
        onChange={setValue}
        value={value}
        variant="cap"
      />
    );
  };
  mount(<Harness />);

  const input = picker();
  if (!input) {
    throw new Error("expected the picker of a specific set");
  }

  // Mantine reads a change to a field without focus as an autofill, not a search.
  act(() => input.focus());
  fireEvent.change(input, { target: { value: "cont" } });
  expect(summary()).toBeNull();

  fireEvent.click(await screen.findByRole("option", { name: "Contours" }));
  expect(summary()?.textContent).toBe("Slopes, Contours");
});

test("the placeholder prompts only while nothing is picked, focused or not", () => {
  const view = mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      placeholder="Add an overlay"
      value={["slopes"]}
      variant="cap"
    />,
  );

  // Picked entries: the summary holds the line, and no prompt for a first entry sits beside it,
  // even once the picker has focus.
  const input = picker();
  if (!input) {
    throw new Error("expected the picker of a specific set");
  }

  act(() => input.focus());
  expect(input.placeholder).toBe("");
  expect(summary()?.textContent).toBe("Slopes");

  view.unmount();
  mount(
    <AllowlistField
      data={DATA}
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      placeholder="Add an overlay"
      value={["*"]}
      variant="cap"
    />,
  );
  fireEvent.click(modeSelect());
  fireEvent.click(screen.getByRole("option", { name: "Specific" }));
  expect(picker()?.placeholder).toBe("Add an overlay");
});

test("a disabled picker says why in place of what it holds", () => {
  // A caller disables the picker under a placeholder saying why (a catalogue that could not be
  // read): the sentence takes the summary's place, entries picked or not.
  mount(
    <AllowlistField
      data={DATA}
      disabled
      label="Allowed overlays"
      modeLabels={capLabels}
      onChange={vi.fn()}
      placeholder="The catalogue could not be read."
      value={["slopes"]}
      variant="cap"
    />,
  );

  expect(picker()?.placeholder).toBe("The catalogue could not be read.");
  expect(summary()).toBeNull();
});

test("a label node reads as the field's label, mark and all", () => {
  mount(
    <AllowlistField
      data={DATA}
      label={
        <span>
          Allowed overlays <span aria-label="Set by Mountaya" role="img" />
        </span>
      }
      modeLabels={capLabels}
      onChange={vi.fn()}
      value={[]}
      variant="cap"
    />,
  );

  expect(screen.getByText("Allowed overlays")).toBeTruthy();
  expect(screen.getByRole("img", { name: "Set by Mountaya" })).toBeTruthy();
});
