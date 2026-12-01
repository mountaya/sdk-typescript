import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { fakeStudioToolSink } from "../../testing/plugins.js";
import type { StudioTool } from "../../viewer/rules/context.js";
import type { StudioPlugin } from "../contracts/plugin.js";
import type { StudioPluginValidationScope } from "./validation.js";
import { studioPluginDefectCodeSchema, validateStudioPlugin } from "./validation.js";

/**
 * One case per defect code, and the codes themselves held to the list.
 *
 * The suite is written code-first rather than plugin-first because the codes ARE the published
 * surface: a host renders them, and a port reimplements the function that produces them. A test
 * per code is the only arrangement where deleting a branch fails a named test rather than
 * shortening an array somewhere.
 */

const emptyScope: StudioPluginValidationScope = {
  installed: new Set<string>(),
  tools: new Set<string>(),
};

const tool = (name: string): StudioTool => ({
  capability: "editor",
  description: "a plugin's own verb",
  handler: () => ({ ok: true, summary: "done" }),
  input: z.object({}),
  name,
});

const plugin = (overrides: Partial<StudioPlugin> = {}): StudioPlugin => ({
  contributions: [{ id: "send", label: "Send", run: () => {}, slot: "segment.menu" }],
  id: "acme.strava",
  ...overrides,
});

const codes = (
  declaration: StudioPlugin,
  scope: StudioPluginValidationScope = emptyScope,
): string[] => validateStudioPlugin(declaration, scope).map((defect) => defect.code);

describe("what a plugin declaration is refused for", () => {
  it("accepts the smallest well-formed plugin", () => {
    expect(validateStudioPlugin(plugin(), emptyScope)).toEqual([]);
  });

  it("refuses an id with no vendor segment", () => {
    // The single-segment id is refused precisely BECAUSE it is the shape a collision arrives in:
    // `strava` is a name two vendors both reach for, and `acme.strava` is not.
    expect(codes(plugin({ id: "strava" }))).toEqual(["plugin_id_invalid"]);
  });

  it("refuses an id that is not lowercase-and-hyphen", () => {
    expect(codes(plugin({ id: "Acme.Strava" }))).toEqual(["plugin_id_invalid"]);
  });

  it("refuses a reserved vendor segment", () => {
    // Both reserved words, both refused on the FIRST segment alone, which is the only place
    // one of ours could be shadowed from.
    expect(codes(plugin({ id: "studio.strava" }))).toEqual(["plugin_id_reserved"]);
    expect(codes(plugin({ id: "mountaya.strava" }))).toEqual(["plugin_id_reserved"]);
  });

  it("allows a reserved word anywhere but the vendor segment", () => {
    expect(codes(plugin({ id: "acme.studio" }))).toEqual([]);
  });

  it("refuses an id already installed", () => {
    expect(codes(plugin(), { installed: new Set(["acme.strava"]), tools: new Set() })).toEqual([
      "plugin_id_taken",
    ]);
  });

  it("refuses a slot this studio does not have", () => {
    const declaration = {
      contributions: [
        // The cast is the whole point of the case: a slot off a WIRE has no type to refuse it,
        // and this is the boundary that does.
        { id: "send", label: "Send", run: () => {}, slot: "sidenav.footer" },
      ],
      id: "acme.strava",
    } as unknown as StudioPlugin;

    expect(validateStudioPlugin(declaration, emptyScope)).toEqual([
      { code: "slot_unknown", pluginId: "acme.strava", subject: "sidenav.footer" },
    ]);
  });

  it("refuses a malformed contribution id", () => {
    expect(
      codes(
        plugin({
          contributions: [{ id: "Send It", label: "Send", run: () => {}, slot: "zone.menu" }],
        }),
      ),
    ).toEqual(["contribution_id_invalid"]);
  });

  it("refuses two contributions sharing an id inside one plugin", () => {
    expect(
      codes(
        plugin({
          contributions: [
            { id: "send", label: "One", run: () => {}, slot: "zone.menu" },
            { id: "send", label: "Two", run: () => {}, slot: "segment.menu" },
          ],
        }),
      ),
    ).toEqual(["contribution_id_duplicate"]);
  });

  it("names a malformed id once, not twice", () => {
    // A plugin with two contributions both called `Send It` has ONE problem. Reporting the
    // duplicate as well would name the same typo twice and send the author looking for a second
    // fix that does not exist.
    expect(
      codes(
        plugin({
          contributions: [
            { id: "Send It", label: "One", run: () => {}, slot: "zone.menu" },
            { id: "Send It", label: "Two", run: () => {}, slot: "zone.menu" },
          ],
        }),
      ),
    ).toEqual(["contribution_id_invalid", "contribution_id_invalid"]);
  });

  it("refuses a contribution that is neither an action nor a view", () => {
    expect(codes(plugin({ contributions: [{ id: "send", slot: "zone.menu" }] }))).toEqual([
      "contribution_empty",
    ]);
    expect(
      codes(plugin({ contributions: [{ id: "send", label: "Send", slot: "zone.menu" }] })),
    ).toEqual(["contribution_empty"]);
    expect(
      codes(plugin({ contributions: [{ id: "send", run: () => {}, slot: "zone.menu" }] })),
    ).toEqual(["contribution_empty"]);
  });

  it("refuses a view that is NULL, which every binding's view type allows", () => {
    // `null` is a perfectly good `ReactNode`, so a contribution bound as `StudioPlugin<ReactNode>`
    // can carry `view: null` and pass an `=== undefined` check, and then render nothing, which
    // is exactly the "install that silently does nothing" this code exists to refuse.
    const declaration: StudioPlugin<string | null> = {
      contributions: [{ id: "send", slot: "zone.menu", view: null }],
      id: "acme.strava",
    };

    expect(validateStudioPlugin(declaration, emptyScope).map((defect) => defect.code)).toEqual([
      "contribution_empty",
    ]);
  });

  it("refuses a label that is empty or only whitespace", () => {
    // A `run` with an empty label is a menu row with nothing on it, and a control rail chip with
    // no accessible name at all. It is the same defect as no label, spelled differently.
    expect(
      codes(
        plugin({ contributions: [{ id: "send", label: "", run: () => {}, slot: "zone.menu" }] }),
      ),
    ).toEqual(["contribution_empty"]);
    expect(
      codes(
        plugin({ contributions: [{ id: "send", label: "   ", run: () => {}, slot: "zone.menu" }] }),
      ),
    ).toEqual(["contribution_empty"]);
  });

  it("accepts a view with no label and no run", () => {
    // The `never` default is what makes this case interesting: a tools-only plugin cannot have a
    // view at all, so the declaration has to be typed against a binding's view type to express
    // it. `string` stands in for `ReactNode` here.
    const declaration: StudioPlugin<string> = {
      contributions: [{ id: "band", slot: "profile.plot", view: "<the avalanche band/>" }],
      id: "acme.avalanche",
    };

    expect(validateStudioPlugin(declaration, emptyScope)).toEqual([]);
  });

  it("refuses a tool whose record key is not its own name", () => {
    expect(codes(plugin({ tools: { "acme.strava.push": tool("acme.strava.send") } }))).toEqual([
      "tool_key_mismatch",
    ]);
  });

  it("refuses a tool not namespaced under the plugin's id", () => {
    expect(
      codes(plugin({ tools: { "studio.itinerary.export": tool("studio.itinerary.export") } })),
    ).toEqual(["tool_name_not_namespaced"]);
  });

  it("refuses an adjacent vendor's prefix, which is a different plugin", () => {
    // `acme.strava` must not be read as owning `acme.strava-pro.send`. The prefix carries the
    // dot for exactly this, and a bare `startsWith` on the id would have let it through.
    expect(
      codes(plugin({ tools: { "acme.strava-pro.send": tool("acme.strava-pro.send") } })),
    ).toEqual(["tool_name_not_namespaced"]);
  });

  it("refuses a tool named as the plugin's id and a dot, which names no tool", () => {
    // The name carries the prefix, so the namespace rule has nothing to refuse. What is refused
    // is a name that ends there.
    expect(
      validateStudioPlugin(plugin({ tools: { "acme.strava.": tool("acme.strava.") } }), emptyScope),
    ).toEqual([{ code: "tool_name_empty", pluginId: "acme.strava", subject: "acme.strava." }]);
  });

  it("reports one defect for a name outside the namespace, never the empty one beside it", () => {
    expect(codes(plugin({ tools: { "": tool("") } }))).toEqual(["tool_name_not_namespaced"]);
    expect(codes(plugin({ tools: { "acme.strava": tool("acme.strava") } }))).toEqual([
      "tool_name_not_namespaced",
    ]);
  });

  it("refuses a tool name the bus already holds", () => {
    expect(
      codes(plugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }), {
        installed: new Set(),
        tools: new Set(["acme.strava.send"]),
      }),
    ).toEqual(["tool_name_taken"]);
  });

  it("returns EVERY defect rather than stopping at the first", () => {
    // The property the whole function is shaped around: an install is refused as a whole, so
    // stopping early teaches an author one fix per attempt.
    expect(
      codes(
        {
          contributions: [
            { id: "Send It", label: "Send", run: () => {}, slot: "zone.menu" },
            { id: "other", slot: "zone.menu" },
            { id: "send", label: "Send", run: () => {}, slot: "zone.menu" },
            { id: "send", label: "Send again", run: () => {}, slot: "zone.menu" },
          ],
          id: "strava",
          tools: { "other.send": tool("other.send") },
        },
        emptyScope,
      ).sort(),
    ).toEqual(
      [
        "contribution_empty",
        "contribution_id_duplicate",
        "contribution_id_invalid",
        "plugin_id_invalid",
        "tool_name_not_namespaced",
      ].sort(),
    );
  });
});

describe("a declaration that arrives off a wire", () => {
  /**
   * A manifest read from storage or from a response has no type behind it, which is the case
   * `slots.ts` parses the slot for. The validation reports what it finds there and never throws.
   */
  const offTheWire = (text: string): StudioPlugin => JSON.parse(text) as StudioPlugin;

  it("reports a declaration with no id, and never reads it as the word `undefined`", () => {
    expect(validateStudioPlugin(offTheWire('{ "contributions": [] }'), emptyScope)).toEqual([
      { code: "plugin_id_invalid", pluginId: "" },
    ]);
    expect(codes(offTheWire('{ "id": 7 }'))).toEqual(["plugin_id_invalid"]);
    expect(codes(offTheWire("null"))).toEqual(["plugin_id_invalid"]);
  });

  it("reports a label, a run or a view that is not what the type says as nothing to draw", () => {
    const declaration = offTheWire(
      JSON.stringify({
        contributions: [
          { id: "numeric-label", label: 3, run: null, slot: "zone.menu" },
          { id: "no-run", label: "Send", run: "send", slot: "zone.menu" },
        ],
        id: "acme.strava",
      }),
    );

    expect(validateStudioPlugin(declaration, emptyScope)).toEqual([
      { code: "contribution_empty", pluginId: "acme.strava", subject: "numeric-label" },
      { code: "contribution_empty", pluginId: "acme.strava", subject: "no-run" },
    ]);
  });

  it("reports a contribution that is no object, or holds no id, by what stands there", () => {
    const declaration = offTheWire(
      JSON.stringify({
        contributions: [null, { label: "Send", slot: "zone.menu" }],
        id: "acme.strava",
      }),
    );

    expect(validateStudioPlugin(declaration, emptyScope)).toEqual([
      { code: "slot_unknown", pluginId: "acme.strava", subject: "undefined" },
      { code: "contribution_id_invalid", pluginId: "acme.strava", subject: "undefined" },
      { code: "contribution_empty", pluginId: "acme.strava", subject: "undefined" },
      { code: "contribution_id_invalid", pluginId: "acme.strava", subject: "undefined" },
      { code: "contribution_empty", pluginId: "acme.strava", subject: "undefined" },
    ]);
  });

  it("never reads an id that is no string as a duplicate of the word it prints as", () => {
    // A subject is the printed form of what stands there. The duplicate check is on the id
    // itself, so a contribution named `undefined` is unique beside one that holds no id.
    const beside = (id: unknown, word: string): StudioPlugin =>
      offTheWire(
        JSON.stringify({
          contributions: [
            { id, slot: "zone.menu", view: "a view" },
            { id: word, slot: "zone.menu", view: "a view" },
          ],
          id: "acme.strava",
        }),
      );

    expect(validateStudioPlugin(beside(undefined, "undefined"), emptyScope)).toEqual([
      { code: "contribution_id_invalid", pluginId: "acme.strava", subject: "undefined" },
    ]);
    expect(validateStudioPlugin(beside(null, "null"), emptyScope)).toEqual([
      { code: "contribution_id_invalid", pluginId: "acme.strava", subject: "null" },
    ]);
    expect(validateStudioPlugin(beside(true, "true"), emptyScope)).toEqual([
      { code: "contribution_id_invalid", pluginId: "acme.strava", subject: "true" },
    ]);
  });

  it("reads contributions that are no list as the one malformed contribution they are", () => {
    expect(codes(offTheWire('{ "contributions": 5, "id": "acme.strava" }'))).toEqual([
      "slot_unknown",
      "contribution_id_invalid",
      "contribution_empty",
    ]);
  });

  it("reports a tool that is null or holds no name under its key, once", () => {
    const declaration = offTheWire(
      JSON.stringify({
        id: "acme.strava",
        tools: { "acme.strava.push": {}, "acme.strava.send": null },
      }),
    );

    expect(validateStudioPlugin(declaration, emptyScope)).toEqual([
      { code: "tool_key_mismatch", pluginId: "acme.strava", subject: "acme.strava.push" },
      { code: "tool_key_mismatch", pluginId: "acme.strava", subject: "acme.strava.send" },
    ]);
  });

  it("reads tools that are no record as one malformed tool, so an install never meets them", () => {
    expect(
      validateStudioPlugin(offTheWire('{ "id": "acme.strava", "tools": "send" }'), emptyScope),
    ).toEqual([{ code: "tool_key_mismatch", pluginId: "acme.strava", subject: "send" }]);
    expect(codes(offTheWire('{ "id": "acme.strava", "tools": 5 }'))).toEqual(["tool_key_mismatch"]);
    expect(codes(offTheWire('{ "id": "acme.strava", "tools": null }'))).toEqual([]);
  });
});

describe("the defect vocabulary", () => {
  it("is exactly what this suite covers", () => {
    // The freshness half. A code added to the enum with no case above would sit here meaning
    // nothing, and a case for a code that no longer exists would pass vacuously.
    const covered = new Set([
      "contribution_empty",
      "contribution_id_duplicate",
      "contribution_id_invalid",
      "plugin_id_invalid",
      "plugin_id_reserved",
      "plugin_id_taken",
      "slot_unknown",
      "tool_key_mismatch",
      "tool_name_empty",
      "tool_name_not_namespaced",
      "tool_name_taken",
    ]);

    expect([...studioPluginDefectCodeSchema.options].sort()).toEqual([...covered].sort());
  });

  it("reads its collision scope from a real sink", () => {
    // The scope is passed IN so the rule stays pure, which leaves one thing worth pinning: the
    // shape a real bus answers with is the shape the scope wants.
    const sink = fakeStudioToolSink();
    sink.register(tool("acme.strava.send"));

    const scope: StudioPluginValidationScope = {
      installed: new Set(),
      tools: new Set(sink.registered().map((registered) => registered.name)),
    };

    expect(
      codes(plugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }), scope),
    ).toEqual(["tool_name_taken"]);
  });
});
