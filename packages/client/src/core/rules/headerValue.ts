/**
 * What a request header carries: the rule a credential's members, a client's `language` and the
 * headers a call names are held to before any request, since each of them is sent as a header's
 * value.
 *
 * A header carries printable ASCII alone, U+0020 to U+007E, in every Mountaya SDK. A value outside
 * it never reaches the API: the runtimes a client sends through do not carry one alike, some
 * refusing the request and some writing the value as bytes a server reads as other letters, and a
 * request the runtime's `fetch` refuses surfaces from the first call as a connection failure,
 * retried and reported with a next step about the network.
 *
 * It is a rule of the headers and nobody's format: it says nothing of what a key or a language tag
 * looks like.
 */

/** Matches the whitespace a runtime's `fetch` takes off either end of a header's value. */
const edgeWhitespacePattern = /^[\t\n\r ]+|[\t\n\r ]+$/g;

/** Matches a value of printable ASCII alone, U+0020 to U+007E, the space included. */
const printableAsciiPattern = /^[\x20-\x7e]*$/;

/**
 * isHeaderValue reports whether a request can carry `value` as a header's value: every character
 * of it is printable ASCII, U+0020 to U+007E.
 *
 * A line break, a tab, NUL, DEL and every other control character are none, wherever they stand,
 * either end included, so a key read from a file with its closing line break is refused rather
 * than carried. Neither is a character past ASCII: a letter of Latin-1 such as `é`, a no-break
 * space, or the ellipsis of a placeholder.
 */
export const isHeaderValue = (value: string): boolean => printableAsciiPattern.test(value);

/**
 * isEmptyHeaderValue reports whether a request would carry `value` as a header with nothing in
 * it: an empty string, or whitespace alone, which a runtime takes off before it sends the value.
 *
 * It is the question for a value that has to name something: a client's `language`, a call's
 * `idempotencyKey` and its `ifMatch`. One of a single space is sent as an empty
 * `Accept-Language`, `Idempotency-Key` or `If-Match`, exactly as an empty one is.
 */
export const isEmptyHeaderValue = (value: string): boolean =>
  value.replace(edgeWhitespacePattern, "") === "";
