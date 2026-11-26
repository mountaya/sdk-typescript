/**
 * The transport a consumer's suite stands a surface with reads on: a client whose requests are
 * answered from a table the suite hands, behind the provider every read reaches it through.
 *
 * Published from `@mountaya/studio-react/testing`. A surface that reads (a collections picker, a
 * zone's inherited context) calls `useMountaya` below the studio's own providers, and throws
 * outside a `MountayaProvider`. Standing one up by hand takes a client, a query cache and the
 * shape the API answers in; mocking the hooks by specifier instead couples the suite to which
 * hook a surface happens to call, and breaks when one moves.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { Mountaya, type SessionTokenSource } from "@mountaya/client";
import { MountayaProvider } from "@mountaya/client-react";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { useLatestRef } from "@mountaya/elements-react/headless";

/** The methods a request of the client is sent with. */
type RequestMethod = "DELETE" | "GET" | "PATCH" | "POST" | "PUT";

/**
 * MountayaClientAnswers is the table a suite's client answers from: each key a request, written
 * as its method in capitals, a space and its path from the API's root without its query string
 * (`"GET /v1/users/user-1/collections"`), and each value what the API answers it with.
 *
 * A value is the JSON body, answered under a 200, or `{ status, body }` to answer under another
 * status: `{ status: 403, body: { message: "…" } }` reaches a surface's refused path through the
 * client's own `MountayaForbiddenError`, as a 401 reaches `MountayaAuthenticationError` and a 5xx
 * `MountayaServerError`. A value is read as a status only when its members are a whole-number
 * `status` and, optionally, `body`, and nothing else; any other value is a body. A `body` left out
 * is answered empty, and a status outside 200 to 599 is refused at the request it answers, as a
 * `MountayaConnectionError` whose cause names the key and the value. A key of another shape (a
 * method in lower case, a path with no leading slash) is refused where the table is written.
 */
export type MountayaClientAnswers = Readonly<Record<`${RequestMethod} /${string}`, unknown>>;

/** The props of {@link WithMountayaClient}. */
export interface WithMountayaClientProps {
  /**
   * The answers the client gives, read at each request, so a suite may hand a new table between
   * two of them. A request with no answer in it is answered 404, which the client raises as its
   * own `MountayaNotFoundError`.
   *
   * @default No answer: every request is answered 404.
   */
  readonly answers?: MountayaClientAnswers | undefined;
  /** The surface under test. */
  readonly children: ReactNode;
  /**
   * The user the suite's session token was minted for, whom every write beneath the wrapper acts
   * as. `null` is a token minted without `user_id`, under which the client refuses every write that
   * acts as a member before it is sent. Omitted, the client is not told whom the token names, and
   * sends each write for the API to decide.
   */
  readonly userId?: string | null | undefined;
}

/** The publishable key the suite's client is built with: a test key, sent to no server. */
const SUITE_PUBLISHABLE_KEY = "pk_test_with_mountaya_client";

/**
 * The session token the suite's client carries beside its key, as a client that writes does: every
 * write a publishable key makes acts as a member, and pairs the key with a session token minted
 * for that member. It is laid out as the API lays one out, its payload naming `studio-embedded`,
 * so a studio host mounted under the wrapper runs on it. Sent to no server.
 */
const SUITE_SESSION_TOKEN =
  "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIn0.test-with-mountaya-client";

/**
 * sessionFor is the suite's session token as minted for `userId`: a source that holds the token
 * and names the user, as a session a server minted with that `user_id` does. It never changes,
 * so its subscription tells nobody.
 */
const sessionFor = (userId: string | null): SessionTokenSource => ({
  getSnapshot: () => ({
    error: undefined,
    isLoading: false,
    token: SUITE_SESSION_TOKEN,
    userId,
  }),
  subscribe: () => () => {},
});

/** The statuses a response carries no body under, which `Response` refuses one for. */
const BODILESS_STATUSES: readonly number[] = [204, 205, 304];

/** jsonResponse answers `body` as JSON under `status`, as the API does. */
const jsonResponse = (body: unknown, status: number): Response =>
  new Response(
    BODILESS_STATUSES.includes(status) || body === undefined ? null : JSON.stringify(body),
    { headers: { "content-type": "application/json" }, status },
  );

/** A table's value read as the status and the body it answers. */
interface StatedAnswer {
  readonly body: unknown;
  readonly status: number;
}

/**
 * answerOf reads a table's value: `{ status, body }` with no other member is that answer, and any
 * other value is a body answered under a 200.
 */
const answerOf = (value: unknown): StatedAnswer => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const members = Object.keys(value);
    const status: unknown = Reflect.get(value, "status");
    if (
      Number.isInteger(status) &&
      typeof status === "number" &&
      members.every((member) => member === "status" || member === "body")
    ) {
      return { body: Reflect.get(value, "body"), status };
    }
  }

  return { body: value, status: 200 };
};

/**
 * answeringFetch is a `fetch` that answers every request from the table `answers` reads at that
 * moment, and sends nothing over the network.
 */
const answeringFetch =
  (answers: () => MountayaClientAnswers | undefined): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    const key = `${request.method} ${new URL(request.url).pathname}`;
    // Read by the key the request makes, which is any string: one the table cannot hold is absent.
    const table: Readonly<Record<string, unknown>> = answers() ?? {};

    if (!Object.hasOwn(table, key)) {
      return jsonResponse({ message: `WithMountayaClient holds no answer for ${key}.` }, 404);
    }

    const { body, status } = answerOf(table[key]);
    if (status < 200 || status > 599) {
      throw new MountayaElementsError(
        `WithMountayaClient answers ${key} with status ${status}, which no response carries: state one from 200 to 599.`,
      );
    }

    return jsonResponse(body, status);
  };

/**
 * WithMountayaClient stands a surface up over a client whose every request is answered from
 * `answers`, under a query cache of its own, so a suite's reads stay on the contract and no
 * request leaves the machine.
 *
 * The client carries a test key and a session token beside it, minted for `studio-embedded` and
 * the member `userId` names, so a studio host mounted beneath runs on it and a write reaches its
 * answer as it would under a session minted for that member.
 *
 * The client and the cache are built once per mount: a read one case cached is never served to
 * the next, and a remount starts from nothing. Neither the client nor the cache retries, and the
 * cache keeps what it holds for the mount's life, so a refused read (a 5xx included) settles at
 * once and no timer outlives the suite.
 *
 * @example
 * ```tsx
 * import { render } from "@testing-library/react";
 * import { WithMountayaClient } from "@mountaya/studio-react/testing";
 *
 * declare const surface: React.ReactNode;
 *
 * render(
 *   <WithMountayaClient
 *     answers={{
 *       "GET /v1/collections": {
 *         data: [],
 *         extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
 *       },
 *       "PATCH /v1/collections/col-1": { status: 403, body: { message: "Not yours." } },
 *     }}
 *     userId="user-1"
 *   >
 *     {surface}
 *   </WithMountayaClient>,
 * );
 * ```
 */
export const WithMountayaClient = ({ answers, children, userId }: WithMountayaClientProps) => {
  const answersRef = useLatestRef(answers);
  // Built once, in the state's initializers: a client or a cache built in the render body is
  // another one, with nothing cached, at every render of the wrapper. The session is the user it
  // was minted for as the first render states it: another user is another session, which a
  // suite mounts anew.
  const [client] = useState(
    () =>
      new Mountaya({
        credential: {
          publishableKey: SUITE_PUBLISHABLE_KEY,
          sessionToken: userId === undefined ? SUITE_SESSION_TOKEN : sessionFor(userId),
        },
        fetch: answeringFetch(() => answersRef.current),
        retry: { maxRetries: 0 },
      }),
  );
  const [queries] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          mutations: { retry: false },
          queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
        },
      }),
  );

  return (
    <QueryClientProvider client={queries}>
      <MountayaProvider client={client}>{children}</MountayaProvider>
    </QueryClientProvider>
  );
};
