/**
 * The refusal of a call that acts as a member under a session minted without `user_id`, as a table
 * over every generated operation rather than over a chosen few.
 *
 * The session token names the user a call acts as, and no header does. Every operation declares
 * `x-acting-user`, and the ones that declare `required` (every `studio-embedded` operation, every
 * `management` write, every read under `/v1/me`) are answered with a 401 under a token minted
 * without `user_id`. A client whose session source reports such a token refuses each of them before
 * a socket opens, and sends every other operation. The rule reads the declaration and never the
 * method: a read under `/v1/me` is refused like a write, and the two writes that act as nobody are
 * sent.
 *
 * The table is both units': the core's operations, which the package root publishes as `rest`, and
 * the admin unit's, which `@mountaya/client/admin` publishes under the same name, the reads under
 * `/v1/me` and minting a session among them.
 *
 * Nothing here needs a socket. The `fetch` a client is handed is the instrument: what it recorded
 * is the evidence, and what it never recorded is the point.
 */

import { expect, test } from "vite-plus/test";

import {
  type Credential,
  type DataSchema,
  data,
  MountayaConfigurationError,
  MountayaTransport,
  type RestSchema,
  rest,
} from "@mountaya/client";
import { rest as adminRest } from "@mountaya/client/admin";

/**
 * The reads that act as a member: each is refused like a write under a token minted without
 * `user_id`.
 */
const memberReadOperations = {
  getAgentRunEvents: true,
  getCollectionShareLink: true,
  getItineraryEvents: true,
  getItineraryShareLink: true,
  getMyInvitations: true,
  getMyOrganizationNotificationPreferences: true,
  getMyOrganizations: true,
  getMyPreferences: true,
  getOrganizationEvents: true,
  getZoneEvents: true,
} satisfies Partial<Record<keyof RestSchema.operations, true>>;

/** The writes that act as nobody: minting a session, and the lookup a key makes of itself. */
const nobodysWrites = {
  postOrganizationLookup: true,
  postSession: true,
} satisfies Partial<Record<keyof RestSchema.operations, true>>;

/** The operations a secret key authenticates, which refuse a publishable key whoever it names. */
const secretKeyOperations = { postSession: true } satisfies Partial<
  Record<keyof RestSchema.operations, true>
>;

/** The event-stream operations, which the transport refuses before it reads the credential. */
const eventStreamOperations = {
  getAgentRunEvents: true,
  getItineraryEvents: true,
  getOrganizationEvents: true,
  getZoneEvents: true,
} satisfies Partial<Record<keyof RestSchema.operations, true>>;

/**
 * GeneratedOperation is the shape every generated free function shares: the transport, the
 * arguments the contract declares, and the per-call options. The narrowing is the only one here:
 * iterating a module namespace yields a union of signatures nothing can call.
 */
type GeneratedOperation = (
  transport: MountayaTransport,
  args?: unknown,
  options?: unknown,
) => Promise<unknown>;

/** operationsOf lists a generated namespace's operations, dropping the `bind` helper beside them. */
const operationsOf = (
  namespace: Readonly<Record<string, unknown>>,
): ReadonlyArray<readonly [string, GeneratedOperation]> =>
  Object.entries(namespace).flatMap(([name, value]) =>
    name === "bind" || typeof value !== "function"
      ? []
      : [[name, value as GeneratedOperation] as const],
  );

/** A session source holding a token minted for `userId`, `null` for none. */
const minted = (userId: string | null) => ({
  getSnapshot: () => ({ error: undefined, isLoading: false, token: "sess_test_guard", userId }),
  subscribe: () => () => undefined,
});

interface Recorded {
  readonly method: string;
  readonly userHeader: string | null;
}

/** A transport whose fetch answers everything with an empty envelope and remembers each call. */
const recorder = (credential: Credential) => {
  const calls: Recorded[] = [];
  const transport = new MountayaTransport({
    credential,
    fetch: (_input, init) => {
      calls.push({
        method: init?.method ?? "GET",
        userHeader: new Headers(init?.headers).get("X-User-Id"),
      });

      return Promise.resolve(
        new Response(JSON.stringify({ data: {} }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      );
    },
    retry: { maxRetries: 0 },
  });

  return { calls, transport };
};

/** What one operation did. */
type Outcome = "refused locally" | "sent to the wire";

const dispatch = async (
  operation: GeneratedOperation,
  { calls, transport }: ReturnType<typeof recorder>,
): Promise<Outcome | "did neither"> => {
  calls.length = 0;

  let refusal: unknown;
  try {
    await operation(transport, {}, {});
  } catch (error) {
    refusal = error;
  }

  if (calls.length > 0) {
    return "sent to the wire";
  }

  return refusal instanceof MountayaConfigurationError ? "refused locally" : "did neither";
};

test("every generated REST operation acting as a member is refused under a token minted without user_id, and every other one is sent", async () => {
  const operations = operationsOf({ ...rest, ...adminRest });
  const refusedBeforeTheRule = { ...secretKeyOperations, ...eventStreamOperations };

  // Under a token naming a user, everything reaches the wire but what a rule of its own refuses
  // first, and no request names a user in a header: the token does.
  const named = recorder({ publishableKey: "pk_test_guard", sessionToken: minted("usr_guard") });
  const methods: Record<string, string> = {};
  for (const [name, operation] of operations) {
    const outcome = await dispatch(operation, named);
    if (outcome === "sent to the wire") {
      methods[name] = named.calls[0]?.method ?? "";
      expect(named.calls[0]?.userHeader, name).toBeNull();
    } else {
      expect(name in refusedBeforeTheRule, `${name} ${outcome} under a token naming a user`).toBe(
        true,
      );
    }
  }

  // The lists are picked by name, and the verbs recorded above confirm each member read is a GET
  // and each write acting as nobody is not, rather than trusting the name to say so.
  const memberReads = Object.keys(memberReadOperations).filter(
    (name) => !(name in eventStreamOperations),
  );
  expect(memberReads.map((name) => methods[name])).toEqual(memberReads.map(() => "GET"));
  expect(
    Object.keys(nobodysWrites)
      .filter((name) => name in methods)
      .map((name) => methods[name]),
  ).toEqual(["POST"]);

  const nobody = recorder({ publishableKey: "pk_test_guard", sessionToken: minted(null) });
  const outcomes: Record<string, Outcome | "did neither"> = {};
  const expected: Record<string, Outcome> = {};
  for (const [name, operation] of operations) {
    outcomes[name] = await dispatch(operation, nobody);
    const actsAsMember =
      methods[name] === "GET" || methods[name] === undefined
        ? name in memberReadOperations
        : !(name in nobodysWrites);
    expected[name] =
      actsAsMember || name in refusedBeforeTheRule ? "refused locally" : "sent to the wire";
  }

  // Whole-table, so every slip is named at once.
  expect(outcomes).toEqual(expected);
});

test("a Data API operation is sent under a token minted without user_id, since it acts as nobody", async () => {
  const sent: string[] = [];
  const transport = new MountayaTransport({
    credential: { publishableKey: "pk_test_guard", sessionToken: minted(null) },
    fetch: (_input, init) => {
      sent.push(init?.method ?? "GET");

      return Promise.resolve(
        new Response(JSON.stringify({ data: { directions: { routes: [] } } }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      );
    },
  });

  const input: DataSchema.DirectionsInput = {
    activity: "HIKING_AND_TRAIL",
    waypoints: [
      [6.86, 45.83],
      [6.87, 45.84],
    ],
  };

  expect(await data.directions(transport, input)).toEqual({ routes: [] });
  expect(sent).toEqual(["POST"]);
});
