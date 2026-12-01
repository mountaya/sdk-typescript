import { describe, expect, test, vi } from "vite-plus/test";

import { WAYPOINT_AMENITIES } from "@mountaya/elements/icons";

import { poiCategorySchema } from "../../data/contracts/data.js";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
} from "../../edit/rules/draftMetadata.js";
import { waypointDetailLimits } from "../rules/details.js";
import {
  itineraryWaypointsToolContracts,
  waypointContactSchema,
  waypointMediaSchema,
  waypointPropertySchema,
} from "./itinerary.js";

describe("a picked POI's category", () => {
  test("is the studio's one POI vocabulary, the schema the data and search contracts take", () => {
    const seed =
      itineraryWaypointsToolContracts["studio.itinerary.waypoint.editSetPosition"].input.shape
        .poiSeed;

    expect(seed.unwrap().shape.category).toBe(poiCategorySchema);
    expect(seed.safeParse({ category: "HUT", name: "Refuge", sourceFeatureId: null }).success).toBe(
      true,
    );
    expect(
      seed.safeParse({ category: "LIGHTHOUSE", name: "Phare", sourceFeatureId: null }).success,
    ).toBe(false);
  });
});

describe("what a tool's description tells the agent", () => {
  const contracts = Object.entries(itineraryWaypointsToolContracts);

  test("holds no em dash, in any tool", () => {
    // A description is what the agent's manifest carries, so its punctuation is the product's.
    expect(contracts.length).toBeGreaterThan(10);
    expect(
      contracts
        .filter(([, contract]) => contract.description.includes("\u{2014}"))
        .map(([name]) => name),
    ).toEqual([]);
  });

  test("says the cancel closes the waypoint session open when it runs, since it names none", () => {
    const { description, input } =
      itineraryWaypointsToolContracts["studio.itinerary.waypoint.editCancel"];

    // The segment cancel's rule, for the same reason: the verb takes no waypoint id, so which
    // session it closes is decided when its handler runs.
    expect(description).toContain("open when the cancel runs");
    expect(description).toContain("names no waypoint");
    // With no session open the handler still ends the map's edit and asks for the tiles again,
    // so the description claims no more than the session and the lock.
    expect(description).toContain("With none open it closes no session and gives no lock back");
    expect(description).not.toContain("changes nothing");
    expect(Object.keys(input.shape)).toEqual([]);
  });

  test("claims no restore of the saved waypoint for a cancel, which writes none", () => {
    const cancel = itineraryWaypointsToolContracts["studio.itinerary.waypoint.editCancel"];
    const begin = itineraryWaypointsToolContracts["studio.itinerary.waypoint.editBegin"];

    // A draft never reaches the open itinerary, so a cancel puts nothing back over it.
    expect(cancel.description).toContain(
      "discard its draft, which never reached the saved waypoint",
    );
    expect(cancel.description).not.toContain("restoring the saved waypoint");
    expect(begin.description).not.toContain("for cancel restore");
  });

  test("takes no record of the saved waypoint at a begin, which no rule reads", () => {
    const { description, input } =
      itineraryWaypointsToolContracts["studio.itinerary.waypoint.editBegin"];

    // The open itinerary holds the saved waypoint for as long as the edit is open, and a cancel
    // writes nothing back, so a copy handed in at begin is an input nothing consults.
    expect(Object.keys(input.shape).sort()).toEqual([
      "initialColor",
      "initialIcon",
      "initialLngLat",
      "initialName",
      "intent",
      "mode",
      "waypointId",
    ]);
    expect(description).not.toContain("a record of the waypoint as saved");
  });

  test("says when a commit answers that the session is not closed", () => {
    const { description } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.editCommit"];

    expect(description).toContain("Answers `closed`: false when");
    expect(description).toContain("the session stays open on the change");
    // A create's session stays open too, on the waypoint its write saved.
    expect(description).toContain(
      "for a `create` the session then stands for the saved waypoint, as an `update` under the id the API gave it",
    );
  });

  test.each([
    "studio.itinerary.waypoint.editBegin",
    "studio.itinerary.waypoint.editPropose",
  ] as const)("%s says it answers draft-open behind a showing draft surface", (name) => {
    const { description } = itineraryWaypointsToolContracts[name];

    // The proposal is the co-pilot's verb, so a run meets the code and reads it here.
    expect(description).toContain(
      "`draft-open` while the import or the suggest surface shows and it names the itinerary behind it: with no draft staged, or for a waypoint the staged draft does not hold",
    );
  });
});

describe("a place's services", () => {
  test("are bounded by the ceiling the details limits state", () => {
    const { input } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.setDetails"];
    const services = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => WAYPOINT_AMENITIES[index % WAYPOINT_AMENITIES.length],
      );
    const place = { itineraryId: "itin-1", waypointId: "wp-a" };

    expect(waypointDetailLimits.amenities).toBe(30);
    // Distinct services up to the ceiling; one past it is refused whatever it holds.
    const ceiling = waypointDetailLimits.amenities;
    expect(input.safeParse({ ...place, amenities: [...new Set(services(ceiling))] }).success).toBe(
      true,
    );
    const over = input.safeParse({ ...place, amenities: services(ceiling + 1) });
    expect(over.success).toBe(false);
    expect(over.error?.issues.some((issue) => issue.code === "too_big")).toBe(true);
  });
});

describe("a place's own fields", () => {
  const place = { itineraryId: "itin-1", waypointId: "wp-a" };
  const field = (format: "distance" | "duration" | "number" | null, value: string) => ({
    format,
    key: "approach",
    label: "Approach",
    value,
  });

  test.each([
    ["distance", "-5"],
    ["duration", "-90"],
    ["distance", "soon"],
  ] as const)("refuse a %s field that holds %s, naming the value", (format, value) => {
    const { input } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.setDetails"];
    const parsed = input.safeParse({ ...place, properties: [field(format, value)] });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["properties", 0, "value"]);
    expect(parsed.error?.issues[0]?.message.startsWith(`"${value}" is no ${format}: `)).toBe(true);
  });

  test.each([
    ["distance", "1200"],
    ["duration", "0"],
    ["number", "-273.15"],
    [null, "-5"],
    ["distance", ""],
  ] as const)("take a %s field that holds %s", (format, value) => {
    const { input } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.setDetails"];

    expect(input.safeParse({ ...place, properties: [field(format, value)] }).success).toBe(true);
  });
});

describe("a waypoint commit's itinerary", () => {
  test.each([null, undefined, "itin-1"])("takes %s, as the segment commit does", (itineraryId) => {
    const { input } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.editCommit"];

    expect(input.safeParse({ itineraryId, waypointId: "wp-a" }).success).toBe(true);
  });
});

describe("a waypoint name's message", () => {
  test("states the range the display-name constants hold", () => {
    const { input } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.create"];
    const parsed = input.safeParse({
      color: "#fa5252",
      icon: "droplet",
      itineraryId: "itin-1",
      lngLat: [6.5, 45.5],
      mode: "point",
      name: "x",
    });

    expect(parsed.error?.issues[0]?.message).toBe(
      `a waypoint name is ${DISPLAY_NAME_MIN_LENGTH} to ${DISPLAY_NAME_MAX_LENGTH} characters`,
    );
  });
});

/** A character outside the Basic Multilingual Plane: one code point, two UTF-16 units. */
const ASTRAL = "🏔";

/** A contact block with every field cleared, so a test sets only the one it is about. */
const contact = (overrides: Record<string, unknown>) => ({
  address: null,
  booking_url: null,
  email: null,
  opening_hours: null,
  phone: null,
  website: null,
  ...overrides,
});

describe("the waypoint contact the bus accepts", () => {
  test("holds a phone to the contract's shape and its three-digit floor, as the form does", () => {
    // A phone is held to its shape and a digit floor, not to its length alone: a value the form
    // refuses is one the API answers with a 400, and `call the hut` is forty characters or fewer.
    for (const phone of ["+33 4 50 53 00 00", "(04) 50.53-00/00", "112"]) {
      expect(waypointContactSchema.safeParse(contact({ phone })).success, phone).toBe(true);
    }

    for (const phone of ["call the hut", "+((", "12", "-33 4 50 53 00 00"]) {
      expect(waypointContactSchema.safeParse(contact({ phone })).success, phone).toBe(false);
    }
  });

  test("caps a phone at the contract's ceiling", () => {
    const phone = "1".repeat(waypointDetailLimits.phone);

    expect(waypointContactSchema.safeParse(contact({ phone })).success).toBe(true);
    expect(waypointContactSchema.safeParse(contact({ phone: `${phone}1` })).success).toBe(false);
  });

  test("counts an astral-plane character once against a text ceiling, as the contract does", () => {
    // The contract's `maxLength` counts code points: two hundred mountains are an address the API
    // takes, though they are four hundred UTF-16 units.
    const address = ASTRAL.repeat(waypointDetailLimits.address);

    expect(address).toHaveLength(waypointDetailLimits.address * 2);
    expect(waypointContactSchema.safeParse(contact({ address })).success).toBe(true);
    expect(
      waypointContactSchema.safeParse(contact({ address: `${address}${ASTRAL}` })).success,
    ).toBe(false);
  });
});

describe("the web address the bus accepts", () => {
  test("validates on a runtime that has no URL.canParse", () => {
    // Chrome before 120, Safari before 17 and Firefox before 115 have no `URL.canParse`, and
    // every one of them has the constructor.
    class LegacyUrl extends URL {}
    Object.defineProperty(LegacyUrl, "canParse", { value: undefined });
    vi.stubGlobal("URL", LegacyUrl);

    expect(
      waypointContactSchema.safeParse(contact({ website: "https://refuge.example" })).success,
    ).toBe(true);
    expect(waypointContactSchema.safeParse(contact({ website: "https://" })).success).toBe(false);
  });

  test("refuses a scheme in capitals, as the contract's pattern and the API do", () => {
    // A phone keyboard capitalises the first letter of a field, and the contract's pattern is
    // `^https?://` as written: the form shows the error and the save is never sent.
    for (const website of ["Https://refuge.example", "HTTP://refuge.example/hut?beds=12"]) {
      expect(waypointContactSchema.safeParse(contact({ website })).success, website).toBe(false);
    }
  });

  test("refuses what a link would run, and an address with no host to open", () => {
    for (const website of [
      "javascript:alert(1)",
      "JavaScript://refuge.example/%0Aalert(1)",
      "data:text/html,<p>hut</p>",
      "ftp://refuge.example",
      "https:refuge.example",
      "refuge.example",
      "https://",
      "",
    ]) {
      expect(waypointContactSchema.safeParse(contact({ website })).success, website).toBe(false);
    }
  });
});

describe("the waypoint media and fields the bus accepts", () => {
  test("counts an astral-plane character once in a link label", () => {
    const label = ASTRAL.repeat(waypointDetailLimits.linkLabel);
    const link = (text: string) => ({
      links: [{ label: text, url: "https://example.com" }],
      photos: null,
    });

    expect(waypointMediaSchema.safeParse(link(label)).success).toBe(true);
    expect(waypointMediaSchema.safeParse(link(`${label}${ASTRAL}`)).success).toBe(false);
  });

  test("counts an astral-plane character once in a field's value", () => {
    const value = ASTRAL.repeat(waypointDetailLimits.propertyValue);
    const field = (text: string) => ({
      format: null,
      key: "hut-capacity",
      label: "Beds",
      value: text,
    });

    expect(waypointPropertySchema.safeParse(field(value)).success).toBe(true);
    expect(waypointPropertySchema.safeParse(field(`${value}${ASTRAL}`)).success).toBe(false);
  });
});
