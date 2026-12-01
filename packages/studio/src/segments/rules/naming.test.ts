import { describe, expect, it } from "vite-plus/test";

import { DISPLAY_NAME_MAX_LENGTH, displayNameSchema } from "../../edit/rules/draftMetadata.js";
import {
  defaultSegmentGroupName,
  defaultSegmentName,
  isDefaultSegmentName,
  renumberDefaultSegments,
  type SegmentLike,
  splitSegmentNames,
} from "./naming.js";

/** A minimal segment fixture carrying only the fields the renumberer reads. */
const segment = (id: string, name: string): SegmentLike => ({ id, name });

/**
 * defaultSegmentName formats the auto-name from a 0-based index, so the first
 * segment reads as "Segment #1".
 */
describe("defaultSegmentName", () => {
  it("turns a 0-based index into a 1-based label", () => {
    expect(defaultSegmentName(0)).toBe("Segment #1");
    expect(defaultSegmentName(1)).toBe("Segment #2");
    expect(defaultSegmentName(41)).toBe("Segment #42");
  });
});

/**
 * isDefaultSegmentName recognises auto-assigned names so a reorder may rewrite
 * them, while leaving user-customised labels untouched. It only accepts a
 * positive integer with no leading zeros.
 */
describe("isDefaultSegmentName", () => {
  it("matches the auto-name shape for any positive integer", () => {
    expect(isDefaultSegmentName("Segment #1")).toBe(true);
    expect(isDefaultSegmentName("Segment #42")).toBe(true);
  });

  it("rejects a leading-zero number so the renumberer never owns it", () => {
    expect(isDefaultSegmentName("Segment #01")).toBe(false);
    expect(isDefaultSegmentName("Segment #0")).toBe(false);
  });

  it("rejects a user-customised label", () => {
    expect(isDefaultSegmentName("Golden Ridge")).toBe(false);
    expect(isDefaultSegmentName("Segment #1 (scenic)")).toBe(false);
    expect(isDefaultSegmentName("segment #1")).toBe(false);
  });

  it("rejects the empty string", () => {
    expect(isDefaultSegmentName("")).toBe(false);
  });
});

/**
 * splitSegmentNames derives the two halves' names from the segment being cut, so a
 * split never leaves two rows carrying the same name.
 */
describe("splitSegmentNames", () => {
  it("parts a customised name", () => {
    expect(splitSegmentNames("Golden Ridge")).toEqual([
      "Golden Ridge - Part 1",
      "Golden Ridge - Part 2",
    ]);
  });

  it("parts an auto-named segment too, which nothing else would disambiguate", () => {
    // The renumber pass runs only on the delete path and is never persisted, so two
    // halves of "Segment #3" would otherwise stay indistinguishable.
    expect(splitSegmentNames("Segment #3")).toEqual(["Segment #3 - Part 1", "Segment #3 - Part 2"]);
  });

  it("replaces a trailing part suffix rather than nesting a second one", () => {
    expect(splitSegmentNames("Climb - Part 2")).toEqual(["Climb - Part 1", "Climb - Part 2"]);
    expect(splitSegmentNames("Climb - Part 11")).toEqual(["Climb - Part 1", "Climb - Part 2"]);
  });

  it("names the halves of a half with the part numbers its siblings leave free", () => {
    // The second half of an earlier split, cut again beside the first half: its first piece
    // keeps the number it had and the second takes the next one, so the chain reads in order.
    expect(splitSegmentNames("Climb - Part 2", ["Climb - Part 1", "Descent"])).toEqual([
      "Climb - Part 2",
      "Climb - Part 3",
    ]);
    // The first half cut again steps over the number its sibling holds.
    expect(splitSegmentNames("Climb - Part 1", ["Climb - Part 2"])).toEqual([
      "Climb - Part 1",
      "Climb - Part 3",
    ]);
  });

  it("leaves no two rows of a chain sharing a name, however often a half is cut", () => {
    let chain = ["Climb"];
    // Cut the last row four times over, each against the rows beside it.
    for (let cut = 0; cut < 4; cut += 1) {
      const last = chain.at(-1) ?? "";
      const others = chain.slice(0, -1);
      chain = [...others, ...splitSegmentNames(last, others)];
    }

    expect(new Set(chain).size).toBe(chain.length);
    expect(chain).toEqual([
      "Climb - Part 1",
      "Climb - Part 2",
      "Climb - Part 3",
      "Climb - Part 4",
      "Climb - Part 5",
    ]);
  });

  it("clips the name so both halves fit the bound a segment name is held to", () => {
    // Twenty-five characters, and nine more for the suffix: the write takes thirty.
    const names = splitSegmentNames("Descent to Les Contamines");

    expect(names).toEqual(["Descent to Les Contam - Part 1", "Descent to Les Contam - Part 2"]);
    for (const name of names) {
      expect(displayNameSchema.safeParse(name).success).toBe(true);
    }
  });

  it("clips in code points, so a character outside the basic plane is kept whole or dropped", () => {
    const [first] = splitSegmentNames(`${"a".repeat(20)}\u{1F3D4}\u{1F3D4}`);

    // Twenty letters and one mountain are the twenty-one characters the suffix leaves room for.
    expect(first).toBe(`${"a".repeat(20)}\u{1F3D4} - Part 1`);
    expect(Array.from(first)).toHaveLength(DISPLAY_NAME_MAX_LENGTH);
  });

  it("takes the bound it is handed", () => {
    // Seven characters of room: "Golden " with its trailing space, which is trimmed.
    expect(splitSegmentNames("Golden Ridge", [], 16)).toEqual([
      "Golden - Part 1",
      "Golden - Part 2",
    ]);
  });

  it("leaves the suffix alone under a bound shorter than it", () => {
    // Nine characters of suffix and five of bound: no room for the name, and the suffix is whole.
    expect(splitSegmentNames("Climb", [], 5)).toEqual([" - Part 1", " - Part 2"]);
  });

  it("leaves a name that merely mentions a part alone", () => {
    // Only the exact ` - Part N` tail the splitter itself writes is stripped, so a
    // user's own wording survives being cut.
    expect(splitSegmentNames("Part of the ridge")).toEqual([
      "Part of the ridge - Part 1",
      "Part of the ridge - Part 2",
    ]);
    expect(splitSegmentNames("Climb - Part two")).toEqual([
      "Climb - Part two - Part 1",
      "Climb - Part two - Part 2",
    ]);
  });
});

/**
 * renumberDefaultSegments rewrites only default-named entries to match their
 * 1-based position, leaving customised names in place, and never mutates its
 * input. Callers feed in the desired order and apply the returned list.
 */
describe("renumberDefaultSegments", () => {
  it("renumbers every entry in an all-default list to its new position", () => {
    const reordered = [
      segment("c", "Segment #3"),
      segment("a", "Segment #1"),
      segment("b", "Segment #2"),
    ];

    const result = renumberDefaultSegments(reordered);

    // Each entry takes the number of its new index, ids stay put.
    expect(result.map((s) => [s.id, s.name])).toEqual([
      ["c", "Segment #1"],
      ["a", "Segment #2"],
      ["b", "Segment #3"],
    ]);
  });

  it("leaves an all-custom list unchanged", () => {
    const reordered = [
      segment("b", "Blue Lake"),
      segment("a", "Golden Ridge"),
      segment("c", "Summit Push"),
    ];

    const result = renumberDefaultSegments(reordered);

    expect(result.map((s) => s.name)).toEqual(["Blue Lake", "Golden Ridge", "Summit Push"]);
  });

  it("renumbers defaults by position while customised names survive", () => {
    // "Golden Ridge" sits at index 0; the defaults around it take indices 1 and 2.
    const reordered = [
      segment("a", "Golden Ridge"),
      segment("c", "Segment #4"),
      segment("b", "Segment #2"),
    ];

    const result = renumberDefaultSegments(reordered);

    expect(result.map((s) => s.name)).toEqual(["Golden Ridge", "Segment #2", "Segment #3"]);
  });

  it("renumbers a single default entry to its own position", () => {
    expect(renumberDefaultSegments([segment("a", "Segment #5")])).toEqual([
      { id: "a", name: "Segment #1" },
    ]);
  });

  it("leaves a single custom entry untouched", () => {
    expect(renumberDefaultSegments([segment("a", "Golden Ridge")])).toEqual([
      { id: "a", name: "Golden Ridge" },
    ]);
  });

  it("returns an empty list for an empty input", () => {
    expect(renumberDefaultSegments([])).toEqual([]);
  });

  it("does not mutate the input array or its entries", () => {
    const original = segment("a", "Segment #9");
    const input = [original];

    const result = renumberDefaultSegments(input);

    // A rewritten entry is a fresh object; the source is left intact.
    expect(original.name).toBe("Segment #9");
    expect(result[0]).not.toBe(original);
    expect(input[0]).toBe(original);
  });

  it("preserves extra fields on a renumbered entry", () => {
    // The renumberer is generic over SegmentLike, so foreign fields ride along.
    const rich = { color: "#ff0000", id: "a", name: "Segment #7" };

    const result = renumberDefaultSegments([rich]);

    expect(result[0]).toEqual({ color: "#ff0000", id: "a", name: "Segment #1" });
  });
});

describe("defaultSegmentGroupName", () => {
  it("names the run after the segments it spans", () => {
    expect(defaultSegmentGroupName("Approach", "Descent", 30)).toBe("Approach - Descent");
  });

  it("falls back to the head when the pair would exceed the limit", () => {
    // 15 + 3 + 17 = 35 characters, the shape two ordinary alpine segment names make.
    expect(defaultSegmentGroupName("Col du Galibier", "Refuge des Ecrins", 30)).toBe(
      "Col du Galibier",
    );
  });

  it("keeps a pair that lands exactly on the limit", () => {
    const name = defaultSegmentGroupName("aaaaaaaaaaaa", "bbbbbbbbbbbbbbb", 30);

    expect(name).toBe("aaaaaaaaaaaa - bbbbbbbbbbbbbbb");
    expect(name).toHaveLength(30);
  });

  it("never proposes a name the confirm would reject", () => {
    // The property the modal depends on: whatever it is given, the proposal is
    // within the limit, so the form never opens already invalid.
    const names = ["Short", "Col du Galibier", "A".repeat(30), "A".repeat(45), " padded "];

    for (const first of names) {
      for (const last of names) {
        expect(defaultSegmentGroupName(first, last, 30).length).toBeLessThanOrEqual(30);
      }
    }
  });

  it("does not repeat a single segment against itself", () => {
    expect(defaultSegmentGroupName("Approach", "Approach", 30)).toBe("Approach");
    expect(defaultSegmentGroupName("Approach", "", 30)).toBe("Approach");
  });

  it("returns an empty proposal when there is no head to name it after", () => {
    expect(defaultSegmentGroupName("", "Descent", 30)).toBe("");
  });

  it("counts an astral-plane character once, as the limit does", () => {
    // Thirty characters with five mountains in them are thirty-five UTF-16 units. The limit is
    // the contract's `maxLength`, which counts code points, so the pair fits and is proposed
    // whole rather than degraded to its head.
    const name = defaultSegmentGroupName("🏔🏔 Approach", "Summit ridge 🏔🏔🏔", 30);

    expect(name).toBe("🏔🏔 Approach - Summit ridge 🏔🏔🏔");
    expect(name).toHaveLength(35);
    expect(Array.from(name)).toHaveLength(30);
  });

  it("clips an overlong head at a character, never inside one", () => {
    const name = defaultSegmentGroupName("🏔".repeat(40), "", 30);

    expect(name).toBe("🏔".repeat(30));
  });
});
