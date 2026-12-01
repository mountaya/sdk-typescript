// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import {
  defaultUnits,
  formatDuration,
  type UnitFormatOptions,
  type Waypoint,
} from "@mountaya/elements/profile";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { WaypointCard } from "./WaypointCard.js";

/** The French a page imported, held at module scope as a host holds it. */
const frenchWords = { fr: frElementsStrings };

afterEach(cleanup);

/** A checkpoint that records a service, a contact and a field of its author's own. */
const refuge: Waypoint = {
  color: "#c92a2a",
  details: {
    amenities: ["water", "constructor"],
    contact: { phone: "+33 4 50 00 00 00" },
    description: "The last hut before the col.",
    properties: [{ key: "bib-check", label: "Bib check", value: "Mandatory" }],
  },
  id: "refuge",
  lngLat: [6.86, 45.83],
  name: "Refuge du Fioux",
};

/** The element a selector names in the mounted card, as one that carries an inline style. */
const mountedElement = (selector: string): HTMLElement => {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) {
    throw new Error(`The card mounted no ${selector}.`);
  }

  return found;
};

const card = (): HTMLElement => mountedElement(".mtya-waypoint-card");

describe("WaypointCard", () => {
  test("states the place: its name, its description and what it records", () => {
    render(<WaypointCard waypoint={refuge} />);

    expect(screen.getByRole("heading", { name: "Refuge du Fioux" })).toBeTruthy();
    expect(screen.getByText("The last hut before the col.")).toBeTruthy();
    expect(screen.getByText("Water")).toBeTruthy();
    expect(screen.getByText("Mandatory")).toBeTruthy();
    expect(screen.getByRole("link", { name: "+33 4 50 00 00 00" })).toBeTruthy();
  });

  test("names a service called after an inherited property by its own name", () => {
    render(<WaypointCard waypoint={refuge} />);

    expect(
      [...document.querySelectorAll(".mtya-waypoint-card-amenity")].map((node) => node.textContent),
    ).toEqual(["Water", "constructor"]);
  });

  test("says so in one line for a place that records nothing", () => {
    render(<WaypointCard waypoint={{ id: "bare", lngLat: [6, 45], name: "Col" }} />);

    expect(document.querySelector(".mtya-waypoint-card-empty")).not.toBeNull();
    expect(document.querySelector(".mtya-waypoint-card-body")).toBeNull();
  });

  test("paints its mark in the place's own colour", () => {
    render(<WaypointCard waypoint={refuge} />);

    expect(
      mountedElement(".mtya-waypoint-card-mark").style.getPropertyValue(
        "--mtya-waypoint-card-mark-color",
      ),
    ).toBe("#c92a2a");
  });
});

describe("WaypointCard fits the page it is placed in", () => {
  test("heads itself at level 3 unless the host's outline asks for another", () => {
    const { rerender } = render(<WaypointCard waypoint={refuge} />);
    expect(screen.getByRole("heading", { level: 3, name: "Refuge du Fioux" })).toBeDefined();

    rerender(<WaypointCard headingLevel={2} waypoint={refuge} />);
    expect(screen.getByRole("heading", { level: 2, name: "Refuge du Fioux" })).toBeDefined();
  });

  test("heads itself at level 3 for a level outside 2 to 6 that no type checked", () => {
    // A script caller's props, which reach the card as written.
    const levels: readonly { readonly headingLevel: 2 | 3 | 4 | 5 | 6 }[] = JSON.parse(
      '[{ "headingLevel": 1 }, { "headingLevel": 7 }, { "headingLevel": 2.5 }]',
    );

    for (const { headingLevel } of levels) {
      const { unmount } = render(<WaypointCard headingLevel={headingLevel} waypoint={refuge} />);
      expect(screen.getByRole("heading", { level: 3, name: "Refuge du Fioux" })).toBeDefined();
      unmount();
    }
  });

  test("writes its figures in the provider's locale when it is given no units", () => {
    const stop: Waypoint = {
      details: { timing: { stopDuration: 900 } },
      id: "stop",
      lngLat: [6, 45],
    };
    const french = formatDuration(900, { ...defaultUnits, language: "fr" });
    expect(french).not.toBe(formatDuration(900, defaultUnits));

    render(
      <MountayaElementsProvider language="fr" translations={frenchWords}>
        <WaypointCard waypoint={stop} />
      </MountayaElementsProvider>,
    );

    expect(card().textContent).toContain(french);
  });
});

describe("WaypointCard takes the provider's tokens", () => {
  test("carries a token stated once on the provider, on its own root", () => {
    // The card assigns its own token block, so a declaration on an ancestor is shadowed. The
    // provider's tokens reach it as every other root takes them: merged into its inline style.
    render(
      <MountayaElementsProvider tokens={{ "--mtya-waypoint-card-mark-size": "48px" }}>
        <WaypointCard waypoint={refuge} />
      </MountayaElementsProvider>,
    );

    expect(card().style.getPropertyValue("--mtya-waypoint-card-mark-size")).toBe("48px");
  });

  test("puts its own style above the provider's token", () => {
    render(
      <MountayaElementsProvider tokens={{ "--mtya-waypoint-card-mark-size": "48px" }}>
        <WaypointCard
          style={{ "--mtya-waypoint-card-mark-size": "24px", maxInlineSize: 320 }}
          waypoint={refuge}
        />
      </MountayaElementsProvider>,
    );

    expect(card().style.getPropertyValue("--mtya-waypoint-card-mark-size")).toBe("24px");
    expect(card().style.maxInlineSize).toBe("320px");
  });

  test("carries no token with no provider", () => {
    render(<WaypointCard waypoint={refuge} />);

    expect(card().getAttribute("style")).toBeNull();
  });
});

describe("WaypointCard names an unnamed place", () => {
  test("heads the card with the unnamed-waypoint wording, never with nothing", () => {
    render(<WaypointCard waypoint={{ id: "w1", lngLat: [6, 45] }} />);

    expect(screen.getByRole("heading").textContent).toBe("Unnamed waypoint");
  });

  test("prefers the name it is handed, then the place's own", () => {
    const { rerender } = render(<WaypointCard name="Water #2" waypoint={refuge} />);

    expect(screen.getByRole("heading").textContent).toBe("Water #2");

    rerender(<WaypointCard waypoint={refuge} />);

    expect(screen.getByRole("heading").textContent).toBe("Refuge du Fioux");
  });

  test("words the fallback through its own strings", () => {
    render(
      <WaypointCard
        strings={{ profile: { unlabelledWaypoint: "Lieu sans nom" } }}
        waypoint={{ id: "w1", lngLat: [6, 45] }}
      />,
    );

    expect(screen.getByRole("heading").textContent).toBe("Lieu sans nom");
  });
});

describe("WaypointCard draws a section only for what the place records", () => {
  const place = (details: NonNullable<Waypoint["details"]>): Waypoint => ({
    details,
    id: "place",
    lngLat: [6.86, 45.83],
    name: "Refuge du Fioux",
  });

  const sectionLabels = (): (string | null)[] =>
    [...document.querySelectorAll(".mtya-waypoint-card-section-label")].map(
      (node) => node.textContent,
    );

  test.each([
    ["services", { amenities: ["water"] }, "Services"],
    ["a timing", { timing: { stopDuration: 600 } }, "Timing"],
    ["a contact line", { contact: { address: "Chemin du Fioux" } }, "Contact"],
    [
      "a photo",
      { media: { photos: [{ url: "https://refuge.example/hut.jpg" }] } },
      "Photos and links",
    ],
    [
      "a link",
      { media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }] } },
      "Photos and links",
    ],
    ["a custom field", { properties: [{ key: "beds", label: "Beds", value: "24" }] }, "Custom"],
  ] as const)("a place that records %s alone draws that section alone", (_what, details, label) => {
    render(<WaypointCard waypoint={place(details)} />);

    expect(sectionLabels()).toEqual([label]);
    expect(document.querySelector(".mtya-waypoint-card-empty")).toBeNull();
  });

  test("a place that records everything draws the sections in one order", () => {
    render(
      <WaypointCard
        waypoint={place({
          amenities: ["water"],
          contact: { address: "Chemin du Fioux" },
          media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }] },
          properties: [{ key: "beds", label: "Beds", value: "24" }],
          timing: { stopDuration: 600 },
        })}
      />,
    );

    expect(sectionLabels()).toEqual([
      "Services",
      "Timing",
      "Contact",
      "Photos and links",
      "Custom",
    ]);
  });

  test("a cut-off with no formatter draws no timing section, since only its caller can spell it", () => {
    render(<WaypointCard waypoint={place({ timing: { cutoffAt: "2026-07-01T10:00:00Z" } })} />);

    expect(sectionLabels()).toEqual([]);
  });

  test("a place whose one fact has no spelling here draws no body, and no line that says it records nothing", () => {
    render(<WaypointCard waypoint={place({ timing: { cutoffAt: "2026-07-01T10:00:00Z" } })} />);

    expect(document.querySelector(".mtya-waypoint-card-body")).toBeNull();
    expect(document.querySelector(".mtya-waypoint-card-empty")).toBeNull();
  });

  test("with the photos hidden, a place of photos and no link draws no heading over nothing", () => {
    render(
      <WaypointCard
        waypoint={place({ media: { photos: [{ url: "https://refuge.example/dorm.jpg" }] } })}
        withPhotos={false}
      />,
    );

    expect(sectionLabels()).toEqual([]);
    expect(document.querySelector(".mtya-waypoint-card-body")).toBeNull();
  });

  test("with the photos hidden, a place of photos and a link draws the section for the link", () => {
    render(
      <WaypointCard
        waypoint={place({
          media: {
            links: [{ label: "Topo", url: "https://refuge.example/topo" }],
            photos: [{ url: "https://refuge.example/dorm.jpg" }],
          },
        })}
        withPhotos={false}
      />,
    );

    expect(sectionLabels()).toEqual(["Photos and links"]);
    expect(document.querySelector(".mtya-waypoint-card-photos")).toBeNull();
  });

  test("states a cut-off through the formatter it is handed", () => {
    render(
      <WaypointCard
        formatCutoffAt={(instant) => `at ${instant.toISOString().slice(11, 16)}`}
        waypoint={place({ timing: { cutoffAt: "2026-07-01T10:00:00Z" } })}
      />,
    );

    expect(sectionLabels()).toEqual(["Timing"]);
    expect(document.querySelector(".mtya-waypoint-card-row-value")?.textContent).toBe("at 10:00");
    expect(document.querySelector(".mtya-waypoint-card-headline")?.textContent).toBe(
      "Cut-off at 10:00",
    );
  });
});

describe("WaypointCard links what a reader can act on", () => {
  const withContact = (contact: NonNullable<NonNullable<Waypoint["details"]>["contact"]>) => (
    <WaypointCard waypoint={{ details: { contact }, id: "place", lngLat: [6.86, 45.83] }} />
  );

  test("a web address opens in a new tab, with no way back to the page that opened it", () => {
    render(
      withContact({ bookingUrl: "https://book.example/fioux", website: "https://refuge.example" }),
    );

    for (const name of ["https://refuge.example", "https://book.example/fioux"]) {
      const link = screen.getByRole("link", { name });

      expect(link.getAttribute("href")).toBe(name);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  test("a phone number and an email are links the device acts on, in the same tab", () => {
    render(withContact({ email: "hut@refuge.example", phone: "+33 4 50 00 00 00" }));
    const phone = screen.getByRole("link", { name: "+33 4 50 00 00 00" });
    const email = screen.getByRole("link", { name: "hut@refuge.example" });

    expect(phone.getAttribute("href")).toBe("tel:+33 4 50 00 00 00");
    expect(email.getAttribute("href")).toBe("mailto:hut@refuge.example");
    expect(phone.hasAttribute("target")).toBe(false);
    expect(email.hasAttribute("rel")).toBe(false);
  });

  test("an address, opening hours and a website that holds no web address are text", () => {
    render(
      withContact({
        address: "Chemin du Fioux",
        openingHours: "June to September",
        website: "javascript:alert(1)",
      }),
    );

    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(screen.getByText("Chemin du Fioux")).toBeTruthy();
    expect(screen.getByText("June to September")).toBeTruthy();
    expect(screen.getByText("javascript:alert(1)")).toBeTruthy();
  });

  test("a custom field is a link only where its author declared a url and it holds a web address", () => {
    render(
      <WaypointCard
        waypoint={{
          details: {
            properties: [
              { format: "url", key: "site", label: "Site", value: "https://refuge.example/beds" },
              { format: "url", key: "script", label: "Script", value: "javascript:alert(1)" },
              { key: "plain", label: "Plain", value: "https://not-declared.example" },
            ],
          },
          id: "place",
          lngLat: [6.86, 45.83],
        }}
      />,
    );
    const links = screen.getAllByRole("link");

    expect(links.map((link) => link.getAttribute("href"))).toEqual(["https://refuge.example/beds"]);
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("javascript:alert(1)").tagName).toBe("SPAN");
    expect(screen.getByText("https://not-declared.example").tagName).toBe("SPAN");
  });
});

describe("WaypointCard shows a place's photos and links", () => {
  const media: Waypoint = {
    details: {
      media: {
        links: [{ label: "Topo", url: "https://refuge.example/topo" }],
        photos: [
          { caption: "The terrace at dusk", url: "https://refuge.example/terrace.jpg" },
          { url: "https://refuge.example/dorm.jpg" },
        ],
      },
    },
    id: "place",
    lngLat: [6.86, 45.83],
  };

  const photos = (): HTMLImageElement[] => [
    ...document.querySelectorAll<HTMLImageElement>(".mtya-waypoint-card-photo"),
  ];

  test("draws each photo with its caption as its alternative text, and none for a photo without one", () => {
    render(<WaypointCard waypoint={media} />);

    expect(photos().map((photo) => [photo.getAttribute("src"), photo.getAttribute("alt")])).toEqual(
      [
        ["https://refuge.example/terrace.jpg", "The terrace at dusk"],
        ["https://refuge.example/dorm.jpg", ""],
      ],
    );
    expect(photos().every((photo) => photo.getAttribute("loading") === "lazy")).toBe(true);
  });

  test("draws each link by its label, opening in a new tab", () => {
    render(<WaypointCard waypoint={media} />);
    const link = screen.getByRole("link", { name: "Topo" });

    expect(link.getAttribute("href")).toBe("https://refuge.example/topo");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test("withPhotos={false} hides the grid and keeps the links", () => {
    render(<WaypointCard waypoint={media} withPhotos={false} />);

    expect(photos()).toEqual([]);
    expect(document.querySelector(".mtya-waypoint-card-photos")).toBeNull();
    expect(screen.getByRole("link", { name: "Topo" })).toBeTruthy();
  });

  test("draws no grid for a place with links and no photo", () => {
    render(
      <WaypointCard
        waypoint={{
          details: { media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }] } },
          id: "place",
          lngLat: [6.86, 45.83],
        }}
      />,
    );

    expect(document.querySelector(".mtya-waypoint-card-photos")).toBeNull();
    expect(document.querySelector(".mtya-waypoint-card-links")).not.toBeNull();
  });

  test("draws no list for a place with photos and no link", () => {
    render(
      <WaypointCard
        waypoint={{
          details: { media: { photos: [{ url: "https://refuge.example/dorm.jpg" }] } },
          id: "place",
          lngLat: [6.86, 45.83],
        }}
      />,
    );

    expect(document.querySelector(".mtya-waypoint-card-links")).toBeNull();
    expect(photos()).toHaveLength(1);
  });
});

describe("WaypointCard reads an address before it links or loads it", () => {
  /** A place that records the media it is handed and nothing else. */
  const placeWith = (media: NonNullable<NonNullable<Waypoint["details"]>["media"]>): Waypoint => ({
    details: { media },
    id: "place",
    lngLat: [6.86, 45.83],
  });

  const linkItems = (): Element[] => [...document.querySelectorAll(".mtya-waypoint-card-links li")];

  test("a media link that holds no web address is its label in text, and draws no anchor", () => {
    render(
      <WaypointCard
        waypoint={placeWith({
          links: [
            { label: "Topo", url: "https://refuge.example/topo" },
            { label: "Page", url: "data:text/html,<p>not the refuge</p>" },
            { label: "Script", url: "javascript:alert(1)" },
            { label: "Notes", url: "ask at the bar" },
          ],
        })}
      />,
    );

    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "https://refuge.example/topo",
    ]);
    expect(linkItems().map((item) => item.textContent)).toEqual([
      "Topo",
      "Page",
      "Script",
      "Notes",
    ]);
    expect(linkItems().map((item) => item.querySelector("a") !== null)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  test("a place whose every media link holds no web address states their labels and no anchor", () => {
    render(
      <WaypointCard
        waypoint={placeWith({ links: [{ label: "Page", url: "data:text/html,<p>x</p>" }] })}
      />,
    );

    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(linkItems().map((item) => item.textContent)).toEqual(["Page"]);
  });

  test("a photo whose address is no web address draws no image", () => {
    render(
      <WaypointCard
        waypoint={placeWith({
          photos: [
            { caption: "The terrace", url: "https://refuge.example/terrace.jpg" },
            { caption: "A page", url: "data:text/html,<p>not a picture</p>" },
            { caption: "A script", url: "javascript:alert(1)" },
            { caption: "Words", url: "the photo on the wall" },
          ],
        })}
      />,
    );

    expect(
      [...document.querySelectorAll("img")].map((photo) => [
        photo.getAttribute("src"),
        photo.getAttribute("alt"),
      ]),
    ).toEqual([["https://refuge.example/terrace.jpg", "The terrace"]]);
  });

  test("a place whose every photo holds no web address draws no grid and no empty section", () => {
    render(
      <WaypointCard
        name="Refuge du Fioux"
        waypoint={placeWith({ photos: [{ url: "data:image/svg+xml,<svg onload=alert(1)>" }] })}
      />,
    );

    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector(".mtya-waypoint-card-photos")).toBeNull();
    expect(document.querySelector(".mtya-waypoint-card-section")).toBeNull();
    // The place records a photo, so the card does not say that it records nothing either.
    expect(document.querySelector(".mtya-waypoint-card-empty")).toBeNull();
  });

  test("an address is linked and loaded as it reads past the white space around it", () => {
    render(
      <WaypointCard
        waypoint={{
          details: {
            media: {
              links: [{ label: "Topo", url: "  https://refuge.example/topo\n" }],
              photos: [{ url: " https://refuge.example/terrace.jpg " }],
            },
            properties: [
              { format: "url", key: "site", label: "Site", value: " https://refuge.example/beds " },
            ],
          },
          id: "place",
          lngLat: [6.86, 45.83],
        }}
      />,
    );

    expect(screen.getByRole("link", { name: "Topo" }).getAttribute("href")).toBe(
      "https://refuge.example/topo",
    );
    expect(
      screen.getByRole("link", { name: "https://refuge.example/beds" }).getAttribute("href"),
    ).toBe("https://refuge.example/beds");
    expect(document.querySelector("img")?.getAttribute("src")).toBe(
      "https://refuge.example/terrace.jpg",
    );
  });
});

describe("WaypointCard takes what its host hands it", () => {
  test("a class beside its own, and the mark of a place with no colour left to the stylesheet", () => {
    render(
      <WaypointCard
        className="report-card"
        waypoint={{ id: "bare", lngLat: [6, 45], name: "Col" }}
      />,
    );

    expect(card().className).toBe("mtya-waypoint-card report-card");
    expect(document.querySelector(".mtya-waypoint-card-mark")?.getAttribute("style")).toBeNull();
  });

  test("the reader's length unit, in a distance a custom field states", () => {
    render(
      <WaypointCard
        units={{ ...defaultUnits, length: "imperial" }}
        waypoint={{
          details: {
            properties: [{ format: "distance", key: "detour", label: "Detour", value: "1609.344" }],
          },
          id: "place",
          lngLat: [6, 45],
        }}
      />,
    );

    expect(document.querySelector(".mtya-waypoint-card-row-value")?.textContent).toBe("1 mi");
  });

  test("the reader's language, in what the timing states", () => {
    // A duration reads no length unit: the language spells its hour and its minute.
    const french: UnitFormatOptions = { ...defaultUnits, language: "fr" };
    const stop = formatDuration(5400, french);
    render(
      <WaypointCard
        units={french}
        waypoint={{ details: { timing: { stopDuration: 5400 } }, id: "place", lngLat: [6, 45] }}
      />,
    );

    expect(stop).not.toBe(formatDuration(5400, defaultUnits));
    expect(document.querySelector(".mtya-waypoint-card-row-value")?.textContent).toBe(stop);
  });
});

describe("WaypointCard follows a formatter that reads its host's state", () => {
  /** A place with no description, so its headline is the sentence its opening hours make. */
  const hut: Waypoint = {
    details: { contact: { openingHours: "8 to 18" } },
    id: "hut",
    lngLat: [6.86, 45.83],
    name: "Hut",
  };

  interface ClockHostProps {
    readonly children?: ReactNode;
    /** Where the host writes its formatter: on the provider above the card, or on the card. */
    readonly on: "element" | "provider";
  }

  /**
   * A host that words the opening hours with a clock it holds in state, in a formatter written
   * in its JSX. With `children`, the card is its caller's element and no render of the host
   * reaches it.
   */
  const ClockHost = ({ children, on }: ClockHostProps) => {
    const [clock, setClock] = useState("12h");
    const strings = {
      waypointCard: { summary: { openingHours: (hours: string) => `Open ${hours} (${clock})` } },
    };

    return (
      <>
        <button onClick={() => setClock("24h")} type="button">
          Switch the clock
        </button>
        {on === "provider" ? (
          <MountayaElementsProvider strings={strings}>
            {children ?? <WaypointCard waypoint={hut} />}
          </MountayaElementsProvider>
        ) : (
          <WaypointCard strings={strings} waypoint={hut} />
        )}
      </>
    );
  };

  const switchTheClock = () => {
    fireEvent.click(screen.getByRole("button", { name: "Switch the clock" }));
  };

  test.each(["provider", "element"] as const)(
    "a formatter written inline on the %s words the state as it stands",
    (on) => {
      render(<ClockHost on={on} />);
      expect(screen.getByText("Open 8 to 18 (12h)")).toBeTruthy();

      switchTheClock();

      expect(screen.queryByText("Open 8 to 18 (12h)")).toBeNull();
      expect(screen.getByText("Open 8 to 18 (24h)")).toBeTruthy();
    },
  );

  test("a card no render of the host reaches follows the provider's formatter all the same", () => {
    // The card is an element of the host's caller, so the host's own render passes it by: what
    // reaches it is the bundle the provider hands down.
    render(
      <ClockHost on="provider">
        <WaypointCard waypoint={hut} />
      </ClockHost>,
    );
    expect(screen.getByText("Open 8 to 18 (12h)")).toBeTruthy();

    switchTheClock();

    expect(screen.getByText("Open 8 to 18 (24h)")).toBeTruthy();
  });
});
