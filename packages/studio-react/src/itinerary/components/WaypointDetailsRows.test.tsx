// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { PropertyDraft } from "@mountaya/studio";
import { waypointPropertyValueMatchesFormat } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import { PropertyRows } from "./WaypointDetailsRows.js";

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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** One custom field of the format a case is about. */
const field = (format: PropertyDraft["format"], value = ""): PropertyDraft => ({
  format,
  key: "field-1",
  label: "Field",
  rowId: "row-1",
  value,
});

/**
 * mount renders the custom-field rows over state of its own, as the details editor holds them,
 * and hands back what the rows last reported.
 */
const mount = (initial: PropertyDraft) => {
  const reported: { current: PropertyDraft[] } = { current: [initial] };

  const Rows = () => {
    const [properties, setProperties] = useState<PropertyDraft[]>([initial]);

    return (
      <PropertyRows
        disabled={false}
        onChange={(next) => {
          reported.current = next;
          setProperties(next);
        }}
        properties={properties}
      />
    );
  };

  render(
    <MantineProvider env="test">
      <Rows />
    </MantineProvider>,
  );

  return { value: () => reported.current[0]?.value };
};

const valueField = () => screen.getByLabelText("Value of field 1") as HTMLInputElement;

/** What the field held and showed after one key. */
interface Keystroke {
  readonly shown: string;
  readonly stored: string | undefined;
}

/**
 * typeKeys types a text one key at a time, as a reader does, and lists what was stored and
 * shown after each key.
 *
 * The input reports the TEXT, and no number, for a trailing separator, a trailing zero after
 * it and a leading decimal zero, so a value set whole never meets what a key-by-key one does.
 */
const typeKeys = (text: string, value: () => string | undefined): Keystroke[] => {
  const trace: Keystroke[] = [];
  for (let end = 1; end <= text.length; end += 1) {
    fireEvent.change(valueField(), { target: { value: text.slice(0, end) } });
    trace.push({ shown: valueField().value, stored: value() });
  }

  return trace;
};

test("a number field stores the decimal that was typed", () => {
  const { value } = mount(field("number"));

  fireEvent.change(valueField(), { target: { value: "3.5" } });

  expect(value()).toBe("3.5");
});

test("a distance field stores the meters that were typed, decimals included", () => {
  const { value } = mount(field("distance"));

  fireEvent.change(valueField(), { target: { value: "12.25" } });

  expect(value()).toBe("12.25");
});

test("a lone minus sign is never stored as NaN", () => {
  // The first key of a negative number is no number yet. Whatever the field holds meanwhile,
  // it is not the text a failed conversion spells.
  const { value } = mount(field("number"));

  fireEvent.change(valueField(), { target: { value: "-" } });

  expect(value()).not.toBe("NaN");
  expect(Number.isNaN(Number(value()))).toBe(value() !== "");

  fireEvent.change(valueField(), { target: { value: "-5" } });

  expect(value()).toBe("-5");
});

test("a duration field is typed in minutes and stored in whole seconds", () => {
  const { value } = mount(field("duration"));

  fireEvent.change(valueField(), { target: { value: "15" } });
  expect(value()).toBe("900");

  fireEvent.change(valueField(), { target: { value: "1.5" } });
  expect(value()).toBe("90");
});

test("a minute and a half typed key by key is ninety seconds, and the field shows what was typed", () => {
  const { value } = mount(field("duration"));

  // The separator is a key on the way to the half minute: what is stored stays a count of
  // seconds, never the minutes' own text, and the field keeps the separator.
  expect(typeKeys("1.5", value)).toEqual([
    { shown: "1 min", stored: "60" },
    { shown: "1. min", stored: "60" },
    { shown: "1.5 min", stored: "90" },
  ]);
});

test("a zero typed after the separator of a duration is stored in seconds like every other key", () => {
  const { value } = mount(field("duration"));

  expect(typeKeys("1.05", value)).toEqual([
    { shown: "1 min", stored: "60" },
    { shown: "1. min", stored: "60" },
    { shown: "1.0 min", stored: "60" },
    { shown: "1.05 min", stored: "63" },
  ]);
});

test("a number typed key by key is stored and shown as it was typed", () => {
  const { value } = mount(field("number"));

  expect(typeKeys("1.05", value)).toEqual([
    { shown: "1", stored: "1" },
    { shown: "1.", stored: "1." },
    { shown: "1.0", stored: "1.0" },
    { shown: "1.05", stored: "1.05" },
  ]);
});

test("a number deleted back to its separator keeps the separator", () => {
  const { value } = mount(field("number"));

  typeKeys("1.5", value);
  fireEvent.change(valueField(), { target: { value: "1." } });

  expect(valueField().value).toBe("1.");
});

test("a duration deleted back to its separator keeps the separator", () => {
  // The separator is a key on the way to another decimal. A field that dropped it would turn the
  // next key into tens of minutes.
  const { value } = mount(field("duration"));

  typeKeys("1.5", value);
  fireEvent.change(valueField(), { target: { value: "1." } });

  expect(valueField().value).toBe("1. min");
  expect(value()).toBe("60");
});

test("a duration that is no whole number of seconds shows what was typed, then the seconds it kept", () => {
  // A minute and a hundredth is 60.6 seconds, stored as 61. While the reader types, the field
  // holds their text. Once they leave it, it spells what is stored, to the hundredth of a minute,
  // which reads back to the same count of seconds.
  const { value } = mount(field("duration"));

  expect(typeKeys("1.01", value).at(-1)).toEqual({ shown: "1.01 min", stored: "61" });

  fireEvent.blur(valueField());

  expect(valueField().value).toBe("1.02 min");
  expect(value()).toBe("61");
});

test("a stored duration is shown in minutes to the hundredth, which reads back to its seconds", () => {
  mount(field("duration", "61"));

  expect(valueField().value).toBe("1.02 min");
});

test.each(["duration", "distance"] as const)("a %s field takes no minus sign", (format) => {
  // A stop lasts no negative time and a place is no negative distance away. The key is refused,
  // so the field never holds the "-0" a negative decimal passes through.
  const { value } = mount(field(format));

  fireEvent.change(valueField(), { target: { value: "-" } });
  expect(valueField().value).not.toContain("-");

  fireEvent.change(valueField(), { target: { value: "-0" } });
  expect(valueField().value).not.toContain("-");

  fireEvent.change(valueField(), { target: { value: "-5" } });
  expect(valueField().value).not.toContain("-");
  expect(Number(value())).toBeGreaterThanOrEqual(0);
});

test.each([
  ["distance", "-5", "-5 m"],
  ["duration", "-90", "-1.5 min"],
] as const)(
  "a %s another writer stored negative is shown with its sign, and refused",
  (format, stored, shown) => {
    // A caller of the API or a collaborator can leave one, which the format refuses. A field that
    // dropped the sign would show a value the place does not hold, so it shows the sign and says
    // the value does not match, and the save waits for the reader to correct it.
    expect(waypointPropertyValueMatchesFormat(stored, format)).toBe(false);

    const { value } = mount(field(format, stored));

    expect(value()).toBe(stored);
    expect(valueField().value).toBe(shown);
    expect(screen.getByText(studioStrings.en.waypointDetails.valueFormatInvalid)).toBeTruthy();
  },
);

test("a distance stored negative is corrected in its field, which then takes no minus sign", () => {
  const { value } = mount(field("distance", "-5"));

  // The sign is a key the field holds for as long as its value carries one: the reader deletes
  // back through it, and types the distance the place is at.
  fireEvent.change(valueField(), { target: { value: "-" } });
  expect(valueField().value).toBe("-");
  expect(value()).toBe("-");

  fireEvent.change(valueField(), { target: { value: "" } });
  expect(value()).toBe("");

  fireEvent.change(valueField(), { target: { value: "-5" } });
  expect(valueField().value).not.toContain("-");
  expect(value()).toBe("5");
});

test("a duration stored negative is retyped as the minutes the stop lasts", () => {
  const { value } = mount(field("duration", "-90"));

  fireEvent.change(valueField(), { target: { value: "1.5" } });

  expect(valueField().value).toBe("1.5 min");
  expect(value()).toBe("90");
});

test("a number too small for a plain spelling is shown in base ten", () => {
  // The text of such a number is its exponent spelling ("1e-7"), which the format accepts and
  // an input cannot show as typed.
  const { value } = mount(field("number"));

  fireEvent.change(valueField(), { target: { value: "0.0000001" } });

  expect(waypointPropertyValueMatchesFormat(value() ?? "", "number")).toBe(true);
  expect(valueField().value).toBe("0.0000001");
});

test.each([
  ["number", "0x10"],
  ["duration", "0x3c"],
  ["distance", "0b11"],
] as const)(
  "a %s another writer stored as %j, outside the base-ten grammar, is never read as a number",
  (format, stored) => {
    // The API reads a number field by the base-ten grammar, which neither spelling meets, though
    // the runtime's own `Number` reads a hexadecimal or a binary one. Read that way, the field
    // would show a number the place does not hold, and a duration would store its seconds.
    expect(waypointPropertyValueMatchesFormat(stored, format)).toBe(false);

    const { value } = mount(field(format, stored));

    expect(value()).toBe(stored);
    expect(valueField().value).not.toMatch(/^(16|1 min|3 m)$/);
    expect(screen.getByText(studioStrings.en.waypointDetails.valueFormatInvalid)).toBeTruthy();
  },
);

test("a stored decimal is shown as it is stored", () => {
  mount(field("number", "3.5"));

  expect(valueField().value).toBe("3.5");
});

test("a date field fills its cell, as the other formats' fields do", () => {
  // Every control of a custom field is a cell of one grid, whatever its format: the grid sizes
  // the cell, and no control sizes itself. A date field sized to its content would be a few
  // pixels wider or narrower with each spelling of the instant it holds.
  mount(field("date", "2026-07-14T08:30:00.000Z"));

  const cell = valueField().closest(".mtya-pe-entry-field");

  expect(cell).not.toBeNull();
  expect(cell?.parentElement?.classList.contains("mtya-pe-entry")).toBe(true);
});

test("each control of a custom field wears its word, and the label comes before the key", () => {
  // A placeholder says what goes in a control only until something does. The label leads,
  // since it is the half an author thinks in, and the key it is looked up by follows.
  mount(field("text", "Mandatory"));

  const card = valueField().closest(".mtya-pe-entry") as HTMLElement;
  const words = [...card.querySelectorAll("label")].map((label) => label.textContent);

  expect(words).toEqual(["Label", "Key", "Value", "Format"]);
});
