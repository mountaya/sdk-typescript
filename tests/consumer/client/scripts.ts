/**
 * The bodies the scripted origin answers with, written once.
 *
 * They are here rather than inline in each suite for the reason the repository gives about
 * hand-kept lists generally: the platform's success envelope and its error envelope are shapes
 * the client reads and no suite defines, so a copy per test is a copy that can drift from the
 * transport's reader one test at a time. A suite asserting against a body it typed out itself
 * proves the client agrees with that test.
 *
 * Every builder returns a {@link ScriptedResponse}, so what a suite writes is the sequence
 * (`[rateLimited(1), ok(...)]`) and never the plumbing under it.
 */

import type { ScriptedResponse } from "./server.js";

/** The JSON media type, spelled once for every builder that sends it. */
const jsonType = { "Content-Type": "application/json" } as const;

/**
 * ok wraps a payload in the success envelope the Map Studio API actually sends.
 *
 * The envelope is not decoration: every generated REST signature resolves to `{ data }`
 * rather than to the bare resource, so a fixture that skipped it would be a fixture the
 * generated types reject.
 */
export const ok = (data: unknown): ScriptedResponse => ({
  headers: jsonType,
  status: 200,
  text: JSON.stringify({ data }),
});

/** An error entry as the platform's envelope carries one. */
export interface ScriptedErrorEntry {
  readonly code?: string;
  readonly message: string;
  readonly path?: ReadonlyArray<string | number>;
}

/**
 * failure builds a non-2xx carrying the platform error envelope.
 *
 * The entries ride under `extensions.code` rather than at the top level, which is the one
 * detail worth writing once: the 402 split reads the code off each ENTRY, so an envelope that
 * put it anywhere else would exercise the fallback class on every test that used it and look
 * like the ladder working.
 */
export const failure = (
  status: number,
  entries: readonly ScriptedErrorEntry[],
  headers: Readonly<Record<string, string>> = {},
): ScriptedResponse => ({
  headers: { ...jsonType, ...headers },
  status,
  text: JSON.stringify({
    errors: entries.map((entry) => ({
      extensions: entry.code === undefined ? undefined : { code: entry.code },
      message: entry.message,
      path: entry.path,
    })),
  }),
});

/** rateLimited is a 429 that names when the window resets, in seconds. */
export const rateLimited = (retryAfterSeconds?: number): ScriptedResponse =>
  failure(
    429,
    [{ code: "TOO_MANY_REQUESTS", message: "quota exhausted" }],
    retryAfterSeconds === undefined ? {} : { "Retry-After": String(retryAfterSeconds) },
  );

/** unavailable is a bodiless 503, which is what a proxy in front of the platform sends. */
export const unavailable = (): ScriptedResponse => ({ status: 503, text: "" });

/** One frame of a `text/event-stream`, before it is serialized. */
interface ScriptedFrame {
  readonly data: string;
  readonly event?: string;
  readonly id?: string;
}

/** frameText serializes one frame, terminator included. */
export const frameText = (frame: ScriptedFrame): string =>
  [
    frame.id === undefined ? "" : `id: ${frame.id}\n`,
    frame.event === undefined ? "" : `event: ${frame.event}\n`,
    `data: ${frame.data}\n\n`,
  ].join("");

/**
 * eventStream answers `text/event-stream`, writing each piece as its own network write.
 *
 * The pieces are handed in verbatim rather than built from frames, because splitting a frame
 * across two writes is the case worth scripting: a reader that framed on chunk boundaries
 * passes every test built from whole frames and drops half of a real stream.
 */
export const eventStream = (pieces: readonly string[]): ScriptedResponse => ({
  chunks: pieces,
  headers: { "Cache-Control": "no-cache", "Content-Type": "text/event-stream" },
  status: 200,
});
