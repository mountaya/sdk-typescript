import { describe, expect, test, vi } from "vite-plus/test";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { DESCRIPTION_MAX_LENGTH } from "../../edit/rules/draftMetadata.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import { enStrings } from "../../strings/rules/en.js";
import { type WaypointDetailsForm, waypointDetailsForm, waypointSavePlan } from "./detailsSave.js";

/**
 * What a save of one waypoint sends, in which order, and when its form counts as changed.
 *
 * The waypoint under test is a hut that is named, described and reachable by telephone, so each
 * verb of a save has a saved value to move away from.
 */
const hut = (over: Partial<ItineraryWaypoint> = {}): ItineraryWaypoint => ({
  amenities: ["water"],
  color: "#2f9e44",
  contact: {
    address: null,
    booking_url: null,
    email: null,
    opening_hours: null,
    phone: "+33 4 50 12 34 56",
    website: "https://refuge.example",
  },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "Open from June",
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "hut",
  id: "wp-a",
  itinerary_id: "itin-1",
  media: null,
  mode: "poi",
  name: "Refuge",
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
  ...over,
});

/** The form of the hut as it opens, with the members a case moves. */
const opened = (over: Partial<WaypointDetailsForm> = {}): WaypointDetailsForm => ({
  ...waypointDetailsForm(hut()),
  ...over,
});

/** The names of a plan's dispatches, in the order they are sent. */
const sent = (form: WaypointDetailsForm, waypoint = hut()): string[] =>
  waypointSavePlan("itin-1", waypoint, form).steps.map((step) => step.name);

describe("waypointDetailsForm", () => {
  test("opens on the place as it is saved", () => {
    const form = waypointDetailsForm(hut());

    expect(form).toMatchObject({
      color: "#2f9e44",
      description: "Open from June",
      icon: "hut",
      name: "Refuge",
    });
    expect(form.details).toMatchObject({
      phone: "+33 4 50 12 34 56",
      website: "https://refuge.example",
    });
  });

  test("opens a place with no name, no line, no glyph and no colour on empty fields and the default colour", () => {
    const form = waypointDetailsForm(
      hut({ color: null, description: null, icon: null, name: null }),
    );

    expect(form).toMatchObject({
      color: DEFAULT_WAYPOINT_COLOR,
      description: "",
      icon: null,
      name: "",
    });
  });
});

describe("waypointSavePlan, for a form nothing moved in", () => {
  test("reads as unchanged, refuses nothing, and sends nothing", () => {
    const plan = waypointSavePlan("itin-1", hut(), opened());

    expect(plan.changed).toBe(false);
    expect(plan.refusal).toBeNull();
    // Each verb goes out only where a value it writes moved, the details too: a field sent back
    // as it was opened would replace a collaborator's change made since.
    expect(plan.steps).toEqual([]);
  });

  test("mints no row key, however often it is asked", () => {
    const waypoint = hut({
      media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }], photos: [] },
    });
    const form = waypointDetailsForm(waypoint);
    const next = vi.spyOn(studioSeamAbsences.ids, "next");

    try {
      for (let ask = 0; ask < 10; ask += 1) {
        waypointSavePlan("itin-1", waypoint, form);
      }

      // The plan is asked at every change of a form, and the saved side's rows are compared by
      // what they hold, never by a key.
      expect(next).not.toHaveBeenCalled();
    } finally {
      next.mockRestore();
    }
  });

  test("reads a form opened twice as unchanged, whatever keys its rows were minted", () => {
    const waypoint = hut({
      media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }], photos: [] },
    });

    // Two reads of one waypoint mint two sets of row keys, which are no part of what is saved.
    expect(waypointSavePlan("itin-1", waypoint, waypointDetailsForm(waypoint)).changed).toBe(false);
  });
});

describe("waypointSavePlan, the order of a save", () => {
  test("sends the name, the glyph and the colour that moved, in that order, then the details", () => {
    const plan = waypointSavePlan(
      "itin-1",
      hut(),
      opened({
        color: "#e03131",
        description: "Open from July",
        icon: "camping",
        name: "  Refuge du Lac  ",
      }),
    );

    expect(plan.changed).toBe(true);
    expect(plan.steps).toEqual([
      {
        input: { itineraryId: "itin-1", name: "Refuge du Lac", waypointId: "wp-a" },
        name: "studio.itinerary.waypoint.rename",
      },
      {
        input: { icon: "camping", itineraryId: "itin-1", waypointId: "wp-a" },
        name: "studio.itinerary.waypoint.setIcon",
      },
      {
        input: { color: "#e03131", itineraryId: "itin-1", waypointId: "wp-a" },
        name: "studio.itinerary.waypoint.recolor",
      },
      {
        input: { description: "Open from July", itineraryId: "itin-1", waypointId: "wp-a" },
        name: "studio.itinerary.waypoint.setDetails",
      },
    ]);
  });

  test("builds every step as an input its verb's contract takes", () => {
    const plan = waypointSavePlan(
      "itin-1",
      hut(),
      opened({ color: "#e03131", icon: "camping", name: "Refuge du Lac" }),
    );

    for (const step of plan.steps) {
      expect(studioToolContracts[step.name].input.safeParse(step.input).success, step.name).toBe(
        true,
      );
    }
  });

  test.each([
    ["the name", { name: "Refuge du Lac" }, "studio.itinerary.waypoint.rename"],
    ["the glyph", { icon: "camping" as const }, "studio.itinerary.waypoint.setIcon"],
    ["the colour", { color: "#e03131" }, "studio.itinerary.waypoint.recolor"],
  ])("sends one identity verb when %s alone moved, and no details", (_title, moved, verb) => {
    expect(sent(opened(moved))).toEqual([verb]);
  });

  test("sends the details members that moved alone, beside the place's ids", () => {
    const form = opened();
    const plan = waypointSavePlan("itin-1", hut(), {
      ...form,
      details: { ...form.details, amenities: ["water", "toilets"] },
    });

    // Each member a save names replaces its stored value whole, so a member left as it opened
    // is left out.
    expect(plan.steps).toEqual([
      {
        input: { amenities: ["water", "toilets"], itineraryId: "itin-1", waypointId: "wp-a" },
        name: "studio.itinerary.waypoint.setDetails",
      },
    ]);
  });

  test("sends the line trimmed, and an emptied line as a clear", () => {
    const details = (description: string) =>
      waypointSavePlan("itin-1", hut(), opened({ description })).steps.at(-1)?.input;

    expect(details("  Closed in winter ")).toMatchObject({ description: "Closed in winter" });
    expect(details("   ")).toMatchObject({ description: null });
  });
});

describe("waypointSavePlan, over a place a collaborator changed since the form opened", () => {
  /** The hut as a collaborator left it: renamed, recoloured, redescribed and with no telephone. */
  const changedSince = (): ItineraryWaypoint =>
    hut({
      color: "#1971c2",
      contact: {
        address: null,
        booking_url: null,
        email: null,
        opening_hours: null,
        phone: null,
        website: "https://refuge.example",
      },
      description: "Open all year",
      name: "Refuge du Col",
    });

  test("reads a form the reader left untouched as unchanged, and sends nothing", () => {
    const plan = waypointSavePlan("itin-1", changedSince(), opened());

    expect(plan.changed).toBe(false);
    expect(plan.steps).toEqual([]);
  });

  test("sends the details member the reader moved, and not the one the collaborator moved", () => {
    const form = opened();
    const plan = waypointSavePlan("itin-1", changedSince(), {
      ...form,
      details: { ...form.details, amenities: ["water", "toilets"] },
    });

    // The form still holds the telephone it opened on; sending the contact would restore it.
    expect(plan.steps).toEqual([
      {
        input: { amenities: ["water", "toilets"], itineraryId: "itin-1", waypointId: "wp-a" },
        name: "studio.itinerary.waypoint.setDetails",
      },
    ]);
  });

  test("sends the identity verb the reader moved, and no rename over the collaborator's name", () => {
    expect(sent(opened({ icon: "camping" }), changedSince())).toEqual([
      "studio.itinerary.waypoint.setIcon",
    ]);
  });

  test("sends a value the reader moved over the one the collaborator wrote to it", () => {
    const form = opened();
    const plan = waypointSavePlan("itin-1", changedSince(), {
      ...form,
      details: { ...form.details, phone: "+33 4 50 00 00 00" },
    });

    expect(plan.steps.at(-1)?.input).toMatchObject({
      contact: { phone: "+33 4 50 00 00 00" },
    });
  });
});

describe("waypointSavePlan, what counts as a change", () => {
  test("reads an emptied name on a named point of interest as no change, and writes none: one is never unnamed", () => {
    const plan = waypointSavePlan("itin-1", hut(), opened({ name: "   " }));

    expect(plan.changed).toBe(false);
    expect(plan.refusal).toBeNull();
    expect(plan.steps).toEqual([]);
  });

  test("reads an emptied name on a named point as a change, and sends the rename that clears it", () => {
    const point = hut({ mode: "point" });
    const plan = waypointSavePlan("itin-1", point, {
      ...waypointDetailsForm(point),
      name: "   ",
    });

    expect(plan.changed).toBe(true);
    expect(plan.refusal).toBeNull();
    expect(plan.steps[0]).toEqual({
      input: { itineraryId: "itin-1", name: null, waypointId: "wp-a" },
      name: "studio.itinerary.waypoint.rename",
    });
    expect(plan.steps.map((step) => step.name)).toEqual(["studio.itinerary.waypoint.rename"]);
    // The clear is an input the verb's contract takes.
    for (const step of plan.steps) {
      expect(studioToolContracts[step.name].input.safeParse(step.input).success, step.name).toBe(
        true,
      );
    }
  });

  test("reads an empty name on a point saved with none as no change", () => {
    const unnamed = hut({ mode: "point", name: null });
    const plan = waypointSavePlan("itin-1", unnamed, waypointDetailsForm(unnamed));

    expect(plan.changed).toBe(false);
    expect(plan.steps).toEqual([]);
  });

  test("reads white space around the saved name and the saved line as no change", () => {
    const plan = waypointSavePlan(
      "itin-1",
      hut(),
      opened({ description: " Open from June ", name: " Refuge " }),
    );

    expect(plan.changed).toBe(false);
  });

  test.each([
    ["a line", { description: "Closed in winter" }],
    ["a colour", { color: "#e03131" }],
    ["a glyph", { icon: "camping" as const }],
    ["a name", { name: "Refuge du Lac" }],
  ])("reads %s that moved as a change", (_title, moved) => {
    expect(waypointSavePlan("itin-1", hut(), opened(moved)).changed).toBe(true);
  });

  test("reads a detail that moved as a change", () => {
    const form = opened();

    expect(
      waypointSavePlan("itin-1", hut(), {
        ...form,
        details: { ...form.details, phone: "+33 4 50 00 00 00" },
      }).changed,
    ).toBe(true);
  });

  test("reads the default colour over a place saved with none as no change", () => {
    const uncoloured = hut({ color: null });

    expect(waypointSavePlan("itin-1", uncoloured, waypointDetailsForm(uncoloured)).steps).toEqual(
      [],
    );
  });

  test("sends no glyph the picker cannot offer, and reads it as no change", () => {
    // An end flag is a glyph the tiles draw and no reader picks.
    const plan = waypointSavePlan("itin-1", hut(), opened({ icon: "flag-end" }));

    expect(plan.changed).toBe(false);
    expect(plan.steps).toEqual([]);
  });
});

describe("waypointSavePlan, what withholds a save", () => {
  const withDetails = (details: Partial<WaypointDetailsForm["details"]>): WaypointDetailsForm => {
    const form = opened({ color: "#e03131", name: "Refuge du Lac" });

    return { ...form, details: { ...form.details, ...details } };
  };

  test.each([
    ["a name of one character", opened({ name: "R" }), "nameInvalid"],
    [
      "a line over the ceiling",
      opened({ description: "a".repeat(DESCRIPTION_MAX_LENGTH + 1) }),
      "descriptionInvalid",
    ],
    ["a telephone number that is none", withDetails({ phone: "soon" }), "phoneInvalid"],
    ["an email address that is none", withDetails({ email: "marie" }), "emailInvalid"],
    ["a website that is no web address", withDetails({ website: "refuge.example" }), "urlInvalid"],
    [
      "a booking address that is no web address",
      withDetails({ bookingUrl: "javascript:alert(1)" }),
      "urlInvalid",
    ],
    [
      "a photo whose address is no web address",
      withDetails({ photos: [{ caption: "", rowId: "row-1", url: "data:text/html,x" }] }),
      "urlInvalid",
    ],
    [
      "a link whose address is no web address",
      withDetails({ links: [{ label: "Topo", rowId: "row-1", url: "Https://refuge.example" }] }),
      "urlInvalid",
    ],
    [
      "a field key that is no slug",
      withDetails({
        properties: [
          { format: "text", key: "Beds Count", label: "Beds", rowId: "row-1", value: "12" },
        ],
      }),
      "keyInvalid",
    ],
    [
      "a field value that is not of its format",
      withDetails({
        properties: [
          { format: "number", key: "beds", label: "Beds", rowId: "row-1", value: "soon" },
        ],
      }),
      "valueFormatInvalid",
    ],
  ] as const)("names the field for %s, and sends nothing", (_title, form, refusal) => {
    const plan = waypointSavePlan("itin-1", hut(), form);

    // The identity verbs are writes of their own, ahead of the details: a save let through
    // would leave the waypoint renamed and recoloured with its details refused.
    expect(plan.refusal).toBe(refusal);
    expect(plan.steps).toEqual([]);
  });

  test("names a refusal by the key of the sentence the studio's copy holds for it", () => {
    const refusals = [
      "nameInvalid",
      "descriptionInvalid",
      "phoneInvalid",
      "emailInvalid",
      "urlInvalid",
      "keyInvalid",
      "valueFormatInvalid",
    ] as const;

    for (const refusal of refusals) {
      expect(enStrings.waypointDetails[refusal], refusal).toEqual(expect.any(String));
    }
  });

  test("names the first field in the order the sections stand", () => {
    const form = opened({ description: "a".repeat(DESCRIPTION_MAX_LENGTH + 1), name: "R" });
    const plan = waypointSavePlan("itin-1", hut(), {
      ...form,
      details: { ...form.details, email: "marie", phone: "soon" },
    });

    expect(plan.refusal).toBe("nameInvalid");
    expect(
      waypointSavePlan("itin-1", hut(), {
        ...opened(),
        details: { ...opened().details, email: "marie", phone: "soon" },
      }).refusal,
    ).toBe("phoneInvalid");
  });

  test("leaves an empty field and a field of white space unrefused: emptiness is no error", () => {
    const plan = waypointSavePlan(
      "itin-1",
      hut(),
      withDetails({ bookingUrl: "  ", email: "", phone: " ", website: "" }),
    );

    expect(plan.refusal).toBeNull();
  });

  test("sends details the bus would refuse for a reason no field states alone, ahead of no identity verb", () => {
    // Two custom fields under one key: each row is well formed, and the contract refuses the pair.
    const form = withDetails({
      properties: [
        { format: "text", key: "beds", label: "Beds", rowId: "row-1", value: "12" },
        { format: "text", key: "beds", label: "Bunks", rowId: "row-2", value: "4" },
      ],
    });
    const plan = waypointSavePlan("itin-1", hut(), form);

    // The bus's own refusal is what the reader is shown, and the name and the colour that moved
    // are not written ahead of it.
    expect(plan.refusal).toBeNull();
    expect(plan.steps.map((step) => step.name)).toEqual(["studio.itinerary.waypoint.setDetails"]);
    const details = plan.steps[0];
    expect(
      details && studioToolContracts[details.name].input.safeParse(details.input).success,
    ).toBe(false);
  });
});
