import { expect, test, vi } from "vite-plus/test";

import { changeTo } from "./changeTo.js";

test("a reported string is read back as the member of the list it names", () => {
  const apply = vi.fn();

  changeTo([24, 30, 60] as const, apply)("30");
  changeTo(["chase", "smart"] as const, apply)("smart");

  expect(apply.mock.calls).toEqual([[30], ["smart"]]);
});

test("a string the list does not hold applies nothing", () => {
  const apply = vi.fn();

  changeTo(["chase", "smart"] as const, apply)("orbit");

  expect(apply).not.toHaveBeenCalled();
});
