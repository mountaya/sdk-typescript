// @vitest-environment happy-dom

import { join } from "node:path";
import { setTimeout as nodeSetTimeout } from "node:timers";

import { cleanup, render } from "@testing-library/react";
import ts from "@typescript/typescript6";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { moduleAt } from "../test/moduleReader.js";
import { scopeTimeouts } from "../test/timeoutScope.js";

/**
 * No timeout a test file starts outlives the file.
 *
 * Vitest's happy-dom environment leaves Node's `setTimeout` in place of the window's, so a
 * timeout a component starts is Node's and stays live once the environment has taken the window
 * away. One that fires then runs a state update against a missing `window`, and the run ends on
 * `ReferenceError: window is not defined` with every test passing.
 *
 * An unmount does not reach every such timeout. An effect that starts one and returns no
 * cleanup leaves it pending, and a frame that is never cancelled starts one after the unmount
 * has run. A browser ends both with the document; Node fires them a delay later.
 *
 * `test/setupTimeouts.ts` ends the file's timeouts in its `afterAll`, through the scope the first
 * half of this suite holds. The second half holds the reason: a timeout an unmount leaves, the
 * scope clearing it, and the timeout a frame starts after the file's last hook.
 */

afterEach(cleanup);

/** A host that hands out handles in order and records each clear, in place of the global object. */
const hostDouble = () => {
  const started: number[] = [];
  const start = (..._parameters: unknown[]): number => {
    started.push(started.length + 1);

    return started.length;
  };

  return {
    clearTimeout: vi.fn<(handle: number) => void>(),
    setTimeout: Object.assign(start, { carried: "beside the call" }),
    started,
  };
};

describe("scopeTimeouts", () => {
  it("starts a timeout through the host's own setTimeout, with what the caller passed", () => {
    const own = vi.fn((..._parameters: unknown[]): number => 7);
    const host = { clearTimeout: vi.fn<(handle: number) => void>(), setTimeout: own };
    const handler = (): void => {};

    const scope = scopeTimeouts(host);
    const handle = host.setTimeout(handler, 150, "a", 2);

    expect(handle).toBe(7);
    expect(own).toHaveBeenCalledExactlyOnceWith(handler, 150, "a", 2);

    scope.end();
  });

  it("clears every timeout started since the scope began, each once", () => {
    const host = hostDouble();
    const before = host.setTimeout(() => {}, 0);

    const scope = scopeTimeouts(host);
    const first = host.setTimeout(() => {}, 150);
    const second = host.setTimeout(() => {}, 0);
    scope.end();

    expect(host.clearTimeout.mock.calls).toEqual([[first], [second]]);
    expect(host.clearTimeout).not.toHaveBeenCalledWith(before);
  });

  it("clears a timeout started after its end as it starts, and still answers its handle", () => {
    // The file is over once the scope ends, and the environment's teardown is still to come:
    // an animation frame left pending fires in between and starts its timeout then.
    const host = hostDouble();

    const scope = scopeTimeouts(host);
    scope.end();
    const late = host.setTimeout(() => {}, 150);

    expect(late).toBe(host.started.at(-1));
    expect(host.clearTimeout.mock.calls).toEqual([[late]]);
  });

  it("does nothing on a second end", () => {
    const host = hostDouble();

    const scope = scopeTimeouts(host);
    host.setTimeout(() => {}, 150);
    scope.end();
    scope.end();

    expect(host.clearTimeout).toHaveBeenCalledTimes(1);
  });

  it("keeps what setTimeout carries beside its call", () => {
    // `util.promisify(setTimeout)` reads a member of the function, and a wrapper that dropped it
    // would hand every suite of the package a `setTimeout` that no longer promisifies.
    const host = hostDouble();
    const own = host.setTimeout;

    const scope = scopeTimeouts(host);

    expect(host.setTimeout).not.toBe(own);
    expect(host.setTimeout.carried).toBe("beside the call");
    expect(host.setTimeout.name).toBe(own.name);

    scope.end();
  });

  it("opens over the host's own setTimeout where an ended scope still stands on it", () => {
    // One global object serves every file of a worker under `isolate: false`, and the setup
    // module opens a scope for each: the second finds the first's recording function in place.
    const host = hostDouble();

    scopeTimeouts(host).end();
    const second = scopeTimeouts(host);
    const handle = host.setTimeout(() => {}, 150);

    expect(handle).toBe(host.started.at(-1));
    expect(host.clearTimeout).not.toHaveBeenCalled();

    second.end();

    expect(host.clearTimeout.mock.calls).toEqual([[handle]]);
  });

  it("opens over the host's own setTimeout where a live scope stands on it", () => {
    // Each scope ends what it recorded and nothing of the other's.
    const host = hostDouble();

    const first = scopeTimeouts(host);
    const early = host.setTimeout(() => {}, 150);
    const second = scopeTimeouts(host);
    const late = host.setTimeout(() => {}, 150);
    first.end();

    expect(host.clearTimeout.mock.calls).toEqual([[early]]);

    second.end();

    expect(host.clearTimeout.mock.calls).toEqual([[early], [late]]);
  });

  it("opens over a spy that stands over a scope, so the spy sees each timeout", () => {
    // What stands on the host decides: a spy is the host's own function for as long as it is
    // installed, and it answers nothing of the scope beneath it.
    const host = hostDouble();
    const outer = scopeTimeouts(host);
    const spied = vi.spyOn(host, "setTimeout");

    const inner = scopeTimeouts(host);
    const handle = host.setTimeout(() => {}, 150);

    expect(spied).toHaveBeenCalledTimes(1);

    inner.end();
    outer.end();

    expect(host.clearTimeout).toHaveBeenCalledWith(handle);
  });
});

/** The delay of the timeouts the components below start, which no other timeout here uses. */
const LEFT_MS = 150;

/** One turn of the event loop: happy-dom runs an animation frame as an immediate. */
const frameTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A component whose effect starts a timeout and returns no cleanup, so its unmount leaves it. */
const LeftTimeout = () => {
  useEffect(() => {
    setTimeout(() => {}, LEFT_MS);
  }, []);

  return <div>shown</div>;
};

/**
 * A component whose effect asks for a frame that starts a timeout, and cancels neither, so the
 * frame still runs after the unmount and starts the timeout then.
 */
const FrameTimeout = () => {
  useEffect(() => {
    requestAnimationFrame(() => {
      setTimeout(() => {}, LEFT_MS);
    });
  }, []);

  return <div>shown</div>;
};

describe("a timeout no unmount reaches", () => {
  it("stays live past the unmount, and the scope's end clears it", () => {
    // The spies first: the scope then reads the spied pair as the host's own, so its end is
    // seen here and hands the spy back for `restoreMocks` to take off.
    const started = vi.spyOn(globalThis, "setTimeout");
    const cleared = vi.spyOn(globalThis, "clearTimeout");
    const scope = scopeTimeouts(globalThis);
    const leftTimeouts = (): unknown[] =>
      started.mock.calls.flatMap(([, delay], index) =>
        delay === LEFT_MS ? [started.mock.results[index]?.value] : [],
      );
    const live = (): unknown[] =>
      leftTimeouts().filter((handle) => !cleared.mock.calls.some(([id]) => id === handle));

    render(<LeftTimeout />);
    cleanup();

    // The unmount ran and cleared nothing, so the timeout is still Node's to fire.
    expect(leftTimeouts()).toHaveLength(1);
    expect(live()).toHaveLength(1);

    scope.end();

    expect(live()).toEqual([]);
  });

  it("leaves no timeout live when a frame starts one after the file ends", async () => {
    const started = vi.spyOn(globalThis, "setTimeout");
    const cleared = vi.spyOn(globalThis, "clearTimeout");
    const scope = scopeTimeouts(globalThis);
    const live = (): unknown[] =>
      started.mock.calls
        .flatMap(([, delay], index) =>
          delay === LEFT_MS ? [started.mock.results[index]?.value] : [],
        )
        .filter((handle) => !cleared.mock.calls.some(([id]) => id === handle));

    render(<FrameTimeout />);

    // The end comes first, as a file's last hook does, and the frame after it, as it does while
    // the hooks registered before it still run.
    cleanup();
    scope.end();
    for (let turn = 0; turn < 8; turn += 1) {
      await frameTurn();
    }

    expect(started.mock.calls.some(([, delay]) => delay === LEFT_MS)).toBe(true);
    expect(live()).toEqual([]);
  });
});

/** The `setupFiles` entries the package's `vite.config.ts` lists, in the order it lists them. */
const listedSetupFiles = (): readonly string[] => {
  const listed: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "setupFiles" &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const element of node.initializer.elements) {
        if (ts.isStringLiteralLike(element)) {
          listed.push(element.text);
        }
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(moduleAt(join(import.meta.dirname, "..", "vite.config.ts")).source);

  return listed;
};

/**
 * The `sequence.setupFiles` member the package's `vite.config.ts` states, or undefined where it
 * states none.
 */
const statedSetupSequence = (): string | undefined => {
  let stated: string | undefined;
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "sequence" &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const member of node.initializer.properties) {
        if (
          ts.isPropertyAssignment(member) &&
          ts.isIdentifier(member.name) &&
          member.name.text === "setupFiles" &&
          ts.isStringLiteralLike(member.initializer)
        ) {
          stated = member.initializer.text;
        }
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(moduleAt(join(import.meta.dirname, "..", "vite.config.ts")).source);

  return stated;
};

describe("the package's setup", () => {
  it("scopes every suite's timeouts: the global setTimeout is not Node's own", () => {
    // What `test/setupTimeouts.ts` installs before a suite's first line. A configuration that
    // drops the setup file leaves Node's function here, and this case names it.
    expect(globalThis.setTimeout).not.toBe(nodeSetTimeout);
    expect(globalThis.setTimeout.name).toBe("setTimeout");
  });

  it("is listed ahead of the hygiene module, so a file is judged before its timeouts end", () => {
    // `afterAll` hooks run in reverse order of registration, and a setup file registers its own
    // as it is evaluated. The hygiene module's closing drain lets a timer the last test started
    // fire and judges what it prints. The scope's end clears that timer, so it is the hook
    // registered first and run last.
    expect(listedSetupFiles()).toEqual([
      "./test/setupTimeouts.ts",
      "../../scripts/check/vitest-hygiene.mjs",
    ]);
  });

  it("states that its setup files load in the order listed, so the list is an order", () => {
    // Loaded in parallel, the two modules register their hooks in whichever order their imports
    // settle, and the scope's end then runs ahead of the hygiene module's drain.
    expect(statedSetupSequence()).toBe("list");
  });
});
