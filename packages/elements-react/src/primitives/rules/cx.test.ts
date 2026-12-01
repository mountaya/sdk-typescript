import { describe, expect, test } from "vite-plus/test";

import { cx } from "./cx.js";

describe("cx", () => {
  test("joins the names it is given with one space, in the order given", () => {
    expect(cx("mtya-control", "is-pressed", "host-class")).toBe(
      "mtya-control is-pressed host-class",
    );
    expect(cx("b", "a")).toBe("b a");
  });

  test("drops undefined, wherever it stands", () => {
    expect(cx(undefined, "mtya-control")).toBe("mtya-control");
    expect(cx("mtya-control", undefined)).toBe("mtya-control");
    expect(cx("mtya-control", undefined, "host-class")).toBe("mtya-control host-class");
  });

  test("drops the empty string a caller's own optional prop arrives as", () => {
    expect(cx("mtya-control", "")).toBe("mtya-control");
    expect(cx("", "mtya-control", "", "host-class", "")).toBe("mtya-control host-class");
  });

  test("leaves no space before, after or doubled between the names", () => {
    const joined = cx(undefined, "", "mtya-control", undefined, "", "host-class", "", undefined);

    expect(joined).toBe("mtya-control host-class");
    expect(joined).toBe(joined.trim());
    expect(joined).not.toContain("  ");
  });

  test("answers the empty string when nothing is carried", () => {
    expect(cx()).toBe("");
    expect(cx(undefined)).toBe("");
    expect(cx("", undefined, "")).toBe("");
  });

  test("answers one name as it is", () => {
    expect(cx("mtya-control")).toBe("mtya-control");
  });

  test("keeps a name a caller wrote with several classes in it as one entry", () => {
    // A host's `className` is its own string. It is carried whole and never split or deduplicated.
    expect(cx("mtya-control", "card card--wide", "card")).toBe("mtya-control card card--wide card");
  });
});
