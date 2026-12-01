import { describe, expect, test } from "vite-plus/test";

import {
  busOnlyToolErrorCodes,
  confirmationToneSchema,
  toolCapabilitySchema,
  toolConfirmationSchema,
  toolErrorCodeSchema,
} from "./types.js";

/**
 * The bus's own vocabularies as their schemas state them: the codes a refusal carries, the
 * policy a confirmation is drawn from, and the grants a tool is gated on.
 *
 * `transportErrorCodes.test.ts` holds which codes reach the wire. What is held here is the
 * schema a host parses with.
 */

describe("toolErrorCodeSchema", () => {
  test("lists each code once, in the order its record does, which is by name", () => {
    const options = [...toolErrorCodeSchema.options];

    expect(new Set(options).size).toBe(options.length);
    expect(options).toEqual([...options].sort());
  });

  test("takes every code it lists, the ones the bus alone raises among them", () => {
    for (const code of toolErrorCodeSchema.options) {
      expect(toolErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    for (const code of Object.keys(busOnlyToolErrorCodes)) {
      expect(toolErrorCodeSchema.options).toContain(code);
    }
    expect(Object.keys(busOnlyToolErrorCodes)).toEqual(Object.values(busOnlyToolErrorCodes));
  });

  test("holds a code for a run its caller ended and one for what a device does not give, both the wire's", () => {
    // Neither is a fault of the studio, so neither reads as `internal` to a surface or to a
    // model: a recording its reader cancelled, and a position the device or the page does not
    // give.
    expect(toolErrorCodeSchema.options).toContain("canceled");
    expect(toolErrorCodeSchema.options).toContain("unavailable");

    // The wire's vocabulary names both, so neither is among the codes the bus alone raises.
    expect(Object.keys(busOnlyToolErrorCodes)).not.toContain("canceled");
    expect(Object.keys(busOnlyToolErrorCodes)).not.toContain("unavailable");
  });

  test("refuses a code it does not list, another casing of one it does, and a value that is no text", () => {
    expect(toolErrorCodeSchema.safeParse("teapot").success).toBe(false);
    expect(toolErrorCodeSchema.safeParse("Not-Found").success).toBe(false);
    expect(toolErrorCodeSchema.safeParse("not_found").success).toBe(false);
    expect(toolErrorCodeSchema.safeParse("").success).toBe(false);
    expect(toolErrorCodeSchema.safeParse(404).success).toBe(false);
    expect(toolErrorCodeSchema.safeParse(undefined).success).toBe(false);
  });
});

describe("toolConfirmationSchema", () => {
  test("takes a policy that states nothing, and one that states every label and a tone", () => {
    expect(toolConfirmationSchema.parse({})).toEqual({});
    expect(
      toolConfirmationSchema.parse({
        acknowledgeLabel: "confirm.deleteCollectionAcknowledge",
        confirmLabel: "confirm.delete",
        descriptionLabel: "confirm.deleteCollection.body",
        titleLabel: "confirm.deleteCollection.title",
        tone: "destructive",
      }),
    ).toEqual({
      acknowledgeLabel: "confirm.deleteCollectionAcknowledge",
      confirmLabel: "confirm.delete",
      descriptionLabel: "confirm.deleteCollection.body",
      titleLabel: "confirm.deleteCollection.title",
      tone: "destructive",
    });
  });

  test("takes each tone it names and refuses any other", () => {
    expect([...confirmationToneSchema.options]).toEqual([
      "affirmative",
      "cautionary",
      "destructive",
    ]);
    for (const tone of confirmationToneSchema.options) {
      expect(toolConfirmationSchema.safeParse({ tone }).success).toBe(true);
    }

    expect(toolConfirmationSchema.safeParse({ tone: "danger" }).success).toBe(false);
    expect(toolConfirmationSchema.safeParse({ tone: "Destructive" }).success).toBe(false);
    expect(toolConfirmationSchema.safeParse({ tone: null }).success).toBe(false);
  });

  test("refuses a label that is no text, and drops a member it does not name", () => {
    expect(toolConfirmationSchema.safeParse({ titleLabel: 7 }).success).toBe(false);
    expect(toolConfirmationSchema.safeParse({ confirmLabel: null }).success).toBe(false);
    expect(
      toolConfirmationSchema.parse({ cancelLabel: "confirm.cancel", tone: "cautionary" }),
    ).toEqual({ tone: "cautionary" });
  });
});

describe("toolCapabilitySchema", () => {
  test("names the grants the studio's own tools are gated on, and no other", () => {
    expect([...toolCapabilitySchema.options]).toEqual(["authenticated", "editor"]);
    expect(toolCapabilitySchema.safeParse("embedding").success).toBe(false);
  });
});
