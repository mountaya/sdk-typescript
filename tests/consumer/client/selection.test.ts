/**
 * Field selection and the persisted-query handshake, read as bytes on the wire.
 *
 * The document a Data API call sends is a pure function of the operation and the selection,
 * and it is the request: the variables are bytes and a full selection is kilobytes, on the
 * surface with the tightest quota. Two properties follow, and neither is checkable from inside
 * the printer.
 *
 * The first is that field ORDER comes from the SDL tree rather than from the order a caller
 * listed its fields, which is what lets two callers asking for the same fields share one
 * persisted-query entry. A printer that followed the caller's order would be correct GraphQL
 * and would silently double the registration traffic of every application with two call sites.
 *
 * The second is the handshake itself, which is a SEQUENCE: a hash alone, a refusal naming the
 * document, then one more attempt carrying both. Getting it wrong in the direction that shows
 * is a call that fails; getting it wrong in the other direction is a client that sends the
 * whole document on every call forever, with nothing to say so.
 *
 * The selection trees get a table for the reason every enumerated surface here does. A tree
 * that stopped being accepted would be one operation that cannot narrow, and a suite naming a
 * few operations is a suite that reports the ones it names.
 */

import { expect, test } from "vite-plus/test";

import {
  type DataSchema,
  DataSelection,
  data,
  type FieldTree,
  MountayaSelectionError,
  MountayaTransport,
  type SelectionValue,
} from "@mountaya/client";

/** A request as this suite reads it: the GraphQL body, already decoded. */
interface SentDocument {
  readonly hash: string | undefined;
  readonly query: string | undefined;
}

interface Envelope {
  readonly extensions?: { readonly persistedQuery?: { readonly sha256Hash?: string } };
  readonly query?: string;
}

/**
 * recorder answers each call from a script and remembers the body that asked.
 *
 * A `fetch` double rather than a socket, deliberately: every property here is about what the
 * client WROTE, and the scripted origin two files over would add a port to prove the same
 * string.
 */
const recorder = (script: readonly string[]) => {
  const sent: SentDocument[] = [];

  const transport = new MountayaTransport({
    // With its session token: every Data API operation requires one beside the key, and a key
    // without it is refused before anything is written.
    credential: { publishableKey: "pk_test_select", sessionToken: "sess_test_select" },
    fetch: (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Envelope;
      sent.push({ hash: body.extensions?.persistedQuery?.sha256Hash, query: body.query });

      return Promise.resolve(
        new Response(script[sent.length - 1] ?? script.at(-1) ?? "{}", {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      );
    },
  });

  return { sent, transport };
};

const directionsResult = JSON.stringify({ data: { directions: { routes: [{ distance: 12 }] } } });
const notFound = JSON.stringify({
  errors: [
    { extensions: { code: "PERSISTED_QUERY_NOT_FOUND" }, message: "PersistedQueryNotFound" },
  ],
});
/** The Data API's answer to a digest-only request with the extension off: it finds no operation. */
const noOperation = JSON.stringify({
  errors: [{ extensions: { code: "GRAPHQL_VALIDATION_FAILED" }, message: "no operation provided" }],
});
const parseFailed = JSON.stringify({
  errors: [{ extensions: { code: "GRAPHQL_PARSE_FAILED" }, message: "input: expected query" }],
});

/** Two points on the Chamonix side, as `DirectionsInput` declares them. */
const waypoints: DataSchema.DirectionsInput = {
  activity: "HIKING_AND_TRAIL",
  waypoints: [
    [6.86, 45.83],
    [6.87, 45.84],
  ],
};

/** The operation name a generated tree belongs to, spelled as the document's operation name. */
const documentName = (operation: string): string =>
  `${operation[0]?.toUpperCase() ?? ""}${operation.slice(1)}`;

/**
 * documentOf reads the document out of the request that actually carried one.
 *
 * Never the first request, and that is the protocol rather than an accident: an optimistic
 * call sends a hash and no document at all, so a suite reading request zero reads the saving
 * instead of the thing it was trying to inspect. Each of these scripts answers the probe with
 * `PersistedQueryNotFound`, which is the ordinary once-per-document case.
 */
const documentOf = (sent: readonly SentDocument[]): string =>
  sent.find((request) => request.query !== undefined)?.query ?? "";

test("two callers listing the same fields in different orders send byte-identical documents", async () => {
  const first = recorder([notFound, directionsResult]);
  const second = recorder([notFound, directionsResult]);

  await data.directions(first.transport, waypoints, {
    select: { routes: { distance: true, duration: true } },
  });
  await data.directions(second.transport, waypoints, {
    select: { routes: { duration: true, distance: true } },
  });

  // Identical bytes, which is identical hashes, which is one persisted-query entry for both
  // call sites. A printer following the caller's order would be valid GraphQL and would make
  // every application with two call sites register the same query twice.
  expect(documentOf(first.sent)).toBe(documentOf(second.sent));
  expect(documentOf(first.sent)).toContain("distance\n");
  expect(first.sent[0]?.hash).toBe(second.sent[0]?.hash);
});

test("a selection that names nothing is refused at the call, before a request leaves", () => {
  const { sent, transport } = recorder([directionsResult]);

  // Thrown rather than rejected, because the document is printed while the operation's
  // arguments are still being assembled, before there is a promise to reject. That is worth
  // stating as its own assertion: a caller who reaches for `.catch` and nothing else does not
  // catch this one.
  expect(() => data.directions(transport, waypoints, { select: {} })).toThrow(
    MountayaSelectionError,
  );
  expect(sent).toEqual([]);
});

test("a selection naming a field the schema does not have is refused with the fields that do exist", () => {
  const { sent, transport } = recorder([directionsResult]);

  // A selection assembled at runtime (from a config file, a query string, or a model's
  // answer) is what `SelectionValue` is published for, and it is the only caller whose fields
  // were never checked by the compiler. One assertion at that boundary, and nowhere else.
  const fromConfig: SelectionValue = { routes: { distnce: true } };

  // The message is the whole reason this is refused locally rather than by the server: a typo
  // becomes a fix instead of a round trip and a GraphQL validation error naming a line in a
  // document the caller never wrote.
  expect(() =>
    data.directions(transport, waypoints, {
      select: fromConfig as DataSelection.DirectionsSelection,
    }),
  ).toThrow(/valid fields are: /);
  expect(sent).toEqual([]);
});

/**
 * DataOperation is the shape every generated Data API function shares.
 *
 * Narrowed once, for the reason the acting-user table gives: a module namespace types its
 * members individually, and enumerating the surface is the property under test, so a list of
 * operations written out here would be the gate going stale rather than the gate.
 */
type DataOperation = (
  transport: MountayaTransport,
  input: unknown,
  options?: { readonly select?: unknown },
) => Promise<unknown>;

test("every generated selection tree narrows its own operation's document", async () => {
  const trees = Object.entries(DataSelection).flatMap(([name, value]) =>
    name.endsWith("Fields") && typeof value === "object" && value !== null
      ? [[name.slice(0, -"Fields".length), value as FieldTree] as const]
      : [],
  );
  const operations = Object.fromEntries(
    Object.entries(data).flatMap(([name, value]) =>
      name === "bind" || typeof value !== "function"
        ? []
        : [[name, value as DataOperation] as const],
    ),
  );

  const opened: Record<string, string> = {};
  const named: Record<string, string> = {};
  const expectedToOpen: Record<string, string> = {};
  const expectedToName: Record<string, string> = {};

  for (const [operation, tree] of trees) {
    const field = Object.keys(tree)[0] ?? "";
    const { sent, transport } = recorder([notFound, JSON.stringify({ data: { [operation]: {} } })]);

    await operations[operation]?.(transport, {}, { select: { [field]: true } });

    const document = documentOf(sent);
    const prefix = `query ${documentName(operation)}(`;

    opened[operation] = document.slice(0, prefix.length);
    named[operation] = document.includes(field) ? field : "(the document names no such field)";
    expectedToOpen[operation] = prefix;
    expectedToName[operation] = field;
  }

  // Every tree prints a document for its own operation, and every narrowed document actually
  // carries the field it was narrowed to. A tree the printer stopped accepting would be one
  // operation a consumer can no longer narrow, on the surface where narrowing is the point.
  expect(opened).toEqual(expectedToOpen);
  expect(named).toEqual(expectedToName);
});

test("a Data API call sends the hash alone, is asked for the document, and registers it in exactly one more request", async () => {
  const { sent, transport } = recorder([notFound, directionsResult]);

  const result = await data.directions(transport, waypoints);

  expect(result).toEqual({ routes: [{ distance: 12 }] });
  // The probe carried a hash and no document: that is the saving. The registration carried
  // BOTH, which is what seeds the server's cache: dropping the hash there would make every
  // call for the rest of the process a miss, and the only symptom is upload volume.
  expect(sent.map((request) => [request.query === undefined, request.hash !== undefined])).toEqual([
    [true, true],
    [false, true],
  ]);
  expect(sent[0]?.hash).toBe(sent[1]?.hash);
});

test("a server that does not implement persisted queries is asked once, and every later call on that transport sends its document", async () => {
  const { sent, transport } = recorder([noOperation, directionsResult, directionsResult]);

  await data.directions(transport, waypoints);
  await data.directions(transport, waypoints);

  // Three requests for two calls: the refused probe, the retry that carried the document, and
  // then one call that never probed at all. A server that answered this has told us about its
  // build rather than about its mood, so re-probing costs a wasted round trip per document
  // forever to learn the same thing.
  expect(sent.map((request) => request.query !== undefined)).toEqual([false, true, true]);
  // And the retry after an unsupported answer drops the hash: sending one to a server that
  // refuses the extension is the request it could not parse in the first place.
  expect(sent[1]?.hash).toBeUndefined();
});

test("a parse failure on the probe reaches the caller, and the next call probes again", async () => {
  // Only the Data API's no-operation answer says the extension is off. A parse failure is the
  // operation's own, so nothing is sent again and nothing is remembered.
  const { sent, transport } = recorder([parseFailed, directionsResult]);

  await expect(data.directions(transport, waypoints)).rejects.toThrow(/expected query/);
  await data.directions(transport, waypoints);

  expect(sent.map((request) => request.query !== undefined)).toEqual([false, false]);
});

test("a Data API call unwraps the operation's own field and refuses an envelope keyed on anything else", async () => {
  const wrongKey = recorder([JSON.stringify({ data: { route: { routes: [] } } })]);

  // `noUncheckedIndexedAccess` makes the missing field `undefined`, and a cast would erase
  // it: a contract rename would then resolve to `undefined` typed as the result, and the
  // first sign of it would be a property read somewhere in the caller.
  await expect(data.directions(wrongKey.transport, waypoints)).rejects.toThrow(
    /without a 'directions' field/,
  );
});
