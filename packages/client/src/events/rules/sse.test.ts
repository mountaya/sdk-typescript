import { fc, test } from "@fast-check/vitest";
import { describe, expect } from "vitest";

import { MountayaConfigurationError } from "../../core/rules/errors.js";
import {
  MAX_SSE_BUFFER_CHARS,
  SseBufferOverflowError,
  type SseFrame,
  SseFrameParser,
} from "./sse.js";

/**
 * wireSafe strips the two characters that carry framing meaning on the wire: a
 * newline would open a new field line and a carriage return is consumed as part
 * of a CRLF line ending, so neither can survive a round trip inside a field
 * value. Generated field values are reduced through it so a property compares a
 * record against the frame it must decode to.
 */
const wireSafe = (value: string): string => value.replace(/[\r\n]/g, "");

/**
 * LINE_ENDINGS are the three ways the event-stream standard ends a line: CRLF, LF, and a lone
 * CR.
 */
const LINE_ENDINGS = ["\n", "\r\n", "\r"];

/**
 * SseRecord pairs one serialized SSE record with the single frame the parser
 * must decode it to, so a property can feed the text in any chunking and compare
 * the result against the expectation. `lineEnding` is the one its lines end with,
 * so a property can take the record's terminating empty line off whole.
 */
interface SseRecord {
  frame: SseFrame;
  lineEnding: string;
  text: string;
}

/**
 * sseRecord generates one well-formed SSE record: an id, an event name, one to
 * three data lines, and any of the three line endings.
 */
const sseRecord = fc
  .record({
    data: fc.array(fc.string().map(wireSafe), { maxLength: 3, minLength: 1 }),
    event: fc.string().map(wireSafe),
    id: fc.string().map(wireSafe),
    lineEnding: fc.constantFrom(...LINE_ENDINGS),
  })
  .map(
    ({ data, event, id, lineEnding }): SseRecord => ({
      frame: { data: data.join("\n"), event, id },
      lineEnding,
      text: `${[`id: ${id}`, `event: ${event}`, ...data.map((line) => `data: ${line}`)].join(
        lineEnding,
      )}${lineEnding}${lineEnding}`,
    }),
  );

/**
 * PositionRecord pairs one serialized record, which may name no id or carry no data, with what
 * the parser must make of it: the frame it dispatches, if any, and the id it names, if any.
 */
interface PositionRecord {
  frame: SseFrame | null;
  id: string | undefined;
  text: string;
}

/**
 * positionRecord generates one record that may name an id, may carry no data, or both: the shapes
 * a stream's position moves through. An id holds no U+0000, which the standard ignores, so the id
 * a record names is the id it was generated with.
 */
const positionRecord = fc
  .record({
    data: fc.array(fc.string().map(wireSafe), { maxLength: 2 }),
    id: fc.option(fc.string().map(wireSafe), { nil: undefined }),
    lineEnding: fc.constantFrom(...LINE_ENDINGS),
  })
  .map(({ data, id, lineEnding }): PositionRecord => {
    const lines = [
      ...(id === undefined ? [] : [`id: ${id}`]),
      ...data.map((line) => `data: ${line}`),
    ];

    return {
      frame: data.length === 0 ? null : { data: data.join("\n"), event: "", id: id ?? "" },
      id,
      // A record with no line at all is an empty line alone, which ends nothing and names nothing.
      text: `${lines.map((line) => `${line}${lineEnding}`).join("")}${lineEnding}`,
    };
  });

/**
 * chunkOffsets generates the raw split points a property cuts a record at. They
 * are folded into range at cut time, so the arbitrary stays independent of the
 * text it will be applied to.
 */
const chunkOffsets = fc.array(fc.nat({ max: 4096 }), { maxLength: 12 });

/**
 * splitAt cuts text at the given offsets (folded into range, deduplicated and
 * ordered), modelling a producer whose chunks land on arbitrary byte boundaries.
 * An offset list that folds to nothing yields the whole text as one chunk.
 */
const splitAt = (text: string, offsets: number[]): string[] => {
  const points = [...new Set(offsets.map((offset) => offset % (text.length + 1)))]
    .filter((point) => point > 0 && point < text.length)
    .sort((left, right) => left - right);

  const chunks: string[] = [];
  let start = 0;
  for (const point of points) {
    chunks.push(text.slice(start, point));
    start = point;
  }

  chunks.push(text.slice(start));

  return chunks;
};

/**
 * pushAll feeds every chunk through one parser and returns the frames it emitted,
 * flattened in emission order.
 */
const pushAll = (parser: SseFrameParser, chunks: string[]): SseFrame[] =>
  chunks.flatMap((chunk) => parser.push(chunk));

describe("the SSE frame parser", () => {
  test("frames a complete record into id, event, and data", () => {
    const parser = new SseFrameParser();

    const frames = parser.push('id: 1\nevent: greeting\ndata: {"text":"hi"}\n\n');

    expect(frames).toEqual([{ data: '{"text":"hi"}', event: "greeting", id: "1" }]);
  });

  test("buffers a record split across chunks until the terminator arrives", () => {
    const parser = new SseFrameParser();

    expect(parser.push("id: 1\nevent: gree")).toEqual([]);
    expect(parser.push("ting\ndata: {")).toEqual([]);

    const frames = parser.push('"text":"hi"}\n\n');
    expect(frames).toEqual([{ data: '{"text":"hi"}', event: "greeting", id: "1" }]);
  });

  test("joins multiple data lines in one record with newlines", () => {
    const parser = new SseFrameParser();

    const frames = parser.push("id: 2\nevent: notice\ndata: line one\ndata: line two\n\n");

    expect(frames[0]?.data).toBe("line one\nline two");
  });

  test("emits multiple records buffered in a single chunk", () => {
    const parser = new SseFrameParser();

    const frames = parser.push(
      'id: 1\nevent: greeting\ndata: {"text":"a"}\n\n' +
        'id: 2\nevent: greeting\ndata: {"text":"b"}\n\n',
    );

    expect(frames.map((frame) => frame.id)).toEqual(["1", "2"]);
  });

  test("drops a heartbeat comment without emitting a frame", () => {
    const parser = new SseFrameParser();

    const frames = parser.push(": heartbeat\n\nid: 3\nevent: farewell\ndata: {}\n\n");

    expect(frames).toEqual([{ data: "{}", event: "farewell", id: "3" }]);
  });

  test("drops a comment line sitting inside a record, keeping the record", () => {
    const parser = new SseFrameParser();

    // A producer may interleave a keep-alive comment with a record's own field
    // lines; it contributes no field and must not suppress the record.
    const frames = parser.push("id: 5\n: keep-alive\nevent: notice\ndata: {}\n\n");

    expect(frames).toEqual([{ data: "{}", event: "notice", id: "5" }]);
  });

  test("dispatches a record whose data is [DONE] as it dispatches any other", () => {
    const parser = new SseFrameParser();

    // The event-stream rules give no data a meaning of its own, and the API writes no such
    // record. A producer that does write one is heard by the caller, whose vocabulary it is.
    const frames = parser.push(
      "id: 9\nevent: farewell\ndata: [DONE]\n\nid: 10\nevent: notice\ndata: {}\n\n",
    );

    expect(frames).toEqual([
      { data: "[DONE]", event: "farewell", id: "9" },
      { data: "{}", event: "notice", id: "10" },
    ]);
  });

  test("frames records terminated with CRLF line endings", () => {
    const parser = new SseFrameParser();

    const frames = parser.push("id: 4\r\nevent: notice\r\ndata: {}\r\n\r\n");

    expect(frames).toEqual([{ data: "{}", event: "notice", id: "4" }]);
  });

  test("frames LF and CRLF records buffered together, in either order", () => {
    // Both terminators can appear in one buffer when a producer switches line
    // endings mid-stream; the earliest terminator wins each time, so the records
    // come back in wire order rather than grouped by line ending.
    const lfFirst = new SseFrameParser().push(
      "id: 1\nevent: notice\ndata: a\n\nid: 2\r\nevent: notice\r\ndata: b\r\n\r\n",
    );
    const crlfFirst = new SseFrameParser().push(
      "id: 3\r\nevent: notice\r\ndata: c\r\n\r\nid: 4\nevent: notice\ndata: d\n\n",
    );

    expect(lfFirst).toEqual([
      { data: "a", event: "notice", id: "1" },
      { data: "b", event: "notice", id: "2" },
    ]);
    expect(crlfFirst).toEqual([
      { data: "c", event: "notice", id: "3" },
      { data: "d", event: "notice", id: "4" },
    ]);
  });

  test("ignores a field the frame shape has no slot for, such as retry", () => {
    const parser = new SseFrameParser();

    // `retry:` is the reconnection-delay hint every SSE producer may send. This
    // reader owns its own backoff, so the field is read past rather than
    // mistaken for a payload line: the record still frames on its data.
    const frames = parser.push("id: 7\nevent: notice\nretry: 3000\ndata: {}\n\n");

    expect(frames).toEqual([{ data: "{}", event: "notice", id: "7" }]);
  });

  test("reads a field line with no colon as that field with an empty value", () => {
    const parser = new SseFrameParser();

    // The spec treats a bare field name as the field with an empty value, so a
    // lone `data` line yields a frame carrying empty data rather than no frame.
    const frames = parser.push("id: 8\nevent: notice\ndata\n\n");

    expect(frames).toEqual([{ data: "", event: "notice", id: "8" }]);
  });

  test("strips exactly one space after the colon, and none when there is none", () => {
    const parser = new SseFrameParser();

    // Only the first space is the spec's separator: a second one is payload.
    const frames = parser.push("id:1\nevent:notice\ndata:  padded\n\n");

    expect(frames).toEqual([{ data: " padded", event: "notice", id: "1" }]);
  });

  test("frames a record whose fields carry no value at all", () => {
    const parser = new SseFrameParser();

    const frames = parser.push("id:\nevent:\ndata:\n\n");

    expect(frames).toEqual([{ data: "", event: "", id: "" }]);
  });

  test("frames a record far larger than any single chunk, byte for byte", () => {
    // A megabyte-scale record arrives over hundreds of chunks; the parser holds
    // the whole partial record until its terminator and reassembles it exactly.
    const parser = new SseFrameParser();
    const payload = "x".repeat(1_000_000);
    const text = `id: big\nevent: notice\ndata: ${payload}\n\n`;

    const frames: SseFrame[] = [];
    for (let offset = 0; offset < text.length; offset += 997) {
      frames.push(...parser.push(text.slice(offset, offset + 997)));
    }

    expect(frames).toEqual([{ data: payload, event: "notice", id: "big" }]);
  });

  test.prop([sseRecord, chunkOffsets])(
    "yields exactly one frame for a record however its chunks are cut",
    ({ frame, text }, offsets) => {
      const parser = new SseFrameParser();

      expect(pushAll(parser, splitAt(text, offsets))).toEqual([frame]);
    },
  );

  test.prop([sseRecord, chunkOffsets])(
    "emits nothing until the empty line that ends the record lands, so no partial frame escapes",
    ({ lineEnding, text }, offsets) => {
      // Everything but the empty line's own line ending: a complete-looking record is still
      // incomplete, and the parser must hold it rather than guess.
      const parser = new SseFrameParser();
      const truncated = text.slice(0, -lineEnding.length);

      expect(pushAll(parser, splitAt(truncated, offsets))).toEqual([]);
    },
  );

  test.prop([fc.array(sseRecord, { maxLength: 5, minLength: 1 }), chunkOffsets])(
    "yields a run of records in wire order however the run is cut",
    (records, offsets) => {
      const parser = new SseFrameParser();
      const text = records.map((record) => record.text).join("");

      expect(pushAll(parser, splitAt(text, offsets))).toEqual(
        records.map((record) => record.frame),
      );
    },
  );

  test.prop([sseRecord, chunkOffsets])(
    "leaves a parser that has emitted a record ready for the next one",
    ({ text }, offsets) => {
      // One parser instance backs a whole connection, so the state a record
      // leaves behind must not colour the record that follows it.
      const parser = new SseFrameParser();
      pushAll(parser, splitAt(text, offsets));

      expect(parser.push("id: after\nevent: notice\ndata: {}\n\n")).toEqual([
        { data: "{}", event: "notice", id: "after" },
      ]);
    },
  );
});

describe("the SSE frame parser's line endings and byte-order mark", () => {
  test("delivers a record ended by an LF then a CRLF alone, and at once", () => {
    const parser = new SseFrameParser();

    // `\n\r\n` is a line end followed by an empty line, so the record is complete the moment it
    // arrives. A reader that waits for `\n\n` holds it and merges it into the next record.
    expect(parser.push("data: a\n\r\n")).toEqual([{ data: "a", event: "", id: "" }]);
    expect(parser.push("data: b\n\n")).toEqual([{ data: "b", event: "", id: "" }]);
  });

  test("ends a line at a lone CR", () => {
    const parser = new SseFrameParser();

    expect(parser.push("id: 1\revent: notice\rdata: a\rdata: b\r\r")).toEqual([
      { data: "a\nb", event: "notice", id: "1" },
    ]);
  });

  test("delivers a record whose empty line is a CR at the end of a push, at once", () => {
    // The CR ends its line whether or not an LF follows it, so the record is not held until the
    // producer writes again, which on a quiet stream can be a heartbeat away.
    expect(new SseFrameParser().push("data: a\r\r")).toEqual([{ data: "a", event: "", id: "" }]);
  });

  test("reads an LF that opens a push as the end of the CRLF the last push ended in", () => {
    const parser = new SseFrameParser();

    // Read as a line end of its own, the LF would be an empty line and dispatch the record
    // before its second data line.
    expect(parser.push("data: a\r")).toEqual([]);
    expect(parser.push("\n")).toEqual([]);
    expect(parser.push("data: b\r")).toEqual([]);
    expect(parser.push("\r")).toEqual([{ data: "a\nb", event: "", id: "" }]);
  });

  test("keeps a CR's pairing across a push that carries nothing", () => {
    const parser = new SseFrameParser();

    expect(parser.push("data: a\r")).toEqual([]);
    expect(parser.push("")).toEqual([]);
    expect(parser.push("\n\n")).toEqual([{ data: "a", event: "", id: "" }]);
  });

  test("drops one byte-order mark at the start of the stream", () => {
    expect(new SseFrameParser().push("\uFEFFdata: a\n\n")).toEqual([
      { data: "a", event: "", id: "" },
    ]);
  });

  test("drops the mark from the first push that carries a character", () => {
    const parser = new SseFrameParser();

    expect(parser.push("")).toEqual([]);
    expect(parser.push("\uFEFFdata: a\n\n")).toEqual([{ data: "a", event: "", id: "" }]);
  });

  test("drops a byte-order mark once, and only before the first character", () => {
    // A second mark, or one after the stream began, is text: the line it opens names a field
    // this reader has no slot for, so the record carries no data.
    expect(new SseFrameParser().push("\uFEFF\uFEFFdata: a\n\n")).toEqual([]);

    const parser = new SseFrameParser();
    expect(parser.push("data: a\n\n")).toHaveLength(1);
    expect(parser.push("\uFEFFdata: b\n\n")).toEqual([]);
  });
});

describe("the SSE frame parser's last event ID", () => {
  test("is undefined until a record names one", () => {
    const parser = new SseFrameParser();

    expect(parser.lastEventId).toBeUndefined();
    parser.push("data: a\n\n");
    expect(parser.lastEventId).toBeUndefined();
  });

  test("tells an empty id that opens the stream apart from a stream that names none", () => {
    // A caller resuming from a position an earlier connection named keeps it through a stream
    // that names none, and drops it at a stream that clears it, so the two must read differently.
    const cleared = new SseFrameParser();
    cleared.push("id:\ndata: a\n\n");

    const unnamed = new SseFrameParser();
    unnamed.push("data: a\n\n");

    expect(cleared.lastEventId).toBe("");
    expect(unnamed.lastEventId).toBeUndefined();
  });

  test("moves on a record that names an id and carries no data, which dispatches no frame", () => {
    const parser = new SseFrameParser();

    expect(parser.push("id: 2-0\n\n")).toEqual([]);
    expect(parser.lastEventId).toBe("2-0");
  });

  test("moves when its record ends, not when the id line arrives", () => {
    // A record cut off before its empty line is discarded, so a reconnect must not resume past
    // it: the position it names counts only once the record is whole.
    const parser = new SseFrameParser();

    parser.push("id: 3\ndata: a\n");
    expect(parser.lastEventId).toBeUndefined();

    parser.push("\n");
    expect(parser.lastEventId).toBe("3");
  });

  test("carries over a record that names none, whose frame keeps an empty id", () => {
    const parser = new SseFrameParser();
    parser.push("id: 1\ndata: a\n\n");

    expect(parser.push("data: b\n\n")).toEqual([{ data: "b", event: "", id: "" }]);
    expect(parser.lastEventId).toBe("1");
  });

  test("takes the last id a record names", () => {
    const parser = new SseFrameParser();

    expect(parser.push("id: 1\nid: 2\ndata: a\n\n")).toEqual([{ data: "a", event: "", id: "2" }]);
    expect(parser.lastEventId).toBe("2");
  });

  test("is cleared by an empty id", () => {
    const parser = new SseFrameParser();
    parser.push("id: 1\n\n");

    parser.push("id:\n\n");

    expect(parser.lastEventId).toBe("");
  });

  test("ignores an id that holds U+0000, as the standard says", () => {
    const parser = new SseFrameParser();
    parser.push("id: 1\n\n");

    expect(parser.push("id: 2\u00003\ndata: a\n\n")).toEqual([{ data: "a", event: "", id: "" }]);
    expect(parser.lastEventId).toBe("1");
  });

  test.prop([fc.array(positionRecord, { maxLength: 6 }), chunkOffsets])(
    "is the last id a whole record named, and every record with data is one frame, however the run is cut",
    (records, offsets) => {
      const parser = new SseFrameParser();
      const text = records.map((record) => record.text).join("");

      expect(pushAll(parser, splitAt(text, offsets))).toEqual(
        records.flatMap((record) => (record.frame === null ? [] : [record.frame])),
      );
      expect(parser.lastEventId).toBe(records.findLast((record) => record.id !== undefined)?.id);
    },
  );
});

/**
 * FIELD_PREFIX is the field line an unterminated record is built from, so a test
 * can derive the payload it expects back from the text it fed in.
 */
const FIELD_PREFIX = "data: ";

/**
 * SMALL_CAP is the cap the bound's own tests run against. Sizing the parser down
 * rather than sizing the input up is what keeps them cheap: overflowing the default
 * takes megabytes of text, and only the one test pinning that default pays for it.
 */
const SMALL_CAP = 64;

/**
 * unterminatedRecord builds exactly `length` characters of a record whose
 * terminator has not arrived: a `data:` field line padded out to that size.
 * Sizing the text, not the payload, is what lets a test sit exactly on the cap.
 */
const unterminatedRecord = (length: number): string => FIELD_PREFIX.padEnd(length, "x");

/**
 * overflowFrom pushes a chunk expected to pass the parser's cap and returns the
 * overflow error it threw, so a test can assert on the error's own fields rather
 * than only on the fact of a throw. Any other throw propagates, and a push that
 * returns instead of throwing fails the test loudly.
 */
const overflowFrom = (parser: SseFrameParser, chunk: string): SseBufferOverflowError => {
  try {
    parser.push(chunk);
  } catch (error) {
    if (error instanceof SseBufferOverflowError) {
      return error;
    }

    throw error;
  }

  throw new Error("expected the push to pass the parser's buffer cap");
};

describe("the SSE frame parser's cap on unterminated text", () => {
  test.each<[string, unknown]>([
    ["NaN, which no length exceeds", Number.NaN],
    ["Infinity, which no length exceeds", Number.POSITIVE_INFINITY],
    ["a negative number, which every push exceeds", -1],
    ["zero, which the first character exceeds", 0],
    ["a fraction", 1.5],
    ["a string", "64"],
    ["null", null],
  ])("refuses a cap of %s where the parser is built, naming the option", (_what, cap) => {
    // Typed as a number, and still whatever a caller outside the compiler passed.
    const build = () => new SseFrameParser(cap as number);

    expect(build).toThrow(MountayaConfigurationError);
    expect(build).toThrow(
      /^maxBufferChars is .+; pass a whole number of characters of 1 or more, or leave it out for the default of 8388608\.$/,
    );
  });

  test.each([1, SMALL_CAP, MAX_SSE_BUFFER_CHARS, Number.MAX_SAFE_INTEGER])(
    "takes a cap of %i",
    (cap) => {
      expect(() => new SseFrameParser(cap)).not.toThrow();
    },
  );

  test("reads a cap written as undefined as the default", () => {
    const parser = new SseFrameParser(undefined);

    expect(overflowFrom(parser, "x".repeat(MAX_SSE_BUFFER_CHARS + 1)).limit).toBe(
      MAX_SSE_BUFFER_CHARS,
    );
  });

  test("holds an unterminated record that reaches the cap and frames it on the terminator", () => {
    const parser = new SseFrameParser(SMALL_CAP);
    const text = unterminatedRecord(SMALL_CAP);

    // The cap is the largest record the parser carries, not the first size it
    // refuses, so a record sitting exactly on it still frames.
    expect(parser.push(text)).toEqual([]);
    expect(parser.push("\n\n")).toEqual([
      { data: text.slice(FIELD_PREFIX.length), event: "", id: "" },
    ]);
  });

  test("throws an overflow error naming the cap once unterminated text passes it", () => {
    const parser = new SseFrameParser(SMALL_CAP);

    const error = overflowFrom(parser, unterminatedRecord(SMALL_CAP + 1));

    expect(error.limit).toBe(SMALL_CAP);
    expect(error.message).toContain(String(SMALL_CAP));
  });

  test("holds an unterminated record across chunks until their total passes the cap", () => {
    // The bound is on what one connection accumulates, not on any single chunk: a
    // producer cannot slip past it by sending the same record in smaller pieces.
    const parser = new SseFrameParser(SMALL_CAP);
    const chunk = unterminatedRecord(SMALL_CAP);

    expect(parser.push(chunk)).toEqual([]);

    expect(overflowFrom(parser, chunk).limit).toBe(SMALL_CAP);
  });

  test("counts only the unterminated remainder, not the records a chunk completed", () => {
    // A chunk carrying many complete records is legitimate however large (it is
    // already in memory and it leaves nothing behind), so the bound applies to what
    // is still buffered once the chunk has been drained.
    const parser = new SseFrameParser(SMALL_CAP);
    const record = "id: 1\nevent: notice\ndata: {}\n\n";

    const frames = parser.push(record.repeat(4));

    expect(record.length * 4).toBeGreaterThan(SMALL_CAP);
    expect(frames.map((frame) => frame.data)).toEqual(["{}", "{}", "{}", "{}"]);
  });

  test("refuses every later push rather than resynchronizing mid-record", () => {
    // The parser is definitively failed rather than resynchronized: it dropped the
    // start of the record still arriving, so framing what follows would emit the
    // tail of a refused record as a record of its own.
    const parser = new SseFrameParser(SMALL_CAP);
    overflowFrom(parser, unterminatedRecord(SMALL_CAP + 1));

    const error = overflowFrom(parser, "id: 1\nevent: notice\ndata: {}\n\n");

    expect(error.limit).toBe(SMALL_CAP);
  });

  test("applies MAX_SSE_BUFFER_CHARS to a parser constructed with no cap", () => {
    const parser = new SseFrameParser();

    const error = overflowFrom(parser, "x".repeat(MAX_SSE_BUFFER_CHARS + 1));

    expect(error.limit).toBe(MAX_SSE_BUFFER_CHARS);
  });

  test("keeps the default cap several times clear of a megabyte-scale record", () => {
    // The bound exists to stop a producer that never terminates a frame, not to
    // reject a large one. Pinning the headroom keeps a later tightening from
    // quietly landing on the payloads that legitimately ride this parser.
    expect(MAX_SSE_BUFFER_CHARS).toBeGreaterThanOrEqual(4 * 1_000_000);
  });
});
