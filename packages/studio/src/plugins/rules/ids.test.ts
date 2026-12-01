import { describe, expect, it } from "vite-plus/test";

import {
  RESERVED_PLUGIN_NAMESPACES,
  studioContributionIdPattern,
  studioPluginIdPattern,
} from "../contracts/ids.js";
import {
  isStudioPluginToolName,
  qualifyStudioContributionId,
  studioPluginToolPrefix,
} from "./ids.js";

/**
 * The name rules that keep three namespaces apart: ours, each vendor's, and each plugin's.
 *
 * None of them works alone (a prefix rule is worthless if two plugins can share an id, and
 * unique ids are worthless if a plugin can call itself `studio`), so the cases below are as much
 * about the composition as about each pattern.
 */

describe("the shape of a plugin id", () => {
  it("requires a vendor segment", () => {
    expect(studioPluginIdPattern.test("acme.strava")).toBe(true);
    expect(studioPluginIdPattern.test("strava")).toBe(false);
  });

  it("allows more than two segments, and hyphens inside one", () => {
    expect(studioPluginIdPattern.test("alpine-club.huts.booking")).toBe(true);
  });

  it("allows a digit after the first character, so a vendor can version its own id", () => {
    expect(studioPluginIdPattern.test("acme.avalanche2")).toBe(true);
    expect(studioPluginIdPattern.test("2acme.avalanche")).toBe(false);
  });

  it("refuses anything that would not read the same in a URL and a log line", () => {
    for (const id of [
      "Acme.Strava",
      "acme..strava",
      "acme.",
      ".strava",
      "acme strava",
      "acme_strava",
    ]) {
      expect(studioPluginIdPattern.test(id), id).toBe(false);
    }
  });
});

describe("the shape of a contribution id", () => {
  it("allows one segment, because the registry qualifies it", () => {
    expect(studioContributionIdPattern.test("send")).toBe(true);
  });

  it("allows a plugin to group its own ids", () => {
    expect(studioContributionIdPattern.test("export.strava")).toBe(true);
  });

  it("allows a hyphen, which is how a two-word verb is spelled", () => {
    // The same grammar a plugin id keeps, one segment down. `send-to-strava` is the shape an
    // author reaches for first, and a rule that refused it would be a rule nobody could follow.
    expect(studioContributionIdPattern.test("send-to-strava")).toBe(true);
    expect(studioContributionIdPattern.test("export.send-to-strava")).toBe(true);
  });

  it("allows a digit after the first character, and refuses one before it", () => {
    expect(studioContributionIdPattern.test("send2")).toBe(true);
    expect(studioContributionIdPattern.test("2send")).toBe(false);
  });

  it("refuses the same things a plugin id refuses", () => {
    for (const id of ["Send", "send it", "", "send."]) {
      expect(studioContributionIdPattern.test(id), id).toBe(false);
    }
  });
});

describe("the reserved namespaces", () => {
  it("are exactly the ones this package's own names are built from", () => {
    // `studio` is the first segment of every shipped tool name, and `mountaya` is the family's.
    // Reserving both is what makes the prefix rule a complete answer rather than one that
    // happens to hold.
    expect([...RESERVED_PLUGIN_NAMESPACES].sort()).toEqual(["mountaya", "studio"]);
  });

  it("are themselves well-formed vendor segments, or reserving them would assert nothing", () => {
    for (const reserved of RESERVED_PLUGIN_NAMESPACES) {
      expect(studioPluginIdPattern.test(`${reserved}.anything`), reserved).toBe(true);
    }
  });
});

describe("a plugin's tool names", () => {
  it("carries the dot, so an adjacent vendor is a different plugin", () => {
    expect(studioPluginToolPrefix("acme.strava")).toBe("acme.strava.");
    expect(isStudioPluginToolName("acme.strava", "acme.strava.send")).toBe(true);
    expect(isStudioPluginToolName("acme.strava", "acme.strava-pro.send")).toBe(false);
  });

  it("does not claim the bare id", () => {
    // `acme.strava` itself is not one of `acme.strava`'s tools: the prefix holds the dot, so a
    // plugin cannot register a verb named after itself and leave a reader unable to tell the
    // plugin from the tool.
    expect(isStudioPluginToolName("acme.strava", "acme.strava")).toBe(false);
  });

  it("reads the prefix and nothing after it, so a name that ends at the dot carries the id", () => {
    // The refusal of that name is the validation's, under a code of its own. This rule answers
    // whose namespace a name is in.
    expect(isStudioPluginToolName("acme.strava", "acme.strava.")).toBe(true);
  });

  it("never matches one of the studio's own", () => {
    // The composition: a plugin id can never start with `studio`, so no prefix built from one
    // can ever cover a `studio.*` verb.
    expect(isStudioPluginToolName("acme.strava", "studio.itinerary.export")).toBe(false);
  });
});

describe("qualifying a contribution id", () => {
  it("joins with a colon, which the two grammars do not use", () => {
    // A dot already separates a tool's namespaces and a slot's regions, so `acme.strava.send`
    // would be ambiguous about where the plugin ends. This cannot be misread, and it splits
    // back apart with no grammar.
    expect(qualifyStudioContributionId("acme.strava", "send")).toBe("acme.strava:send");
    expect(qualifyStudioContributionId("acme.strava", "export.gpx")).toBe("acme.strava:export.gpx");
  });

  it("is unique across plugins that chose the same local id", () => {
    expect(qualifyStudioContributionId("acme.strava", "send")).not.toBe(
      qualifyStudioContributionId("alpine-club.huts", "send"),
    );
  });
});
