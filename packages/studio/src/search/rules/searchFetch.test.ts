import { expect, test, vi } from "vite-plus/test";

import type { DataSchema } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";
import type { SearchTargetName } from "@mountaya/elements/search";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult, ToolResultOf } from "../../bus/rules/types.js";
import type { FakeStudioBus } from "../../testing/studio.js";
import { createSearchFetch, type SearchDispatch } from "./searchFetch.js";

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** onlyTarget is one round's per-branch flags: the named branch on, every other off. */
const onlyTarget = (target: SearchTargetName): DataSchema.SearchInput["targets"] => ({
  collections: target === "collections",
  itineraries: target === "itineraries",
  places: target === "places",
  pois: target === "pois",
  ways: target === "ways",
  zones: target === "zones",
});

/**
 * request is one branch's search request, in the shape the engine builds them: the query, the
 * flags naming a single branch, and whatever area the round is scoped to.
 */
const request = (
  target: SearchTargetName,
  overrides: Partial<DataSchema.SearchInput> = {},
): DataSchema.SearchInput => ({
  query: "chamonix",
  targets: onlyTarget(target),
  ...overrides,
});

/** answer is a settled, empty SearchResult, which the transport passes through untouched. */
const answer = (): DataSchema.SearchResult => ({
  errors: [],
  language: "EN",
  query: "chamonix",
  targets: {
    collections: false,
    itineraries: false,
    places: true,
    pois: false,
    ways: false,
    zones: false,
  },
});

/**
 * seam is a search dispatch as a spy, so a test reads the exact tool name and input a round
 * commits without a handler running.
 *
 * `SearchDispatch` is what makes that reading trustworthy: it is bound to the published contract
 * of `studio.search.run`, so the assertions below name a verb and a payload the contract
 * declares or they fail to compile. A real bus underneath would add nothing, since every case
 * here settles the dispatch itself.
 */
const seam = () => {
  const dispatch = vi.fn<SearchDispatch>();

  return { dispatch, fetch: createSearchFetch(dispatch) };
};

/** signal is the abort handle the engine passes on every round. */
const signal = () => ({ signal: new AbortController().signal });

test.each<SearchTargetName>(["collections", "itineraries", "places", "pois", "ways", "zones"])(
  "a %s round dispatches that one branch through the bus",
  async (target) => {
    const { dispatch, fetch } = seam();
    dispatch.mockResolvedValue({ data: answer(), ok: true, summary: "searched" });

    await fetch(request(target), signal());

    // The request names its branch with a set of booleans and the tool takes a single name:
    // one dispatch, carrying the branch the flags asked for and nothing else.
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith("studio.search.run", {
      bbox: undefined,
      focus: undefined,
      language: undefined,
      limit: undefined,
      query: "chamonix",
      target,
    });
  },
);

test("the answer the bus carried is what the round hands back", async () => {
  const { dispatch, fetch } = seam();
  const carried = answer();
  dispatch.mockResolvedValue({ data: carried, ok: true, summary: "searched" });

  await expect(fetch(request("places"), signal())).resolves.toBe(carried);
});

test("the area and the language a round is scoped to ride the dispatch", async () => {
  const { dispatch, fetch } = seam();
  dispatch.mockResolvedValue({ data: answer(), ok: true, summary: "searched" });

  await fetch(
    request("pois", {
      bbox: [6.8, 45.8, 7.0, 45.95],
      focus: [6.88, 45.85],
      language: "FR",
      limit: 12,
    }),
    signal(),
  );

  expect(dispatch).toHaveBeenCalledWith("studio.search.run", {
    bbox: [6.8, 45.8, 7.0, 45.95],
    focus: [6.88, 45.85],
    language: "FR",
    limit: 12,
    query: "chamonix",
    target: "pois",
  });
});

test("a coordinate array the wire sent at the wrong length is dropped, not forwarded", async () => {
  const { dispatch, fetch } = seam();
  dispatch.mockResolvedValue({ data: answer(), ok: true, summary: "searched" });

  // The wire types both as an open number[]. A three-entry bbox and a focus carrying a
  // non-finite value are shapes the tool's tuple schema would reject at the boundary, so the
  // round runs unscoped rather than failing for something the reader cannot fix.
  await fetch(request("ways", { bbox: [6.8, 45.8, 7.0], focus: [Number.NaN, 45.85] }), signal());

  expect(dispatch.mock.calls[0]?.[1]).toMatchObject({ bbox: undefined, focus: undefined });
});

test("a refused dispatch throws its error, so the branch paints its own failure", async () => {
  const { dispatch, fetch } = seam();
  dispatch.mockResolvedValue({ error: "no data-api seam", ok: false });

  // The engine's per-section error state is wired to a rejection: throwing is what puts the
  // message and its retry under this one branch while the other branches keep their rows.
  await expect(fetch(request("zones"), signal())).rejects.toThrow("no data-api seam");
});

test("a refused dispatch rejects with the refusal's code and detail, which is what a surface words", async () => {
  // The refusal's `error` is narration for a model and a log. Its code, and the server's own
  // sentence when it sent one, are what a section can put in front of a reader.
  const { dispatch, fetch } = seam();
  dispatch.mockResolvedValue({
    code: "rate-limited",
    detail: "Trop de recherches. Réessayez dans une minute.",
    error: "search: 429",
    ok: false,
  });

  const refusal = await fetch(request("places"), signal()).then(
    () => null,
    (error: unknown) => error,
  );

  expect(refusal).toBeInstanceOf(MountayaElementsError);
  expect(refusal).toMatchObject({
    code: "rate-limited",
    detail: "Trop de recherches. Réessayez dans une minute.",
    message: "search: 429",
    name: "SearchRefusedError",
  });
});

test("a refusal with no code and no detail rejects with neither", async () => {
  const { dispatch, fetch } = seam();
  dispatch.mockResolvedValue({ error: "no data-api seam", ok: false });

  const refusal = await fetch(request("zones"), signal()).then(
    () => null,
    (error: unknown) => error,
  );

  expect(refusal).toMatchObject({ code: undefined, detail: undefined, name: "SearchRefusedError" });
});

test("the dispatch answers the run's own data, typed by the verb's output", () => {
  type Answer = Awaited<ReturnType<SearchDispatch>>;
  type Run = ToolResultOf<StudioToolOutputs, "studio.search.run">;

  expect(holds<Same<Answer, Run>>(true)).toBe(true);
  expect(holds<Same<Extract<Answer, { ok: true }>["data"], DataSchema.SearchResult>>(true)).toBe(
    true,
  );
});

test("a success with no search result, or with another verb's data, is no answer of the dispatch", () => {
  // The two answers a parse of the data would have to refuse at run time. The type refuses each
  // at the call that would hand it over, so the fetch reads `data` as it came.
  type Answer = Awaited<ReturnType<SearchDispatch>>;
  interface Bare {
    ok: true;
    summary: string;
  }
  interface Created extends Bare {
    data: { collectionId: string };
  }

  expect(holds<Bare extends Answer ? true : false>(false)).toBe(false);
  expect(holds<Created extends Answer ? true : false>(false)).toBe(false);
});

test("a dispatch slot that names no outputs does not fit, and a studio bus's own does", () => {
  type Unnamed = (
    name: "studio.search.run",
    input: StudioToolInputs["studio.search.run"],
  ) => Promise<ToolResult>;
  type Named = (
    name: "studio.search.run",
    input: StudioToolInputs["studio.search.run"],
  ) => ReturnType<typeof typedBus.dispatch<"studio.search.run">>;

  expect(holds<Unnamed extends SearchDispatch ? true : false>(false)).toBe(false);
  expect(holds<Named extends SearchDispatch ? true : false>(true)).toBe(true);
});

test("a request enabling no branch throws instead of dispatching", async () => {
  const { dispatch, fetch } = seam();

  await expect(
    fetch(
      {
        query: "chamonix",
        targets: {
          collections: false,
          itineraries: false,
          places: false,
          pois: false,
          ways: false,
          zones: false,
        },
      },
      signal(),
    ),
  ).rejects.toThrow("no search target requested");
  expect(dispatch).not.toHaveBeenCalled();
});
