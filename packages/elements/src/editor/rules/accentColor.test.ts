// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";

import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";
import { accentHexAt, hexColorOf } from "./accentColor.js";

afterEach(() => {
  document.body.replaceChildren();
});

describe("hexColorOf", () => {
  it.each([
    ["#1C7ED6", "#1c7ed6"],
    ["#abc", "#aabbcc"],
    ["rgb(28, 126, 214)", "#1c7ed6"],
    ["rgba(28, 126, 214, 0.5)", "#1c7ed6"],
    ["rgb(28 126 214)", "#1c7ed6"],
    [" #e8590c ", "#e8590c"],
    ["color(srgb 0.172549 0.25098 0.862745)", "#2c40dc"],
    ["color(srgb 1 0.5 0 / 0.4)", "#ff8000"],
  ])("reads %s as %s", (value, hex) => {
    expect(hexColorOf(value)).toBe(hex);
  });

  it.each(["", "tomato", "oklch(0.7 0.1 200)", "#12345"])("reads %j as no colour", (value) => {
    expect(hexColorOf(value)).toBeNull();
  });
});

describe("accentHexAt", () => {
  const mount = (style: string): HTMLElement => {
    const container = document.createElement("div");
    container.setAttribute("style", style);
    document.body.append(container);

    return container;
  };

  it("reads the accent in effect at the element", () => {
    expect(accentHexAt(mount("--mtya-accent: #E8590C"))).toBe("#e8590c");
  });

  it("falls back to the token's default when nothing declares it", () => {
    expect(accentHexAt(mount(""))).toBe(DEFAULT_ACCENT);
  });

  it("leaves no probe behind", () => {
    const container = mount("--mtya-accent: tomato");
    accentHexAt(container);

    expect(container.childElementCount).toBe(0);
  });
});
