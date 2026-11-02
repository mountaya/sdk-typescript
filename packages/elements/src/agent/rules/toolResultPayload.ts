/**
 * MAX_TOOL_RESULT_DATA_BYTES caps the structured payload one client tool result
 * puts into the run's transcript. The transcript is replayed in full on every
 * subsequent turn, so an uncapped grid or route list would be paid for again on
 * each one; the gateway applies its own, larger cap to the whole result envelope
 * behind this.
 */
export const MAX_TOOL_RESULT_DATA_BYTES = 4_096;

/**
 * ToolResultPayload is the envelope a client tool's result rides in on a `tool-result` input:
 * the human summary the model reads, the data it acted on, and the truncation report when that
 * data did not fit.
 *
 * It is declared here rather than generated because it is not the wire's shape: the contract
 * types the field it lands in as an open JSON object, deliberately, since what a tool returns
 * is the tool's business. This is the shape the agent engine puts there, and the model's
 * prompt is written against it.
 */
export type ToolResultPayload = {
  data?: unknown;
  /** How many items of a truncated collection were sent. */
  returned?: number | undefined;
  /** The host's state delta the call produced, when the run asked for one. */
  state?: Record<string, unknown> | undefined;
  summary?: string | undefined;
  /** How many items the collection held before truncation. */
  total?: number | undefined;
  truncated?: boolean | undefined;
  /** Which field of a record was the one truncated, when it was a record rather than an array. */
  truncatedField?: string | undefined;
};

/**
 * byteLength measures a value as the UTF-8 JSON the wire actually carries, so a
 * payload of Alpine place names is not mistaken for a smaller ASCII one.
 *
 * A value JSON has no text for (`undefined`, a function, a symbol) measures as zero and is
 * treated as absent. A value JSON refuses outright (a bigint, a cycle, a `toJSON` that throws)
 * measures as null: it cannot cross the wire at any size.
 */
const byteLength = (value: unknown): number | null => {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    // The refusal is the answer; why JSON refused changes nothing the caller does with it.
    return null;
  }

  return json === undefined ? 0 : new TextEncoder().encode(json).length;
};

/** TrimmableCollection is one array-valued member of a record: its key, and the items under it. */
interface TrimmableCollection {
  items: readonly unknown[];
  key: string;
}

/**
 * longestCollection returns the array-valued member with the most elements, which is the
 * collection worth trimming: a DEM grid's `cells`, a profile's `samples`, a catalog's
 * `overlays`. Returns null when the record carries no array, in which case there is nothing
 * to trim semantically.
 */
const longestCollection = (data: object): TrimmableCollection | null => {
  let longest: TrimmableCollection | null = null;
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value) && value.length > (longest?.items.length ?? -1)) {
      longest = { items: value, key };
    }
  }

  return longest;
};

/**
 * largestFittingSlice binary-searches the longest prefix of items whose
 * serialized form still fits the budget. Returns 0 when not even the empty
 * rendering fits, which the caller reads as "this shape cannot be bounded" rather
 * than as a trim it may emit anyway.
 */
const largestFittingSlice = (
  items: readonly unknown[],
  budget: number,
  render: (count: number) => unknown,
): number => {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const size = byteLength(render(mid));
    if (size !== null && size <= budget) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return low;
};

/**
 * buildToolResultPayload assembles the result a client tool posts back, trimming
 * the structured payload to {@link MAX_TOOL_RESULT_DATA_BYTES} when it does not
 * fit.
 *
 * Trimming is semantic, never a byte cut: the longest collection inside the
 * payload is shortened and the envelope reports how many of how many elements
 * survived, so what the model receives is always valid JSON it can reason about.
 * A byte-truncated payload is broken JSON the model has to guess at, and a count
 * it cannot see is a sampling density it will silently misread.
 *
 * A payload nothing can be trimmed OFF (a single oversized blob, or a record
 * whose non-collection keys already spend the whole budget) is dropped rather
 * than mangled, leaving the summary and a `truncated` marker so the model knows
 * to re-read something narrower instead of trusting a fragment. Dropping is what
 * keeps the cap a bound: every branch that returns `data` returns one that fits.
 *
 * Data JSON refuses to serialize (a bigint, a cycle, a `toJSON` that throws) is dropped the
 * same way, with the same marker, and never thrown: what a tool returns reaches here
 * unvalidated, and a throw here would end the run's whole read over one tool's result. Data
 * JSON has no text for (a function, a symbol) is sent as absent, as `undefined` and `null`
 * are.
 *
 * `state` is what the call MOVED in the workspace, and it rides the envelope
 * beside the summary rather than inside `data` for the same reason the truncation
 * fields do: it must survive trimming, and it must read the same whether `data` is
 * an object, an array, or absent. It is passed in rather than derived here because
 * only the caller holds the before and after readings.
 */
export const buildToolResultPayload = (
  summary: string,
  data: unknown,
  state?: Record<string, unknown>,
): ToolResultPayload => {
  const base: ToolResultPayload = { summary, ...(state ? { state } : {}) };
  if (data === undefined || data === null) {
    return base;
  }

  const size = byteLength(data);
  if (size === null) {
    return { ...base, truncated: true };
  }

  if (size === 0) {
    return base;
  }

  if (size <= MAX_TOOL_RESULT_DATA_BYTES) {
    return { ...base, data };
  }

  if (Array.isArray(data)) {
    const items: readonly unknown[] = data;
    const returned = largestFittingSlice(items, MAX_TOOL_RESULT_DATA_BYTES, (count) =>
      items.slice(0, count),
    );

    return {
      ...base,
      data: items.slice(0, returned),
      returned,
      total: items.length,
      truncated: true,
    };
  }

  if (typeof data === "object") {
    const collection = longestCollection(data);
    if (collection !== null) {
      const { items, key } = collection;
      const returned = largestFittingSlice(items, MAX_TOOL_RESULT_DATA_BYTES, (count) => ({
        ...data,
        [key]: items.slice(0, count),
      }));

      // Nothing fits: the record's OTHER keys already spend the whole budget, so even
      // an emptied collection leaves the payload over the cap. Fall through to the
      // drop branch rather than emitting a record that keeps every oversized scalar
      // and reports `returned: 0`: the trimming would be a claim, not a bound.
      if (returned > 0) {
        return {
          ...base,
          data: { ...data, [key]: items.slice(0, returned) },
          returned,
          total: items.length,
          truncated: true,
          truncatedField: key,
        };
      }
    }
  }

  return { ...base, truncated: true };
};
