/**
 * The studio assembled, and the seams threaded through it.
 *
 * This suite mounts `MountayaStudioHost` from OUTSIDE the package that ships it, against every
 * `@mountaya/*` specifier resolved to `src/`. Both halves of that are load-bearing and neither
 * is reproducible inside a package: each package's `boundary.test.ts` refuses a sideways
 * import, so no package may compose its siblings; and a suite inside `studio-react` resolves
 * `@mountaya/studio` through that package's `exports`, whose `import` condition points at
 * `dist/`, so it proves whatever the last build happened to hold, for the packages it does not
 * own.
 *
 * What it guards is the seam class: a rule that is correct and a line that calls it that is
 * not. A seam has a shipped implementation that does nothing, and doing nothing is a STATE
 * every surface already renders, so a seam the host forgets to thread does not throw, does not
 * log, and does not render differently. What a consumer sees is a studio that quietly ignores
 * the clock they supplied, saves files to a disk they wanted a share sheet for, or keeps a
 * preference somewhere they told it not to.
 *
 * So the seams are a TABLE, over the bundle's own keys rather than over a list written here.
 * The list is the checklist a Dart or Swift port reads (its own docblock says so), and a
 * member added to it without a line in the host is precisely the shape of omission a table
 * catches and a per-seam test does not.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";
import type { StudioToolContext } from "@mountaya/studio";
import { MountayaStudioHost, useStudioContext } from "@mountaya/studio-react";
import {
  createDefaultStudioSeams,
  inertStudioLinks,
  inertStudioSaveFile,
  memoryStudioStorage,
  type StudioSeams,
  type StudioStorageKey,
} from "@mountaya/studio/seams";

// Every test mounts a tree; without this the next one renders into the previous one's document
// and a `getByTestId` resolves whichever probe happens to be first.
afterEach(cleanup);

/**
 * A client whose every request answers immediately and reaches no network.
 *
 * It carries a session token beside its key, minted for `studio-embedded` as every studio host's
 * is (its payload is `{"surface":"studio-embedded"}`): a host under a key alone sends nothing, and
 * refuses to mount.
 *
 * The host starts its catalog reads on mount, and a request still in flight when happy-dom
 * tears the window down surfaces as an abort nobody asked for: noise that reads like a
 * failure in whichever test happened to be last.
 */
const quietClient = () =>
  new Mountaya({
    credential: {
      publishableKey: "pk_test_composition",
      sessionToken: "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIn0.test-composition",
    },
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ data: [] }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      ),
  });

/**
 * The one key the storage seam's vocabulary holds.
 *
 * Named rather than invented, because the vocabulary is CLOSED (`StudioStorageKey` is a union
 * of the keys the studio actually persists), and a probe that wrote a made-up one would be
 * testing the seam through a door the type does not open.
 */
const PROBE_KEY: StudioStorageKey = "import.routingGuideSeen";

/** Every reading the probe reports, which is what a line of its output is parsed against. */
const SEAM_READINGS = ["absent", "answered", "threw"] as const;

/** What the probe reports back about one seam: present, and answering. */
type SeamReading = (typeof SEAM_READINGS)[number];

/** Whether a word the probe rendered is one of its readings. */
const isSeamReading = (word: string | undefined): word is SeamReading =>
  SEAM_READINGS.some((reading) => reading === word);

/** Whether a name is a member of the bundle, as `Object.keys` cannot say in its type. */
const isSeamKey = (seams: StudioSeams, name: string): name is keyof StudioSeams => name in seams;

/**
 * exercise calls one seam member and reports whether it answered.
 *
 * Calling rather than merely reading, because presence is the weaker half. Every seam is
 * documented TOTAL (no method throws, a refusal is an answer), and a host that threaded an
 * object shaped like a seam but backed by nothing would satisfy a presence check and fail at
 * the first call, inside whichever surface reached for it.
 */
const exercise = (seams: StudioSeams, key: keyof StudioSeams): SeamReading => {
  const member = seams[key];
  if (member === undefined || member === null) {
    return "absent";
  }

  try {
    switch (key) {
      case "clock":
        seams.clock.now();
        break;
      case "formatters":
        seams.formatters.dateTimePattern();
        break;
      case "geolocation":
        // Awaited nowhere: the contract is that it never REJECTS, and a promise that settles
        // later cannot be read from a render. What this proves is that the member is callable
        // and synchronously well-behaved, which is what a surface reaching for it depends on.
        void seams.geolocation.permission();
        break;
      case "ids":
        seams.ids.next();
        break;
      case "links":
        seams.links.placeAt([6.86, 45.83]);
        break;
      case "saveFile":
        seams.saveFile({ bytes: new ArrayBuffer(1) }, "probe.txt");
        break;
      case "storage":
        seams.storage.read(PROBE_KEY);
        break;
      default:
        // `cameraPlanner` is the one member whose call is a whole flight resolve, and its own
        // docblock says what a host varies there is where the work RUNS rather than whether, so
        // presence is the honest bar for it and calling it would be measuring the planner.
        break;
    }

    return "answered";
  } catch {
    return "threw";
  }
};

/** The probe renders one line per seam so the assertion reads the DOM the host produced. */
const SeamProbe = () => {
  const studio = useStudioContext();
  const readings = Object.keys(studio.seams)
    .sort()
    .flatMap((key) =>
      isSeamKey(studio.seams, key) ? [`${key}=${exercise(studio.seams, key)}`] : [],
    );

  return <div data-testid="seams">{readings.join(" ")}</div>;
};

const readSeams = (): Record<string, SeamReading> => {
  const readings: Record<string, SeamReading> = {};

  for (const entry of (screen.getByTestId("seams").textContent ?? "").split(" ").filter(Boolean)) {
    const [key, reading] = entry.split("=");

    if (key === undefined || !isSeamReading(reading)) {
      throw new Error(`The probe rendered "${entry}", which is the reading of no seam.`);
    }

    readings[key] = reading;
  }

  return readings;
};

test("a studio mounted with no seams at all still answers every one of them", () => {
  render(
    <MountayaStudioHost client={quietClient()}>
      <SeamProbe />
    </MountayaStudioHost>,
  );

  // One table, compared whole. The keys come from the bundle the host actually built, so a seam
  // added to `StudioSeams` appears here the day it ships; and the comparison names the member
  // that slipped rather than reporting that one of them did, which is the difference between
  // a gate and a gate you then have to go looking through.
  //
  // `answered` rather than `present` is the bar because every seam is documented TOTAL: the
  // absence is a defined state (a geolocation that reports no API, a storage that forgets),
  // and no method throws, so a surface never has to wrap one.
  expect(readSeams()).toEqual({
    cameraPlanner: "answered",
    clock: "answered",
    formatters: "answered",
    geolocation: "answered",
    ids: "answered",
    links: "answered",
    saveFile: "answered",
    storage: "answered",
  });
});

test("a seam bundle the host is given is the bundle the studio beneath it reads", () => {
  const saved: string[] = [];
  const seams: StudioSeams = {
    ...createDefaultStudioSeams("fr-CH"),
    links: inertStudioLinks,
    saveFile: (_file, name) => {
      saved.push(name);
    },
    storage: memoryStudioStorage(),
  };

  // The two seams that act are called from a press and never from a render, for the reason
  // `DispatchButton` gives: a call made while rendering is made once for each render React
  // gives the component, and the count the case reads is then React's.
  const Reader = () => {
    const studio = useStudioContext();

    return (
      <>
        <button
          onClick={() => {
            studio.seams.saveFile({ bytes: new ArrayBuffer(1) }, "itinerary.gpx");
            studio.seams.storage.write(PROBE_KEY, "kept");
          }}
          type="button"
        >
          save
        </button>
        <div data-testid="reader">
          {studio.seams.links === inertStudioLinks ? "inert links" : "other links"}
        </div>
      </>
    );
  };

  // Under StrictMode, as a consumer's application mounts it.
  render(
    <StrictMode>
      <MountayaStudioHost behavior={{ seams }} client={quietClient()}>
        <Reader />
      </MountayaStudioHost>
    </StrictMode>,
  );

  // A mount calls neither seam: what the bundle records below is the press and nothing else.
  expect(saved).toEqual([]);
  expect(seams.storage.read(PROBE_KEY)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "save" }));

  // Identity, not shape. A host that rebuilt a default bundle and merged the caller's over it
  // would satisfy every structural check and hand a surface a DIFFERENT object, which is the
  // failure mode a seam exists to prevent, since the point of supplying one is that yours runs.
  // So the write is read back from the storage the caller built, which the studio reaches only
  // where the host hands the bundle over as it is.
  expect(screen.getByTestId("reader").textContent).toBe("inert links");
  expect(saved).toEqual(["itinerary.gpx"]);
  expect(seams.storage.read(PROBE_KEY)).toBe("kept");
});

test("a single replaced seam travels while every other one stays the default", () => {
  const Reader = () => {
    const studio = useStudioContext();

    return (
      <div data-testid="reader">
        {String(studio.seams.saveFile === inertStudioSaveFile)}
        {typeof studio.seams.ids.next()}
      </div>
    );
  };

  render(
    <MountayaStudioHost
      behavior={{ seams: { ...createDefaultStudioSeams(), saveFile: inertStudioSaveFile } }}
      client={quietClient()}
    >
      <Reader />
    </MountayaStudioHost>,
  );

  // The one that was replaced is the caller's, and the ones that were not still work. A host
  // that threaded the bundle wholesale but rebuilt a member would pass the table above and
  // fail here, on the one seam the consumer cared about.
  expect(screen.getByTestId("reader").textContent).toBe("truestring");
});

/**
 * DispatchButton raises one dispatch each time a case presses it, through the bus and the tool
 * context the host wired, which are the ones a surface of the studio dispatches with.
 *
 * A press and never a render: a component that dispatched as it rendered would dispatch once
 * for each render React gave it, and the count a case reads would be React's and not its own.
 */
const DispatchButton = ({ input, name }: { readonly input: object; readonly name: string }) => {
  const { bus, context } = useStudioContext();

  return (
    <button
      onClick={() => {
        if (bus === null || context === null) {
          throw new Error("The host wired no bus for the surfaces beneath it.");
        }

        void bus.dispatchUnsafe(context, name, input);
      }}
      type="button"
    >
      dispatch
    </button>
  );
};

test("the tool context the host builds hands a handler the bus's dispatch surface and nothing else", () => {
  const BusReader = () => {
    const { context } = useStudioContext<StudioToolContext>();
    const bus = context?.bus;

    return (
      <div data-testid="bus">
        {bus === undefined ? "(no bus)" : Object.keys(bus).sort().join(" ")}
        {bus !== undefined && "unregister" in bus ? " unregister" : ""}
      </div>
    );
  };

  render(
    <MountayaStudioHost client={quietClient()}>
      <BusReader />
    </MountayaStudioHost>,
  );

  // What a handler and a plugin's `run` reach through `ctx.bus`. Registering, unregistering and
  // observing are the owner's verbs: a context that carried the whole bus would let a plugin
  // written in plain JavaScript, or a handler that cast, take a verb off the studio for the rest
  // of the session, and what that looks like from the outside is a studio that stopped saving.
  expect(screen.getByTestId("bus").textContent).toBe("dispatch dispatchUnsafe");
});

test("an onDispatch observer given to the host receives the dispatches raised beneath it", async () => {
  const observed: string[] = [];

  // Under StrictMode, as a consumer's application mounts it: every render and every effect
  // runs twice in development, and one press is still one dispatch.
  render(
    <StrictMode>
      <MountayaStudioHost
        behavior={{
          onDispatch: (event) => {
            observed.push(event.name);
          },
        }}
        client={quietClient()}
      >
        <DispatchButton input={{}} name="studio.itinerary.publish" />
      </MountayaStudioHost>
    </StrictMode>,
  );

  // Through the bus the HOST wired, which is the seam under test: a consumer's observer is
  // attached to a bus they never see, so what proves the wiring is a dispatch made through
  // the same context a surface uses.
  fireEvent.click(screen.getByRole("button", { name: "dispatch" }));

  await vi.waitFor(() => {
    expect(observed).toEqual(["studio.itinerary.publish"]);
  });
});

test("a confirm the host is given is the confirm a destructive verb awaits", async () => {
  const asked: string[] = [];

  render(
    <StrictMode>
      <MountayaStudioHost
        behavior={{
          confirm: (request) => {
            asked.push(request.name);

            // Refused, so the verb stops here rather than reaching a persistence seam this suite
            // has not wired. What is under test is that the gate was ASKED at all.
            return Promise.resolve(false);
          },
        }}
        client={quietClient()}
      >
        <DispatchButton input={{ itineraryId: "it_1" }} name="studio.itinerary.delete" />
      </MountayaStudioHost>
    </StrictMode>,
  );

  fireEvent.click(screen.getByRole("button", { name: "dispatch" }));

  // A destructive verb with no confirm reaching it is refused with `confirmation-denied` and
  // looks, from the outside, exactly like a user who said no. That is the whole difficulty: the
  // host forgetting to thread the gate and the user declining produce the same result code, so
  // the only thing that tells them apart is whether the host's own function ran.
  await vi.waitFor(() => {
    expect(asked).toEqual(["studio.itinerary.delete"]);
  });
});
