import { describe, expect, it } from "vite-plus/test";

import { frElementsStrings } from "../../i18n/fr/rules/fr.js";
import { elementsStrings } from "../../i18n/index.js";
import type { WaypointDetails, WaypointPropertyDetail } from "./sections.js";
import type { UnitFormatOptions } from "./units.js";
import {
  amenityName,
  waypointCard,
  waypointContactRows,
  waypointDeclaresNothing,
  waypointHeadline,
  waypointMediaLinkIsLink,
  waypointMediaLinks,
  waypointMediaPhotos,
  waypointPropertyIsLink,
  waypointPropertyValue,
  waypointSummary,
  waypointTimingRows,
} from "./waypointCard.js";

const copy = elementsStrings.en;
const units: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "percentage",
  temperature: "celsius",
};

const place = (over: Partial<WaypointDetails> = {}): WaypointDetails => ({ ...over });

/** A wall-clock formatter, so the cut-off's instant spelling has something to print with. */
const at = (instant: Date): string => instant.toISOString().slice(11, 16);

const summary = (
  details: WaypointDetails,
  formatCutoffAt?: (instant: Date) => string,
): string | null => waypointSummary(details, copy, units, formatCutoffAt);

describe("waypointSummary", () => {
  it("names the service CATEGORY rather than listing the services", () => {
    // The card repeats the list as glyphed badges directly underneath, in the same order. The
    // word answers what a reader scanning a dozen places is asking (is this one equipped?) and
    // leaves the line's other half for the fact they cannot get at a glance anywhere else.
    expect(summary(place({ amenities: ["water"] }))).toBe("Services");
    expect(summary(place({ amenities: ["water", "hot-meal", "toilets", "showers"] }))).toBe(
      "Services",
    );
  });

  it("adds ONE timing fact, whatever the place carries", () => {
    // A hut can record hours, a cut-off and a planned stop at once, and a line stating every
    // one of them is the inventory this summary exists to not be.
    const everything = place({
      amenities: ["water"],
      contact: { openingHours: "Jun–Sep" },
      timing: { cutoffAt: "2026-08-29T10:30:00Z", stopDuration: 900 },
    });

    expect(summary(everything, at)).toBe("Services · Open Jun–Sep");
  });

  it("falls down the timing order as each fact runs out", () => {
    const timing = { cutoffAt: "2026-08-29T10:30:00Z", stopDuration: 900 };

    expect(summary(place({ timing }), at)).toBe("Cut-off 10:30");
    // Without a formatter the instant cannot be spelled at all, so the stop answers instead.
    expect(summary(place({ timing }))).toBe("15m stop");
    expect(summary(place({ timing: { stopDuration: 900 } }))).toBe("15m stop");
  });

  it("hands the formatter the instant the cut-off names, and writes one naming none as it stands", () => {
    // The formatter reads an instant, never its text, so no two formatters read one text two
    // ways; a text that names no instant has nothing to hand it.
    const handed: unknown[] = [];
    const keep = (instant: Date): string => {
      handed.push(instant);

      return at(instant);
    };

    expect(summary(place({ timing: { cutoffAt: "2026-08-29T12:30:00+02:00" } }), keep)).toBe(
      "Cut-off 10:30",
    );
    expect(handed).toEqual([new Date("2026-08-29T10:30:00Z")]);
    expect(summary(place({ timing: { cutoffAt: "half past ten" } }), keep)).toBe(
      "Cut-off half past ten",
    );
    expect(handed).toHaveLength(1);
  });

  it("states either half on its own", () => {
    expect(summary(place({ amenities: ["water"] }))).toBe("Services");
    expect(summary(place({ contact: { openingHours: "Jun–Sep" } }))).toBe("Open Jun–Sep");
  });

  it("says nothing at all about a place with neither", () => {
    // A line reading "no services · no hours" is a longer way of saying it should not have been
    // drawn, which is what a null lets the header do. A place carrying only a photo or an
    // author's field is that case too: neither is a service and neither is a time.
    expect(summary(place())).toBeNull();
    expect(waypointSummary(undefined, copy, units)).toBeNull();
    expect(summary(place({ amenities: [] }))).toBeNull();
    expect(
      summary(
        place({
          media: { photos: [{ url: "a.jpg" }] },
          properties: [{ format: "text", key: "k", label: "Field", value: "v" }],
        }),
      ),
    ).toBeNull();
  });
});

describe("a stop too short to state", () => {
  it("leaves the summary without a stop clause, never a clause with no figure", () => {
    // A stop of no time, or of under thirty seconds, rounds to no minute. The duration then
    // has no spelling, and a clause built around none reads as a bare word.
    expect(summary(place({ timing: { stopDuration: 0 } }))).toBeNull();
    expect(summary(place({ timing: { stopDuration: 20 } }))).toBeNull();
    expect(summary(place({ amenities: ["water"], timing: { stopDuration: 0 } }))).toBe("Services");
  });

  it("leaves the card without a stop row, never a row with no value", () => {
    expect(waypointTimingRows(place({ timing: { stopDuration: 0 } }), copy, units)).toEqual([]);
    expect(waypointTimingRows(place({ timing: { stopDuration: 20 } }), copy, units)).toEqual([]);
    expect(
      waypointTimingRows(
        place({ timing: { cutoffAt: "2026-08-29T10:30:00Z", stopDuration: 0 } }),
        copy,
        units,
        at,
      ),
    ).toEqual([{ label: copy.waypointCard.cutoff, value: "10:30" }]);
  });
});

describe("waypointHeadline", () => {
  const described = place({ amenities: ["water"], description: "Piped spring, runs all summer." });

  it("prefers what the author WROTE, even over a richer summary", () => {
    expect(waypointHeadline(described, copy, units)).toBe("Piped spring, runs all summer.");
  });

  it("stands the summary in where nobody wrote a sentence", () => {
    expect(waypointHeadline(place({ amenities: ["water"] }), copy, units)).toBe("Services");
    expect(waypointHeadline({ ...described, description: "   " }, copy, units)).toBe("Services");
    expect(waypointHeadline(place({ description: "  " }), copy, units)).toBeNull();
  });
});

describe("the card's labelled rows", () => {
  it("states every timing figure it has, which is what the summary does not", () => {
    const rows = waypointTimingRows(
      place({ timing: { cutoffAt: "2026-08-29T10:30:00Z", stopDuration: 900 } }),
      copy,
      units,
      at,
    );

    expect(rows.map((row) => [row.label, row.value])).toEqual([
      ["Cut-off time", "10:30"],
      ["Planned stop", "15m"],
    ]);

    // An instant with no formatter has no spelling, so the row is not drawn at all rather
    // than drawn holding a raw RFC 3339 string.
    const unformatted = waypointTimingRows(
      place({ timing: { cutoffAt: "2026-08-29T10:30:00Z" } }),
      copy,
      units,
    );

    expect(unformatted).toEqual([]);
  });

  it("carries a scheme on what a reader taps and marks what leaves the page", () => {
    const rows = waypointContactRows(
      place({ contact: { email: "a@b.test", phone: "+41", website: "https://x.test" } }),
      copy,
    );

    expect(rows.map((row) => [row.label, row.href, row.external ?? false])).toEqual([
      ["Phone", "tel:+41", false],
      ["Email", "mailto:a@b.test", false],
      ["Website", "https://x.test", true],
    ]);
  });

  it("prints an author's field by the format they declared", () => {
    expect(
      waypointPropertyValue({ format: "distance", key: "k", label: "L", value: "5000" }, units),
    ).toBe("5 km");
    expect(
      waypointPropertyValue({ format: "duration", key: "k", label: "L", value: "900" }, units),
    ).toBe("15m");
    // Anything the digits do not support prints the text it already is.
    expect(
      waypointPropertyValue({ format: "distance", key: "k", label: "L", value: "soon" }, units),
    ).toBe("soon");
  });
});

describe("an author's number field", () => {
  const beds = (value: string): WaypointPropertyDetail => ({
    format: "number",
    key: "beds",
    label: "Beds",
    value,
  });

  it("groups its digits as the language does, and keeps three decimals", () => {
    expect(waypointPropertyValue(beds("1200"), units)).toBe("1,200");
    expect(waypointPropertyValue(beds("1234.5678"), units)).toBe("1,234.568");
    expect(waypointPropertyValue(beds("-12.5"), units)).toBe("-12.5");
  });

  it("reads a language Intl refuses as the tag it spells with hyphens, as every other row of the card does", () => {
    const posix = waypointPropertyValue(beds("1200"), { ...units, language: "fr_CA" });

    expect(posix).toBe(waypointPropertyValue(beds("1200"), { ...units, language: "fr-CA" }));
    expect(posix).not.toBe("1,200");
    expect(waypointPropertyValue(beds("1200"), { ...units, language: "not a tag" })).toBe("1,200");
  });

  it("states a value that rounds to zero without a sign", () => {
    expect(waypointPropertyValue(beds("-0.0001"), units)).toBe("0");
    expect(waypointPropertyValue(beds("-0"), units)).toBe("0");
  });
});

/**
 * A custom field is the one place an author's free text becomes an `href`, and the card renders
 * on an anonymous embed where the reader has no relationship with whoever authored it. This is
 * the last of the three layers that refuse an executable scheme: the contract's pattern, the
 * server's validator, and this one, because a value reaches a renderer through any of them.
 */
describe("a contact address a reader could act on", () => {
  const rows = (contact: NonNullable<WaypointDetails["contact"]>) =>
    waypointContactRows(place({ contact }), copy);

  it("carries no href for a scheme the browser would execute, and still states the text", () => {
    // The rule a custom field declared `url` is held to. The API refuses such a value on write,
    // and a record that reached the column another way still arrives here.
    expect(
      rows({
        bookingUrl: "data:text/html,<script>alert(1)</script>",
        website: "javascript:alert(1)",
      }),
    ).toEqual([
      { label: copy.waypointCard.website, value: "javascript:alert(1)" },
      { label: copy.waypointCard.booking, value: "data:text/html,<script>alert(1)</script>" },
    ]);
  });

  it("carries no href for an address with nothing to navigate to", () => {
    for (const website of ["refuge.example", "/huts/7", "https://", "ftp://refuge.example", ""]) {
      expect(rows({ website })).toEqual([{ label: copy.waypointCard.website, value: website }]);
    }
  });

  it("anchors an absolute web address, marked as leaving the page", () => {
    expect(
      rows({ bookingUrl: "http://book.example/7", website: " https://refuge.example/ " }),
    ).toEqual([
      {
        external: true,
        href: "https://refuge.example/",
        label: copy.waypointCard.website,
        value: " https://refuge.example/ ",
      },
      {
        external: true,
        href: "http://book.example/7",
        label: copy.waypointCard.booking,
        value: "http://book.example/7",
      },
    ]);
  });
});

describe("waypointPropertyIsLink", () => {
  const property = (format: WaypointPropertyDetail["format"], value: string) => ({
    format,
    key: "booking",
    label: "Booking",
    value,
  });

  it("marks an absolute web address as something to anchor", () => {
    expect(waypointPropertyIsLink(property("url", "https://refuge.test/reserver"))).toBe(true);
    expect(waypointPropertyIsLink(property("url", "  http://refuge.test  "))).toBe(true);
  });

  it("refuses a scheme the browser would EXECUTE, however the field is declared", () => {
    expect(waypointPropertyIsLink(property("url", "javascript:alert(1)"))).toBe(false);
    expect(
      waypointPropertyIsLink(property("url", "data:text/html,<script>alert(1)</script>")),
    ).toBe(false);
  });

  it("refuses an address with nothing to navigate to", () => {
    expect(waypointPropertyIsLink(property("url", "refuge.test"))).toBe(false);
    expect(waypointPropertyIsLink(property("url", "/reserver"))).toBe(false);
    expect(waypointPropertyIsLink(property("url", ""))).toBe(false);
  });

  it("never anchors a field the author declared as something else", () => {
    // A `text` field holding a URL is a URL the author chose not to make a link.
    expect(waypointPropertyIsLink(property("text", "https://refuge.test"))).toBe(false);
    expect(waypointPropertyIsLink(property("number", "https://refuge.test"))).toBe(false);
  });
});

describe("waypointMediaLinkIsLink", () => {
  const link = (url: string) => ({ label: "Topo", url });

  it("reads a media link as a link only where its address is a web address", () => {
    expect(waypointMediaLinkIsLink(link("https://refuge.example/topo"))).toBe(true);
    expect(waypointMediaLinkIsLink(link("data:text/html,<p>not the refuge</p>"))).toBe(false);
    expect(waypointMediaLinkIsLink(link("ask at the bar"))).toBe(false);
  });

  it("refuses a scheme the browser would execute", () => {
    expect(waypointMediaLinkIsLink(link("javascript:alert(2)"))).toBe(false);
  });

  it("reads the address past the white space around it, as the card's other links are read", () => {
    expect(waypointMediaLinkIsLink(link("  http://refuge.example/topo  "))).toBe(true);
  });
});

describe("waypointMediaLinks", () => {
  const topo = { label: "Topo", url: "  https://refuge.example/topo " };
  const notes = { label: "Notes", url: "ask at the bar" };
  const script = { label: "Menu", url: "javascript:alert(2)" };

  it("states every link the place records, in the author's order, with an href where the entry is a link", () => {
    const links = waypointMediaLinks({ media: { links: [notes, topo, script] } });

    expect(links).toEqual([notes, { ...topo, href: "https://refuge.example/topo" }, script]);
  });

  it("keeps the author's url as written beside the href, and hands back the entry itself where it is no link", () => {
    const [first, second] = waypointMediaLinks({ media: { links: [topo, notes] } });

    expect(first?.url).toBe(topo.url);
    expect(second).toBe(notes);
  });

  it("answers no link for a place that records none", () => {
    expect(waypointMediaLinks(undefined)).toEqual([]);
    expect(waypointMediaLinks({})).toEqual([]);
    expect(
      waypointMediaLinks({ media: { photos: [{ url: "https://refuge.example/a.jpg" }] } }),
    ).toEqual([]);
  });
});

describe("waypointMediaPhotos", () => {
  const hut = { caption: "The hut", url: "https://refuge.example/hut.jpg" };
  const padded = { url: "\thttps://refuge.example/col.jpg\n" };

  it("states the photos whose address is a web address, in the author's order, and leaves out every other", () => {
    const photos = waypointMediaPhotos({
      media: {
        photos: [
          hut,
          { url: "javascript:alert(3)" },
          { url: "data:image/svg+xml,<svg onload=alert(4)>" },
          { url: "hut.jpg" },
          padded,
        ],
      },
    });

    expect(photos).toEqual([hut, { url: "https://refuge.example/col.jpg" }]);
  });

  it("hands back the photo itself where its address needs no reading, and keeps the caption of one that does", () => {
    const captioned = { caption: "The col", url: " https://refuge.example/col.jpg" };
    const [first, second] = waypointMediaPhotos({ media: { photos: [hut, captioned] } });

    expect(first).toBe(hut);
    expect(second).toEqual({ caption: "The col", url: "https://refuge.example/col.jpg" });
  });

  it("answers no photo for a place that records none", () => {
    expect(waypointMediaPhotos(undefined)).toEqual([]);
    expect(
      waypointMediaPhotos({ media: { links: [{ label: "Topo", url: "https://a.example" }] } }),
    ).toEqual([]);
  });
});

/**
 * The contract opens a web address with `http://` or `https://` in lower case, and the API
 * refuses the rest. The card reads every address by that one rule, so a value the API would
 * refuse is text on every row.
 */
describe("an address the API refuses", () => {
  const refused = [
    "https:refuge.example",
    "https:/refuge.example",
    "Https://refuge.example",
    "https:///refuge.example",
    "https://exa%6dple.com/",
    "https://refuge.example/\u0007",
  ];

  it("is no link on a contact row", () => {
    for (const website of refused) {
      expect(waypointContactRows(place({ contact: { website } }), copy), website).toEqual([
        { label: copy.waypointCard.website, value: website },
      ]);
    }
  });

  it("is no link in a field declared a url, and no media link", () => {
    for (const value of refused) {
      expect(
        waypointPropertyIsLink({ format: "url", key: "topo", label: "Topo", value }),
        value,
      ).toBe(false);
      expect(waypointMediaLinkIsLink({ label: "Topo", url: value }), value).toBe(false);
    }
  });
});

describe("amenityName", () => {
  it("names a service in the reader's language", () => {
    expect(amenityName(copy.amenities, "water")).toBe(copy.amenities.water);
    expect(amenityName(frElementsStrings.amenities, "water")).toBe(
      frElementsStrings.amenities.water,
    );
  });

  it("prints the value the itinerary carries where the bundle holds no name for it", () => {
    // A deployment newer than the bundle serves a service these strings do not name.
    expect(amenityName(copy.amenities, "ski-lockers")).toBe("ski-lockers");
    expect(amenityName({}, "water")).toBe("water");
  });

  it("reads the table's own entries, never a property an object inherits", () => {
    expect(amenityName(copy.amenities, "constructor")).toBe("constructor");
    expect(amenityName(copy.amenities, "toString")).toBe("toString");
    expect(amenityName(copy.amenities, "__proto__")).toBe("__proto__");
  });
});

describe("waypointDeclaresNothing", () => {
  it("ignores the description, which the header states rather than the body", () => {
    expect(waypointDeclaresNothing(place({ description: "A col." }))).toBe(true);
    expect(waypointDeclaresNothing(place({ amenities: ["water"] }))).toBe(false);
    expect(waypointDeclaresNothing(undefined)).toBe(true);
  });
});

describe("waypointCard", () => {
  it("states every section of a place in the order a card states it, each by its own rule", () => {
    const details = place({
      amenities: ["water", "sauna"],
      contact: { phone: "+39 0165 844080", website: "https://refuge.example" },
      media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }] },
      properties: [
        { format: "url", key: "page", label: "Page", value: " https://refuge.example/page " },
      ],
      timing: { cutoffAt: "2026-08-29T10:30:00Z", stopDuration: 1200 },
    });
    const card = waypointCard(details, copy, units, at);

    // A service with no word is named by its own value.
    expect(card.amenities).toEqual([
      { amenity: "water", name: "Water" },
      { amenity: "sauna", name: "sauna" },
    ]);
    expect(card.timing).toEqual(waypointTimingRows(details, copy, units, at));
    expect(card.contact).toEqual(waypointContactRows(details, copy));
    expect(card.links).toEqual(waypointMediaLinks(details));
    expect(card.photos).toEqual(waypointMediaPhotos(details));
    expect(card.headline).toBe(waypointHeadline(details, copy, units, at));
    expect(card.empty).toBe(false);
    expect(card.properties).toEqual([
      {
        href: "https://refuge.example/page",
        key: "page",
        label: "Page",
        value: " https://refuge.example/page ",
      },
    ]);
  });

  it("states nothing in any section of a place that records nothing", () => {
    expect(waypointCard(undefined, copy, units)).toEqual({
      amenities: [],
      contact: [],
      empty: true,
      headline: null,
      links: [],
      photos: [],
      properties: [],
      timing: [],
    });
  });
});
