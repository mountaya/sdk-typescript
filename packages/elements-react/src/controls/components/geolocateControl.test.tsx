// @vitest-environment happy-dom

import { runInNewContext } from "node:vm";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { MountayaMap } from "@mountaya/elements";
import { MountayaElementsError, MountayaElementsRejectionError } from "@mountaya/elements/errors";
import type { GeolocationPermission } from "@mountaya/elements/seams";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { GeolocateControl, type GeolocateControlProps } from "./GeolocateControl.js";

/**
 * What the control tells a reader after a fix, and what it reports to its host.
 *
 * The tooltip has two sentences, and the second one sends the reader to their settings.
 * So it is shown for one state alone, a permission that stands refused, which the geolocation
 * seam answers without prompting. A fix that timed out, a sensor with no signal and a browser
 * with no API all fail too, and none of them is fixed in the settings.
 */

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two types are assignable to one another, each way. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const ORDINARY = "Centre the map on where you are.";
const BLOCKED = "Location is blocked. Allow it in your settings.";

/**
 * A map stand-in whose permission and whose next fix a test sets.
 *
 * Typed through the real interface, so a rename on the facade breaks this.
 */
const fakeMap = (start: GeolocationPermission) => {
  const state: {
    /** How the seam answers the standing permission, where a test replaces the plain answer. */
    ask: (() => Promise<GeolocationPermission>) | undefined;
    fix: () => Promise<[number, number]>;
    /** How many fixes the control asked the map for. */
    fixes: number;
    permission: GeolocationPermission;
    /** How many times the control read the standing permission through the seam. */
    reads: number;
  } = {
    ask: undefined,
    fix: async () => [6.86, 45.83],
    fixes: 0,
    permission: start,
    reads: 0,
  };

  const map = {
    geolocation: {
      locate: async () => ({ ok: false as const, reason: "unavailable" as const }),
      permission: () => {
        state.reads += 1;

        return state.ask === undefined ? Promise.resolve(state.permission) : state.ask();
      },
    },
    locate: () => {
      state.fixes += 1;

      return state.fix();
    },
  };

  return { map: map as unknown as MountayaMap, state };
};

/**
 * Collects the rejections nothing handled while a test ran, read after the runtime has had a turn
 * to report them.
 *
 * The runtime reports one once the task that left it unhandled has ended, so the read waits for
 * the next task of the event loop. It waits on no clock.
 */
const watchUnhandled = () => {
  const seen: unknown[] = [];
  const note = (reason: unknown) => {
    seen.push(reason);
  };
  process.on("unhandledRejection", note);

  return async (): Promise<readonly unknown[]> => {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    process.off("unhandledRejection", note);

    return seen;
  };
};

/** What `MountayaMap.locate` rejects with for a fix the seam refused. */
const refusal = (reason: string) =>
  new MountayaElementsError(`Geolocation is unavailable: ${reason}.`);

const mount = async (map: MountayaMap, props: GeolocateControlProps = {}) => {
  const view = render(
    <MountayaElementsProvider map={map}>
      <GeolocateControl {...props} />
    </MountayaElementsProvider>,
  );

  // The permission read at mount answers on a microtask.
  await act(async () => {});

  return view;
};

/** Presses the control and lets the fix, and what the control reads after it, settle. */
const press = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Show my location" }));
  await act(async () => {});
};

/** The sentence under the tooltip's title, read as a pointer over the control reads it. */
const description = (container: HTMLElement): string | null | undefined => {
  const anchor = container.querySelector(".mtya-tooltip-anchor");
  if (anchor === null) {
    throw new Error("The control mounted no tooltip anchor.");
  }
  fireEvent.mouseEnter(anchor);

  return container.querySelector(".mtya-tooltip-description")?.textContent;
};

afterEach(cleanup);

describe("the blocked wording follows the permission, not the failure", () => {
  test("a fix that fails with location allowed keeps the ordinary sentence", async () => {
    const { map, state } = fakeMap("granted");
    state.fix = () => Promise.reject(refusal("unavailable"));
    const { container } = await mount(map);

    await press();

    expect(description(container)).toBe(ORDINARY);
  });

  test("a browser with no way to answer is not called blocked", async () => {
    const { map, state } = fakeMap("unknown");
    state.fix = () => Promise.reject(refusal("no_api"));
    const { container } = await mount(map);

    await press();

    expect(description(container)).toBe(ORDINARY);
  });

  test("a reader who refuses the prompt is told where the setting is", async () => {
    const { map, state } = fakeMap("prompt");
    state.fix = () => {
      state.permission = "denied";

      return Promise.reject(refusal("denied"));
    };
    const { container } = await mount(map);
    expect(description(container)).toBe(ORDINARY);

    await press();

    expect(description(container)).toBe(BLOCKED);
  });

  test("a permission refused before the mount reads as blocked from the start", async () => {
    const { map } = fakeMap("denied");
    const { container } = await mount(map);

    expect(description(container)).toBe(BLOCKED);
  });

  test("a fix that succeeds lowers the blocked wording", async () => {
    // The reader followed the tooltip: location is allowed again in the settings, and the next
    // press is answered. The sentence that sent them there has nothing left to say.
    const { map, state } = fakeMap("denied");
    const { container } = await mount(map);
    expect(description(container)).toBe(BLOCKED);

    state.permission = "granted";
    await press();

    expect(description(container)).toBe(ORDINARY);
  });

  test("the control is live again once a fix has settled, whichever way", async () => {
    const { map, state } = fakeMap("granted");
    state.fix = () => Promise.reject(refusal("unavailable"));
    await mount(map);
    const button = screen.getByRole("button", { name: "Show my location" });

    await press();

    expect(button.getAttribute("aria-busy")).toBe("false");
  });
});

/**
 * A seam is the host's to write, and only its `locate` promises never to reject. A permission
 * read that fails says nothing about the permission, so it is read as no answer: the fix still
 * settles, its failure still reaches the host, and nothing is left for the runtime to report.
 */
describe("a seam that fails to say what the permission is", () => {
  const failures: readonly (readonly [string, () => Promise<GeolocationPermission>])[] = [
    ["rejects", () => Promise.reject(new Error("the bridge is gone"))],
    [
      "throws",
      () => {
        throw new Error("the bridge is gone");
      },
    ],
  ];

  test.each(failures)(
    "a read that %s after a fix leaves the control live, and the fix's failure reported",
    async (_how, ask) => {
      const { map, state } = fakeMap("granted");
      const thrown = refusal("unavailable");
      state.fix = () => Promise.reject(thrown);
      const onError = vi.fn<(error: Error) => void>();
      const { container } = await mount(map, { onError });
      const unhandled = watchUnhandled();

      state.ask = ask;
      await press();

      expect(
        screen.getByRole("button", { name: "Show my location" }).getAttribute("aria-busy"),
      ).toBe("false");
      expect(onError).toHaveBeenCalledExactlyOnceWith(thrown);
      expect(description(container)).toBe(ORDINARY);
      expect(await unhandled()).toEqual([]);
    },
  );

  test.each(failures)(
    "a read that %s at the mount is not called blocked, and the control still locates",
    async (_how, ask) => {
      const { map, state } = fakeMap("denied");
      state.ask = ask;
      const unhandled = watchUnhandled();
      const { container } = await mount(map);

      expect(description(container)).toBe(ORDINARY);

      await press();

      expect(
        screen.getByRole("button", { name: "Show my location" }).getAttribute("aria-busy"),
      ).toBe("false");
      expect(await unhandled()).toEqual([]);
    },
  );

  test.each([
    ["fails", () => Promise.reject(refusal("unavailable")), 1],
    ["succeeds", async (): Promise<[number, number]> => [6.86, 45.83], 0],
  ] as const)(
    "a read that never settles after a fix that %s leaves the control live, and the fix answered",
    async (_how, fix, reports) => {
      // The fix has settled, and that is all the pressed state and the report wait on: a seam
      // whose read hangs holds the wording as it stood, and nothing else.
      const { map, state } = fakeMap("denied");
      state.fix = fix;
      const onError = vi.fn<(error: Error) => void>();
      const { container } = await mount(map, { onError });

      state.ask = () => new Promise<GeolocationPermission>(() => {});
      await press();

      expect(
        screen.getByRole("button", { name: "Show my location" }).getAttribute("aria-busy"),
      ).toBe("false");
      expect(onError).toHaveBeenCalledTimes(reports);
      expect(description(container)).toBe(BLOCKED);
    },
  );

  test("a read that fails after a refusal stood lowers the blocked wording", async () => {
    // The sentence sends the reader to their settings on the seam's word that location stands
    // refused. A seam that stops answering has withdrawn that word.
    const { map, state } = fakeMap("denied");
    const { container } = await mount(map);
    expect(description(container)).toBe(BLOCKED);

    state.ask = () => Promise.reject(new Error("the bridge is gone"));
    await press();

    expect(description(container)).toBe(ORDINARY);
  });
});

describe("the default request", () => {
  /** A fix the test settles by hand, so the control is read while it is in flight. */
  const heldFix = () => {
    const pending: {
      fail: (reason: unknown) => void;
      land: () => void;
    } = { fail: () => {}, land: () => {} };
    const fix = new Promise<[number, number]>((resolve, reject) => {
      pending.land = () => resolve([6.86, 45.83]);
      pending.fail = reject;
    });

    return { fix, pending };
  };

  const control = () => screen.getByRole("button", { name: "Show my location" });

  test("a press asks the map for one fix, and the button is busy until it lands", async () => {
    const { map, state } = fakeMap("granted");
    const { fix, pending } = heldFix();
    state.fix = () => fix;
    await mount(map);
    expect(state.fixes).toBe(0);
    expect(control().getAttribute("aria-busy")).toBe("false");

    fireEvent.click(control());

    expect(state.fixes).toBe(1);
    expect(control().getAttribute("aria-busy")).toBe("true");
    // Painted with the accent while the fix is out, and by the stylesheet otherwise.
    expect(control().style.color).toBe("var(--mtya-accent)");

    pending.land();
    await act(async () => {});

    expect(state.fixes).toBe(1);
    expect(control().getAttribute("aria-busy")).toBe("false");
    expect(control().style.color).toBe("");
  });

  test("the button is busy until a fix that fails has failed", async () => {
    const { map, state } = fakeMap("granted");
    const { fix, pending } = heldFix();
    state.fix = () => fix;
    const onError = vi.fn<(error: Error) => void>();
    await mount(map, { onError });

    fireEvent.click(control());
    await act(async () => {});

    expect(control().getAttribute("aria-busy")).toBe("true");
    expect(onError).not.toHaveBeenCalled();

    const thrown = refusal("timeout");
    pending.fail(thrown);
    await act(async () => {});

    expect(control().getAttribute("aria-busy")).toBe("false");
    expect(onError).toHaveBeenCalledExactlyOnceWith(thrown);
  });

  test("two presses are busy until both fixes have settled", async () => {
    // Each press asks for a fix of its own, and the control is busy from a press until its fix
    // settles: while the second is out, the first one settling ends nothing.
    const { map, state } = fakeMap("granted");
    const fixes = [heldFix(), heldFix()];
    state.fix = () => fixes[state.fixes - 1]?.fix ?? Promise.reject(refusal("unavailable"));
    await mount(map);

    fireEvent.click(control());
    fireEvent.click(control());
    fixes[0]?.pending.land();
    await act(async () => {});

    expect(state.fixes).toBe(2);
    expect(control().getAttribute("aria-busy")).toBe("true");

    fixes[1]?.pending.land();
    await act(async () => {});

    expect(control().getAttribute("aria-busy")).toBe("false");
  });

  test("each press asks the map again", async () => {
    const { map, state } = fakeMap("granted");
    await mount(map);

    await press();
    await press();

    expect(state.fixes).toBe(2);
  });

  test("the permission is read through the map's seam at the mount, and no fix is asked for", async () => {
    const { map, state } = fakeMap("granted");

    await mount(map);

    expect(state.reads).toBe(1);
    expect(state.fixes).toBe(0);
  });

  test("the permission is read once more for each fix, after it has settled", async () => {
    const { map, state } = fakeMap("granted");
    const { fix, pending } = heldFix();
    state.fix = () => fix;
    await mount(map);

    fireEvent.click(control());
    await act(async () => {});
    expect(state.reads).toBe(1);

    pending.land();
    await act(async () => {});

    expect(state.reads).toBe(2);
  });

  test("a render that changes nothing reads the permission no second time", async () => {
    const { map, state } = fakeMap("granted");
    const view = await mount(map);

    view.rerender(
      <MountayaElementsProvider map={map}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});

    expect(state.reads).toBe(1);
  });

  test("a map that replaces the first is asked for its own permission", async () => {
    const first = fakeMap("granted");
    const second = fakeMap("denied");
    const view = await mount(first.map);
    expect(description(view.container)).toBe(ORDINARY);

    view.rerender(
      <MountayaElementsProvider map={second.map}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});

    expect(second.state.reads).toBe(1);
    expect(description(view.container)).toBe(BLOCKED);
  });

  test("an answer from the map that was replaced is dropped", async () => {
    // The first map's seam answers late, after the map under the control is another one. Its
    // word is about a map that is not the one the control shows.
    const first = fakeMap("granted");
    const second = fakeMap("granted");
    let answer: (permission: GeolocationPermission) => void = () => {};
    first.state.ask = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const view = await mount(first.map);

    view.rerender(
      <MountayaElementsProvider map={second.map}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});
    answer("denied");
    await act(async () => {});

    expect(description(view.container)).toBe(ORDINARY);
  });

  test("an answer from a map that was taken away is dropped", async () => {
    const { map, state } = fakeMap("granted");
    let answer: (permission: GeolocationPermission) => void = () => {};
    state.ask = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const view = await mount(map);

    view.rerender(
      <MountayaElementsProvider map={null}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});
    answer("denied");
    await act(async () => {});

    expect(description(view.container)).toBe(ORDINARY);
  });

  test("a map standing in for another says nothing is blocked until its permission is read", async () => {
    // The sentence is the word of the seam of the map the control stands over. Until the map that
    // stands now answers, nothing has said its location is refused.
    const first = fakeMap("denied");
    const second = fakeMap("denied");
    let answer: (permission: GeolocationPermission) => void = () => {};
    second.state.ask = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const view = await mount(first.map);
    expect(description(view.container)).toBe(BLOCKED);

    view.rerender(
      <MountayaElementsProvider map={second.map}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});
    expect(description(view.container)).toBe(ORDINARY);

    answer("denied");
    await act(async () => {});

    expect(description(view.container)).toBe(BLOCKED);
  });

  test("a map that is taken away takes the blocked sentence with it", async () => {
    // The sentence is the seam's word on the permission. With no map there is no seam to have
    // said it, and nothing to send the reader to their settings for.
    const { map } = fakeMap("denied");
    const view = await mount(map);
    expect(description(view.container)).toBe(BLOCKED);

    view.rerender(
      <MountayaElementsProvider map={null}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});

    expect(description(view.container)).toBe(ORDINARY);
  });

  test("a read that answers after a later one is dropped", async () => {
    // A seam whose read is slow has two out at once: the one made at the mount and the one made
    // after a fix. The later read is the later word on the permission, whichever answers first.
    const { map, state } = fakeMap("granted");
    const answers: ((permission: GeolocationPermission) => void)[] = [];
    state.ask = () =>
      new Promise((resolve) => {
        answers.push(resolve);
      });
    const { container } = await mount(map);

    await press();
    expect(answers).toHaveLength(2);

    answers[1]?.("denied");
    await act(async () => {});
    expect(description(container)).toBe(BLOCKED);

    answers[0]?.("granted");
    await act(async () => {});

    expect(description(container)).toBe(BLOCKED);
  });

  test("a fix that lands after its map was replaced leaves the wording to the map that is there", async () => {
    // The fix was asked of the first map. By the time it lands the control stands over the
    // second, whose permission is the one its sentence is about.
    const first = fakeMap("granted");
    const second = fakeMap("granted");
    const { fix, pending } = heldFix();
    first.state.fix = () => fix;
    const view = await mount(first.map);

    fireEvent.click(control());
    view.rerender(
      <MountayaElementsProvider map={second.map}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});

    first.state.permission = "denied";
    pending.land();
    await act(async () => {});

    expect(control().getAttribute("aria-busy")).toBe("false");
    expect(first.state.reads).toBe(1);
    expect(description(view.container)).toBe(ORDINARY);
  });

  test("a press after the map was replaced asks the map that is there", async () => {
    const first = fakeMap("granted");
    const second = fakeMap("granted");
    const view = await mount(first.map);

    view.rerender(
      <MountayaElementsProvider map={second.map}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );
    await act(async () => {});
    await press();

    expect(first.state.fixes).toBe(0);
    expect(second.state.fixes).toBe(1);
  });

  test("with no map and no request of its own the control is disabled", () => {
    render(
      <MountayaElementsProvider map={null}>
        <GeolocateControl />
      </MountayaElementsProvider>,
    );

    expect(control()).toHaveProperty("disabled", true);
  });
});

describe("what the control reports", () => {
  test("a refused fix reaches onError as the error the map threw", async () => {
    const { map, state } = fakeMap("granted");
    const thrown = refusal("unavailable");
    state.fix = () => Promise.reject(thrown);
    const onError = vi.fn<(error: Error) => void>();
    await mount(map, { onError });

    await press();

    expect(onError).toHaveBeenCalledExactlyOnceWith(thrown);
  });

  test("a rejection that is no Error is reported as one, with the value as its cause", async () => {
    const { map, state } = fakeMap("granted");
    state.fix = () => Promise.reject("the sensor said no");
    const onError = vi.fn<(error: Error) => void>();
    await mount(map, { onError });

    await press();

    expect(onError).toHaveBeenCalledOnce();
    const reported = onError.mock.calls[0]?.[0];
    // The family's one wrap, so a handler tells a value of the host's own from an error thrown.
    expect(reported).toBeInstanceOf(MountayaElementsRejectionError);
    expect(reported?.cause).toBe("the sensor said no");
    expect(reported?.message).toMatch(/location/i);
    expect(reported?.message).toContain("geolocation seam");
  });

  test("an Error of another realm reaches onError as it was thrown", async () => {
    // An error made in a frame or a worker is no instance of this realm's `Error`.
    const foreign: unknown = runInNewContext("new Error('the frame said no')");
    const { map, state } = fakeMap("granted");
    state.fix = () => Promise.reject(foreign);
    const onError = vi.fn<(error: Error) => void>();
    await mount(map, { onError });

    await press();

    expect(foreign instanceof Error).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toBe(foreign);
  });

  test("a fix that settles after the control unmounted reports nothing", async () => {
    const { map, state } = fakeMap("granted");
    let fail: (() => void) | undefined;
    state.fix = () =>
      new Promise((_resolve, reject) => {
        fail = () => reject(refusal("unavailable"));
      });
    const onError = vi.fn<(error: Error) => void>();
    const view = await mount(map, { onError });

    fireEvent.click(screen.getByRole("button", { name: "Show my location" }));
    view.unmount();
    fail?.();
    await act(async () => {});

    expect(onError).not.toHaveBeenCalled();
  });

  test("a fix that succeeds reports nothing", async () => {
    const { map } = fakeMap("granted");
    const onError = vi.fn<(error: Error) => void>();
    await mount(map, { onError });

    await press();

    expect(onError).not.toHaveBeenCalled();
  });

  test("the handler is typed for an Error, as every element's is", () => {
    held<Same<Parameters<NonNullable<GeolocateControlProps["onError"]>>[0], Error>>(true);
  });
});
