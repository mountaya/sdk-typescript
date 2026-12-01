import { describe, expect, it } from "vite-plus/test";

import { isStudioPluginError, StudioPluginError } from "./errors.js";
import type { StudioPluginDefect } from "./validation.js";

/**
 * The refusal error, and the predicate that recognises one WITHOUT `instanceof`.
 *
 * Both halves are about surviving a trip: the message is the log line a host reads when they
 * have nothing else, and the predicate is what a consumer narrows with after the value has been
 * through a worker boundary, a second copy of this module, or a bundler that duplicated the
 * chunk. `instanceof` fails all three while leaving the value perfectly intact, which is why the
 * clone case below is a test rather than a note.
 */

const defect = (
  code: StudioPluginDefect["code"],
  pluginId: string,
  subject?: string,
): StudioPluginDefect => (subject === undefined ? { code, pluginId } : { code, pluginId, subject });

describe("the message", () => {
  it("names the plugin and the code when there is no subject", () => {
    // The three id-shaped codes carry no subject, because `pluginId` already names what is
    // wrong and repeating it would read as two different things being wrong.
    const error = new StudioPluginError([defect("plugin_id_invalid", "strava")]);

    expect(error.message).toBe("plugin install refused: strava plugin_id_invalid");
  });

  it("puts the subject in parentheses when there is one", () => {
    const error = new StudioPluginError([
      defect("contribution_id_invalid", "acme.strava", "Send It"),
    ]);

    expect(error.message).toBe(
      "plugin install refused: acme.strava contribution_id_invalid (Send It)",
    );
  });

  it("joins every defect, mixing both branches", () => {
    // Every defect rather than the first is the whole argument for the list being ON the error:
    // a plugin with three problems should report three, once.
    const error = new StudioPluginError([
      defect("plugin_id_reserved", "studio.evil"),
      defect("tool_name_taken", "studio.evil", "studio.itinerary.save"),
    ]);

    expect(error.message).toBe(
      "plugin install refused: studio.evil plugin_id_reserved, studio.evil tool_name_taken (studio.itinerary.save)",
    );
  });

  it("stays readable with no defects at all", () => {
    // Not a case the registry produces (it throws only when the list is non-empty), but the
    // constructor is public, and a message ending in a colon is better than one that throws.
    expect(new StudioPluginError([]).message).toBe("plugin install refused: ");
  });

  it("keeps the elements' error family rather than starting one of its own", () => {
    // The rule `boundary.test.ts` holds this package to: a consumer narrows on ONE family across
    // the whole stack, and a second hierarchy would mean two.
    const error = new StudioPluginError([defect("plugin_id_invalid", "strava")]);

    expect(error.name).toBe("StudioPluginError");
    expect(error).toBeInstanceOf(Error);
  });

  it("carries a cause through", () => {
    const cause = new Error("the sink said no");
    const error = new StudioPluginError([defect("tool_name_taken", "acme.strava")], { cause });

    expect(error.cause).toBe(cause);
  });
});

describe("recognising one structurally", () => {
  it("recognises the real thing", () => {
    expect(isStudioPluginError(new StudioPluginError([defect("plugin_id_invalid", "x")]))).toBe(
      true,
    );
  });

  it("recognises a STRUCTURALLY CLONED copy, which `instanceof` would not", () => {
    // The case the whole predicate exists for. A structured clone across a worker boundary keeps
    // every own enumerable property and loses the prototype, so the value is intact and
    // `instanceof` is false.
    const original = new StudioPluginError([defect("slot_unknown", "acme.strava", "panel.footer")]);
    const cloned = structuredClone({ defects: original.defects, name: original.name });

    expect(cloned instanceof StudioPluginError).toBe(false);
    expect(isStudioPluginError(cloned)).toBe(true);
    expect(cloned.defects[0]?.subject).toBe("panel.footer");
  });

  it("refuses a bare name with no defect list", () => {
    // The name alone is a predicate anything can satisfy, and everything downstream of the
    // narrowing reads `.defects` as an array. This is the shape that would otherwise pass here
    // and throw at the first `.map`.
    expect(isStudioPluginError({ name: "StudioPluginError" })).toBe(false);
  });

  it("refuses a foreign error, a foreign object, and the nullish values", () => {
    expect(isStudioPluginError(new Error("nope"))).toBe(false);
    expect(isStudioPluginError({ defects: [], name: "TypeError" })).toBe(false);
    expect(isStudioPluginError(null)).toBe(false);
    expect(isStudioPluginError(undefined)).toBe(false);
    expect(isStudioPluginError("StudioPluginError")).toBe(false);
  });
});
