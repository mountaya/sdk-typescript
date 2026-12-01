// @vitest-environment happy-dom

import { expect, test } from "vite-plus/test";

import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";
import {
  buildMiniBearingMarkerElement,
  MINI_BEARING_ROTATOR_DATA,
  profileMarkerIconKey,
} from "./markerElements.js";

test("the bearing arrow's disc takes the host's accent, and the accent's default where none is set", () => {
  const marker = buildMiniBearingMarkerElement();
  const rotator = marker.querySelector<HTMLElement>(`[${MINI_BEARING_ROTATOR_DATA}]`);

  expect(rotator?.style.backgroundColor).toBe(`var(--mtya-accent, ${DEFAULT_ACCENT})`);
  expect(marker.style.pointerEvents).toBe("none");
});

test("a profile pin's key changes with every member that changes what is painted", () => {
  const glyph = { background: "#fff", color: "#000", glyph: "flag" } as const;

  expect(profileMarkerIconKey(null)).toBe("plain");
  expect(profileMarkerIconKey(glyph)).toBe(profileMarkerIconKey({ ...glyph }));
  for (const changed of [
    { ...glyph, rotate: 90 },
    { ...glyph, background: "#eee" },
    { ...glyph, color: "#111" },
    { ...glyph, glyph: "camp" },
  ]) {
    expect(profileMarkerIconKey(changed)).not.toBe(profileMarkerIconKey(glyph));
  }
  expect(profileMarkerIconKey({ background: "#fff", color: "#000", url: "/hike.svg" })).toBe(
    "url:/hike.svg|#fff|#000",
  );
});
