import { describe, expect, it } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { missingSeam } from "./missingSeam.js";

/**
 * The error a studio hook throws where the provider it reads is absent, or is there without the
 * prop the hook needs. The two sentences are what a consumer reads in the console, so each is
 * held whole: the hook, the component to mount and the prop to pass.
 */
describe("missingSeam", () => {
  it("names the hook and the component to mount when the provider is absent", () => {
    const error = missingSeam("useStudioDispatch", { component: "StudioProvider" });

    expect(error.message).toBe(
      "useStudioDispatch was called outside <StudioProvider>. Mount one above it.",
    );
  });

  it("names the prop to pass when the provider is there without it", () => {
    const error = missingSeam("useStudioMapSeams", {
      component: "StudioProvider",
      prop: "data.bus",
    });

    expect(error.message).toBe(
      "useStudioMapSeams needs <StudioProvider> above it, carrying `data.bus`.",
    );
  });

  it("reads a prop stated as undefined as no prop", () => {
    // The fix is built from options a caller may forward, under `exactOptionalPropertyTypes`.
    expect(missingSeam("useThing", { component: "Host", prop: undefined }).message).toBe(
      "useThing was called outside <Host>. Mount one above it.",
    );
  });

  it("answers the elements error family, for the caller to throw", () => {
    const error = missingSeam("useThing", { component: "Host" });

    expect(error).toBeInstanceOf(MountayaElementsError);
    expect(error).toBeInstanceOf(Error);
  });
});
