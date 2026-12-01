import { expect, test } from "vite-plus/test";

import { WAYPOINT_AMENITIES, WAYPOINT_AMENITY_GROUPS } from "@mountaya/elements/icons";

import type { OrganizationRole } from "../../index.js";
import {
  POI_GROUP_IDS,
  studioAlertCodeSchema,
  toolErrorCodeSchema,
  zoneEditLevelSchema,
} from "../../index.js";
import { studioStrings } from "./studioCopy.js";

/**
 * The copy bundle names every published vocabulary, and names nothing else.
 *
 * Several of the bundle's groups are not prose: they are one word per member of a set some other
 * package closes (the POI groups a menu toggles, the amenities a waypoint may carry, the
 * sections an amenity picker partitions into, the levels a zone can be). A surface reads
 * those by the member's own id (`copy.controls.pois.groups[group.id]`), which is what lets the
 * id table stay free of wording and the wording stay in one file.
 *
 * That read is only total while the two sides agree, and nothing else checks it. A vocabulary
 * that grows a member renders `undefined` where a label belongs; one that loses a member leaves
 * a word no surface can reach, which a translator goes on maintaining. Both are silent.
 *
 * Each case below is therefore an EQUALITY, not a containment, and each failure names the
 * member: the least useful thing this file could say is that two sets differ.
 */
const namesOf = (group: Readonly<Record<string, unknown>>): string[] => Object.keys(group).sort();

/**
 * English alone, because `frStudioStrings` is declared `StudioStrings` and that type is DERIVED
 * from the English bundle: a French group that gained or lost a member is a compile error naming
 * it before this file runs. What the compiler cannot see is the other side: the vocabularies live
 * in `@mountaya/elements`, which the copy bundle deliberately does not import.
 */
const copy = studioStrings.en;

test("the copy bundle names every membership role", () => {
  // The one vocabulary here that comes from the WIRE rather than from a table this package
  // closes, so the check is a type-level equality rather than a set comparison: a role the
  // contract gains has no literal to compare against until somebody writes one.
  const roles: Record<OrganizationRole, string> = copy.organizationScope.roles;

  expect(namesOf(roles)).toEqual(["admin", "contributor", "owner", "viewer"]);
});

test("the copy bundle names every POI group", () => {
  expect(namesOf(copy.controls.pois.groups)).toEqual([...POI_GROUP_IDS].sort());
});

test("the copy bundle names every waypoint amenity", () => {
  expect(namesOf(copy.amenities)).toEqual([...WAYPOINT_AMENITIES].sort());
});

test("the copy bundle names every amenity picker section", () => {
  expect(namesOf(copy.amenityGroups)).toEqual(
    WAYPOINT_AMENITY_GROUPS.map((group) => group.id).sort(),
  );
});

test("the copy bundle names every zone level", () => {
  expect(namesOf(copy.zoneForm.levels)).toEqual([...zoneEditLevelSchema.options].sort());
});

test("the copy bundle names every failure code, the unclassified case and a create's hold", () => {
  // The only group here whose keys are a FAILURE vocabulary rather than a set of things. A code
  // the bus learns without a sentence renders a blank alert where a refusal belongs, which is
  // the quietest way this package can fail a user: the action did not happen and nothing said so.
  // `createInProgress` is the `edit-in-progress` refusal met while a create's request is out;
  // `writeMade` and `writeRunning` the `conflict` a write answering its key meets.
  expect(namesOf(copy.failure)).toEqual(
    [
      ...toolErrorCodeSchema.options,
      "createInProgress",
      "generic",
      "writeMade",
      "writeRunning",
    ].sort(),
  );
});

test("the copy a form reads names every failure code as well, beside its resources", () => {
  // A form answers a refused dispatch through `mapToolError`, which reads this group by the
  // code. A code it does not name reads as the generic line, so a refused pick of an origin
  // (`no-map`, `edit-in-progress`) would tell its reader only that something went wrong.
  const resources = ["collection", "itinerary", "organization", "zone"];

  expect(namesOf(copy.formError).filter((name) => !resources.includes(name))).toEqual(
    [
      ...toolErrorCodeSchema.options,
      "createInProgress",
      "generic",
      "writeMade",
      "writeRunning",
    ].sort(),
  );
});

test("the copy bundle names every alert the studio raises for itself", () => {
  // The other direction of the same rule. These codes exist BECAUSE this package renders no
  // sentences, so one without a word here is an alert that draws an empty banner.
  expect(namesOf(copy.alerts)).toEqual([...studioAlertCodeSchema.options].sort());
});

/**
 * The control the cases above need: an assertion that compares two empty sets passes, and an
 * import that resolved to nothing would make every one of them do exactly that. The floors sit
 * at the published sizes, so they can only be lowered by a deliberate edit here, which is the
 * moment to ask whether a vocabulary really shrank.
 */
test("the vocabularies this file reads are not empty", () => {
  expect(POI_GROUP_IDS.length).toBeGreaterThanOrEqual(7);
  expect(WAYPOINT_AMENITIES.length).toBeGreaterThanOrEqual(24);
  expect(WAYPOINT_AMENITY_GROUPS.length).toBeGreaterThanOrEqual(6);
  expect(zoneEditLevelSchema.options.length).toBe(4);
  expect(toolErrorCodeSchema.options.length).toBeGreaterThanOrEqual(22);
  expect(studioAlertCodeSchema.options.length).toBeGreaterThanOrEqual(3);
});
