/**
 * What framing an event stream costs: the frame parser alone, and the reader over bytes.
 *
 * Two streams. A busy collaboration feed, many small records of the kind a stream carries most
 * (a cursor, a presence, a durable change), read whole and in the small pieces a network hands
 * over. And one megabyte-scale record arriving in those pieces, which is the case a parser that
 * examined what it already holds again on every push pays for quadratically: the cost of framing
 * it grows with the square of its length instead of with its length.
 *
 * Run it from `packages/client` with `npx vitest bench --run bench/sse.bench.ts`. It is opt-in
 * and runs in no gate: a timing is a property of the machine it ran on, so it informs a change
 * rather than failing one.
 */

import { test } from "vite-plus/test";

import { readEventStream } from "../src/events/rules/eventStream.js";
import { SseFrameParser } from "../src/events/rules/sse.js";

/** The records the busy feed holds. */
const RECORD_COUNT = 10_000;

/** The characters of the large record's one data line. */
const LARGE_RECORD_CHARS = 2_000_000;

/**
 * The size of each piece the pieces readings push, in characters or bytes: a small network read.
 */
const PIECE_SIZE = 1_024;

/**
 * recordText is one record of the busy feed: a numbered cursor move by one of a dozen members,
 * as a collaboration stream writes it.
 */
const recordText = (index: number): string =>
  `id: 1700000000000-${index}\nevent: cursor\ndata: {"position":{"lat":45.83,"lng":6.86},"user_id":"member-${index % 12}"}\n\n`;

/** piecesOf cuts `text` into consecutive pieces of `size` characters. */
const piecesOf = (text: string, size: number): string[] =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, index) =>
    text.slice(index * size, (index + 1) * size),
  );

/**
 * readsOf cuts `bytes` into consecutive reads of `size` bytes, a character's bytes split included.
 */
const readsOf = (bytes: Uint8Array, size: number): Uint8Array[] =>
  Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
    bytes.subarray(index * size, (index + 1) * size),
  );

/** bodyOf is a fresh body that hands over `reads` one by one, then closes. */
const bodyOf = (reads: readonly Uint8Array[]): ReadableStream<Uint8Array> => {
  let next = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const read = reads[next];
      next += 1;
      if (read === undefined) {
        controller.close();
      } else {
        controller.enqueue(read);
      }
    },
  });
};

const feed = Array.from({ length: RECORD_COUNT }, (_, index) => recordText(index)).join("");
const feedPieces = piecesOf(feed, PIECE_SIZE);
const feedReads = readsOf(new TextEncoder().encode(feed), PIECE_SIZE);

const largeRecord = `id: 1700000000000-0\nevent: segment.changed\ndata: ${"x".repeat(LARGE_RECORD_CHARS)}\n\n`;
const largePieces = piecesOf(largeRecord, PIECE_SIZE);

test(`a feed of ${RECORD_COUNT} small records`, async ({ bench }) => {
  await bench.compare(
    bench("SseFrameParser, pushed whole", () => {
      new SseFrameParser().push(feed);
    }),
    bench(`SseFrameParser, pushed in ${PIECE_SIZE}-character pieces`, () => {
      const parser = new SseFrameParser();
      for (const piece of feedPieces) {
        parser.push(piece);
      }
    }),
    bench(`readEventStream, read in ${PIECE_SIZE}-byte reads`, async () => {
      await readEventStream(bodyOf(feedReads), () => {});
    }),
  );
});

test(`one record of ${LARGE_RECORD_CHARS / 1_000_000} million characters`, async ({ bench }) => {
  await bench(`SseFrameParser, pushed in ${PIECE_SIZE}-character pieces`, () => {
    const parser = new SseFrameParser();
    for (const piece of largePieces) {
      parser.push(piece);
    }
  }).run();
});
