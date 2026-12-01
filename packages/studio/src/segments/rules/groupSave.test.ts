import { describe, expect, test } from "vite-plus/test";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { type SegmentGroupForm, segmentGroupForm, segmentGroupSavePlan } from "./groupSave.js";

/** A chain of four segments, the middle two grouped under `grp-1`. */
const chain = [
  { group_id: null, id: "seg-1" },
  { group_id: "grp-1", id: "seg-2" },
  { group_id: "grp-1", id: "seg-3" },
  { group_id: null, id: "seg-4" },
];

/** What the display fields of `grp-1` hold as a dialog opens on it. */
const ridge = { color: "#ff0000", groupId: "grp-1", name: "Ridge", speed: null };

/** The form a dialog opens on over `grp-1`, as its record stands. */
const openedOnGroup: SegmentGroupForm = {
  color: "#ff0000",
  name: "Ridge",
  opened: ridge,
  segmentIds: ["seg-2", "seg-3"],
  speed: null,
};

/** The form a dialog opens on to group a new run. */
const creating: SegmentGroupForm = {
  color: "#00ff00",
  name: "Approach",
  opened: null,
  segmentIds: ["seg-1", "seg-2"],
  speed: null,
};

describe("segmentGroupForm", () => {
  test("opens on a saved group's display fields and the run the chain holds for it, in order", () => {
    const form = segmentGroupForm({ color: "#ff0000", id: "grp-1", name: "Ridge", speed: null }, [
      { group_id: "grp-1", id: "seg-3" },
      { group_id: null, id: "seg-1" },
      { group_id: "grp-1", id: "seg-2" },
    ]);

    expect(form).toEqual({ ...openedOnGroup, segmentIds: ["seg-3", "seg-2"] });
  });

  test("opens on a form whose plan sends nothing", () => {
    const group = { color: "#ff0000", id: "grp-1", name: "Ridge", speed: 18 };

    expect(segmentGroupSavePlan("itin-1", chain, segmentGroupForm(group, chain))).toEqual({
      changed: false,
      refusal: null,
      steps: [],
    });
  });
});

describe("a create", () => {
  test("sends one create with every field, the name trimmed", () => {
    const plan = segmentGroupSavePlan("itin-1", chain, { ...creating, name: "  Approach " });

    expect(plan).toEqual({
      changed: true,
      refusal: null,
      steps: [
        {
          input: {
            color: "#00ff00",
            itineraryId: "itin-1",
            name: "Approach",
            segmentIds: ["seg-1", "seg-2"],
            speed: null,
          },
          name: "studio.itinerary.group.create",
        },
      ],
    });
  });

  test("is withheld for a run of fewer than two members, ahead of a name in error", () => {
    const plan = segmentGroupSavePlan("itin-1", chain, {
      ...creating,
      name: "A",
      segmentIds: ["seg-1"],
    });

    expect(plan).toEqual({ changed: true, refusal: "minMembers", steps: [] });
  });

  test("is withheld for a name the bus refuses", () => {
    const plan = segmentGroupSavePlan("itin-1", chain, { ...creating, name: " A " });

    expect(plan.refusal).toBe("nameError");
    expect(plan.steps).toEqual([]);
  });
});

describe("a save of an existing group", () => {
  test("sends nothing where nothing moved, whatever the chain holds", () => {
    expect(segmentGroupSavePlan("itin-1", chain, openedOnGroup)).toEqual({
      changed: false,
      refusal: null,
      steps: [],
    });
  });

  test("sends the membership first, then the display fields that moved and no other", () => {
    const plan = segmentGroupSavePlan("itin-1", chain, {
      ...openedOnGroup,
      name: "High ridge ",
      segmentIds: ["seg-2", "seg-3", "seg-4"],
      speed: 4,
    });

    expect(plan).toEqual({
      changed: true,
      refusal: null,
      steps: [
        {
          input: {
            groupId: "grp-1",
            itineraryId: "itin-1",
            segmentIds: ["seg-2", "seg-3", "seg-4"],
          },
          name: "studio.itinerary.group.setRange",
        },
        {
          input: { groupId: "grp-1", itineraryId: "itin-1", name: "High ridge", speed: 4 },
          name: "studio.itinerary.group.update",
        },
      ],
    });
  });

  test("compares the membership with the chain as it stands, not as the form opened", () => {
    // A collaborator moved seg-4 into the group while the dialog was open: the form still holds
    // the run it opened on, which is now a change to send.
    const moved = chain.map((segment) =>
      segment.id === "seg-4" ? { ...segment, group_id: "grp-1" } : segment,
    );
    const plan = segmentGroupSavePlan("itin-1", moved, openedOnGroup);

    expect(plan.steps.map((step) => step.name)).toEqual(["studio.itinerary.group.setRange"]);

    // And a run the chain already holds as the form states it sends no membership.
    const held = segmentGroupSavePlan("itin-1", moved, {
      ...openedOnGroup,
      segmentIds: ["seg-2", "seg-3", "seg-4"],
    });
    expect(held).toEqual({ changed: false, refusal: null, steps: [] });
  });

  test("reads the order of the run as part of the membership", () => {
    const plan = segmentGroupSavePlan("itin-1", chain, {
      ...openedOnGroup,
      segmentIds: ["seg-3", "seg-2"],
    });

    expect(plan.steps.map((step) => step.name)).toEqual(["studio.itinerary.group.setRange"]);
  });

  test("sends a cleared speed as null, and a colour alone", () => {
    const cleared = segmentGroupSavePlan("itin-1", chain, {
      ...openedOnGroup,
      opened: { ...ridge, speed: 6 },
    });
    const recoloured = segmentGroupSavePlan("itin-1", chain, {
      ...openedOnGroup,
      color: "#0000ff",
    });

    expect(cleared.steps).toEqual([
      {
        input: { groupId: "grp-1", itineraryId: "itin-1", speed: null },
        name: "studio.itinerary.group.update",
      },
    ]);
    expect(recoloured.steps).toEqual([
      {
        input: { color: "#0000ff", groupId: "grp-1", itineraryId: "itin-1" },
        name: "studio.itinerary.group.update",
      },
    ]);
  });

  test("counts white space around a name that did not move as no change", () => {
    expect(segmentGroupSavePlan("itin-1", chain, { ...openedOnGroup, name: " Ridge  " })).toEqual({
      changed: false,
      refusal: null,
      steps: [],
    });
  });

  test("withholds every step while a field refuses, and still says whether anything moved", () => {
    const plan = segmentGroupSavePlan("itin-1", chain, {
      ...openedOnGroup,
      color: "#0000ff",
      segmentIds: ["seg-2"],
    });

    expect(plan).toEqual({ changed: true, refusal: "minMembers", steps: [] });
  });
});

test("answers the same refusal over any chain, since it reads the form alone", () => {
  const forms = [
    creating,
    openedOnGroup,
    { ...creating, segmentIds: ["seg-1"] },
    { ...openedOnGroup, name: " " },
  ];

  for (const form of forms) {
    expect(segmentGroupSavePlan("itin-1", [], form).refusal).toBe(
      segmentGroupSavePlan("itin-1", chain, form).refusal,
    );
  }
});

test("every step it plans is one its verb's contract takes", () => {
  const plans = [
    segmentGroupSavePlan("itin-1", chain, creating),
    segmentGroupSavePlan("itin-1", chain, {
      ...openedOnGroup,
      color: "#0000ff",
      name: "Col",
      segmentIds: ["seg-1", "seg-2", "seg-3"],
      speed: 3,
    }),
  ];

  for (const step of plans.flatMap((plan) => plan.steps)) {
    expect(studioToolContracts[step.name].input.safeParse(step.input).success, step.name).toBe(
      true,
    );
  }
});
