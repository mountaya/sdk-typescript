import { expect, test } from "vite-plus/test";

import { type AccessAnswer, accessStandingAfter, type StandingRefusals } from "./accessStanding.js";

/**
 * plays answers in order over a style holding `held`, and reads after each whether a refusal
 * stands and whether that answer ended the last one.
 */
const plays = (
  answers: readonly AccessAnswer[],
  held: ReadonlySet<string> = new Set(["a", "b"]),
) => {
  let standing: StandingRefusals = new Set();

  return answers.map((answer) => {
    const after = accessStandingAfter(standing, answer, (id) => held.has(id));
    standing = after.standing;

    return [standing.size > 0, after.restored];
  });
};

test("a source's refusal stands until a tile of that source loads, and the last end is told", () => {
  expect(
    plays([
      { kind: "refused", source: "a" },
      { kind: "refused", source: "b" },
      { kind: "tile", source: "a" },
      { kind: "tile", source: "b" },
    ]),
  ).toEqual([
    [true, false],
    [true, false],
    [true, false],
    [false, true],
  ]);
});

test("a refusal that names no source stands until the next style loads", () => {
  expect(
    plays([{ kind: "refused", source: null }, { kind: "tile", source: "a" }, { kind: "style" }]),
  ).toEqual([
    [true, false],
    [true, false],
    [false, true],
  ]);
});

test("a source that left the style takes its refusal with it at the next answer", () => {
  expect(
    plays(
      [
        { kind: "refused", source: "gone" },
        { kind: "tile", source: "a" },
      ],
      new Set(["a"]),
    ),
  ).toEqual([
    [true, false],
    [false, true],
  ]);
});

test("an answer while nothing stands ends nothing, so the end is told once", () => {
  expect(
    plays([
      { kind: "tile", source: "a" },
      { kind: "refused", source: "a" },
      { kind: "tile", source: "a" },
      { kind: "tile", source: "a" },
      { kind: "style" },
    ]),
  ).toEqual([
    [false, false],
    [true, false],
    [false, true],
    [false, false],
    [false, false],
  ]);
});
