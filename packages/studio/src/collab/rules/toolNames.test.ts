import { expect, test } from "vite-plus/test";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { collabToolContracts } from "../contracts/collab.js";
import { studioCollabTools } from "./toolNames.js";

/**
 * The dispatch table, held against the registry it dispatches into.
 *
 * This is the gate that makes the seam safe to have. The collaboration session of
 * `@mountaya/elements/collab` dispatches whatever string this record holds, with no
 * compile-time tie to the code that registers the tools, so a typo or a renamed contract is a
 * frame that arrives, dispatches nothing, and reports nothing. `dispatchUnsafe` is named for
 * exactly that.
 */

test("every tool the collaboration session dispatches is a registered studio tool", () => {
  const registered = new Set(Object.keys(studioToolContracts));

  // The registry's own control: a spread that resolved to nothing would make every name below
  // unregistered, and an empty registry would make the assertion vacuous in the other direction.
  expect(registered.size).toBeGreaterThan(50);

  const unregistered = Object.entries(studioCollabTools)
    .filter(([, name]) => !registered.has(name))
    .map(([key, name]) => `${key} -> ${name}`);

  expect(
    unregistered,
    "The session dispatches through `dispatchUnsafe`, so an unregistered name is a frame that " +
      "lands nowhere and says nothing.",
  ).toEqual([]);
});

test("every collab verb the session can reach is named in the table, and only those", () => {
  // The other direction, and the reason it is not simply `Object.keys(collabToolContracts)`:
  // a collab verb of the studio's own can be driven by the EDITOR rather than by an inbound
  // frame, so it belongs to the bus and not to this table. Naming each such verb is how a reader
  // can tell that the gap is a decision.
  const drivenLocally = {
    "studio.collab.reset":
      "a local teardown: the studio clears its own roster when a session closes, and no peer " +
      "frame asks for it",
  };

  const reachable = new Set(Object.values(studioCollabTools));
  const unreached = Object.keys(collabToolContracts).filter((name) => !reachable.has(name));

  expect(
    unreached.filter((name) => !(name in drivenLocally)),
    "A collab verb no inbound frame reaches is either missing from studioCollabTools or is " +
      "driven locally. Say which in drivenLocally.",
  ).toEqual([]);

  // And the freshness half: an entry excusing a verb that does not exist excuses nothing.
  for (const name of Object.keys(drivenLocally)) {
    expect(collabToolContracts, `${name} is no longer a collab contract`).toHaveProperty(name);
  }
});

test("the session dispatches no verb for a peer's pointer", () => {
  expect(Object.keys(studioCollabTools).filter((name) => /cursor/i.test(name))).toEqual([]);
});
