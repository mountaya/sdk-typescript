import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { loadedAgentToolBus } from "../../../test/agentTestHelpers.js";
import { PLAYBOOK } from "./playbook.gen.js";
import {
  type RecoveryAddendum,
  recoveryFor,
  selectSurfaces,
  studioRecoveryFor,
  surfaceTools,
} from "./studioRouter.js";
import { SURFACES } from "./surfaces.gen.js";

/**
 * The router bound to the generated tables: the reads an agent run makes of them.
 *
 * `router.test.ts` holds the routing rules over tables of its own. What is held here is the
 * binding: that the published reads answer from the playbook and the surfaces this package
 * generates, and from no other.
 */

describe("recoveryFor", () => {
  const recoveries = PLAYBOOK.flatMap((entry) =>
    entry.recovery.map((item) => ({ code: item.code, expected: item.do, tool: entry.id })),
  );

  test("answers the recovery the playbook states, for every tool and every code it lists one under", () => {
    // The control: a playbook that listed no recovery would pass the loop below over nothing.
    expect(recoveries.length).toBeGreaterThan(10);

    for (const { code, expected, tool } of recoveries) {
      expect(recoveryFor(tool, code), `${tool} under ${code}`).toBe(expected);
    }
  });

  test("tells a model refused by terrainGrid the area it may sample: 100 km², whatever the resolution", () => {
    // The Data API refuses a grid box over 100 km² at its bounds, counted before any sample. A
    // recovery that named no bound would leave the model retrying the view's box at another
    // resolution, which covers the same area and is refused again.
    const recovery = recoveryFor("terrainGrid", "invalid-input");

    expect(recovery).toBeDefined();
    expect(recovery).toContain("100 km²");
    expect(recovery).toMatch(/resolution does not change the area/);
    expect(recovery).toMatch(/between 2 and 64/);
  });

  test("answers undefined for a code the tool's entry does not list", () => {
    const [first] = recoveries;
    if (first === undefined) {
      throw new Error("The playbook lists no recovery.");
    }

    expect(recoveryFor(first.tool, "a-code-no-entry-lists")).toBeUndefined();
  });

  test("answers undefined for a failure that carries no code, an empty one included", () => {
    const [first] = recoveries;

    expect(recoveryFor(first?.tool ?? "", undefined)).toBeUndefined();
    expect(recoveryFor(first?.tool ?? "", "")).toBeUndefined();
  });

  test("answers undefined for a tool the playbook holds no entry for, whatever the code", () => {
    const [first] = recoveries;

    expect(recoveryFor("acme.tool.no.playbook.names", first?.code ?? "conflict")).toBeUndefined();
  });

  test("a code is read under its own tool: one tool's recovery never answers for another's", () => {
    const tools = new Map<string, Set<string>>();
    for (const { code, tool } of recoveries) {
      tools.set(tool, (tools.get(tool) ?? new Set()).add(code));
    }
    const apart = recoveries.find(({ code, tool }) =>
      [...tools].some(([other, codes]) => other !== tool && !codes.has(code)),
    );
    const other = [...tools].find(
      ([tool, codes]) => tool !== apart?.tool && !codes.has(apart?.code ?? ""),
    );

    // The control: some code is listed under one tool and not under another.
    expect(apart).toBeDefined();
    expect(other).toBeDefined();
    expect(recoveryFor(other?.[0] ?? "", apart?.code)).toBeUndefined();
  });
});

describe("studioRecoveryFor", () => {
  /** A tool and a code the playbook states a recovery under, and that recovery. */
  const stated = (): {
    readonly code: string;
    readonly recovery: string;
    readonly tool: string;
  } => {
    const entry = PLAYBOOK.find((candidate) => candidate.recovery.length > 0);
    const [first] = entry?.recovery ?? [];
    if (entry === undefined || first === undefined) {
      throw new Error("The playbook lists no recovery.");
    }

    return { code: first.code, recovery: first.do, tool: entry.id };
  };

  /** Holds every task queued on a microtask, where the runtime would raise it uncaught. */
  const surfacedFaults = (): (() => void)[] => {
    const surfaced: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    return surfaced;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("answers the playbook's recovery alone where the host states no addendum", () => {
    const { code, recovery, tool } = stated();

    expect(studioRecoveryFor(tool, code, undefined)).toBe(recovery);
  });

  test("appends the host's remedy to the playbook's, asked with the tool and the code", () => {
    const { code, recovery, tool } = stated();
    const addendum = vi.fn<RecoveryAddendum>(() => "  Offer the account page.  ");

    expect(studioRecoveryFor(tool, code, addendum)).toBe(`${recovery} Offer the account page.`);
    expect(addendum.mock.calls).toEqual([[tool, code]]);
  });

  test("answers the host's remedy alone for a failure the playbook states nothing for", () => {
    const addendum: RecoveryAddendum = (tool, code) => `${tool} failed with ${code}.`;

    expect(recoveryFor("acme.tool.no.playbook.names", "limit-reached")).toBeUndefined();
    expect(studioRecoveryFor("acme.tool.no.playbook.names", "limit-reached", addendum)).toBe(
      "acme.tool.no.playbook.names failed with limit-reached.",
    );
  });

  test("an addendum answering nothing, a blank or no string appends nothing", () => {
    const { code, recovery, tool } = stated();
    // The host's answer is typed and not checked: a value that is no string is no sentence.
    const noString = (() => 42) as unknown as RecoveryAddendum;

    expect(studioRecoveryFor(tool, code, () => undefined)).toBe(recovery);
    expect(studioRecoveryFor(tool, code, () => " \n ")).toBe(recovery);
    expect(studioRecoveryFor(tool, code, noString)).toBe(recovery);
    expect(studioRecoveryFor("acme.tool.no.playbook.names", "conflict", () => "")).toBeUndefined();
  });

  test("an addendum that throws appends nothing, and its fault reaches the program on a microtask", () => {
    const surfaced = surfacedFaults();
    const { code, recovery, tool } = stated();
    const fault = new Error("the host's remedy broke");

    expect(
      studioRecoveryFor(tool, code, () => {
        throw fault;
      }),
    ).toBe(recovery);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("a failure that carries no code is asked of nobody", () => {
    const { tool } = stated();
    const addendum = vi.fn<RecoveryAddendum>(() => "never read");

    expect(studioRecoveryFor(tool, undefined, addendum)).toBeUndefined();
    expect(studioRecoveryFor(tool, "", addendum)).toBeUndefined();
    expect(addendum).not.toHaveBeenCalled();
  });
});

describe("selectSurfaces and surfaceTools", () => {
  test("route over the generated surfaces: the always-on surface is in every decision", () => {
    const always = SURFACES.filter((surface) => surface.always).map((surface) => surface.id);

    expect(always.length).toBeGreaterThan(0);
    for (const id of always) {
      expect(selectSurfaces("").surfaces).toContain(id);
    }
  });

  test("answer the tools of the surfaces named, and none for a surface the tables do not hold", () => {
    const [first] = SURFACES;
    if (first === undefined) {
      throw new Error("The tables hold no surface.");
    }

    expect([...surfaceTools([first.id])].sort()).toEqual([...new Set(first.members)].sort());
    expect(surfaceTools(["a-surface-no-table-holds"]).size).toBe(0);
    expect(surfaceTools([]).size).toBe(0);
  });
});

describe("the generated tables and the bus", () => {
  /**
   * awaitingRegeneration names a verb the bus has retired and the generated tables still name,
   * each with the sentence that says what clears it. The tables are generated from the agent
   * descriptions in `mountaya/platform`, which no change here can reach, so a retired verb
   * stays in them until they are generated again. The list only shrinks: an entry the tables no
   * longer name fails as loudly as a verb missing from it.
   */
  const awaitingRegeneration: Readonly<Record<string, string>> = {};

  /**
   * namedVerbs reads the studio's verbs the tables name, with where each is named: every playbook
   * id and every surface member under the `studio.` namespace. The tables also name server tools
   * and Data API operations, which the browser bus never registers, so those stay out.
   */
  const namedVerbs = (): ReadonlyMap<string, readonly string[]> => {
    const named = new Map<string, string[]>();
    const note = (verb: string, where: string): void => {
      if (verb.startsWith("studio.")) {
        named.set(verb, [...(named.get(verb) ?? []), where]);
      }
    };

    for (const entry of PLAYBOOK) {
      note(entry.id, "the playbook");
    }

    for (const surface of SURFACES) {
      for (const member of surface.members) {
        note(member, `the "${surface.id}" surface`);
      }
    }

    return named;
  };

  /** registeredVerbs reads the names of every verb the studio's bus registers. */
  const registeredVerbs = (): ReadonlySet<string> => {
    const tools = loadedAgentToolBus().registered();

    return new Set(tools.map((tool) => tool.name));
  };

  test("name no studio verb the bus does not register", () => {
    // A verb the tables name and the bus does not hold is one the model is routed to and told to
    // call, and that answers `unknown-tool` every time it does.
    const registered = registeredVerbs();
    const named = namedVerbs();

    // The control: the tables name studio verbs at all.
    expect(named.size).toBeGreaterThan(0);

    const unregistered = [...named]
      .filter(([verb]) => !registered.has(verb) && !Object.hasOwn(awaitingRegeneration, verb))
      .map(([verb, where]) => `${verb} (${where.join(", ")})`);
    expect(unregistered).toEqual([]);
  });

  test("hold no verb awaiting regeneration that the tables no longer name or the bus registers", () => {
    const registered = registeredVerbs();
    const named = namedVerbs();

    const stale = Object.keys(awaitingRegeneration).filter(
      (verb) => !named.has(verb) || registered.has(verb),
    );
    expect(stale).toEqual([]);
  });
});
