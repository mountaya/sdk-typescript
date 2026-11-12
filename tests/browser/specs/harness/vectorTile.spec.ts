import { encodeVectorTile, vectorTileDataUrl } from "../../fixtures/vectorTile.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The vector tile writer, held to the bytes the Mapbox Vector Tile specification states for the
 * same content. A renderer reads the tiles in the specs that draw from one, which holds that a
 * tile is readable; these cases hold what it says.
 */

test("a tile of one point with one attribute is the bytes the specification writes for it", () => {
  const tile = encodeVectorTile([
    {
      features: [{ positions: [[25, 17]], properties: { hello: "world" }, type: "point" }],
      name: "points",
    },
  ]);

  expect([...tile]).toEqual([
    // Tile.layers, 42 bytes.
    0x1a, 42,
    // Layer.version = 2.
    0x78, 2,
    // Layer.name = "points".
    0x0a, 6, 0x70, 0x6f, 0x69, 0x6e, 0x74, 0x73,
    // Layer.features: tags [0, 0], type POINT, geometry [MoveTo(1), 50, 34].
    0x12, 11, 0x12, 2, 0, 0, 0x18, 1, 0x22, 3, 9, 50, 34,
    // Layer.keys = "hello".
    0x1a, 5, 0x68, 0x65, 0x6c, 0x6c, 0x6f,
    // Layer.values = { string_value: "world" }.
    0x22, 7, 0x0a, 5, 0x77, 0x6f, 0x72, 0x6c, 0x64,
    // Layer.extent = 4096.
    0x28, 0x80, 0x20,
  ]);
});

test("a line is one move and the deltas after it, a polygon closes its ring, and a delta westward is zigzagged", () => {
  const geometryOf = (type: "line" | "polygon"): number[] => {
    const tile = encodeVectorTile([
      {
        features: [
          {
            positions: [
              [2, 2],
              [2, 10],
              [10, 10],
              [0, 4],
            ],
            properties: {},
            type,
          },
        ],
        name: "g",
      },
    ]);
    const bytes = [...tile];
    // The geometry is the feature's last field: tag 0x22, its length, then the commands.
    const start = bytes.indexOf(0x22);

    return bytes.slice(start + 2, start + 2 + (bytes[start + 1] ?? 0));
  };

  // MoveTo(1) 2,2; LineTo(3) 0,8; 8,0; -10,-6.
  expect(geometryOf("line")).toEqual([9, 4, 4, 26, 0, 16, 16, 0, 19, 11]);
  expect(geometryOf("polygon")).toEqual([9, 4, 4, 26, 0, 16, 16, 0, 19, 11, 15]);
});

test("features of one layer share its keys and values, each stated once", () => {
  const tile = encodeVectorTile([
    {
      features: [
        { positions: [[1, 1]], properties: { kind: "hut", name: "A" }, type: "point" },
        { positions: [[2, 2]], properties: { kind: "hut", name: "B" }, type: "point" },
      ],
      name: "pois",
    },
  ]);
  const text = Buffer.from(tile).toString("latin1");

  expect(text.split("kind").length - 1).toBe(1);
  expect(text.split("hut").length - 1).toBe(1);
});

test("a whole-number attribute is written as the number, and a string beside it as the string", () => {
  const tile = encodeVectorTile([
    {
      features: [{ positions: [[25, 17]], properties: { end_at: 300 }, type: "point" }],
      name: "points",
    },
  ]);

  expect([...tile]).toEqual([
    // Tile.layers, 39 bytes.
    0x1a, 39,
    // Layer.version = 2.
    0x78, 2,
    // Layer.name = "points".
    0x0a, 6, 0x70, 0x6f, 0x69, 0x6e, 0x74, 0x73,
    // Layer.features: tags [0, 0], type POINT, geometry [MoveTo(1), 50, 34].
    0x12, 11, 0x12, 2, 0, 0, 0x18, 1, 0x22, 3, 9, 50, 34,
    // Layer.keys = "end_at".
    0x1a, 6, 0x65, 0x6e, 0x64, 0x5f, 0x61, 0x74,
    // Layer.values = { uint_value: 300 }.
    0x22, 3, 0x28, 0xac, 0x02,
    // Layer.extent = 4096.
    0x28, 0x80, 0x20,
  ]);

  // The number 1 and the string "1" are two values, each stated once.
  const mixed = encodeVectorTile([
    {
      features: [
        { positions: [[1, 1]], properties: { level: "1", rank: 1 }, type: "point" },
        { positions: [[2, 2]], properties: { level: "1", rank: 1 }, type: "point" },
      ],
      name: "mixed",
    },
  ]);
  const bytes = [...mixed];
  const occurrences = (needle: readonly number[]): number =>
    bytes.filter((_, index) => needle.every((byte, offset) => bytes[index + offset] === byte))
      .length;

  // { string_value: "1" } and { uint_value: 1 }, as the values table writes them.
  expect(occurrences([0x22, 3, 0x0a, 1, 0x31])).toBe(1);
  expect(occurrences([0x22, 2, 0x28, 1])).toBe(1);
});

test("a number that is no whole number from 0 up is refused, by its value", () => {
  for (const value of [-1, 1.5, Number.NaN]) {
    expect(() =>
      encodeVectorTile([
        { features: [{ positions: [[1, 1]], properties: { value }, type: "point" }], name: "n" },
      ]),
    ).toThrow(`an attribute holds ${value}`);
  }
});

test("a tile is written as a data address a tile request is answered with", () => {
  const layers = [{ features: [], name: "empty" }];
  const url = vectorTileDataUrl(layers);
  const prefix = "data:application/x-protobuf;base64,";

  expect(url.startsWith(prefix)).toBe(true);
  expect([...Buffer.from(url.slice(prefix.length), "base64")]).toEqual([
    ...encodeVectorTile(layers),
  ]);
});
