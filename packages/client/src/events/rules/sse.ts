import { MountayaError, refuseOption } from "../../core/rules/errors.js";

/**
 * SseFrame is one Server-Sent Events record that carried data: its `id`, its `event` name, and
 * the raw `data` text, still a string the caller parses and validates.
 *
 * `id` is the record's own `id:` field, and the empty string where the record named none. It is
 * the record's, not the stream's: the position a reconnect resumes from carries over from record
 * to record, and {@link SseFrameParser.lastEventId} holds it. A record that carries no `data:` (a
 * heartbeat comment, an `id:` alone) dispatches no frame.
 */
export interface SseFrame {
  /** The record's `data:` lines, joined with newlines, unparsed. */
  data: string;
  /** The record's last `event:` name, or the empty string where it names none. */
  event: string;
  /** The record's own `id:`, or the empty string where it names none. */
  id: string;
}

/**
 * BYTE_ORDER_MARK is U+FEFF, which the event-stream standard drops once, at the start of a stream.
 */
const BYTE_ORDER_MARK = "\uFEFF";

/**
 * MAX_SSE_BUFFER_CHARS caps the text of one record a parser has not seen the end of: every
 * character read since the record began, its line endings and comment lines included. A record
 * ends only at an empty line, so a producer (or a proxy, or a hostile endpoint) that opens a
 * `text/event-stream` and never sends one would grow the parser for as long as the connection
 * lives. The bound turns that resource exhaustion into a fault the caller can act on.
 *
 * 8 MiB is measured against the largest legitimate record rather than the typical one: a
 * collaboration frame is kilobytes (a presence or lock roster, one durable change), so even a
 * megabyte-scale record keeps eightfold headroom while a runaway producer is stopped long before
 * it threatens the tab. The unit is UTF-16 code units, a JavaScript string's own `length`, so a
 * record at the cap costs at most twice this many bytes of heap.
 */
export const MAX_SSE_BUFFER_CHARS = 8 * 1024 * 1024;

/**
 * SseBufferOverflowError is thrown by a parser whose unterminated record has passed its cap. It
 * carries the `limit` it enforced, so a consumer can tell a broken producer apart from a network
 * fault when it classifies the failure. It is a fault, not an outcome: the read it surfaces
 * through is torn down rather than reported as a stream that stopped or ended.
 *
 * A parser knows no operation, so what it throws names none. `openSseStream` hands the overflow
 * on as an error of this class that names the stream's operation, keeps the `limit`, and carries
 * the parser's own error as its `cause`.
 *
 * It extends {@link MountayaError}, so the one catch clause this package documents for telling a
 * platform failure from a bug in the calling program, `if (error instanceof MountayaError)`,
 * covers it. A stream torn down by a malformed producer is a platform failure, and an error outside
 * the family would read as the application's own crash.
 */
export class SseBufferOverflowError extends MountayaError {
  // The family's spelling, and not `this.name = …` in the constructor: every class here
  // declares its name as a string LITERAL on the class, because an identifier is what a
  // consumer's minifier renames and data is what survives it. `errors.test.ts` derives that
  // rule from the barrel, and this class is on it.
  override readonly name = "SseBufferOverflowError";

  /** The cap the parser enforced, in UTF-16 code units. */
  readonly limit: number;

  /**
   * Builds the error a parser throws once its unterminated record passes the cap.
   *
   * @param limit - the cap the parser enforced, in UTF-16 code units.
   * @param operationId - the operation whose stream overflowed, where the thrower knows it: the
   *   message then opens with it and ends with what a reopen would meet.
   * @param options - the standard error options, for the `cause` an opener hands on.
   */
  constructor(limit: number, operationId?: string, options?: ErrorOptions) {
    const overflow = `sse frame parser: unterminated frame exceeded ${limit} characters`;

    super(
      operationId === undefined
        ? overflow
        : `${operationId}: ${overflow}. The producer never ended the record, and a reopen meets it again.`,
      options,
    );
    this.limit = limit;
  }
}

/**
 * SseFrameParser frames the text of a `text/event-stream` body into records, by the HTML
 * standard's event-stream rules:
 *
 * - A line ends at CRLF, LF or a lone CR. A CR ends its line at once, and an LF that follows it,
 *   in the same push or at the start of the next, completes that CRLF rather than ending a
 *   second, empty line.
 * - A record ends at an empty line. Its `data:` lines join with newlines, its last `event:` names
 *   it, and a comment line (a leading `:`, such as a heartbeat) or a field the frame has no slot
 *   for (`retry:`) is read past.
 * - One byte-order mark at the start of the stream is dropped.
 * - A record that carries no `data:` dispatches no frame. Its `id:` still moves
 *   {@link SseFrameParser.lastEventId}, so a record naming a position and nothing else moves the
 *   position a reconnect resumes from.
 * - Every record that carries data dispatches a frame, whatever the data says. No data is an end
 *   marker to the parser: what ends a stream is the caller's vocabulary to name.
 *
 * A push may end anywhere, inside a line or inside a record, so the parser holds what is
 * unterminated for the next push. It searches a character for a line ending in the push that
 * delivers it and never again, so framing a long record costs its length however many pushes it
 * arrives in. A character split between two reads of the body arrives whole only if the bytes
 * are decoded across reads, which `readEventStream` does.
 *
 * What it holds is bounded (see {@link MAX_SSE_BUFFER_CHARS}), and only the unterminated record
 * counts: a push carrying many complete records is legitimate however large. Past the cap the
 * parser throws {@link SseBufferOverflowError} and is definitively failed: it releases the text it
 * was holding and refuses every later push, so a caller that swallowed the throw can never resume
 * mid-record and frame the tail of a refused record as a record of its own.
 */
export class SseFrameParser {
  // The unterminated line, in the pieces the pushes delivered it in, and how long they are
  // together. Joined once, when the line ends, so a long line is never copied per push.
  private lineParts: string[] = [];
  private lineLength = 0;
  // What the current record holds: its data lines, its event name, and its own `id:`, which is
  // undefined until it names one.
  private dataLines: string[] = [];
  private event = "";
  private recordId: string | undefined;
  // The characters of the current record's completed lines, line endings included. With the
  // unterminated line, it is what the cap bounds.
  private recordLength = 0;
  // The stream's last event ID, moved when a record naming an `id:` ends, and undefined until one
  // does.
  private lastId: string | undefined;
  // No character has arrived yet, so a byte-order mark opening the next one is still dropped.
  private atStart = true;
  // Whether the last character read is a CR that ended a line, so an LF arriving next completes
  // a CRLF.
  private afterCarriageReturn = false;
  // Set past the cap, for good.
  private overflowed = false;

  // The cap on the unterminated record, checked at construction.
  private readonly maxBufferChars: number;

  /**
   * Builds a parser that holds at most `maxBufferChars` of a record it has not seen the end of.
   *
   * @param maxBufferChars - bounds the unterminated record this parser holds, in UTF-16 code
   *   units: a whole number of 1 or more. A consumer whose frames are known small may tighten
   *   it; the shared readers take the default. A cap that is not a number of characters would
   *   bound nothing (`NaN` and `Infinity` are exceeded by no length) or refuse every push (zero
   *   and below), so it is refused here.
   * @default MAX_SSE_BUFFER_CHARS
   * @throws `MountayaConfigurationError` for a cap that is not a whole number of 1 or more.
   */
  constructor(maxBufferChars: number = MAX_SSE_BUFFER_CHARS) {
    // Typed as a number, and still whatever a caller outside the compiler passed.
    const given: unknown = maxBufferChars;
    if (typeof given !== "number" || !Number.isInteger(given) || given < 1) {
      throw refuseOption(
        "maxBufferChars",
        given,
        `pass a whole number of characters of 1 or more, or leave it out for the default of ${MAX_SSE_BUFFER_CHARS}.`,
      );
    }

    this.maxBufferChars = given;
  }

  /**
   * lastEventId is the stream's last event ID, as the HTML standard defines it: the value of the
   * latest `id:` in a record the parser has seen the end of, whatever else that record carried.
   *
   * It is the position a reconnect resumes from, sent as `Last-Event-ID`. It carries over a
   * record that names no `id:`, an empty `id:` clears it to the empty string, and an `id:` holding
   * U+0000 is ignored. An `id:` in a record still unterminated has not moved it: a reconnect
   * discards that record, so resuming past it would skip it.
   *
   * It is `undefined` until the stream names a position, where the standard starts from the empty
   * string, so a stream that names none reads apart from one that clears it. A caller resuming
   * from a position an earlier connection named keeps that position through the first and drops
   * it at the second.
   */
  get lastEventId(): string | undefined {
    return this.lastId;
  }

  /**
   * push feeds the next decoded text chunk and returns every frame the records it completes
   * dispatch, in stream order. What it leaves unterminated stays held for the next push, unless it
   * passes the cap: then push throws {@link SseBufferOverflowError} instead of returning, dropping
   * the frames the same chunk completed. The stream is being torn down with them, and a caller
   * that resumes re-reads from the position it last recorded.
   */
  push(chunk: string): SseFrame[] {
    // A failed parser stays failed: it holds none of the record still arriving,
    // so framing what follows would invent a record.
    if (this.overflowed) {
      throw new SseBufferOverflowError(this.maxBufferChars);
    }

    const frames: SseFrame[] = [];
    let start = 0;

    // A push that carries nothing leaves both of these to the first one that does.
    if (chunk.length > 0) {
      if (this.atStart) {
        this.atStart = false;
        if (chunk.startsWith(BYTE_ORDER_MARK)) {
          start = BYTE_ORDER_MARK.length;
        }
      }

      if (this.afterCarriageReturn) {
        this.afterCarriageReturn = false;
        if (chunk.startsWith("\n", start)) {
          start += 1;
        }
      }
    }

    // Each search resumes past the line it found, so neither passes over a character twice.
    let carriageReturn = chunk.indexOf("\r", start);
    let lineFeed = chunk.indexOf("\n", start);
    while (carriageReturn !== -1 || lineFeed !== -1) {
      const end =
        carriageReturn === -1 || (lineFeed !== -1 && lineFeed < carriageReturn)
          ? lineFeed
          : carriageReturn;
      let next = end + 1;
      if (end === carriageReturn) {
        if (next === chunk.length) {
          this.afterCarriageReturn = true;
        } else if (chunk.startsWith("\n", next)) {
          next += 1;
        }
      }

      const line = this.completeLine(chunk.slice(start, end));
      this.recordLength += line.length + (next - end);
      const frame = this.readLine(line);
      if (frame !== null) {
        frames.push(frame);
      }

      start = next;
      if (carriageReturn !== -1 && carriageReturn < start) {
        carriageReturn = chunk.indexOf("\r", start);
      }
      if (lineFeed !== -1 && lineFeed < start) {
        lineFeed = chunk.indexOf("\n", start);
      }
    }

    if (start < chunk.length) {
      this.lineParts.push(chunk.slice(start));
      this.lineLength += chunk.length - start;
    }

    // What is left is one record the producer has not terminated yet, so this is
    // the only growth a stream can drive without bound. Release it before failing:
    // a caller still holding the parser must not pin the text it refused.
    if (this.recordLength + this.lineLength > this.maxBufferChars) {
      this.lineParts = [];
      this.lineLength = 0;
      this.startRecord();
      this.overflowed = true;

      throw new SseBufferOverflowError(this.maxBufferChars);
    }

    return frames;
  }

  /**
   * completeLine joins the line held from earlier pushes with its last piece, `tail`, and starts
   * the next line empty.
   */
  private completeLine(tail: string): string {
    if (this.lineParts.length === 0) {
      return tail;
    }

    this.lineParts.push(tail);
    const line = this.lineParts.join("");
    this.lineParts = [];
    this.lineLength = 0;

    return line;
  }

  /**
   * readLine applies one complete line to the current record, and returns the frame the record
   * dispatches when the line is the empty one that ends it.
   *
   * A field line is split at its first colon, and one space after the colon is dropped: only the
   * first space is the standard's separator, and a second one is part of the value. A line with no
   * colon is its whole self as the field name, with an empty value.
   */
  private readLine(line: string): SseFrame | null {
    if (line === "") {
      return this.endRecord();
    }

    if (line.startsWith(":")) {
      return null;
    }

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const raw = colon === -1 ? "" : line.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;

    if (field === "data") {
      this.dataLines.push(value);
    } else if (field === "event") {
      this.event = value;
    } else if (field === "id" && !value.includes("\u0000")) {
      this.recordId = value;
    }

    return null;
  }

  /**
   * endRecord closes the current record: an `id:` it named becomes the stream's last event ID,
   * and it returns the frame the record dispatches, or null for a record with no data.
   */
  private endRecord(): SseFrame | null {
    const { dataLines, event, recordId } = this;
    this.startRecord();

    if (recordId !== undefined) {
      this.lastId = recordId;
    }

    if (dataLines.length === 0) {
      return null;
    }

    return { data: dataLines.join("\n"), event, id: recordId ?? "" };
  }

  /** startRecord empties the record being read, so the next line begins the next one. */
  private startRecord(): void {
    this.dataLines = [];
    this.event = "";
    this.recordId = undefined;
    this.recordLength = 0;
  }
}
