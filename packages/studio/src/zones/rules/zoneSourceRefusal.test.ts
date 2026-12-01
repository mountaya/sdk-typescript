import { describe, expect, test } from "vite-plus/test";

import { MountayaBadRequestError, MountayaConflictError } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { failureFromThrown } from "../../bus/rules/errors.js";
import {
  ZONE_SOURCE_REFUSED,
  ZoneSourceRefusedError,
  zoneSourceRefusalOf,
  zoneSourceRefused,
} from "./zoneSourceRefusal.js";

const SENTENCE =
  "The area computed from this source cannot be stored as a zone: change its location or range, or draw the zone";

/** refusalAt is the 400 the API answers a zone write with, one entry at `path`. */
const refusalAt = (path: string[], message: string = SENTENCE): MountayaBadRequestError =>
  new MountayaBadRequestError(`patchZone: 400 VALIDATION_FAILED ${message}`, 400, [
    { extensions: { code: "VALIDATION_FAILED" }, message, path: ["request", "body", ...path] },
  ]);

describe("zoneSourceRefusalOf", () => {
  test("a 400 at the source is the source's refusal, with the API's sentence and its error", () => {
    const answered = refusalAt(["source"]);
    const refusal = zoneSourceRefusalOf(answered);

    expect(refusal).toBeInstanceOf(ZoneSourceRefusedError);
    expect(refusal).toBeInstanceOf(MountayaElementsError);
    expect(refusal).toMatchObject({
      cause: answered,
      detail: SENTENCE,
      message: `${ZONE_SOURCE_REFUSED}: ${answered.message}`,
      name: "ZoneSourceRefusedError",
      status: 400,
    });
  });

  test("a 400 at a member of the source is the source's refusal too", () => {
    expect(zoneSourceRefusalOf(refusalAt(["source", "location"], "Out of range."))).toMatchObject({
      detail: "Out of range.",
    });
  });

  test.each([
    ["the outline", refusalAt(["geojson", "geometry"], "The zone's outline crosses itself.")],
    ["the name", refusalAt(["name"], "Too short.")],
    ["a field whose name only starts like it", refusalAt(["sources"], "Unknown.")],
    [
      "an entry with no path",
      new MountayaBadRequestError("patchZone: 400", 400, [{ message: "Refused." }]),
    ],
    ["an answer with no entry", new MountayaBadRequestError("patchZone: 400", 400, [])],
    [
      "another status at the same path",
      new MountayaConflictError("patchZone: 409", 409, [
        { message: "Held.", path: ["request", "body", "source"] },
      ]),
    ],
    ["a throw that is no answer of the API", new Error("offline")],
    ["a value that is no object", "refused"],
  ])("a refusal of %s is none of the source's", (_what, thrown) => {
    expect(zoneSourceRefusalOf(thrown)).toBeUndefined();
  });

  test("the entry read is the first, the one whose sentence a failure carries", () => {
    const later = new MountayaBadRequestError("patchZone: 400", 400, [
      { message: "Too short.", path: ["request", "body", "name"] },
      { message: SENTENCE, path: ["request", "body", "source"] },
    ]);

    expect(zoneSourceRefusalOf(later)).toBeUndefined();
    expect(failureFromThrown(later).detail).toBe("Too short.");
  });
});

describe("zoneSourceRefused", () => {
  test("the failure a bus builds from the refusal says the source was refused", () => {
    const failure = failureFromThrown(zoneSourceRefusalOf(refusalAt(["source"])));

    expect(failure).toMatchObject({ code: "invalid-input", detail: SENTENCE, ok: false });
    expect(zoneSourceRefused(failure)).toBe(true);
  });

  test.each([
    ["a result that is no failure", { ok: true, summary: "Saved." } as const],
    ["the API's own 400", failureFromThrown(refusalAt(["geojson", "geometry"]))],
    [
      "a failure of another code under the same words",
      { code: "internal", error: `${ZONE_SOURCE_REFUSED}: x`, ok: false } as const,
    ],
    [
      "an input the boundary refused",
      { code: "invalid-input", error: "source: range must be one of ranges", ok: false } as const,
    ],
  ])("%s is no refusal of the source", (_what, result) => {
    expect(zoneSourceRefused(result)).toBe(false);
  });
});
