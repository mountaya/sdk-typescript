import { expect, test } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioApi, StudioToolContext } from "../../viewer/rules/context.js";
import { restStudioPersistence } from "../rules/persistence.js";
import * as graphql from "./graphql.js";
import { requireData } from "./graphql.js";

// A structural stand-in for the client: the guard forwards it by identity rather than
// calling it, so an empty object typed as the client is enough.
const clientStub = {} as Mountaya;

const makeCtx = (api: StudioApi | undefined): StudioToolContext => ({
  api,
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("requireData fails when the api seam is absent entirely", () => {
  const resolved = requireData(makeCtx(undefined));

  expect(resolved).toEqual({ code: "no-api", error: "no data-api seam", ok: false });
});

test("requireData resolves a present api seam: one client carries REST and the Data API", () => {
  // No half-wired seam exists to refuse. A surface that persists over REST reads the
  // Data API through the SAME client, so a present api seam always resolves, and the
  // absence in the test above is the only way the guard fails.
  const resolved = requireData(
    makeCtx({
      cache: fakeStudioCache(),
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    }),
  );

  expect("ok" in resolved).toBe(false);
});

test("requireData returns the client when the seam is present", () => {
  const resolved = requireData(
    makeCtx({
      cache: fakeStudioCache(),
      client: clientStub,
      persistence: restStudioPersistence(clientStub),
    }),
  );

  expect(resolved).toEqual({ client: clientStub });
  expect("ok" in resolved).toBe(false);
});

test("the module declares the guard and no schema: a coordinate pair is the bus contract's", () => {
  // `bus/contracts/shared.ts` declares `lngLatSchema`, which every contract reads. A second
  // declaration here would be a second answer to what a coordinate pair is.
  expect(Object.keys(graphql)).toEqual(["requireData"]);
});

test("the guard's refusal is the answer of any verb, whatever data that verb states", () => {
  /** holds asserts a type-level fact: it compiles only when the probe resolves to `expected`. */
  const holds = <T extends boolean>(expected: T): T => expected;

  // What a handler forwards with `return resolved`: the arm that carries no client.
  type Refusal = Exclude<ReturnType<typeof requireData>, { client: unknown }>;

  // A refusal alone. Typed as a whole result, its `ok` arm would hold `data` as `unknown`, and a
  // handler whose verb states data could not return it.
  expect(holds<Refusal extends ToolFailure ? true : false>(true)).toBe(true);
  expect(holds<Refusal extends ToolResult<{ count: number }> ? true : false>(true)).toBe(true);
  expect(holds<Refusal extends ToolResult<undefined> ? true : false>(true)).toBe(true);
});
