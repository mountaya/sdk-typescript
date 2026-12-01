import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import type { StudioPlugin } from "../plugins/contracts/plugin.js";
import { StudioPluginEngine } from "../plugins/engines/studioPlugin.js";
import type { StudioCapability } from "../viewer/rules/capabilities.js";
import type { StudioTool } from "../viewer/rules/context.js";
import { fakeStudioToolContext, fakeStudioToolSink } from "./plugins.js";

/**
 * The two doubles a plugin author's own suite stands on.
 *
 * They are PUBLISHED (`@mountaya/studio/testing` is an entry point), so their behaviour is a
 * contract rather than a convenience, and the two halves worth pinning are the ones a consumer
 * writes a test against without reading the source: what `failOn` does after it has fired, and
 * which way the context's overrides merge.
 */

const tool = (name: string): StudioTool => ({
  capability: "editor",
  description: "a plugin's own verb",
  handler: () => ({ ok: true, summary: "done" }),
  input: z.object({}),
  name,
});

describe("the recording sink", () => {
  it("holds what was registered, in order", () => {
    const sink = fakeStudioToolSink();

    sink.register(tool("acme.strava.send"));
    sink.register(tool("acme.strava.push"));

    expect(sink.names()).toEqual(["acme.strava.send", "acme.strava.push"]);
  });

  it("refuses exactly the named tool, and nothing else", () => {
    // The half worth having: a registry's install is atomic and tool registration is the only
    // step that can fail, so "a sink throwing on the second of three leaves zero registered" is
    // untestable without something that throws on demand.
    const sink = fakeStudioToolSink();
    sink.failOn("acme.strava.push");

    expect(() => sink.register(tool("acme.strava.send"))).not.toThrow();
    expect(() => sink.register(tool("acme.strava.push"))).toThrow();
    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  it("stops refusing when handed null", () => {
    // Null is how a test that has asserted the refusal goes on to assert the recovery, in one
    // sink, without building a second one whose contents would start empty.
    const sink = fakeStudioToolSink();
    sink.failOn("acme.strava.push");

    expect(() => sink.register(tool("acme.strava.push"))).toThrow();

    sink.failOn(null);

    expect(() => sink.register(tool("acme.strava.push"))).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.push"]);
  });

  it("fails on a name it holds with the refusal it was told, and keeps what it held", () => {
    // A suite that asks for a failure reads the failure it asked for, whatever else the sink
    // has to say of that name.
    const sink = fakeStudioToolSink();
    const held = tool("acme.strava.send");
    sink.register(held);
    sink.failOn("acme.strava.send");

    expect(() => sink.register(tool("acme.strava.send"))).toThrow("refused acme.strava.send");
    expect(sink.registered()).toEqual([held]);
  });

  it("refuses a second tool under a name it holds, as a bus does, and keeps the first", () => {
    const sink = fakeStudioToolSink();
    const first = tool("acme.strava.send");
    sink.register(first);

    expect(() => sink.register(tool("acme.strava.send"))).toThrow(
      "tool already registered: acme.strava.send",
    );
    expect(sink.names()).toEqual(["acme.strava.send"]);
    expect(sink.registered()).toEqual([first]);
  });

  it("takes a name again once it was taken back", () => {
    const sink = fakeStudioToolSink();
    sink.register(tool("acme.strava.send"));
    sink.unregister("acme.strava.send");

    expect(() => sink.register(tool("acme.strava.send"))).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  it("records every unregister, whether or not the name was there", () => {
    // `names()` is what the sink HOLDS and `unregistered` is what it was ASKED to take back. The
    // second is what tells a registry's rollback apart from a registry that never registered.
    const sink = fakeStudioToolSink();
    sink.register(tool("acme.strava.send"));

    expect(sink.unregister("acme.strava.send")).toBe(true);
    expect(sink.unregister("acme.strava.never")).toBe(false);
    expect(sink.unregistered).toEqual(["acme.strava.send", "acme.strava.never"]);
    expect(sink.names()).toEqual([]);
  });

  it("satisfies the sink a registry takes, with no adapter", () => {
    // The reason the interface is structural at all: a `ToolBus` satisfies it unchanged, and so
    // must the double a consumer tests against, or the double is testing a different contract.
    const plugin: StudioPlugin = {
      contributions: [{ id: "send", label: "Send", run: () => {}, slot: "segment.menu" }],
      id: "acme.strava",
      tools: { "acme.strava.send": tool("acme.strava.send") },
    };
    const sink = fakeStudioToolSink();

    new StudioPluginEngine({ install: [plugin], tools: sink });

    expect(sink.names()).toEqual(["acme.strava.send"]);
  });
});

describe("the minimal tool context", () => {
  it("starts with the editor's grant and an anonymous viewer", () => {
    // The pair a plugin author most often gates against: `capabilities` says what the SURFACE is
    // and `viewer` says what the PERSON holds, and the second answering "nothing" is what an
    // unhydrated session looks like.
    const ctx = fakeStudioToolContext();

    expect(ctx.capabilities.has("editor")).toBe(true);
    expect(ctx.viewer.hasEntitlement("video-export")).toBe(false);
    expect(ctx.map).toBeNull();
  });

  it("lets an override REPLACE a default rather than merging into it", () => {
    // The spread is overrides-last, so a caller passing `capabilities` gets THEIR set and not
    // theirs plus `editor`. A gate test asserting "refused without the grant" depends on it.
    const ctx = fakeStudioToolContext({
      capabilities: new Set<StudioCapability>(["authenticated"]),
    });

    expect(ctx.capabilities.has("editor")).toBe(false);
    expect(ctx.capabilities.has("authenticated")).toBe(true);
  });

  it("leaves every member it was not given at its default", () => {
    const ui = fakeStudioToolContext().ui;
    const ctx = fakeStudioToolContext({ ui });

    expect(ctx.ui).toBe(ui);
    expect(ctx.capabilities.has("editor")).toBe(true);
  });

  it("builds a FRESH ui store per call", () => {
    // Two tests sharing one store is a test that passes in isolation and fails in a suite.
    expect(fakeStudioToolContext().ui).not.toBe(fakeStudioToolContext().ui);
  });
});
