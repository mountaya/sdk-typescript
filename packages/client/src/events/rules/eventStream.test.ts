import { fc, test } from "@fast-check/vitest";
import { describe, expect, vi } from "vite-plus/test";

import { readEventStream } from "./eventStream.js";
import { MAX_SSE_BUFFER_CHARS, SseBufferOverflowError, type SseFrame } from "./sse.js";

/**
 * bytesOf builds a `text/event-stream` ReadableStream that enqueues each argument as its own
 * read, byte for byte, and then closes: a producer whose reads land wherever the network puts
 * them, inside a character included.
 */
const bytesOf = (
  ...reads: ReadonlyArray<Uint8Array | readonly number[]>
): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const read of reads) {
        controller.enqueue(Uint8Array.from(read));
      }

      controller.close();
    },
  });

/**
 * bodyOf builds a `text/event-stream` ReadableStream that enqueues each argument
 * as its own UTF-8 chunk and then closes, standing in for a producer's body.
 * Passing several chunks models a network splitting one stream across reads.
 */
const bodyOf = (...chunks: string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();

  return bytesOf(...chunks.map((chunk) => encoder.encode(chunk)));
};

/**
 * readPositions reads a body to its end and returns what it reported, in the order it reported
 * it: each frame's data, and each position handed to `onLastEventId`.
 */
const readPositions = async (
  body: ReadableStream<Uint8Array>,
  onFrame: (frame: SseFrame) => boolean | undefined = () => undefined,
): Promise<string[]> => {
  const reported: string[] = [];

  await readEventStream(
    body,
    (frame) => {
      reported.push(`frame ${frame.data}`);

      return onFrame(frame);
    },
    (lastEventId) => {
      reported.push(`position ${lastEventId}`);
    },
  );

  return reported;
};

/**
 * CARRIED_POSITION is a position an earlier connection named, where a resumed read's cursor
 * starts.
 */
const CARRIED_POSITION = "1700000000000-0";

/** wireSafe strips what a field value cannot carry: the CR and the LF that end a line. */
const wireSafe = (value: string): string => value.replace(/[\r\n]/g, "");

/**
 * streamRecord generates one record over the whole of Unicode, astral characters included, with
 * any of the three line endings: the text a producer writes, the frame it must arrive as, and the
 * id it names, if any. An id holds no U+0000, which the standard ignores.
 */
const streamRecord = fc
  .record({
    data: fc.array(fc.string({ unit: "binary" }).map(wireSafe), { maxLength: 2, minLength: 1 }),
    id: fc.option(
      fc.string({ unit: "binary" }).map((value) => wireSafe(value).replaceAll("\u0000", "")),
      { nil: undefined },
    ),
    lineEnding: fc.constantFrom("\n", "\r\n", "\r"),
  })
  .map(({ data, id, lineEnding }) => ({
    frame: { data: data.join("\n"), event: "", id: id ?? "" },
    id,
    text: `${[...(id === undefined ? [] : [`id: ${id}`]), ...data.map((line) => `data: ${line}`)]
      .map((line) => `${line}${lineEnding}`)
      .join("")}${lineEnding}`,
  }));

/**
 * splitBytes cuts bytes at the given offsets (folded into range, deduplicated and ordered), so a
 * cut can land inside a multi-byte character as readily as between two.
 */
const splitBytes = (bytes: Uint8Array, offsets: readonly number[]): Uint8Array[] => {
  const points = [...new Set(offsets.map((offset) => offset % (bytes.length + 1)))]
    .filter((point) => point > 0 && point < bytes.length)
    .sort((left, right) => left - right);

  return [0, ...points].map((start, index) => bytes.slice(start, points[index] ?? bytes.length));
};

/**
 * instrument wraps a stream's reader so releaseLock is counted, letting a test
 * assert the read always releases its lock however it finishes.
 */
const instrument = (
  stream: ReadableStream<Uint8Array>,
): { body: ReadableStream<Uint8Array>; releaseCount: () => number } => {
  const reader = stream.getReader();
  let releaseCount = 0;
  const releaseLock = reader.releaseLock.bind(reader);
  reader.releaseLock = () => {
    releaseCount += 1;
    releaseLock();
  };

  return {
    body: { getReader: () => reader } as unknown as ReadableStream<Uint8Array>,
    releaseCount: () => releaseCount,
  };
};

describe("reading an event stream", () => {
  test("surfaces each frame off the body and reports ended when it closes", async () => {
    const frames: SseFrame[] = [];

    const outcome = await readEventStream(
      bodyOf(
        'id: 1\nevent: greeting\ndata: {"text":"a"}\n\n',
        "id: 2\nevent: notice\ndata: {}\n\n",
      ),
      (frame) => {
        frames.push(frame);
      },
    );

    expect(frames).toEqual([
      { data: '{"text":"a"}', event: "greeting", id: "1" },
      { data: "{}", event: "notice", id: "2" },
    ]);
    expect(outcome).toBe("ended");
  });

  test("reassembles a frame split across chunks", async () => {
    const frames: SseFrame[] = [];

    await readEventStream(bodyOf("id: 1\nevent: gree", "ting\ndata: {}\n\n"), (frame) => {
      frames.push(frame);
    });

    expect(frames).toEqual([{ data: "{}", event: "greeting", id: "1" }]);
  });

  test("hands on a record whose data is [DONE] and reads on to the body's end", async () => {
    // No data ends a read on its own: a handler returning true does, and the body closing does.
    // The record's id reaches the caller on its frame, so it is not reported a second time.
    const reported = await readPositions(
      bodyOf("id: 1\ndata: a\n\n", "id: 2\ndata: [DONE]\n\n", "id: 3\ndata: b\n\n"),
    );

    expect(reported).toEqual(["frame a", "frame [DONE]", "frame b"]);
  });

  test("stops early and reads no further once a handler asks to stop", async () => {
    const seen: string[] = [];

    const outcome = await readEventStream(
      bodyOf(
        "id: 1\nevent: progress\ndata: {}\n\n" +
          "id: 2\nevent: final\ndata: {}\n\n" +
          "id: 3\nevent: progress\ndata: {}\n\n",
      ),
      (frame) => {
        seen.push(frame.event);

        return frame.event === "final";
      },
    );

    // The frame after `final` sits in the same chunk yet is never delivered: the
    // read returns the moment a handler asks to stop.
    expect(seen).toEqual(["progress", "final"]);
    expect(outcome).toBe("stopped");
  });

  test("awaits each frame handler before pulling the next chunk", async () => {
    let releaseFirst!: () => void;
    const firstHandled = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const seen: string[] = [];

    const read = readEventStream(
      bodyOf("id: 1\nevent: first\ndata: {}\n\n", "id: 2\nevent: second\ndata: {}\n\n"),
      async (frame) => {
        seen.push(frame.event);
        if (frame.event === "first") {
          await firstHandled;
        }
      },
    );

    // The read is parked on the first handler's promise, so the second frame has
    // not been pulled yet.
    await vi.waitFor(() => expect(seen).toContain("first"));
    expect(seen).toEqual(["first"]);

    releaseFirst();
    await read;

    expect(seen).toEqual(["first", "second"]);
  });

  test("releases the reader lock when the body ends", async () => {
    const { body, releaseCount } = instrument(bodyOf("id: 1\nevent: notice\ndata: {}\n\n"));

    await readEventStream(body, () => {});

    expect(releaseCount()).toBe(1);
  });

  test("releases the reader lock when a handler stops the read early", async () => {
    const { body, releaseCount } = instrument(bodyOf("id: 1\nevent: final\ndata: {}\n\n"));

    const outcome = await readEventStream(body, () => true);

    expect(outcome).toBe("stopped");
    expect(releaseCount()).toBe(1);
  });

  test("faults, rather than reporting an outcome, when a producer never terminates a frame", async () => {
    // A body that streams past the frame parser's cap with no blank line is a
    // producer that will never let the read finish. The read surfaces it as a
    // throw the caller closes the stream on, neither `ended` nor `stopped`, both
    // of which a caller reconnects from as if the stream were healthy.
    const { body, releaseCount } = instrument(bodyOf("x".repeat(MAX_SSE_BUFFER_CHARS + 1)));
    const frames: SseFrame[] = [];

    await expect(
      readEventStream(body, (frame) => {
        frames.push(frame);
      }),
    ).rejects.toThrow(SseBufferOverflowError);

    // The lock is released on the fault path like any other, so the abandoned body
    // is collectable rather than pinned by a parked read.
    expect(frames).toEqual([]);
    expect(releaseCount()).toBe(1);
  });

  test("delivers a character whose bytes two reads split, whole", async () => {
    // `data: é\n\n`, cut between the two bytes of the é.
    const frames: SseFrame[] = [];

    await readEventStream(bytesOf([100, 97, 116, 97, 58, 32, 195], [169, 10, 10]), (frame) => {
      frames.push(frame);
    });

    expect(frames).toEqual([{ data: "é", event: "", id: "" }]);
  });

  test("drops the byte-order mark that opens a body, when two reads split it", async () => {
    const frames: SseFrame[] = [];

    await readEventStream(
      bytesOf([0xef, 0xbb], [0xbf, ...new TextEncoder().encode("data: a\n\n")]),
      (frame) => {
        frames.push(frame);
      },
    );

    expect(frames).toEqual([{ data: "a", event: "", id: "" }]);
  });

  test("drops one byte-order mark and reads a second as text", async () => {
    // The standard drops one mark. A second is the start of the first line, which then names a
    // field this reader has no slot for.
    const frames: SseFrame[] = [];

    await readEventStream(
      bytesOf([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, ...new TextEncoder().encode("data: a\n\n")]),
      (frame) => {
        frames.push(frame);
      },
    );

    expect(frames).toEqual([]);
  });

  test("discards a record the body closes before it ends", async () => {
    const frames: SseFrame[] = [];

    const outcome = await readEventStream(bodyOf("data: a\n\ndata: b"), (frame) => {
      frames.push(frame);
    });

    expect(frames).toEqual([{ data: "a", event: "", id: "" }]);
    expect(outcome).toBe("ended");
  });
});

describe("the position an event stream names", () => {
  test("hands the position of a record naming an id and no data to onLastEventId", async () => {
    // Such a record dispatches no frame, so without the callback no caller can see it, and a
    // reconnect resumes from the position before it.
    expect(await readPositions(bodyOf("id: 7\n\n"))).toEqual(["position 7"]);
  });

  test("reports no position a frame it handed over already carries", async () => {
    expect(await readPositions(bodyOf("id: 1\ndata: a\n\nid: 2\ndata: b\n\n"))).toEqual([
      "frame a",
      "frame b",
    ]);
  });

  test("reports a position once the frames of the same read are handled", async () => {
    expect(await readPositions(bodyOf("data: a\n\nid: 2\n\n"))).toEqual(["frame a", "position 2"]);
  });

  test("reports the position each read moves it to", async () => {
    expect(await readPositions(bodyOf("id: 1\n\n", "data: a\n\n", "id: 2\n\n"))).toEqual([
      "position 1",
      "frame a",
      "position 2",
    ]);
  });

  test("reports a position the stream clears with an empty id", async () => {
    // The frame cannot say so: its own id is empty whether the record named an empty id or none.
    expect(await readPositions(bodyOf("id: 1\ndata: a\n\nid:\ndata: b\n\n"))).toEqual([
      "frame a",
      "frame b",
      "position ",
    ]);
  });

  test("reports an empty id that opens the stream, and nothing for a stream that names no id", async () => {
    // A caller carries its cursor over from the connection before, so a stream that names no id
    // leaves it where it was, and one that opens by clearing it must say so: otherwise the next
    // reopen asks to resume from the position the stream dropped.
    expect(await readPositions(bodyOf("id:\ndata: a\n\n"))).toEqual(["frame a", "position "]);
    expect(await readPositions(bodyOf("id:\n\n"))).toEqual(["position "]);
    expect(await readPositions(bodyOf("data: a\n\n"))).toEqual(["frame a"]);
  });

  test("never reports a position past a frame the handler has not seen", async () => {
    // A frame the read never delivered is one a resume must replay, so the position stays where
    // the delivered frames left it, whether the handler stopped the read or failed.
    const text = "id: 1\ndata: a\n\nid: 2\n\nid: 3\ndata: b\n\n";

    expect(await readPositions(bodyOf(text), () => true)).toEqual(["frame a"]);

    const reported: string[] = [];
    await expect(
      readEventStream(
        bodyOf(text),
        () => {
          throw new Error("the handler failed");
        },
        (lastEventId) => {
          reported.push(lastEventId);
        },
      ),
    ).rejects.toThrow("the handler failed");
    expect(reported).toEqual([]);
  });

  test.prop([
    fc.array(streamRecord, { maxLength: 4, minLength: 1 }),
    fc.array(fc.nat(), { maxLength: 16 }),
  ])(
    "delivers every frame whole, and ends a cursor kept from frame ids and reported positions on the last id named, however the bytes are cut",
    async (records, offsets) => {
      const frames: SseFrame[] = [];
      // The cursor starts on a position the connection before named, as a resumed read's does.
      let cursor = CARRIED_POSITION;
      const bytes = new TextEncoder().encode(records.map((record) => record.text).join(""));

      await readEventStream(
        bytesOf(...splitBytes(bytes, offsets)),
        (frame) => {
          frames.push(frame);
          if (frame.id !== "") {
            cursor = frame.id;
          }
        },
        (lastEventId) => {
          cursor = lastEventId;
        },
      );

      expect(frames).toEqual(records.map((record) => record.frame));
      expect(cursor).toBe(
        records.findLast((record) => record.id !== undefined)?.id ?? CARRIED_POSITION,
      );
    },
  );
});
