// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import type { ToolBusContext, ToolBusDispatch, ToolCapability, ToolResult } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import { StudioProvider } from "../../headless/providers/studio.js";
import { makePoiWaypoint } from "../../testing/itinerary.js";
import { useWaypointDetailsEditor } from "./useWaypointDetailsEditor.js";

/**
 * One place's edit in progress, held directly: what reads as a change, which verbs a save plans
 * and in what order, where a save stops, and what it tells the surface that mounted it.
 *
 * The workbench's and the dialog's suites reach the hook through a layout. A layout disables its
 * Save where the editor withholds it, so the run's own guards are held here, by calling `save`.
 */

afterEach(cleanup);

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/** A refusal the failure alert reports, as a server that turned the write down answers it. */
const refusedWrite: ToolResult = { code: "forbidden", error: "403", ok: false };

/** A named spring with a row in each list of its details, so its draft carries row keys. */
const springWaypoint = (): ItineraryWaypoint => ({
  ...makePoiWaypoint({
    color: "#1971c2",
    coordinate: [6.72, 45.85],
    icon: "droplet",
    id: "wp-1",
    name: "The spring",
    position: 0,
  }),
  description: "Cold water",
  media: {
    links: [{ label: "Refuge", url: "https://example.com/refuge" }],
    photos: [{ caption: null, url: "https://example.com/spring.jpg" }],
  },
  properties: [{ format: "text", key: "field-1", label: "Flow", value: "steady" }],
});

/** The place the editor opens on, and the answer the bus gives each verb it is scripted for. */
interface EditorMountOptions {
  /** The result per verb. A verb with none answers a success. */
  readonly answers?: Readonly<Record<string, ToolResult>> | undefined;
  /** The place. The named spring where left out. */
  readonly waypoint?: ItineraryWaypoint | undefined;
}

const mountEditor = ({ answers = {}, waypoint = springWaypoint() }: EditorMountOptions = {}) => {
  const dispatch = vi.fn(
    async (_context: unknown, name: unknown, _input: unknown): Promise<ToolResult> =>
      answers[String(name)] ?? { ok: true, summary: "" },
  );
  // A double of the two members the hook calls. The bus's own type carries every verb's input
  // and answer, which a double that answers a scripted result by name cannot state.
  const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBusDispatch<ToolBusContext>;
  const onSaved = vi.fn<() => void>();
  const hook = renderHook(
    (current: ItineraryWaypoint) =>
      useWaypointDetailsEditor({
        autoNameOf: (icon) => `${icon ?? "none"} 1`,
        itineraryId: "itin-1",
        onSaved,
        waypoint: current,
      }),
    {
      initialProps: waypoint,
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioProvider data={{ bus, context }}>{children}</StudioProvider>
      ),
    },
  );

  /** The verb and the input of each dispatch, in order. */
  const dispatched = (): { input: unknown; name: string }[] =>
    dispatch.mock.calls.map(([, name, input]) => ({ input, name: String(name) }));

  return {
    dispatch,
    dispatched,
    hook,
    onSaved,
    /** Fires a save and lets every dispatch it chains answer. */
    save: async (): Promise<void> => {
      await act(async () => {
        hook.result.current.save();
      });
    },
    /** The verbs dispatched, in order. */
    verbs: (): string[] => dispatched().map(({ name }) => name),
  };
};

describe("what reads as a change", () => {
  it("is nothing on a place just opened, though each draft row carries a key of this read", () => {
    const first = mountEditor();
    const second = mountEditor();

    // The control: the rows do carry keys, and two reads of one place mint two sets of them.
    const firstKey = first.hook.result.current.draft.links[0]?.rowId;
    expect(firstKey).toBeDefined();
    expect(second.hook.result.current.draft.links[0]?.rowId).not.toBe(firstKey);

    expect(first.hook.result.current.dirty).toBe(false);
    expect(second.hook.result.current.dirty).toBe(false);
  });

  it("follows a field of the details there and back", () => {
    const { hook } = mountEditor();

    act(() => hook.result.current.patch({ phone: "+33 4 50 00 00 00" }));
    expect(hook.result.current.dirty).toBe(true);

    act(() => hook.result.current.patch({ phone: "" }));
    expect(hook.result.current.dirty).toBe(false);
  });

  it("follows the description by its text, so spaces around it are no change", () => {
    const { hook } = mountEditor();

    act(() => hook.result.current.setDescription("  Cold water "));
    expect(hook.result.current.dirty).toBe(false);

    act(() => hook.result.current.setDescription("Cold water, all summer"));
    expect(hook.result.current.dirty).toBe(true);
  });

  it("follows the glyph there and back", () => {
    const { hook } = mountEditor();

    act(() => hook.result.current.setIcon("hut"));
    expect(hook.result.current.dirty).toBe(true);

    act(() => hook.result.current.setIcon("droplet"));
    expect(hook.result.current.dirty).toBe(false);
  });

  it("follows the colour there and back", () => {
    const { hook } = mountEditor();

    act(() => hook.result.current.setColor("#e03131"));
    expect(hook.result.current.dirty).toBe(true);

    act(() => hook.result.current.setColor("#1971c2"));
    expect(hook.result.current.dirty).toBe(false);
  });
});

describe("the name", () => {
  it("emptied on a named point of interest is no change: not dirty, not refused, and never sent", async () => {
    // A point of interest is never unnamed, so an emptied field keeps the name the list shows. A
    // save offered for it would run, close, and leave the stored name where it was.
    const { hook, save, verbs } = mountEditor();

    act(() => hook.result.current.setName("   "));

    expect(hook.result.current.dirty).toBe(false);
    expect(hook.result.current.nameInvalid).toBe(false);
    expect(hook.result.current.confirmDisabledReason).toBeUndefined();

    // Beside a change that is one, the save writes that change and no rename.
    act(() => hook.result.current.setColor("#e03131"));
    await save();

    expect(verbs()).toEqual(["studio.itinerary.waypoint.recolor"]);
  });

  it("emptied on a named point is the clear: a change, not refused, and sent as null", async () => {
    const { dispatched, hook, save } = mountEditor({
      waypoint: { ...springWaypoint(), mode: "point" },
    });

    act(() => hook.result.current.setName("   "));

    expect(hook.result.current.dirty).toBe(true);
    expect(hook.result.current.nameInvalid).toBe(false);
    expect(hook.result.current.confirmDisabledReason).toBeUndefined();

    await save();

    expect(dispatched()).toEqual([
      {
        input: { itineraryId: "itin-1", name: null, waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.rename",
      },
    ]);
  });

  it("emptied on a point saved with no name is no change", () => {
    const { hook } = mountEditor({
      waypoint: { ...springWaypoint(), mode: "point", name: null },
    });

    act(() => hook.result.current.setName(" "));

    expect(hook.result.current.dirty).toBe(false);
  });

  it("of one character withholds Save with the name's own sentence", () => {
    const { hook } = mountEditor();

    act(() => hook.result.current.setName("S"));

    expect(hook.result.current.nameInvalid).toBe(true);
    expect(hook.result.current.confirmDisabledReason).toBe(
      studioStrings.en.waypointDetails.nameInvalid,
    );
  });

  it("typed back to the stored one is no change", () => {
    const { hook } = mountEditor();

    act(() => hook.result.current.setName("The source"));
    expect(hook.result.current.dirty).toBe(true);

    act(() => hook.result.current.setName(" The spring "));
    expect(hook.result.current.dirty).toBe(false);
  });

  it("it reads once emptied is asked for the glyph the form holds, not for the saved one", () => {
    // A save sends the glyph with the name, so the name an emptied field shows is the one the
    // place takes under the form's glyph.
    const { hook } = mountEditor();
    expect(hook.result.current.autoName).toBe("droplet 1");

    act(() => hook.result.current.setIcon("camping"));

    expect(hook.result.current.autoName).toBe("camping 1");
  });
});

describe("a save", () => {
  it("writes the identity verbs that moved, name then glyph then colour, and the details last", async () => {
    const { dispatched, hook, save } = mountEditor();

    act(() => {
      hook.result.current.setColor("#e03131");
      hook.result.current.setIcon("hut");
      hook.result.current.setName(" The source ");
      hook.result.current.setDescription("Cold water, all summer");
    });
    await save();

    expect(dispatched()).toEqual([
      {
        input: { itineraryId: "itin-1", name: "The source", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.rename",
      },
      {
        input: { icon: "hut", itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.setIcon",
      },
      {
        input: { color: "#e03131", itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.recolor",
      },
      {
        input: { description: "Cold water, all summer", itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.setDetails",
      },
    ]);
  });

  it("writes the details alone where no identity value moved", async () => {
    const { dispatched, hook, save } = mountEditor();

    act(() => hook.result.current.patch({ phone: "+33 4 50 00 00 00" }));
    await save();

    expect(dispatched()).toEqual([
      {
        input: {
          itineraryId: "itin-1",
          waypointId: "wp-1",
          contact: {
            address: null,
            booking_url: null,
            email: null,
            opening_hours: null,
            phone: "+33 4 50 00 00 00",
            website: null,
          },
        },
        name: "studio.itinerary.waypoint.setDetails",
      },
    ]);
  });

  it("stops at the first refusal, and raises the alert for it", async () => {
    // A rename the server turned down leaves the glyph, the colour and the details unsent, so
    // the surface stays open on the refused value with nothing half applied behind it.
    const { hook, save, verbs } = mountEditor({
      answers: { "studio.itinerary.waypoint.rename": refusedWrite },
    });

    act(() => {
      hook.result.current.setColor("#e03131");
      hook.result.current.setIcon("hut");
      hook.result.current.setName("The source");
    });
    await save();

    expect(verbs()).toEqual(["studio.itinerary.waypoint.rename", "studio.alert.show"]);
  });

  it("stops at a refused glyph with the name written and the rest unsent", async () => {
    const { hook, save, verbs } = mountEditor({
      answers: { "studio.itinerary.waypoint.setIcon": refusedWrite },
    });

    act(() => {
      hook.result.current.setColor("#e03131");
      hook.result.current.setIcon("hut");
      hook.result.current.setName("The source");
    });
    await save();

    expect(verbs()).toEqual([
      "studio.itinerary.waypoint.rename",
      "studio.itinerary.waypoint.setIcon",
      "studio.alert.show",
    ]);
  });

  it("called past a field that refuses sends nothing and closes nothing", async () => {
    // A layout withholds Save for a field that shows an error. Called past it, the run writes no
    // name, no glyph and no colour ahead of details the bus is going to refuse, and no details.
    const { hook, onSaved, save, verbs } = mountEditor();

    act(() => {
      hook.result.current.setColor("#e03131");
      hook.result.current.setIcon("hut");
      hook.result.current.setName("The source");
      hook.result.current.patch({ email: "not an address" });
    });
    expect(hook.result.current.confirmDisabledReason).toBe(
      studioStrings.en.waypointDetails.emailInvalid,
    );
    await save();

    expect(verbs()).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();
    expect(hook.result.current.pending).toBe(false);
  });

  it("sends details the contract refuses for a reason no field states alone", async () => {
    // Two custom fields under one key show no error of their own and the bus refuses the pair.
    // The details go out alone, so the refusal is the bus's and no identity verb is written
    // ahead of it.
    const { hook, save, verbs } = mountEditor();
    const [first] = hook.result.current.draft.properties;
    if (first === undefined) {
      throw new Error("the spring holds one custom field");
    }

    act(() => {
      hook.result.current.setColor("#e03131");
      hook.result.current.setName("The source");
      hook.result.current.patch({
        properties: [first, { ...first, rowId: "row-twin" }],
      });
    });
    expect(hook.result.current.confirmDisabledReason).toBeUndefined();
    await save();

    expect(verbs()).toEqual(["studio.itinerary.waypoint.setDetails"]);
  });

  it("that lands after its surface has gone tells nobody", async () => {
    // The surface is keyed on its place, so a reader who moves to another place while a save is
    // out unmounts this editor. Its `onSaved` closes the dialog, which shows the other place by
    // then.
    const { dispatch, hook, onSaved } = mountEditor();
    let land: (result: ToolResult) => void = () => {};
    dispatch.mockImplementationOnce(
      () =>
        new Promise<ToolResult>((resolve) => {
          land = resolve;
        }),
    );

    act(() => hook.result.current.patch({ phone: "+33 4 50 00 00 00" }));
    act(() => hook.result.current.save());
    hook.unmount();
    await act(async () => {
      land({ ok: true, summary: "" });
    });

    expect(onSaved).not.toHaveBeenCalled();
  });

  it("sends a description of spaces as null, and any other without the spaces around it", async () => {
    const cleared = mountEditor();
    act(() => cleared.hook.result.current.setDescription("   "));
    await cleared.save();

    expect(cleared.dispatched()).toEqual([
      {
        input: { description: null, itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.setDetails",
      },
    ]);

    const trimmed = mountEditor();
    act(() => trimmed.hook.result.current.setDescription("  Cold, all summer \n"));
    await trimmed.save();

    expect(trimmed.dispatched().at(-1)?.input).toMatchObject({ description: "Cold, all summer" });
  });
});

describe("an endpoint glyph", () => {
  /** The spring as the backend marks a route's first place: a glyph no picker offers. */
  const startWaypoint = (): ItineraryWaypoint => ({ ...springWaypoint(), icon: "flag-start" });

  it("reads as no selection of the picker, and stays the editor's glyph", () => {
    const { hook } = mountEditor({ waypoint: startWaypoint() });

    expect(hook.result.current.icon).toBe("flag-start");
    expect(hook.result.current.pickerSelection).toBeNull();
    expect(hook.result.current.dirty).toBe(false);
  });

  it("plans no setIcon, even once the stored glyph moved under the open editor", async () => {
    // The editor is seeded once. A glyph written elsewhere while it is open makes the held one
    // differ from the stored one, and an endpoint glyph is still nothing the picker writes.
    const { hook, save, verbs } = mountEditor({ waypoint: startWaypoint() });

    hook.rerender({ ...startWaypoint(), icon: "hut" });
    expect(hook.result.current.icon).toBe("flag-start");
    await save();

    expect(verbs()).toEqual([]);
  });
});

describe("what a save tells its surface", () => {
  it("is pending while a dispatch is out, and no longer once it is refused", async () => {
    const { dispatch, hook, onSaved } = mountEditor();
    let answer: (result: ToolResult) => void = () => {};
    dispatch.mockImplementationOnce(
      () =>
        new Promise<ToolResult>((resolve) => {
          answer = resolve;
        }),
    );

    expect(hook.result.current.pending).toBe(false);
    act(() => hook.result.current.patch({ phone: "+33 4 50 00 00 00" }));
    act(() => hook.result.current.save());
    expect(hook.result.current.pending).toBe(true);

    await act(async () => {
      answer(refusedWrite);
    });

    expect(hook.result.current.pending).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("closes a save where nothing moved, and sends nothing", async () => {
    // Nothing the reader moved is nothing to write back, whatever a collaborator changed meanwhile.
    const { onSaved, save, verbs } = mountEditor();

    await save();

    expect(verbs()).toEqual([]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("calls onSaved once for a save that landed, and never for a refused one", async () => {
    const landed = mountEditor();
    act(() => landed.hook.result.current.patch({ phone: "+33 4 50 00 00 00" }));
    await landed.save();

    expect(landed.onSaved).toHaveBeenCalledTimes(1);
    expect(landed.hook.result.current.pending).toBe(false);
    expect(landed.verbs()).not.toContain("studio.alert.show");

    const refused = mountEditor({
      answers: { "studio.itinerary.waypoint.setDetails": refusedWrite },
    });
    act(() => refused.hook.result.current.patch({ phone: "+33 4 50 00 00 00" }));
    await refused.save();

    expect(refused.onSaved).not.toHaveBeenCalled();
    expect(refused.verbs()).toEqual(["studio.itinerary.waypoint.setDetails", "studio.alert.show"]);
  });
});
