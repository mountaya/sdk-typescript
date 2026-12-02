import { describe, expect, test } from "vite-plus/test";

import { studioStrings } from "./studioCopy.js";

/**
 * What the sections of the copy hold, section against section.
 *
 * `StudioStrings` is published, so a consumer overrides any key it names, and a sentence stated
 * under two keys is one a surface reads half of. Whether a module reads a key at all is a rule
 * over this package and `@mountaya/studio-react` together, so it is held at the root, by
 * `scripts/check/prose/studio-strings.test.mjs`.
 */

describe("the sections of the copy", () => {
  test("hold the segment edit's via prompt once, and no second copy of the editing hints", () => {
    // The hints a segment edit shows on the map are the `editing` section's. A copy of them
    // here is a sentence with two keys, of which a surface reads one.
    expect(Object.keys(studioStrings.en.segmentEditing)).toEqual(["viaPrompt"]);
  });

  test("hold a segment's menu labels and merge hints in the segment menu's section alone", () => {
    const twice = Object.keys(studioStrings.en.segmentEditor).filter(
      (key) => key in studioStrings.en.segmentMenu,
    );

    expect(twice).toEqual([]);
    expect(Object.keys(studioStrings.en.segmentMenu).length).toBeGreaterThan(10);
  });

  test("state no limit on open chats, which the studio does not have", () => {
    expect(Object.keys(studioStrings.en.tabs)).not.toContain("limitReached");
  });
});
