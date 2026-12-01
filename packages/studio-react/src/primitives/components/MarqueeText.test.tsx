// @vitest-environment happy-dom

import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MarqueeText } from "./MarqueeText.js";

/**
 * A name that scrolls where it does not fit: the marker and the two custom properties the
 * stylesheet animates by, set only while the text overflows its clip.
 */

afterEach(cleanup);

/** Renders the text with the widths a measure reads: the text's own, and its clip's. */
const mount = (widths: { clip: number; content: number }, className?: string) => {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(widths.content);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(widths.clip);
  const { container } = render(
    <MarqueeText className={className} text="Tour du Mont Blanc">
      <b>Tour du Mont Blanc</b>
    </MarqueeText>,
  );
  const text = container.querySelector<HTMLElement>(".mtya-marquee-text");
  if (text === null) {
    throw new Error("the text is not rendered");
  }

  return { clip: container.querySelector(".mtya-marquee-clip"), text };
};

test("a text past its clip is marked overflowing, with the shift and the duration it scrolls by", () => {
  const { text } = mount({ clip: 200, content: 500 });

  expect(text.getAttribute("data-overflowing")).toBe("true");
  expect(text.style.getPropertyValue("--marquee-shift")).toBe("300px");
  // Sixty pixels a second: three hundred take five.
  expect(text.style.getPropertyValue("--marquee-duration")).toBe("5000ms");
});

test("a text that fits carries no marker and neither property", () => {
  const { text } = mount({ clip: 200, content: 200 });

  expect(text.hasAttribute("data-overflowing")).toBe(false);
  expect(text.style.getPropertyValue("--marquee-shift")).toBe("");
  expect(text.style.getPropertyValue("--marquee-duration")).toBe("");
});

test("renders its children inside the text, inside the clip", () => {
  const { clip, text } = mount({ clip: 200, content: 200 });

  expect(text.querySelector("b")?.textContent).toBe("Tour du Mont Blanc");
  expect(clip?.contains(text)).toBe(true);
});

test("the caller's class reaches the text beside the marquee's own", () => {
  const { text } = mount({ clip: 200, content: 200 }, "host-name");

  expect([...text.classList]).toEqual(["mtya-marquee-text", "host-name"]);
});
