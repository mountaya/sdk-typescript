/**
 * A plugin's whole life on the bus: installed, dispatched, taken back, installed again.
 *
 * Every step of that is proved somewhere in isolation. What only a suite outside the package
 * drives is the SEQUENCE, and the sequence is where this family of defect lives: an uninstall
 * that takes the contributions off the menu and leaves the verbs on the bus looks exactly like
 * a working uninstall until the same plugin is installed a second time, at which point
 * `register` throws on its own names and the install a host asked for silently does not
 * happen.
 *
 * The other half is which authority owns an id. `sync` reconciles a DECLARED list and `install`
 * is the other path, and the two compose rather than compete: a settings screen that installed
 * a plugin on demand must not have it reconciled away by a host whose declared array never
 * named it. That is a property a reading of either method alone gets backwards, and the cost of
 * getting it backwards is a plugin that disappears on the host's next render.
 *
 * `unregister`'s reserved guard is here for the third reason the same directory exists: it is a
 * rule about NAMES, and a rule about names that matched a substring rather than a segment would
 * refuse a vendor called `studioish` and nobody would find out until that vendor shipped.
 */

import { expect, test } from "vite-plus/test";
import { z } from "zod";

import {
  type StudioCapability,
  type StudioTool,
  type StudioToolContext,
  ToolBus,
} from "@mountaya/studio";
import {
  RESERVED_PLUGIN_NAMESPACES,
  type StudioPlugin,
  StudioPluginEngine,
} from "@mountaya/studio/plugins";
import { fakeStudioToolContext, fakeViewer } from "@mountaya/studio/testing";

/** A tool under a vendor's own namespace, which is the only namespace a plugin may write into. */
const tool = (name: string, ran: string[]): StudioTool => ({
  capability: "editor",
  description: "Send the open itinerary to the vendor's own service.",
  handler: (_ctx, input) => {
    ran.push(`${name}:${String((input as { itineraryId?: string }).itineraryId)}`);

    return { ok: true, summary: "sent" };
  },
  input: z.object({ itineraryId: z.string() }),
  name,
});

const VERB = "acme.avalanche.send";

const plugin = (ran: string[]): StudioPlugin => ({
  id: "acme.avalanche",
  tools: { [VERB]: tool(VERB, ran) },
});

const contextFor = (): StudioToolContext =>
  fakeStudioToolContext({
    capabilities: new Set<StudioCapability>(["editor"]),
    viewer: fakeViewer(),
  });

/** A recording sink that is a real bus, so what the registry does lands where a host's does. */
const busSink = () => {
  const bus = new ToolBus<StudioToolContext, Record<string, unknown>>({
    reserved: RESERVED_PLUGIN_NAMESPACES,
  });

  return {
    bus,
    names: () => bus.registered().map((registered) => registered.name),
    sink: {
      register: (registering: StudioTool) => {
        bus.register(registering);
      },
      registered: () => bus.registered(),
      unregister: (name: string) => bus.unregister(name),
    },
  };
};

test("a declared plugin's verbs arrive on the bus with it, leave when the declaration does, and the same plugin declares again without a collision", async () => {
  const ran: string[] = [];
  const host = busSink();
  const registry = new StudioPluginEngine({ tools: host.sink });
  const declared = plugin(ran);

  registry.sync([declared]);
  expect(host.names()).toEqual([VERB]);

  const dispatched = await host.bus.dispatchUnsafe(contextFor(), VERB, { itineraryId: "it_1" });
  expect(dispatched.ok).toBe(true);
  expect(ran).toEqual([`${VERB}:it_1`]);

  registry.sync([]);

  // Gone from the bus, not merely gone from the menu. A verb that outlived its plugin stays in
  // the model's manifest for the rest of the session and answers a dispatch the host believes
  // it removed.
  expect(host.names()).toEqual([]);
  expect((await host.bus.dispatchUnsafe(contextFor(), VERB, { itineraryId: "it_2" })).ok).toBe(
    false,
  );

  // And the second declaration lands rather than throwing on its own names, which is what a
  // half-uninstall turns into: a host toggling a plugin off and on gets nothing back.
  registry.sync([declared]);
  expect(host.names()).toEqual([VERB]);
  await host.bus.dispatchUnsafe(contextFor(), VERB, { itineraryId: "it_3" });
  expect(ran).toEqual([`${VERB}:it_1`, `${VERB}:it_3`]);
});

test("a plugin installed on demand survives a host's reconciliation and leaves only when it is uninstalled", () => {
  const host = busSink();
  const registry = new StudioPluginEngine({ tools: host.sink });

  // The settings-screen path: a marketplace, a toggle, a plugin loaded because somebody asked
  // for it. It is a different authority from the host's declared array.
  registry.install(plugin([]));
  expect(host.names()).toEqual([VERB]);

  registry.sync([]);

  // Still there, and this is the property a reading of `sync` alone gets backwards. A
  // reconciliation that dropped it would make the two paths compete for the registry rather
  // than compose in it, and what a user would see is a plugin they just enabled vanishing on
  // the host's next render.
  expect(host.names()).toEqual([VERB]);

  expect(registry.uninstall("acme.avalanche")).toBe(true);
  expect(host.names()).toEqual([]);
  // Reported rather than thrown, so a teardown that runs twice is not an error.
  expect(registry.uninstall("acme.avalanche")).toBe(false);
});

test("the bus refuses to give back a reserved name at a segment boundary and hands back a vendor whose name merely starts with one", () => {
  const host = busSink();
  const ours = tool("studio.fake.verb", []);
  const theirs = tool("studioish.acme.verb", []);

  host.bus.register(ours);
  host.bus.register(theirs);

  // `studio` is reserved, so the studio's own verb stays whatever a caller holding the concrete
  // bus asks for. This is the ordinary accident it catches (a cleanup unregistering the wrong
  // name, a line copied out of a teardown), which would otherwise leave the studio silently
  // unable to save for the rest of the session.
  expect(host.bus.unregister("studio.fake.verb")).toBe(false);

  // And `studioish` is a different vendor, not a prefix of ours. A guard matching a substring
  // would refuse them their own name, and the first anybody would hear of it is that vendor's
  // plugin failing to uninstall in production.
  expect(host.bus.unregister("studioish.acme.verb")).toBe(true);
  expect(host.names()).toEqual(["studio.fake.verb"]);
});

test("a plugin's tools move with the sink a host rebinds them to, leaving nothing behind on the old bus", () => {
  const first = busSink();
  const second = busSink();
  const registry = new StudioPluginEngine({ tools: first.sink });

  registry.install(plugin([]));
  expect(first.names()).toEqual([VERB]);

  // A React host whose bus is a memo rebuilds it, and the registry has to be total in both
  // directions: every name off the outgoing sink, every installed plugin's tools onto the
  // incoming one. A move that only did half would leave a verb answering on a bus nothing
  // dispatches through, and the visible symptom is a menu item that does nothing.
  registry.attachTools(second.sink);

  expect(first.names()).toEqual([]);
  expect(second.names()).toEqual([VERB]);

  registry.attachTools(null);
  expect(second.names()).toEqual([]);
});
