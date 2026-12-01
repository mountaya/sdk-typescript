import { expect, test } from "vite-plus/test";

import { toWireErrorCode } from "@mountaya/elements/agent";

import { toolErrorCodeSchema } from "../../index.js";
import { busOnlyToolErrorCodes } from "./types.js";

/**
 * The bus and the wire carry two overlapping failure vocabularies, and the gap
 * between them is deliberate, but only in one direction. A code the wire does
 * not know is reported as "internal", which is what that member is for: "failed
 * for a reason with no more specific code". What it must NOT be reported as is
 * "invalid-input", which claims the ARGUMENTS were wrong, so a model reading it
 * corrects arguments that were already correct and retries into the same wall.
 *
 * These specs pin which codes are on which side of that gap, and that the ones
 * outside it land somewhere honest.
 */

test("draft-open survives to the wire", () => {
  // Agent-VISIBLE verbs raise it (duplicate, the group verbs, insert, merge, split), so
  // downgrading it is a recovery the model never gets to read.
  expect(toWireErrorCode("draft-open")).toBe("draft-open");
});

/**
 * The bus codes the wire does not carry, read from the one declaration that names them.
 *
 * Each kind is no gap to close. The pointer-gesture pair is raised only by
 * studio.itinerary.segment.splitPickSet, which is agentHidden: their recovery is "click nearer
 * the route", which is not advice a model can act on. The three studio-state codes describe the
 * STUDIO rather than the request (no map mounted, no data seam, nothing open) and a model
 * given them would have nothing to change about its call.
 *
 * The declaration is the decision: a code added to the bus that the contract does not declare
 * fails to compile until it is written beside `BusOnlyToolErrorCode`, under the docblock that
 * says what a bus-only code is, and a contract code written there fails the case below, since
 * the wire carries it. A second list here would be a second place to make the decision.
 */
const busOnly = new Set<string>(Object.keys(busOnlyToolErrorCodes));

test.each([...busOnly])("%s is reported as internal rather than as bad input", (code) => {
  expect(toWireErrorCode(code)).toBe("internal");
});

test("every code an agent-visible tool can raise is carried verbatim", () => {
  // The whole bus vocabulary minus the ones listed above. Adding a code to the bus without
  // adding it to the wire enum makes it fail here rather than silently arriving as something
  // else in production.
  for (const code of toolErrorCodeSchema.options) {
    if (busOnly.has(code)) {
      continue;
    }

    expect(toWireErrorCode(code), `${code} should reach the wire unchanged`).toBe(code);
  }
});

test("every bus-only code is still a code the bus can raise", () => {
  // A list that outlived its codes would excuse nothing and hide the next one.
  const bus = new Set<string>(toolErrorCodeSchema.options);

  for (const code of busOnly) {
    expect(bus, `${code} is no longer a bus code`).toContain(code);
  }
});

test("an unclassified failure carries no code either way", () => {
  expect(toWireErrorCode(undefined)).toBeUndefined();
});

test("a code from neither vocabulary lands in the category it belongs to", () => {
  expect(toWireErrorCode("something_new")).toBe("internal");
});
