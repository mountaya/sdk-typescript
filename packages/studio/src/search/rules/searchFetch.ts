import type { DataSchema } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { boundsTuple, pointTuple } from "@mountaya/elements/geo";
import type { SearchFetch, SearchTargetName } from "@mountaya/elements/search";

import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolErrorCode, ToolFailure, ToolResultOf } from "../../bus/rules/types.js";

/**
 * SearchDispatch runs `studio.search.run`, and resolves with the tool's result.
 *
 * The result holds the verb's own data, read from {@link StudioToolOutputs}: the search result of
 * the one branch the round asked for, which {@link createSearchFetch} hands to the engine as it
 * came, with no parse of its own. So the dispatch a host hands over is one typed by the studio's
 * outputs: a bus built with `StudioToolInputs` and `StudioToolOutputs`, or a binding's own
 * dispatch that answers each verb's data. A dispatch that names no outputs answers `data` as
 * `unknown` and does not fit.
 *
 * It never rejects, as a tool bus's dispatch never does: a refusal is a result whose `ok` is
 * false. A host holding such a bus and a context writes it as
 * `(name, input) => bus.dispatch(context, name, input)`.
 */
export type SearchDispatch = (
  name: "studio.search.run",
  input: StudioToolInputs["studio.search.run"],
) => Promise<ToolResultOf<StudioToolOutputs, "studio.search.run">>;

const SEARCH_REFUSED_NAME = "SearchRefusedError";

/**
 * SearchRefusedError is a search round whose dispatch was refused, with what the refusal said.
 *
 * Its `message` is the refusal's `error`, which is narration for a model and a log and is never
 * rendered. What a surface words is the `code`, from its own failure copy, or the `detail` when
 * the server sent one. A caller reads the two off the rejection by its `name`, as every refusal
 * of the package is recognised, and needs no class to compare against.
 */
class SearchRefusedError extends MountayaElementsError {
  override readonly name: string = SEARCH_REFUSED_NAME;

  /** The refusal's machine-readable code, or undefined for a refusal that carried none. */
  readonly code: ToolErrorCode | undefined;

  /**
   * The server's own sentence for the refusal, already in the reader's language, or undefined
   * where the refusal carried none.
   */
  readonly detail: string | undefined;

  constructor(refusal: ToolFailure) {
    super(refusal.error);
    this.code = refusal.code;
    this.detail = refusal.detail;
  }
}

/**
 * targetFlags names every branch a round can ask for. It is a `Record` over the contract's own
 * target keys, so a branch added to the Data API fails the type-check here, where it would
 * otherwise never be dispatched.
 */
const targetFlags: Record<SearchTargetName, true> = {
  collections: true,
  itineraries: true,
  places: true,
  pois: true,
  ways: true,
  zones: true,
};

/** isTargetName narrows a key to a branch name: a key {@link targetFlags} holds. */
const isTargetName = (name: string): name is SearchTargetName => Object.hasOwn(targetFlags, name);

/**
 * enabledTarget reads the one branch a request asked for off its per-target flags.
 *
 * The request speaks a set of booleans because that is the Data API's own shape, while
 * `studio.search.run` takes a single target name: it is fanned out one branch at a time, so a
 * fast section paints while a slow one keeps its skeleton. This is that translation, and it
 * takes the first enabled flag: a request that enabled two would otherwise drop one branch's
 * results into the other's section.
 */
const enabledTarget = (targets: DataSchema.SearchInput["targets"]): SearchTargetName | undefined =>
  Object.keys(targetFlags).find(
    (name): name is SearchTargetName => isTargetName(name) && targets[name] === true,
  );

/**
 * createSearchFetch builds the transport a search round of `SearchEngine` runs on: one dispatch
 * of `studio.search.run` per branch, through the tool bus.
 *
 * The bus is the studio's single mutation surface and this keeps the search on it. The engine
 * owns everything above the request (the debounce, the concurrent fan-out, the abort
 * discipline, the broaden fallback and the row model) and reaches the API only through here, so
 * a person typing in the bar and a query an agent issues travel the same path as every other
 * action in the studio.
 *
 * The abort signal is not forwarded, because the bus carries no cancellation: a dispatch in
 * flight runs to completion whatever the caller does. Nothing is lost by that, since the engine
 * gates every write on the round still being the live one and discards a stale answer when it
 * arrives.
 *
 * @throws {MountayaElementsError} The returned fetch rejects with one when the request enables
 * no target and when the dispatch is refused. A refused dispatch rejects with an error named
 * `SearchRefusedError`, whose `code` and `detail` are the refusal's and whose message is the
 * refusal's `error`: the code and the detail are what a section words for a reader, and the
 * message is narration no surface renders. A rejection is the contract the engine's
 * per-section error state and its retry are wired to: the rejected branch paints its own
 * failure with a retry beside it and leaves the other branches alone.
 */
export const createSearchFetch =
  (dispatch: SearchDispatch): SearchFetch =>
  async (input: DataSchema.SearchInput): Promise<DataSchema.SearchResult> => {
    const target = enabledTarget(input.targets);

    if (target === undefined) {
      throw new MountayaElementsError("no search target requested");
    }

    const result = await dispatch("studio.search.run", {
      // The wire types the coordinates as an open number[] and the tool takes fixed tuples, so a
      // pair of the wrong length or with a non-finite member is dropped here and the round runs
      // unscoped: the boundary would otherwise reject a shape the caller cannot fix.
      bbox: boundsTuple(input.bbox),
      focus: pointTuple(input.focus),
      language: input.language ?? undefined,
      limit: input.limit ?? undefined,
      query: input.query,
      target,
    });

    if (!result.ok) {
      throw new SearchRefusedError(result);
    }

    // The verb's contract states this data and its handler is typed by it, so the branch's
    // result is read as it came.
    return result.data;
  };
