/**
 * Writes a Mapbox Vector Tile, for a harness whose case is about what a real tile carries.
 *
 * A feature of a vector tile states its attributes and, where the tile's author wrote one, an id.
 * The Tile API writes the attributes (`segment_id`, `waypoint_id`, `itinerary_id`) and leaves the
 * id unset, which no GeoJSON fixture reproduces by accident: a GeoJSON source is given ids by the
 * renderer when it is asked to. So a case about a click on tile geometry is answered a tile, and
 * this is the smallest writer of one: string attributes and whole-number ones (the epoch seconds
 * a zone's time window is stated in), the three geometry types, one extent.
 */

/** The side of a tile in its own units, which every coordinate here is written in. */
export const TILE_EXTENT = 4096;

/** A position inside a tile, in tile units from its top-left corner. */
export type TilePosition = readonly [x: number, y: number];

/** One feature of a tile layer: its geometry in tile units and its attributes. */
interface TileFeature {
  /**
   * The geometry's positions: one for a point, the vertices of a line, and the vertices of a
   * polygon's one ring, written without repeating the first.
   */
  readonly positions: readonly TilePosition[];
  /** The attributes: a string, or a whole number from 0 up. */
  readonly properties: Readonly<Record<string, number | string>>;
  readonly type: "line" | "point" | "polygon";
}

/** One layer of a tile, under the name a style's `source-layer` asks for. */
interface TileLayer {
  readonly features: readonly TileFeature[];
  readonly name: string;
}

const geometryTypes = { line: 2, point: 1, polygon: 3 } as const;

const MOVE_TO = 1;
const LINE_TO = 2;
const CLOSE_PATH = 7;

/** The wire type of a field written as a varint. */
const VARINT = 0;

/** The wire type of a field written as its length, then its bytes. */
const LENGTH_DELIMITED = 2;

/** Writes a number as a protobuf varint: seven bits a byte, low bits first. */
const varint = (value: number): number[] => {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    bytes.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);

  return bytes;
};

/** Writes a signed number as the zigzag varint a geometry's deltas are stated in. */
const zigzag = (value: number): number[] => varint(value < 0 ? -value * 2 - 1 : value * 2);

/** Writes one field: its number and wire type, then its payload. */
const field = (number: number, wireType: number, payload: readonly number[]): number[] => [
  ...varint(number * 8 + wireType),
  ...(wireType === LENGTH_DELIMITED ? varint(payload.length) : []),
  ...payload,
];

/** A geometry command: what to do, and how many positions follow it. */
const command = (id: number, count: number): number[] => varint(id + count * 8);

/** Writes a feature's positions as the commands of its geometry, each a delta from the last. */
const geometryOf = ({ positions, type }: TileFeature): number[] => {
  const deltas = positions.map(([x, y], index) => {
    const [previousX, previousY] = positions[index - 1] ?? [0, 0];

    return [...zigzag(Math.round(x - previousX)), ...zigzag(Math.round(y - previousY))];
  });
  const [first = [], ...rest] = deltas;

  if (type === "point") {
    return [...command(MOVE_TO, 1), ...first];
  }

  return [
    ...command(MOVE_TO, 1),
    ...first,
    ...command(LINE_TO, rest.length),
    ...rest.flat(),
    ...(type === "polygon" ? command(CLOSE_PATH, 1) : []),
  ];
};

/** The bytes of a string, which a tile writes as UTF-8. */
const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];

/**
 * Writes one attribute value: a string as `string_value`, a number as `uint_value`.
 *
 * @throws {Error} When the number is no whole number from 0 up, which `uint_value` cannot state.
 */
const attributeValue = (value: number | string): number[] => {
  if (typeof value === "string") {
    return field(1, LENGTH_DELIMITED, utf8(value));
  }

  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `encodeVectorTile: an attribute holds ${value}, and this writer states a number as a whole number from 0 up. Write it as a string, or as a whole number.`,
    );
  }

  return field(5, VARINT, varint(value));
};

/** Writes one layer: its features, and the tables of keys and values their tags index. */
const layerOf = ({ features, name }: TileLayer): number[] => {
  const keys: string[] = [];
  const values: (number | string)[] = [];
  const indexIn = <Entry extends number | string>(table: Entry[], entry: Entry): number => {
    const known = table.indexOf(entry);

    return known === -1 ? table.push(entry) - 1 : known;
  };

  const written = features.map((feature) => {
    const tags = Object.entries(feature.properties).flatMap(([key, value]) => [
      ...varint(indexIn(keys, key)),
      ...varint(indexIn(values, value)),
    ]);

    return field(2, LENGTH_DELIMITED, [
      ...field(2, LENGTH_DELIMITED, tags),
      ...field(3, VARINT, varint(geometryTypes[feature.type])),
      ...field(4, LENGTH_DELIMITED, geometryOf(feature)),
    ]);
  });

  return [
    // The specification's second version, which every renderer reads.
    ...field(15, VARINT, varint(2)),
    ...field(1, LENGTH_DELIMITED, utf8(name)),
    ...written.flat(),
    ...keys.flatMap((key) => field(3, LENGTH_DELIMITED, utf8(key))),
    ...values.flatMap((value) => field(4, LENGTH_DELIMITED, attributeValue(value))),
    ...field(5, VARINT, varint(TILE_EXTENT)),
  ];
};

/**
 * Writes a vector tile of the layers given.
 *
 * @param layers The tile's layers, each with features in tile units.
 * @returns The tile's bytes, as a tile server answers them uncompressed.
 */
export const encodeVectorTile = (layers: readonly TileLayer[]): Uint8Array =>
  Uint8Array.from(layers.flatMap((layer) => field(3, LENGTH_DELIMITED, layerOf(layer))));

/**
 * Writes a vector tile as a `data:` address, which a `transformRequest` answers a tile request
 * with so that the tile never leaves the page.
 *
 * @param layers The tile's layers, each with features in tile units.
 */
export const vectorTileDataUrl = (layers: readonly TileLayer[]): string => {
  let binary = "";
  for (const byte of encodeVectorTile(layers)) {
    binary += String.fromCharCode(byte);
  }

  return `data:application/x-protobuf;base64,${btoa(binary)}`;
};
