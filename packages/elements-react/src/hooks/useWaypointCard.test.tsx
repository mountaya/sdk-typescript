// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  defaultUnits,
  formatDuration,
  type UnitFormatOptions,
  type WaypointMediaLink,
} from "@mountaya/elements/profile";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { useWaypointCard, type WaypointCardLink } from "./useWaypointCard.js";

afterEach(cleanup);

/** Requires `true`, so a probe that stopped holding fails to compile. */
const proven = <T extends true>(_probe: T): void => {};

/** Whether two types are assignable to one another, each way. */
type SameType<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

describe("useWaypointCard", () => {
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <MountayaElementsProvider>{children}</MountayaElementsProvider>
  );

  test("names each service through the one lookup, an inherited name included", () => {
    const { result } = renderHook(
      () => useWaypointCard({ waypoint: { details: { amenities: ["water", "constructor"] } } }),
      { wrapper },
    );

    expect(result.current.amenities).toEqual([
      { amenity: "water", name: "Water" },
      { amenity: "constructor", name: "constructor" },
    ]);
    expect(result.current.empty).toBe(false);
  });

  test("names a service in the words the call overrides", () => {
    const { result } = renderHook(
      () =>
        useWaypointCard({
          strings: { amenities: { water: "Eau potable" } },
          waypoint: { details: { amenities: ["water"] } },
        }),
      { wrapper },
    );

    expect(result.current.amenities).toEqual([{ amenity: "water", name: "Eau potable" }]);
  });

  test("reports a place that records nothing as empty", () => {
    const { result } = renderHook(() => useWaypointCard({ waypoint: {} }), { wrapper });

    expect(result.current.empty).toBe(true);
    expect(result.current.amenities).toEqual([]);
  });

  test("reports a place with a description and no facts as empty, and still states the description", () => {
    // A card carries the description in its header and its facts in its body. `empty` is about
    // the body, so a renderer draws the sentence and the empty line under it.
    const { result } = renderHook(
      () => useWaypointCard({ waypoint: { details: { description: "  A hut at the col.  " } } }),
      { wrapper },
    );

    expect(result.current.empty).toBe(true);
    expect(result.current.headline).toBe("A hut at the col.");
  });

  test.each([
    ["a service", { amenities: ["water"] }],
    ["a timing", { timing: { stopDuration: 600 } }],
    ["a contact line", { contact: { phone: "+33 4 50 00 00 00" } }],
    ["a photo", { media: { photos: [{ url: "https://refuge.example/hut.jpg" }] } }],
    ["a link", { media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }] } }],
    ["a custom field", { properties: [{ key: "beds", label: "Beds", value: "24" }] }],
  ] as const)("reports a place that records %s as not empty", (_what, details) => {
    const { result } = renderHook(() => useWaypointCard({ waypoint: { details } }), { wrapper });

    expect(result.current.empty).toBe(false);
  });

  test("marks a custom field a link only where its author declared a url and it holds a web address", () => {
    const { result } = renderHook(
      () =>
        useWaypointCard({
          waypoint: {
            details: {
              properties: [
                { format: "url", key: "site", label: "Site", value: " https://refuge.example " },
                { format: "url", key: "script", label: "Script", value: "javascript:alert(1)" },
                { format: "url", key: "mail", label: "Mail", value: "mailto:hut@refuge.example" },
                { format: "url", key: "words", label: "Words", value: "ask at the bar" },
                { key: "plain", label: "Plain", value: "https://not-declared.example" },
              ],
            },
          },
        }),
      { wrapper },
    );

    // The address a renderer anchors is the value past the white space around it.
    expect(result.current.properties.map(({ href, key }) => [key, href])).toEqual([
      ["site", "https://refuge.example"],
      ["script", undefined],
      ["mail", undefined],
      ["words", undefined],
      ["plain", undefined],
    ]);
    // A field that is no link states no `href` member at all, so a spread carries none.
    expect(Object.hasOwn(result.current.properties[1] ?? {}, "href")).toBe(false);
    // The field keeps the label its author gave it, whatever it is rendered as.
    expect(result.current.properties[1]).toMatchObject({ label: "Script" });
  });

  describe("a cut-off, which only its caller can spell", () => {
    const details = { timing: { cutoffAt: "2026-07-01T10:00:00Z", stopDuration: 600 } } as const;
    const formatCutoffAt = (iso: string): string => `at ${iso.slice(11, 16)}`;

    test("is left out of the timing rows and of the headline with no formatter", () => {
      const { result } = renderHook(() => useWaypointCard({ waypoint: { details } }), { wrapper });

      expect(result.current.timing).toEqual([{ label: "Planned stop", value: "10m" }]);
      expect(result.current.headline).toBe("10m stop");
    });

    test("is stated first in the timing rows, and in the headline, with one", () => {
      const { result } = renderHook(
        () => useWaypointCard({ formatCutoffAt, waypoint: { details } }),
        { wrapper },
      );

      expect(result.current.timing).toEqual([
        { label: "Cut-off time", value: "at 10:00" },
        { label: "Planned stop", value: "10m" },
      ]);
      expect(result.current.headline).toBe("Cut-off at 10:00");
    });

    test("alone and with no formatter states no timing and no headline, and the place is not empty", () => {
      const { result } = renderHook(
        () =>
          useWaypointCard({
            waypoint: { details: { timing: { cutoffAt: details.timing.cutoffAt } } },
          }),
        { wrapper },
      );

      expect(result.current.timing).toEqual([]);
      expect(result.current.headline).toBeNull();
      expect(result.current.empty).toBe(false);
    });
  });

  test("hands back the place's photos and links, and an empty list for a place with none", () => {
    const photos = [{ caption: "The terrace", url: "https://refuge.example/hut.jpg" }];
    const links = [{ label: "Topo", url: "https://refuge.example/topo" }];
    const { result } = renderHook(
      () => useWaypointCard({ waypoint: { details: { media: { links, photos } } } }),
      { wrapper },
    );
    const bare = renderHook(() => useWaypointCard({ waypoint: { details: {} } }), { wrapper });

    expect(result.current.photos).toEqual(photos);
    expect(result.current.links).toEqual([
      { href: "https://refuge.example/topo", label: "Topo", url: "https://refuge.example/topo" },
    ]);
    expect(bare.result.current.photos).toEqual([]);
    expect(bare.result.current.links).toEqual([]);
  });

  test("the links and the photos are the answers of the elements' two rules, and the hook derives neither", async () => {
    // A rule planted in `@mountaya/elements/profile` moves the hook with it, which a derivation
    // restated in the hook would not. The hook and its provider are imported again beside the
    // planted rules, because a fresh module registry is what reads them.
    vi.resetModules();
    const asked: (readonly [string, unknown])[] = [];
    const plantedLinks = [{ href: "https://planted.example/", label: "Planted", url: "planted" }];
    const plantedPhotos = [{ url: "https://planted.example/photo.jpg" }];
    vi.doMock("@mountaya/elements/profile", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@mountaya/elements/profile")>();
      const waypointMediaLinks: typeof actual.waypointMediaLinks = (details) => {
        asked.push(["links", details]);

        return plantedLinks;
      };
      const waypointMediaPhotos: typeof actual.waypointMediaPhotos = (details) => {
        asked.push(["photos", details]);

        return plantedPhotos;
      };

      return { ...actual, waypointMediaLinks, waypointMediaPhotos };
    });

    try {
      const provider = await import("../headless/providers/MountayaElementsProvider.js");
      const planted = await import("./useWaypointCard.js");
      const details = {
        media: {
          links: [{ label: "Topo", url: "https://refuge.example/topo" }],
          photos: [{ url: "https://refuge.example/hut.jpg" }],
        },
      };
      const { result } = renderHook(() => planted.useWaypointCard({ waypoint: { details } }), {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <provider.MountayaElementsProvider>{children}</provider.MountayaElementsProvider>
        ),
      });

      expect(result.current.links).toBe(plantedLinks);
      expect(result.current.photos).toBe(plantedPhotos);
      // Each rule is handed the place's details as the hook was.
      expect(asked).toEqual([
        ["links", details],
        ["photos", details],
      ]);
    } finally {
      vi.doUnmock("@mountaya/elements/profile");
      vi.resetModules();
    }
  });

  test("a link of the card is the elements' media link, under the name the card publishes", () => {
    // One declaration: what the rule answers is what the hook's result names.
    proven<SameType<WaypointCardLink, WaypointMediaLink>>(true);
  });

  describe("an address the place records", () => {
    test("is the `href` of a media link only where it is a web address, read past its white space", () => {
      const { result } = renderHook(
        () =>
          useWaypointCard({
            waypoint: {
              details: {
                media: {
                  links: [
                    { label: "Topo", url: " https://refuge.example/topo\n" },
                    { label: "Page", url: "data:text/html,<p>not the refuge</p>" },
                    { label: "Script", url: "javascript:alert(1)" },
                    { label: "Notes", url: "ask at the bar" },
                  ],
                },
              },
            },
          }),
        { wrapper },
      );

      // Every entry is handed back, in the author's order, with the address as written.
      expect(result.current.links.map(({ href, label }) => [label, href])).toEqual([
        ["Topo", "https://refuge.example/topo"],
        ["Page", undefined],
        ["Script", undefined],
        ["Notes", undefined],
      ]);
      expect(result.current.links[0]?.url).toBe(" https://refuge.example/topo\n");
      expect(Object.hasOwn(result.current.links[1] ?? {}, "href")).toBe(false);
    });

    test("is a photo only where it is a web address, and is handed back past its white space", () => {
      const { result } = renderHook(
        () =>
          useWaypointCard({
            waypoint: {
              details: {
                media: {
                  photos: [
                    { caption: "The terrace", url: " https://refuge.example/terrace.jpg " },
                    { caption: "A page", url: "data:text/html,<p>not a picture</p>" },
                    { url: "javascript:alert(1)" },
                    { url: "http://refuge.example/dorm.jpg" },
                  ],
                },
              },
            },
          }),
        { wrapper },
      );

      expect(result.current.photos).toEqual([
        { caption: "The terrace", url: "https://refuge.example/terrace.jpg" },
        { url: "http://refuge.example/dorm.jpg" },
      ]);
      // A place that records a photo no renderer loads still records something.
      expect(result.current.empty).toBe(false);
    });
  });

  describe("the reader's units", () => {
    test("spell a custom field's distance, and spell it again when they change", () => {
      // One details object for every render, so the units are all that changes between two.
      const details = {
        properties: [{ format: "distance", key: "detour", label: "Detour", value: "1609.344" }],
      } as const;
      const { rerender, result } = renderHook(
        (units: UnitFormatOptions) => useWaypointCard({ units, waypoint: { details } }),
        { initialProps: defaultUnits, wrapper },
      );
      expect(result.current.properties[0]?.value).toBe("1.6 km");

      rerender({ ...defaultUnits, length: "imperial" });

      expect(result.current.properties[0]?.value).toBe("1 mi");
    });

    test("spell a stop in the timing rows and in the headline", () => {
      // A duration reads no length unit: the language spells its hour and its minute.
      const french: UnitFormatOptions = { ...defaultUnits, language: "fr" };
      const stop = formatDuration(5400, french);
      const { result } = renderHook(
        () =>
          useWaypointCard({
            units: french,
            waypoint: { details: { timing: { stopDuration: 5400 } } },
          }),
        { wrapper },
      );

      expect(stop).not.toBe(formatDuration(5400, defaultUnits));
      expect(result.current.timing).toEqual([{ label: "Planned stop", value: stop }]);
      expect(result.current.headline).toBe(`${stop} stop`);
    });
  });

  describe("the answer's identity", () => {
    const details = {
      amenities: ["water"],
      timing: { cutoffAt: "2026-07-01T10:00:00Z", stopDuration: 600 },
    } as const;
    const formatCutoffAt = (iso: string): string => iso;

    test("is held across renders over the same details, formatter and words", () => {
      // The waypoint object and the override are written inline, new at every render: what the
      // answer is derived from is the details they carry and what the override says.
      const { rerender, result } = renderHook(
        () =>
          useWaypointCard({
            formatCutoffAt,
            strings: { amenities: { water: "Eau potable" } },
            waypoint: { details },
          }),
        { wrapper },
      );
      const first = result.current;

      rerender();
      rerender();

      expect(result.current).toBe(first);
    });

    test("is a new answer for other details, and for another formatter", () => {
      const inputs: {
        details: typeof details | { readonly amenities: readonly string[] };
        format: (iso: string) => string;
      } = {
        details,
        format: formatCutoffAt,
      };
      const { rerender, result } = renderHook(
        () =>
          useWaypointCard({ formatCutoffAt: inputs.format, waypoint: { details: inputs.details } }),
        { wrapper },
      );
      const first = result.current;

      inputs.details = { amenities: ["water", "toilets"] };
      rerender();
      const second = result.current;

      inputs.format = (iso) => iso.slice(0, 10);
      rerender();

      expect(second).not.toBe(first);
      expect(second.amenities).toHaveLength(2);
      expect(result.current).not.toBe(second);
    });

    test("is a new answer, in the new words, when the words alone change", () => {
      const { rerender, result } = renderHook(
        (water: string) =>
          useWaypointCard({ strings: { amenities: { water } }, waypoint: { details } }),
        { initialProps: "Eau potable", wrapper },
      );
      expect(result.current.amenities).toEqual([{ amenity: "water", name: "Eau potable" }]);

      rerender("Point d'eau");

      expect(result.current.amenities).toEqual([{ amenity: "water", name: "Point d'eau" }]);
    });
  });
});
