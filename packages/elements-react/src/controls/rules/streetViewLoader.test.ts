import { runInNewContext } from "node:vm";

import { beforeEach, expect, expectTypeOf, test, vi } from "vite-plus/test";

import { MountayaElementsRejectionError } from "@mountaya/elements/errors";

import {
  askStreetViewCoverage,
  checkStreetViewCoverage,
  loadStreetViewLibrary,
} from "./streetViewLoader.js";

/** The key every covered case passes; the absent-key cases pass their own. */
const KEY = "test-key";

/** What Google's service rejects with for a point it holds no panorama near. */
const noPanorama = (): Error =>
  Object.assign(new Error("No panorama found."), { code: "ZERO_RESULTS" });

/**
 * The peer itself is what is mocked, not a sibling module.
 *
 * The loader and the coverage check are one module (the process-global `setOptions` guard has
 * to be one flag), so there is nothing between the check and Google to substitute. Mocking the
 * optional peer is therefore both the only seam and the better one: it exercises the dynamic
 * import, the options guard and the refusal path, where a sibling mock would stand in front of
 * all three.
 */
const { getPanorama, importLibrary, setOptions } = vi.hoisted(() => ({
  getPanorama: vi.fn(),
  importLibrary: vi.fn(),
  setOptions: vi.fn(),
}));

vi.mock("@googlemaps/js-api-loader", () => ({ importLibrary, setOptions }));

beforeEach(() => {
  getPanorama.mockReset();
  importLibrary.mockReset();
  importLibrary.mockResolvedValue({
    StreetViewService: class {
      getPanorama = getPanorama;
    },
  });
});

test("resolves with no value once the Street View library has loaded", async () => {
  // The library is the caller's to take from `importLibrary("streetView")`, so no declaration this
  // package ships names the `google` namespace. What the loader promises is the load itself: the
  // key configured once, and the library imported.
  expectTypeOf(loadStreetViewLibrary).returns.toEqualTypeOf<Promise<void>>();

  await expect(loadStreetViewLibrary(KEY)).resolves.toBeUndefined();
  expect(importLibrary).toHaveBeenCalledWith("streetView");
});

test("rejects when the Street View library fails to load", async () => {
  // Unlike the coverage check, the loader is asked by a caller that is about to draw a panorama,
  // so a failed load is theirs to see rather than an answer to fold into `false`.
  const failure = new Error("script load failed");
  importLibrary.mockRejectedValue(failure);

  await expect(loadStreetViewLibrary(KEY)).rejects.toBe(failure);
});

test("returns true when the service resolves a panorama", async () => {
  getPanorama.mockResolvedValue({});

  await expect(checkStreetViewCoverage([6.88, 45.85], KEY)).resolves.toBe(true);
});

test("asks Google at the radius a drop is aimed with", async () => {
  // The number is shared by the two surfaces on purpose: the context menu decides whether to
  // OFFER Street View and the pegman decides whether to OPEN it, so a menu that offered at one
  // radius and a drop that refused at another would read as a broken affordance.
  getPanorama.mockResolvedValue({});

  await checkStreetViewCoverage([6.88, 45.85], KEY);

  expect(getPanorama).toHaveBeenCalledWith({
    location: { lat: 45.85, lng: 6.88 },
    radius: 50,
  });
});

test("asks Google about the point a position states, longitude first", async () => {
  // Every position the family publishes is `[longitude, latitude]`, the one `onOpen` hands a
  // host included, so the point a host was handed is the point it asks about.
  getPanorama.mockResolvedValue({});

  await checkStreetViewCoverage([6.86, 45.83], KEY);

  expect(getPanorama).toHaveBeenCalledWith({ location: { lat: 45.83, lng: 6.86 }, radius: 50 });
});

test("hands back a refusal of Google's service as a failure, apart from a point with none", async () => {
  // A key Google refuses, a quota, a network failure: each rejects as no panorama does, and
  // folding them into "no imagery" is the dead end a reporting caller reads past.
  const refusal = Object.assign(new Error("The request was denied."), { code: "UNKNOWN_ERROR" });
  getPanorama.mockRejectedValue(refusal);

  const answer = await askStreetViewCoverage([6.88, 45.85], KEY);

  expect(answer.covered).toBe(false);
  expect(answer.peerMissing).toBe(false);
  expect(answer.requestFailure).toBe(refusal);
  await expect(checkStreetViewCoverage([6.88, 45.85], KEY)).resolves.toBe(false);
});

test("returns false when the service finds no panorama within range", async () => {
  getPanorama.mockRejectedValue(noPanorama());

  await expect(checkStreetViewCoverage([0, 0], KEY)).resolves.toBe(false);
});

test("returns false when the Street View library fails to load", async () => {
  importLibrary.mockRejectedValue(new Error("script load failed"));

  await expect(checkStreetViewCoverage([6.88, 45.85], KEY)).resolves.toBe(false);
});

/**
 * The absent-key cases, which need no file of their own.
 *
 * A key arriving through `env` would need one: `vi.mock` is module-scoped, so one suite could
 * hold one key for its whole run. The key is an argument, so the branch is
 * an argument too and the two halves read together, which is where they belong, since the
 * question each answers is the same one.
 *
 * Both spellings of absence are covered: a host that has no key at all, and one whose key
 * resolved to the empty string. Vite inlines an unset variable as `""`, so the second is what a
 * forgotten environment variable actually produces, and a bare falsy check that only handled
 * `undefined` would load the SDK keyless and fail inside Google's own code.
 */
test.each([undefined, ""])("returns false without loading the SDK for key %o", async (key) => {
  await expect(askStreetViewCoverage([6.88, 45.85], key)).resolves.toEqual({
    covered: false,
    peerMissing: false,
  });
  expect(importLibrary).not.toHaveBeenCalled();
});

/**
 * The loader as a page that has asked nothing yet finds it.
 *
 * The module keeps what it configured for the page's life, so a case about the first call of a
 * page takes a module no earlier case has called.
 */
const loaderOfNewPage = async () => {
  vi.resetModules();
  setOptions.mockClear();

  return import("./streetViewLoader.js");
};

test("configures the Maps JS API exactly once per page", async () => {
  // `setOptions` is PROCESS-GLOBAL and takes effect once: the first `importLibrary` triggers
  // the script load, so a second call re-declares the key against an API that has already
  // loaded. Two surfaces ask about Street View (the pegman and the context menu), and a guard
  // held by each of them is exactly the shape that calls it twice.
  const loader = await loaderOfNewPage();

  await loader.loadStreetViewLibrary(KEY);
  await loader.loadStreetViewLibrary(KEY);
  await loader.checkStreetViewCoverage([6.88, 45.85], KEY);

  expect(setOptions).toHaveBeenCalledTimes(1);
  expect(setOptions).toHaveBeenCalledWith({ key: KEY, v: "weekly" });
});

test("tells a failed load from a point with no imagery, and hands the failure back", async () => {
  // Both answer `covered: false`. A caller that reports failures reads which one it was: a
  // point Google holds nothing for is an answer, and a library that did not load is a fault.
  const failure = new Error("script load failed");
  importLibrary.mockRejectedValue(failure);

  await expect(askStreetViewCoverage([6.88, 45.85], KEY)).resolves.toEqual({
    covered: false,
    loadFailure: failure,
    peerMissing: false,
  });

  importLibrary.mockResolvedValue({
    StreetViewService: class {
      getPanorama = getPanorama;
    },
  });
  getPanorama.mockRejectedValue(noPanorama());

  await expect(askStreetViewCoverage([0, 0], KEY)).resolves.toEqual({
    covered: false,
    peerMissing: false,
  });
});

test("hands back an Error for a load that rejects with a value that is none", async () => {
  importLibrary.mockRejectedValue("the script tag reported an error event");

  const answer = await askStreetViewCoverage([6.88, 45.85], KEY);

  expect(answer.covered).toBe(false);
  expect(answer.peerMissing).toBe(false);
  // The family's one wrap, so a reader tells a value of Google's own from an error thrown.
  expect(answer.loadFailure).toBeInstanceOf(MountayaElementsRejectionError);
  expect(answer.loadFailure).toMatchObject({
    cause: "the script tag reported an error event",
    name: "MountayaElementsRejectionError",
  });
  expect(answer.loadFailure?.message).toContain("Street View library failed to load");
});

test("hands back an Error of another realm as the load failure it is", async () => {
  // An error made in a frame or a worker is no instance of this realm's `Error`.
  const foreign: unknown = runInNewContext("new Error('the frame refused the script')");
  importLibrary.mockRejectedValue(foreign);

  const answer = await askStreetViewCoverage([6.88, 45.85], KEY);

  expect(foreign instanceof Error).toBe(false);
  expect(answer.loadFailure).toBe(foreign);
  expect(answer.peerMissing).toBe(false);
});

test("answers an absent key with no failure to report", async () => {
  await expect(askStreetViewCoverage([6.88, 45.85], undefined)).resolves.toEqual({
    covered: false,
    peerMissing: false,
  });
});

test("keeps the first key's configuration when a later call names another key", async () => {
  // The Maps JS API reads its key when the first library is imported. A key declared after that
  // is declared against a script already loaded, so it is never declared: the page keeps the
  // key it started with, whichever surface asks next and whatever key it holds.
  const loader = await loaderOfNewPage();

  await loader.loadStreetViewLibrary("the-first-key");
  await loader.loadStreetViewLibrary("another-key");
  await loader.checkStreetViewCoverage([6.88, 45.85], "a-third-key");

  expect(setOptions).toHaveBeenCalledExactlyOnceWith({ key: "the-first-key", v: "weekly" });
  expect(importLibrary).toHaveBeenCalledTimes(3);
});

test("configures nothing for a call that names no key, so the first key named is the one kept", async () => {
  const loader = await loaderOfNewPage();

  await loader.checkStreetViewCoverage([6.88, 45.85], "");
  await loader.loadStreetViewLibrary("the-first-key");

  expect(setOptions).toHaveBeenCalledExactlyOnceWith({ key: "the-first-key", v: "weekly" });
});

test("rejects with the error that names the peer where the peer is not installed", async () => {
  // What a bundler leaves where the optional peer is absent: an import that rejects. The loader's
  // caller is told which package to install, in the family it catches, where the runtime's own
  // failure names a module specifier and no next step.
  vi.doMock("@googlemaps/js-api-loader", () => {
    throw new Error("Cannot find package '@googlemaps/js-api-loader'");
  });

  try {
    const loader = await loaderOfNewPage();
    const missing = {
      message:
        "Street View needs the optional peer @googlemaps/js-api-loader. Install it, or take the drop yourself with onDrop.",
      name: "MountayaElementsError",
    };

    await expect(loader.loadStreetViewLibrary(KEY)).rejects.toMatchObject(missing);

    // The coverage check reads the same absence as an answer, and says which absence it was.
    const answer = await loader.askStreetViewCoverage([6.88, 45.85], KEY);
    expect(answer).toMatchObject({ covered: false, loadFailure: missing, peerMissing: true });
    expect(setOptions).not.toHaveBeenCalled();
  } finally {
    vi.doMock("@googlemaps/js-api-loader", () => ({ importLibrary, setOptions }));
    vi.resetModules();
  }
});
