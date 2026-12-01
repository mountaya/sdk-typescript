// @vitest-environment happy-dom

import { render } from "@testing-library/react";
import { useEffect } from "react";
import { expect, test, vi } from "vite-plus/test";

import { createUiStore, type ToolResult } from "@mountaya/studio";
import { failureAlertFor, studioStrings } from "@mountaya/studio/strings";

import { StudioProvider } from "../providers/studio.js";
import { useStudioFailureAlert } from "./useStudioFailureAlert.js";

const failure = studioStrings.en.failure;

/**
 * DispatchCall is the bus's own call shape, which the spy's zero-argument factory does not
 * infer: the reporter reaches the bus through the provider, so what lands here is the full
 * `(context, name, input)` the bus takes.
 */
type DispatchCall = [context: unknown, name: string, input: unknown];

const nameOf = (call: unknown): string => (call as DispatchCall)[1];
const inputOf = (call: unknown): unknown => (call as DispatchCall)[2];

/**
 * mount drives the reporter once inside a provider carrying a recording bus, and answers what
 * the bus was asked to dispatch.
 */
const mount = (result: ToolResult, action: string) => {
  const dispatch = vi.fn(async () => ({ ok: true, summary: "" }) as ToolResult);
  // Both doors answer to one spy: the reporter calls `dispatch`, and the provider's prop
  // declares `dispatchUnsafe` beside it.
  const bus = { dispatch, dispatchUnsafe: dispatch };
  const Probe = () => {
    const report = useStudioFailureAlert();
    // Reported from an effect rather than during render: a dispatch counts itself in flight, so
    // calling one in a render body is a state update inside a render, which React refuses.
    useEffect(() => {
      report(result, action);
    }, [report]);

    return null;
  };
  render(
    <StudioProvider
      data={{ bus: bus, context: { capabilities: new Set() }, store: createUiStore() }}
    >
      <Probe />
    </StudioProvider>,
  );

  return dispatch.mock.calls;
};

test("a refusal raises one studio.alert.show carrying the composed line", () => {
  const calls = mount(
    { code: "not-found", ok: false, error: "gone" },
    "This segment could not be saved.",
  );

  expect(calls).toHaveLength(1);
  expect(nameOf(calls[0])).toBe("studio.alert.show");
  expect(inputOf(calls[0])).toEqual({
    level: "error",
    message: `This segment could not be saved. ${failure["not-found"]}`,
  });
});

test("a success raises nothing, so a caller hands it every result", () => {
  expect(mount({ ok: true, summary: "" }, "This segment could not be saved.")).toHaveLength(0);
});

test("a cancelled confirm raises nothing: the user got what they asked for", () => {
  expect(mount({ code: "confirmation-denied", ok: false, error: "no" }, "x")).toHaveLength(0);
});

test("the reporter says exactly what the pure rule says, for every arm", () => {
  // The binding's whole job is delivery: what the alert SAYS is failureAlertFor's answer, and
  // pinning the two together is what stops a second wording growing here.
  const cases: ToolResult[] = [
    { ok: true, summary: "" },
    { code: "confirmation-timeout", ok: false, error: "" },
    { code: "edit-in-progress", ok: false, error: "" },
    { code: "forbidden", detail: "You may not edit this itinerary.", ok: false, error: "" },
    { ok: false, error: "" },
  ];

  for (const result of cases) {
    const expected = failureAlertFor(result, "Action.", failure);
    const calls = mount(result, "Action.");
    expect(calls.map(inputOf)).toEqual(expected === null ? [] : [expected]);
  }
});
