import { describe, expect, it } from "vite-plus/test";

import { drawMicroLabel, measureMicroLabel, overlayPalette } from "./draw.js";
import { OVERLAY_FONT_FAMILY } from "./fonts.js";

/**
 * A 2D context that records the text it is asked to draw and to measure, with the letter
 * spacing each was measured under. A character is eight pixels wide, and a tracked one adds its
 * spacing.
 */
const recordingContext = () => {
  const drawn: string[] = [];
  const measured: { spacing: string; text: string }[] = [];
  const context = {
    fillStyle: "",
    fillText: (text: string): void => {
      drawn.push(text);
    },
    font: "",
    letterSpacing: "0px",
    measureText: (text: string): TextMetrics => {
      measured.push({ spacing: context.letterSpacing, text });

      return { width: text.length * (8 + Number.parseFloat(context.letterSpacing)) } as TextMetrics;
    },
    textAlign: "left",
    textBaseline: "alphabetic",
  };

  // The cast states the members above as the whole of the 2D context a micro label touches.
  return { ctx: context as unknown as CanvasRenderingContext2D, drawn, measured, state: context };
};

describe("a micro label", () => {
  it("is measured as it is drawn: in capitals, with its tracking, which it clears afterwards", () => {
    const { ctx, measured, state } = recordingContext();

    const width = measureMicroLabel(ctx, "To go", 1);

    expect(measured).toEqual([{ spacing: "1.40px", text: "TO GO" }]);
    expect(width).toBeCloseTo(5 * (8 + 1.4), 6);
    expect(state.letterSpacing).toBe("0px");
  });

  it("folds to capitals by the rules of the language it is given", () => {
    const { ctx, drawn, measured } = recordingContext();

    drawMicroLabel(ctx, "iptal", 0, 0, 1, "#fff", "left", "tr");
    measureMicroLabel(ctx, "iptal", 1, "tr");

    // Folded with no language, a Turkish label loses the dot of its capital: IPTAL.
    expect(drawn).toEqual(["İPTAL"]);
    expect(measured.map((entry) => entry.text)).toEqual(["İPTAL"]);
  });

  it("folds by no language's rules where none is given, and by English where the tag is none", () => {
    const { ctx, drawn } = recordingContext();

    drawMicroLabel(ctx, "iptal", 0, 0, 1, "#fff");
    drawMicroLabel(ctx, "iptal", 0, 0, 1, "#fff", "left", "not a tag");
    drawMicroLabel(ctx, "à gravir", 0, 0, 1, "#fff", "left", "fr_CA");

    expect(drawn).toEqual(["IPTAL", "IPTAL", "À GRAVIR"]);
  });
});

/**
 * The overlay's tokens, pinned where a design suite cannot see them: a canvas render is not
 * pixel-asserted, so a drift of the accent away from its two dimmed variants, or a regression
 * back to a self-hosted condensed face, fails here.
 */
describe("overlay brand tokens", () => {
  it("paints the ahead ridge and the dot's halo in the accent's own blue, dimmed", () => {
    // One colour at three opacities. The accent is the only one of the three a theme would
    // restate, so the two variants are read off it and never off a second literal.
    const [red, green, blue] = [1, 3, 5].map((start) =>
      Number.parseInt(overlayPalette.accent.slice(start, start + 2), 16),
    );

    expect(overlayPalette.accent).toMatch(/^#[0-9a-f]{6}$/);
    expect(overlayPalette.accentDim).toBe(`rgba(${red}, ${green}, ${blue}, 0.35)`);
    expect(overlayPalette.accentHalo).toBe(`rgba(${red}, ${green}, ${blue}, 0.22)`);
  });

  it("draws its readouts in the product system sans, not a self-hosted condensed face", () => {
    expect(OVERLAY_FONT_FAMILY.startsWith("system-ui")).toBe(true);
    expect(OVERLAY_FONT_FAMILY).not.toContain("Roboto Condensed");
  });

  it("keeps the semantic climb badge (grade danger, not branding)", () => {
    // The slope ramp and the HC badge encode grade danger, not brand, so the reskin
    // leaves them: the climb badge stays the roadbook red.
    expect(overlayPalette.badgeHc).toBe("#dc2626");
  });
});
