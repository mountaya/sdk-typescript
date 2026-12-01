import { describe, expect, it } from "vite-plus/test";

import { MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import {
  CURSOR_MARKER_GLYPH,
  type CursorMarkerMap,
  cursorMarkerIds,
  hideCursorMarker,
  showCursorMarker,
} from "./cursorMarker.js";

/** A map that holds markers by id, refusing an edit of one it does not hold, as a map does. */
const markerMap = () => {
  const held = new Map<string, readonly [number, number]>();
  const writes: string[] = [];
  const map: CursorMarkerMap = {
    addMarker: ({ id, lngLat }) => {
      held.set(id, lngLat);
      writes.push(`add ${id}`);
    },
    editMarker: (id, { lngLat }) => {
      if (!held.has(id)) {
        throw new MountayaElementsNotFoundError(`No marker is pinned under "${id}".`);
      }

      held.set(id, lngLat);
      writes.push(`edit ${id}`);
    },
    removeMarker: (id) => {
      held.delete(id);
      writes.push(`remove ${id}`);
    },
  };

  return { held, map, writes };
};

const ID = cursorMarkerIds.profile;
const at = (lngLat: readonly [number, number], color?: string) => ({
  color,
  glyph: CURSOR_MARKER_GLYPH,
  id: ID,
  lngLat,
});

describe("showCursorMarker", () => {
  it("adds the marker once and moves it by editing its position", () => {
    const { map, writes } = markerMap();
    const first = showCursorMarker(map, null, at([6, 45]));
    showCursorMarker(map, first, at([6.1, 45.1]));

    expect(first).toEqual({ color: undefined, glyph: "pin-filled" });
    expect(writes).toEqual([`add ${ID}`, `edit ${ID}`]);
  });

  it("adds the marker again where its colour changed, since an edit cannot take one off", () => {
    const { map, writes } = markerMap();
    const pinned = showCursorMarker(map, null, at([6, 45]));
    showCursorMarker(map, pinned, at([6, 45], "#e8590c"));

    expect(writes).toEqual([`add ${ID}`, `add ${ID}`]);
  });

  it("adds the marker again where something else took it down", () => {
    const { held, map, writes } = markerMap();
    const pinned = showCursorMarker(map, null, at([6, 45]));
    held.delete(ID);
    showCursorMarker(map, pinned, at([6.1, 45.1]));

    expect(writes).toEqual([`add ${ID}`, `add ${ID}`]);
    expect(held.get(ID)).toEqual([6.1, 45.1]);
  });

  it("throws a failure of the map's other than a missing marker", () => {
    const { map } = markerMap();
    const refusing: CursorMarkerMap = {
      ...map,
      editMarker: () => {
        throw new TypeError("refused");
      },
    };

    expect(() =>
      showCursorMarker(refusing, { color: undefined, glyph: CURSOR_MARKER_GLYPH }, at([6, 45])),
    ).toThrow(TypeError);
  });
});

describe("hideCursorMarker", () => {
  it("takes down the marker this element added, and never one it did not", () => {
    const { map, writes } = markerMap();

    expect(hideCursorMarker(map, null, ID)).toBeNull();
    expect(writes).toEqual([]);

    hideCursorMarker(map, showCursorMarker(map, null, at([6, 45])), ID);
    expect(writes).toEqual([`add ${ID}`, `remove ${ID}`]);
  });
});
