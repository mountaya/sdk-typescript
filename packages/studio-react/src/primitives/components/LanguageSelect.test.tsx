// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MapLanguage } from "@mountaya/elements";

import { LanguageSelect } from "./LanguageSelect.js";

/**
 * The picker's two halves and the seam between them: the current language's mark on the closed
 * input, a mark beside every option, the check on the selected row alone, a typed onChange, and
 * the disabled and read-only states, plus the case a consumer who draws no mark at all gets.
 *
 * Mantine's Select reads matchMedia and ResizeObserver, both of which happy-dom omits.
 */
const stubBrowserApis = () => {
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
};

const OPTIONS: readonly { label: string; value: MapLanguage }[] = [
  { label: "English", value: "en" },
  { label: "Français", value: "fr" },
];

/**
 * The mark a consumer supplies. An `<img>` rather than an inline svg, because the selected-row
 * CHECK is an svg, so every assertion below can tell a mark from a check by tag alone, which is
 * what the real bindings look like anyway.
 */
const renderMark = (language: MapLanguage) => (
  <img alt="" aria-hidden="true" data-language={language} src={`/${language}.svg`} />
);

const renderSelect = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

/**
 * The inline style Mantine writes its input custom properties onto. It is the WRAPPER rather
 * than the input element (the input itself carries no style at all), and reading the wrong one
 * is how an assertion about a custom property passes for both answers.
 */
const wrapperStyle = (container: HTMLElement): string =>
  container.querySelector<HTMLElement>("[class*=Input-wrapper]")?.getAttribute("style") ?? "";

beforeEach(() => {
  stubBrowserApis();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LanguageSelect trigger", () => {
  it("renders the current language's mark in the closed input", () => {
    const { container } = renderSelect(
      <LanguageSelect onChange={vi.fn()} options={OPTIONS} renderMark={renderMark} value="en" />,
    );

    // The dropdown is closed, so the trigger's mark is the only one on screen, and it is the
    // CURRENT language's rather than the first option's.
    const marks = container.querySelectorAll("img");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.getAttribute("data-language")).toBe("en");
    // The section is sized on the same spacing token the dropdown's option row uses, which is
    // the whole reason the closed input and the open list line up.
    expect(wrapperStyle(container)).toContain(
      "--input-left-section-width: calc(2 * var(--mantine-spacing-xs) + 18px)",
    );
  });

  it("labels the input for assistive tech when aria-label is supplied", () => {
    renderSelect(
      <LanguageSelect aria-label="Language" onChange={vi.fn()} options={OPTIONS} value="en" />,
    );

    expect(screen.getByRole("combobox", { name: "Language" })).toBeTruthy();
  });
});

describe("LanguageSelect options", () => {
  it("shows a mark beside every option when the dropdown opens", () => {
    renderSelect(
      <LanguageSelect onChange={vi.fn()} options={OPTIONS} renderMark={renderMark} value="en" />,
    );

    fireEvent.click(screen.getByRole("combobox"));

    for (const option of OPTIONS) {
      const row = screen.getByText(option.label).closest<HTMLElement>('[role="option"]');
      expect(row).not.toBeNull();
      expect(row?.querySelector("img")?.getAttribute("data-language")).toBe(option.value);
    }
  });

  it("marks only the selected option with the check", () => {
    renderSelect(
      <LanguageSelect onChange={vi.fn()} options={OPTIONS} renderMark={renderMark} value="en" />,
    );

    fireEvent.click(screen.getByRole("combobox"));

    // The marks are images and the check is an svg, so the selected row is the one carrying an
    // svg and the unselected row is not.
    expect(
      screen.getByText("English").closest<HTMLElement>('[role="option"]')?.querySelector("svg"),
    ).not.toBeNull();
    expect(
      screen.getByText("Français").closest<HTMLElement>('[role="option"]')?.querySelector("svg"),
    ).toBeNull();
  });
});

describe("LanguageSelect without a mark", () => {
  it("is a plain list of names, and leaves no empty section beside them", () => {
    // The defined absence. A language picker that draws nothing beside each name is complete
    // (a flag is a country and a language is not), so the seam's absence must not leave the
    // input padded for a mark that never arrives.
    const { container } = renderSelect(
      <LanguageSelect onChange={vi.fn()} options={OPTIONS} value="en" />,
    );

    fireEvent.click(screen.getByRole("combobox"));

    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(screen.getByText("English")).toBeTruthy();
    expect(screen.getByText("Français")).toBeTruthy();
    // Mantine threads the left section's width into a custom property on the input WRAPPER, so
    // that is where the absence has to be read: with no mark there is no section, and the
    // property is unset rather than reserving room for one that never arrives.
    expect(wrapperStyle(container)).not.toContain("--input-left-section-width");
  });
});

describe("LanguageSelect selection", () => {
  it("fires onChange with the chosen language", () => {
    const onChange = vi.fn();
    renderSelect(
      <LanguageSelect onChange={onChange} options={OPTIONS} renderMark={renderMark} value="en" />,
    );

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByText("Français"));

    expect(onChange).toHaveBeenCalledWith("fr");
  });
});

describe("LanguageSelect disabled", () => {
  it("disables the input when disabled is set", () => {
    const { container } = renderSelect(
      <LanguageSelect disabled onChange={vi.fn()} options={OPTIONS} value="en" />,
    );

    expect(container.querySelector("input[disabled]")).not.toBeNull();
  });
});

describe("LanguageSelect readOnly", () => {
  it("shows the language read-only, legible and not disabled", () => {
    const { container } = renderSelect(
      <LanguageSelect onChange={vi.fn()} options={OPTIONS} readOnly value="fr" />,
    );

    const input = container.querySelector("input[readonly]");
    expect(input).not.toBeNull();
    expect(input?.hasAttribute("disabled")).toBe(false);
    expect((input as HTMLInputElement | null)?.value).toBe("Français");
  });
});
