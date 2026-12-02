# @mountaya/client

The Mountaya API client for JavaScript and TypeScript: the Map Studio API, the Tile API and the
GraphQL Data API behind one credential. Runs in Node, browsers, workers and React Native, as one
artifact with no runtime dependencies.

```bash
npm install @mountaya/client
```

## Quickstart

```ts
import { Mountaya } from "@mountaya/client";

const mountaya = new Mountaya({
  credential: { publishableKey: "pk_…" },
});

const { data } = await mountaya.studio.itineraries.getItineraries({ query: { limit: 10 } });
```

In a browser, import from `@mountaya/client/browser`: the same client, with no secret-key credential
to leak ([Keeping the secret key out of your bundle](#keeping-the-secret-key-out-of-your-bundle)).

Every timestamp the contract declares comes back as a real `Date`, and every other string stays a
string: a name that happens to be a timestamp is still a name. There is nothing to parse.

## A program you can run

No bundler, no DOM, no framework: `node src/main.ts`, on Node's own TypeScript support (Node
22.18 or later, the packages' floor).

<!-- example: examples/client-node/src/main.ts -->
```ts
import { isMountayaApiError, Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

const publishableKey = process.env.MOUNTAYA_PUBLISHABLE_KEY;
const secretKey = process.env.MOUNTAYA_SECRET_KEY;
if (publishableKey === undefined || secretKey === undefined) {
  throw new Error("Set MOUNTAYA_PUBLISHABLE_KEY (pk_…) and MOUNTAYA_SECRET_KEY (sk_…).");
}

try {
  // A server holds the secret key, and mints with it the session token the Data API requires
  // beside the publishable key on every request. The token lives minutes, not days. Minting is
  // the admin unit's, which the server imports beside the client.
  const server = new Mountaya({ credential: { secretKey } });
  const { data: session } = await new MountayaAdmin(server).sessions.postSession({
    body: { publishable_key: publishableKey },
  });

  const mountaya = new Mountaya({ credential: { publishableKey, sessionToken: session.token } });

  // Map Studio API. The most recently updated itineraries first, and `updated_at` is a Date:
  // nothing here parses a string.
  const { data: itineraries } = await mountaya.studio.itineraries.getItineraries({
    query: { limit: 5, sort: "-updated_at" },
  });

  for (const itinerary of itineraries) {
    console.log(`${itinerary.name}, updated ${itinerary.updated_at.toISOString()}`);
  }

  // Data API. `select` asks for two fields instead of the default full selection, which is
  // the difference between a summary and every coordinate's elevation.
  const { routes } = await mountaya.data.directions(
    {
      activity: "HIKING_AND_TRAIL",
      waypoints: [
        [6.8652, 45.9237],
        [6.9106, 45.901],
      ],
    },
    { select: { routes: { distance: true, duration: true } } },
  );

  // The API answers in meters and seconds, and the program prints them as they arrive.
  for (const route of routes) {
    console.log(`${Math.round(route.distance)} m in ${Math.round(route.duration)} s`);
  }
} catch (error) {
  // The platform reported it, so it carries a status and the envelope's own messages. Read by
  // the name its class declares, so an error from a second copy of the package classifies too.
  if (isMountayaApiError(error)) {
    console.error(`${error.status} ${error.code ?? ""}`.trim());
    for (const entry of error.errors) {
      console.error(`  ${entry.path?.join(".") ?? "-"}: ${entry.message}`);
    }
    process.exitCode = 1;
  } else {
    throw error;
  }
}
```

`examples/client-node/README.md` says what it is for and how to run it.

## Three surfaces

```ts
// Map Studio API, the map: itineraries, zones, collections, and their catalogs.
const { data } = await mountaya.studio.itineraries.getItinerary({ itinerary_id });

// Data API: routing, search, terrain, isochrones, matrices.
const route = await mountaya.data.directions({
  activity: "HIKING_AND_TRAIL",
  waypoints: [[6.8652, 45.9237], [6.9106, 45.9010]],
});

// Tile API: the style specification a map library renders from.
const spec = await mountaya.tiles.getItinerarySpecification({ itinerary_id });
// `source.tiles` carries the {z}/{x}/{y} URL templates. Hand them to your map library.
const [template] = spec.data.sources[0].tiles;
```

The Map Studio API's map half arrives as `studio`, and the organization the map is rendered for
is [the admin unit](#managing-an-organization)'s, imported apart: one edits a route, the other
configures who may edit it. Which namespace and which unit an operation belongs to is declared in
[the contract](https://github.com/mountaya/schemas), so every language's client divides it the
same way. Method names are the contract's `operationId` verbatim, and each method's doc comment
names the publishable-key scope it needs, so a 403 tells you which scope to enable.

Every resource, params and enum type of the core's Map Studio surface is exported from the package
root, so you can name what an operation hands you without reaching through a namespace, and every
one only the admin unit reaches is exported from `@mountaya/client/admin`:

```ts
import type { ItineraryWithDetails, ZoneCreateParams } from "@mountaya/client";
import type { OrganizationSettingsPatchParams } from "@mountaya/client/admin";
```

Both lists are generated from the contract, which states the unit of each type, so they never lag
an operation. Tile and Data API types
stay behind `TileSchema` and `DataSchema`, since many of their names collide with Map Studio
ones. `RestSchema` holds the raw `paths`, `components` and `operations` shapes for anyone
generating on top of this package.

The answer of each Data API operation is the exception: `GeocodeResult`, `DirectionsResult`,
`SearchResult` and the others are exported from the package root as well as under `DataSchema`,
so a library that emits declarations can hand an answer on without writing its type:

```ts
// Compiles under `declaration: true` with no return type written.
export const findPlaces = (query: string) => mountaya.data.geocode({ query });
```

A type inside an answer, such as `DataSchema.Place`, has no name at the root, so an export that
infers one states it: `(): Promise<DataSchema.Place | undefined> => …`. A Map Studio answer that
holds a geometry names the GeoJSON `Geometry`, which the root exports too.

The Data API is GraphQL, and you never write a query. Every operation is a typed method that
sends a generated full-selection document, so the result comes back complete and typed.

The itinerary export answers no JSON, and resolves to a `BinaryBody` carrying the bytes and the
two headers that describe them:

```ts
const { bytes, contentType, filename } = await mountaya.studio.itineraries.getItineraryExport({
  itinerary_id,
  query: { format: "gpx" },
});
// filename is the name the platform chose: the itinerary's, in your Accept-Language,
// with the right extension. Content-Disposition is parsed for you, both RFC forms.
```

The Tile API surfaces specifications only. A tile is not something you fetch: the specification
hands back each source's URL template with the `{z}`, `{x}` and `{y}` placeholders intact, and a
map library expands and requests them on its own schedule, which is also the only way the
credential gets attached. The routes are documented in
[the Tile API reference](https://docs.mountaya.com/en/tile-api/reference/), and their types stay
exported under `TileSchema`. To render those tiles on a map, use `@mountaya/elements`
([Rendering maps](#rendering-maps)).

### What a method resolves to

A Map Studio API or Tile API method resolves to the response **envelope**, with the payload at
`data`. `extensions.metadata` sits beside it on the operations that document one: the
`pagination` of a listing, the id of a part a write created, or the work an operation started
where it answers before that work is done. A write answers the resource whose read it changed,
and one that removes something and has nothing left to answer resolves to `data: null`.

```ts
const { data: itinerary } = await mountaya.studio.itineraries.getItinerary({ itinerary_id });
const { data: itineraries, extensions } = await mountaya.studio.itineraries.getItineraries({
  query: { limit: 10 },
});

console.log(itinerary.etag, itineraries.length, extensions?.metadata?.pagination?.next_cursor);
```

A resource a write can be made conditional on carries its `etag`, the tag a later write sends
back as `ifMatch` ([Concurrency](#concurrency)).

`MountayaResponse<T>` names the envelope, for a function written over any method's answer:

```ts
import type { MountayaResponse } from "@mountaya/client";

function payloadOf<T>(response: MountayaResponse<T>): T {
  return response.data;
}

const itinerary = payloadOf(await mountaya.studio.itineraries.getItinerary({ itinerary_id }));
```

A Data API method resolves to the operation's **own field**, with nothing around it, and an
answer that lacks the field rejects with `MountayaDataError` where a generic GraphQL client hands
back `undefined`:

```ts
const { routes } = await mountaya.data.directions({
  activity: "HIKING_AND_TRAIL",
  waypoints: [[6.8652, 45.9237], [6.9106, 45.9010]],
});
```

## Managing an organization

The organization behind the map is the admin unit's: its settings, publishable keys, members,
invitations, usage, billing and webhook endpoints, the acting user's own memberships and
preferences, and minting a session token. It is `@mountaya/client/admin`, a subpath of this
package, so there is nothing more to install, and an application that draws a map, edits an
itinerary or reads the Data API never imports it. `MountayaAdmin` is built over the client, of
either entry point, and holds its operations bound to that client's credential, retries and error
classes:

```ts
import { MountayaAdmin } from "@mountaya/client/admin";

const { data: members } = await new MountayaAdmin(mountaya).members.getOrganizationMembers({
  organization_id,
});
```

A method resolves to the response envelope, as a Map Studio method of the client does, and a
second `MountayaAdmin` over the same client holds the same operations, bound once, so building one
where it is needed costs nothing. Each method's doc comment names what it
takes: the organization's operations the `management` scope and a session token beside the key, the
acting user's own reads and writes under `/v1/me` the `studio-embedded` scope and a session token,
and `postSession` the secret key alone ([Minting a session token](#minting-a-session-token)). The
unit also receives webhooks ([Receiving webhooks](#receiving-webhooks)), and names every type only
its operations and its events reach.

## Authentication

The credentials compose differently, and each row below says how. Getting this wrong is the most
common cause of a 401.

| Credential | Use it for | Notes |
|---|---|---|
| `publishableKey` (`pk_`) | Browser and embedding access | Safe to ship to a client, except a key carrying `management`, which never ships |
| `sessionToken` (`sess_`) | Scoping a publishable key up to an organization, and naming the user a call acts as | **Accompanies** the key, never replaces it |
| `secretKey` (`sk_`) | Minting session tokens, server-side only | Never send to a browser |
| `shareToken` (`share_`) | A share link visitor | **Replaces** the key; read-only |

```ts
// Public data on the Map Studio and Tile APIs, from anywhere.
new Mountaya({ credential: { publishableKey: "pk_…" } });

// Organization-scoped, in a browser. Mint the token on your server. Every Data API call
// needs one, as do the `agent` operations and nearly every operation of the admin unit.
new Mountaya({ credential: { publishableKey: "pk_…", sessionToken } });
```

The session token is also who a call acts as: your server mints it with `postSession`'s `user_id`
set to the person signed in, and every request made with it acts as that person. No header names a
user. An operation that acts as a member (every `studio-embedded` operation, every `management`
write, every read under `/v1/me`) is answered with a `401` under a token minted without `user_id`,
so a token minted without `user_id` reads and never writes
([The user a call acts as](#the-user-a-call-acts-as)).

The client reads what each operation declares and refuses a credential that cannot meet it before
anything is sent, with a `MountayaConfigurationError` naming the operation: a secret key anywhere
but `postSession`, a share token where the operation accepts none, no session token where one is
required, and a token a `SessionTokenEngine` reports as minted without `user_id` where the operation
acts as a member. The API would answer each with a `401` or a `400` that names none of those
rules. Only a key's prefix is checked here, so a key that is well-formed but wrong reaches the API.

The credential is checked at construction, and one that cannot work throws a
`MountayaConfigurationError` naming the member and what is wrong; no key or token is quoted. An
empty or blank key reads as none, which is what an unset environment variable leaves.
`{ cookie: true }` is a credential of its own, the browser's session (your own sign-in, or a
gateway on your origin that attaches the real credential); a key credential sends no cookie,
whatever origin the API is reached at.

### Minting a session token

```ts
// On your server, and only there.
import { Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

const secretKey = process.env.MOUNTAYA_SECRET_KEY;
if (secretKey === undefined) {
  throw new Error("MOUNTAYA_SECRET_KEY is not set.");
}

const server = new Mountaya({ credential: { secretKey } });
const { data } = await new MountayaAdmin(server).sessions.postSession({
  body: { publishable_key: "pk_…", user_id: userId },
});
// Send data.token to the browser. It is short-lived, carries data.expires_at, and names the
// user it was minted for at data.user_id.
```

`user_id` is the member the browser acts as, the user your own sign-in vouches for: read it from
your server's session, never from the request, since a token minted for it lets a page act as
that member. It must belong to the key's organization, or hold an invitation to it, and any other
is a `403`. Leave it out for a token that reads and never writes: it reaches the operations that
act as nobody, and reads content as the key alone does, served what the organization has published
and never a draft; only such a token for `api` reaches the `management` reads. A `user_id` refused
with a `403` is held to a rate limit of its own, so minting for somebody who has left never locks
out the tokens minted for everybody else.

`surface` names what the token is for, and the token keeps it for its whole life. Left out, it
is `api`, the surface of your own clients, whose Data API and Tile API requests count toward the
organization's limits, allowances and invoice. A token for an Embedded Studio, the editor and its
read-only viewer alike, is minted with `surface: "studio-embedded"`: it is the only token a
`studio-embedded` operation accepts, a studio refuses any other before it sends a request, and
what the studio asks of the Data API and the Tile API is recorded apart and never counted. It is
minted only for a key that reaches the `studio-embedded` scope, and any other key is a `403`.

```ts
import { Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

declare const server: Mountaya;
declare const userId: string;

const { data } = await new MountayaAdmin(server).sessions.postSession({
  body: { publishable_key: "pk_…", surface: "studio-embedded", user_id: userId },
});
```

### Following a session token that rotates

A session token lives minutes. Hand the client a `SessionTokenEngine` as its `sessionToken`: the
engine mints through your endpoint, which holds the secret key, and refreshes each token before
it expires, and the client reads the token it holds at each request, each event-stream open and
each tile a map built on the client asks for. The client stays one object across every refresh.

```ts
import { Mountaya, SessionTokenEngine } from "@mountaya/client/browser";

// An answer that is not a success rejects, so the engine reports it as `error` and asks again
// on its schedule.
const session = new SessionTokenEngine({
  mint: async () => {
    const response = await fetch("/api/mountaya-session");
    if (!response.ok) {
      throw new Error(`The session endpoint answered ${response.status}.`);
    }

    return response.json();
  },
});
// The engine refreshes while something subscribes to it: hold it for the page's life.
session.subscribe(() => undefined);

const mountaya = new Mountaya({
  credential: { publishableKey: "pk_…", sessionToken: session },
});
```

A request made while the engine has a mint out and holds no token waits for that mint, bounded by
the call's `signal` and its `timeoutMs`, and goes out with the token it lands, so a page's first
reads carry the session rather than going out under the key alone. A request made while nobody
holds the engine starts its mint the same way. Once the wait ends with no token (the mint
failed, or minting is disabled), a call that requires a session is refused with a
`MountayaConfigurationError` whose `cause` is the mint's error, and any other goes out under the
key alone. In React, `useSessionToken` from `@mountaya/client-react` holds the engine for you.

A mint that fails, or times out, is asked again on the engine's schedule: five seconds later, each
failure in a row waiting twice as long as the last, up to a minute. Each mint is handed the abort
controller it runs under: hand its `signal` to your request, and abort it to cancel the mint, with
a reason of your own or none. A mint your application cancels so, or one that rejects with an
`AbortError`, ends that run of minting: nothing is asked again until a `refresh()`, a new
subscriber or `setEnabled(true)`.

```ts
import { SessionTokenEngine } from "@mountaya/client";

const engine = new SessionTokenEngine({
  mint: async (call) => {
    const response = await fetch("/api/mountaya-session", { signal: call.signal });

    return response.json();
  },
});
```

The credential a client keeps and a `SessionTokenEngine` snapshot print a session token, a share
token or a secret key by its prefix alone (`sess_…`), in `JSON.stringify`, `String` and
`console.log`, and still read it whole. A parsed answer is a plain object, so a returned `Session`,
`WebhookEndpointWithSecret`, `SetupIntentSession` or `ShareLink` prints every member, its secret
included: that is this SDK's divergence from the contract's rule that no SDK prints a field the
model marks secret.

`sessionToken` also takes a function, called at each read, for a token kept by other means.

### The user a call acts as

A publishable key belongs to an organization rather than to a person, so the person a call acts as
is the one its session token was minted for. The engine reports that user, from its mint's
`user_id`, as `userId` in its snapshot, and a client holding it knows whom it acts as:

```ts
const mountaya = new Mountaya({ credential: { publishableKey: "pk_…", sessionToken: session } });

// true under a token minted for a user, false under one minted without `user_id` (the studio
// then offers no writes), undefined where the client is not told.
mountaya.transport.actsAsMember;
```

Where the person changes (a sign-in, an account switch, a sign-out), mint for the new person: the
client stays the same object. Its `credentialScope`, which keys a query cache, names the user the
engine reports, so one page that switches account serves nobody what the person before them read;
a refresh for the same person evicts nothing, and an answer read under the key alone is never
served to a reader holding a session. A token held as a string keys the cache by the token itself,
and one held as a function by its presence alone, since the client is not told whom either names.

Until the engine's first token lands, the scope names a session and not yet its user, and
`credentialScopePending` is true. That token refines the scope of the same credential rather than
replacing it, so a cache holds its reads until the flag turns false and keys each read once, under
the user the token names. Holding them costs nothing, since a request made before waits for that
token anyway. `@mountaya/client-react` does so for every read it makes. `subscribeCredentialScope`
tells a listener each time the scope or its pending flag moves, which is when `actsAsMember` is
worth reading again.

### Keeping the secret key out of your bundle

`@mountaya/client/browser` does not export the secret-key credential at all: its `Mountaya` and
its `MountayaTransport` take `BrowserClientOptions`, where `{ secretKey }` is a type error. Import
from it in every browser bundle, a worker's included.

```ts
import { Mountaya } from "@mountaya/client/browser";
```

And if a bundler resolves the Node entry into a page anyway, constructing a client with an `sk_`
where `window` and `document` exist throws `MountayaConfigurationError` rather than shipping the
key, and so does constructing one in a React Native application, whose bundle every device that
installs it holds and which resolves no browser entry. A worker holds neither, so the browser
entry is a worker's defence.

The package declares no `browser` export condition that would hand a bundler the browser entry
under the root specifier, because every condition it publishes is one no toolchain sets on its
own. `browser` is one several set by default, for a client build and for some server renders and
test environments as well, so it would swap the entry, and take away the secret-key credential a
server mints with, wherever a toolchain chose to set it rather than where you asked. Import
`@mountaya/client/browser` by name in a page's bundle instead: the choice is then yours, and a
type error says where it was missed.

## Errors

Every failure is a typed class. A `402` says something about the organization's agreement:

```ts
import {
  MountayaBillingError,   // 402: a product the organization does not hold, or billing details to complete.
  MountayaForbiddenError, // 403: a missing scope, another organization, a calling page or a role not allowed.
  MountayaRateLimitError, // 429: a limit or a monthly allowance is spent, or a ceiling (LIMIT_REACHED) is reached.
} from "@mountaya/client";

try {
  await mountaya.studio.itineraries.postItinerary({
    body: { activity_id, is_private: true, name: "Tour du Mont Blanc" },
  });
} catch (error) {
  if (error instanceof MountayaBillingError) {
    return showAgreementNotice(error);
  }
  throw error;
}
```

A 402 is answered by changing the agreement or its billing details, not in code: its message names
the fact in the API's words, and where each remedy is taken. A product of the agreement is changed
with Mountaya ([talk to us](https://mountaya.com/en/contact/)), and a missing payment method is
added, or an invoice still owed paid, in the organization's billing settings. Its entry carries
`PAYMENT_REQUIRED`, which `PAYMENT_REQUIRED_CODE` names. On the Data API it is also how a
self-serve organization is refused that has no payment method on file, or that still owes invoices
its payment method could not pay, which keep its subscription from opening.

A `429` names its wait in `Retry-After`. A per-minute limit names the seconds left in its
minute, which the client waits out within the call's budget before it asks again
([Retries](#retries)). A spent daily bound names the seconds until the next UTC day, and a spent
monthly allowance the seconds until the organization's next billing period begins. No budget waits
for either: the error arrives at once, and retrying it yourself before then is refused again. Read
`error.retryAfter` and stop calling the surface until it has passed.

A ceiling is a `429` too, told apart by its code: `error.hasCode("LIMIT_REACHED")`. It is the seats,
the published itineraries or the published zones the agreement allows, the invitations an
organization may have waiting at once, or the itineraries a personal space keeps, and
`error.metadata` names it as `{ limit, allowed, used }`. It names no wait, so `error.retryAfter` is
undefined, and the client never repeats it: free a place, or change the agreement with Mountaya.

A `412` is a `MountayaPreconditionFailedError`: a conditional write whose `ifMatch` names a tag
the resource no longer carries ([Concurrency](#concurrency)). Two `409`s answer a write's
`Idempotency-Key` rather than the write, and each raises a `MountayaConflictError` of its own
([Idempotency](#idempotency)): one coded `IDEMPOTENCY_KEY_IN_USE`, which the client asks again
itself until its wait budget is spent, is a `MountayaIdempotencyKeyInUseError`, the first request
still running; one coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` is a
`MountayaIdempotentAnswerUnavailableError`, which says the opposite of every other `409`: the
write was made, so re-read the resource rather than sending it again.

Where a thrown value may come from a second copy of this package (resolved once as ESM and once
as CJS, or installed twice), `instanceof` answers false against the other copy's classes.
`isMountayaError` and `isMountayaApiError` classify by the name each class declares instead: the
first answers for every failure this package raises, and the second for a failure the platform
answered, which carries `status`, `code` and `errors`.

Every API error carries `status`, `errors` (the platform's own messages) and `code`. An entry
about one field says which: on REST and the Tile API as `path`, from the root of the request
(`["request", "body", "name"]`), and on the Data API as `extensions.path`, from the root of the
input (`["input", "waypoints", 0]`). Where the response sends one, an API error also carries
`metadata`, the envelope's `extensions.metadata` as sent: a `409` refused by a collaborator's lock
names the member holding it. It carries the answer's `requestId` and `rateLimit` too
([Request ids](#request-ids), [Rate limits](#rate-limits)), and `retryAfter`, the whole seconds
its `Retry-After` named, whatever its status.

```ts
import { isMountayaApiError } from "@mountaya/client";

try {
  await mountaya.studio.itineraries.postItineraryPublication({ itinerary_id });
} catch (error) {
  const holder = isMountayaApiError(error) ? error.metadata?.holder : undefined;
  if (typeof holder === "object" && holder !== null && "id" in holder) {
    console.warn(`A collaborator holds the lock: ${String(holder.id)}`);
  }
}
```

Every class of the family is built as `(message, status, errors, details)`, where `details` is an
`ApiErrorDetails` (`etag`, `idempotencyKey`, `metadata`, `rateLimit`, `requestId`,
`retryAfter`), and `errorForStatus` picks
the class a status maps to, which is what a test double answering as the API would writes:

```ts
import { errorForStatus, MountayaRateLimitError } from "@mountaya/client";

const limited = errorForStatus("getItinerary: 429 RATE_LIMITED", 429, [], { retryAfter: 30 });
console.log(limited instanceof MountayaRateLimitError); // true
```

An error's message is written for the log line it ends up in: the call, the status, the code and
the platform's message (`getItinerary: 403 FORBIDDEN Access is forbidden.`), then, for a `401`,
`402`, `403`, `412` or `429`, the step to take next, and the request id where the answer named
one. `MountayaConnectionError` is a failure with no
answer from the API behind it: the network, an attempt with no response within `timeoutMs`, an
event stream that delivered nothing for its stall window, or a body that broke off. A success
whose body does not decode, which something on the network path sent in the API's place, is an
answer all the same, and raises the base `MountayaApiError` with its status, its request id and
the parse failure as its `cause`. A call you abort rejects with your signal's own reason, never
wrapped, wherever it was waiting.

A Data API failure answered with an error status climbs the same ladder. A failure carried by a
`200`, whose body's `errors` say the operation did not happen, raises `MountayaDataError`, which
extends the same base.

## Retries

On by default: two retries with exponential backoff and full jitter, on `429`, `502`, `503`,
`504` and network failures, an attempt that timed out among them, and on a `409` whose
`Idempotency-Key` is still in use. A `429` is repeated whatever the operation, but one coded
`LIMIT_REACHED`, a ceiling no wait lifts, is never repeated; the others where
the operation declares itself idempotent or the request carried a key, which every write does
([Idempotency](#idempotency)). A `4xx` that is a statement about your request is never repeated,
a `412` least of all.

`Retry-After` is read as whole seconds or as an HTTP date, and replaces the schedule: the wait is
the seconds it names plus up to a second of jitter, so the clients one second refused do not all
come back in the same millisecond. Every wait of a call comes out of one budget, `maxWaitMs`, a
minute by default: a wait that does not fit what the waits before it left is not taken, and the
answer that asked for it rejects as the error its status maps to, which on a `429` is
`MountayaRateLimitError` carrying `retryAfter`, for you to schedule the retry from.

The policy is set per client, and any member of it per call:

```ts
const client = new Mountaya({
  credential: { publishableKey: "pk_…" },
  retry: { maxRetries: 3, baseDelayMs: 500, maxDelayMs: 30_000, maxWaitMs: 120_000 },
});

// A search box re-querying on every keystroke wants no retries; the client's delays stay.
await client.studio.itineraries.getItineraries(
  { query: { limit: 5 } },
  { retry: { maxRetries: 0 } },
);
```

A member that cannot work throws `MountayaConfigurationError` where it is given, naming the
member and the value: at construction for a client's policy, and before anything is sent for a
call's.

## Idempotency

Every write (a `POST`, a `PATCH` or a `DELETE`) but `postSession`, `postOrganizationLookup` and
the two collaboration signals, `postItineraryCollab` and `postZoneCollab`, which a repeat
restates, sends an `Idempotency-Key`, the same on every attempt of one call. The API answers a key it has
seen with the answer it stored rather than run the write again, so a write whose answer was lost
to a dropped connection, a `502`, a `503` or a `504` is asked again safely, and a delete asked
again is answered with the `200` the first one was. The client draws the key from the runtime's
cryptographic random source before the first attempt; a runtime with none sends no key, and its
writes are then repeated only where the operation declares itself idempotent. An operation that
declares no key sends none, a key you pass it included.

Every error a write that sent a key raises carries it as `error.idempotencyKey`, whatever the
error: a dropped connection, a `5xx` and a body that broke off do not say the write was not made.
Send the same call again with that key, never a new one, and the write is made once; the
`onResponse` hook is told `replayed: true` of an answer the API kept for the key and gave again.

A caller that asks again itself, after a page reload or from a queue, passes the key it used the
first time:

```ts
await mountaya.studio.itineraries.postItinerary(
  { body: { activity_id, is_private: true, name: "Tour du Mont Blanc" }, idempotencyKey },
);
```

A key is held for 12 hours. The same key with another request is a `400`, and the same key while
its first request is still running is a `409` coded `IDEMPOTENCY_KEY_IN_USE`, which the client
asks again itself, waiting at least the second the answer names each time, for as long as the
call's `retry.maxWaitMs` lasts: those repeats ask whether the first request has finished, so
`retry.maxRetries` does not count them. Once the budget is spent it raises
`MountayaIdempotencyKeyInUseError`; send the same call again with its `idempotencyKey` once its
`retryAfter` has passed. Every error carries the `retryAfter` its answer named, a `503` the API
knows the end of among them. A
`5xx` answered before the write was made keeps nothing, so a write asked again after one runs
again.

A write whose first answer cannot be given again, because it was too large to keep whole or
because the request failed with a `5xx` after the write was made, is answered on every repeat of
its key with a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. The client never asks again on it,
since every repeat is answered the same way, and raises `MountayaIdempotentAnswerUnavailableError`:
the write was made, and its `answer` carries what the first answer said: its `status`, and its
`location` and `etag` where it carried them. Re-read the resource, at `answer.location` where the
write created one, rather than sending the write again under a new key, which would make it
twice:

```ts
import { MountayaIdempotentAnswerUnavailableError } from "@mountaya/client";

try {
  await mountaya.studio.itineraries.postItinerary({
    body: { activity_id, is_private: true, name: "Tour du Mont Blanc" },
    idempotencyKey,
  });
} catch (error) {
  if (error instanceof MountayaIdempotentAnswerUnavailableError) {
    // The write was made: read what it made rather than making it again.
    const { location } = error.answer;
    if (location !== undefined) {
      await reloadFrom(location);
    }
  }
}
```

## Concurrency

A resource a write can be made conditional on carries its `etag`: an itinerary, a zone, a
collection, an organization and its settings, a publishable key and the AI provider
configuration. Send it back as `ifMatch`, and the write lands only if nobody changed the resource
since you read it:

```ts
import { MountayaPreconditionFailedError } from "@mountaya/client";

const { data: itinerary } = await mountaya.studio.itineraries.getItinerary({ itinerary_id });

try {
  await mountaya.studio.itineraries.patchItinerary({
    body: { name: "Tour du Mont Blanc, reversed" },
    ifMatch: itinerary.etag,
    itinerary_id,
  });
} catch (error) {
  if (error instanceof MountayaPreconditionFailedError) {
    // Somebody changed it since: read it again, and decide what the write should be now.
  }
}
```

The tag is sent exactly as given, on every attempt, and the client never sends one you did not
name: a write without one replaces what is there. A stale tag is a `412`, which is never repeated,
and its `etag` is the tag the resource carries now: read the resource again before you name it.
An itinerary's tag moves with every write to anything under it, its segments, waypoints and
publication included, since its read answers them all.

## Rate limits

The Data API and the Tile API describe the limits an answer was counted against in its
`RateLimit-Policy` and `RateLimit` fields. `minute`, and `month`, the monthly allowance unless an
agreement leaves it unlimited, hold the organization's own clients and, on the Tile API, Mountaya's hosted embed.
`address` is the bound on one client IP address, which on the Tile API a key with no session
token, the hosted embed and a share token are held to, and on both APIs a session token minted for
`studio-embedded` without `user_id`. `member` and `studio-embedded` are the bounds a session token
minted for `studio-embedded` naming a member is held to, its member's and its organization's.
`share` is the bound every share link of one organization shares, on the Tile API. The client
reads them into `rateLimit`, a list of policies each with its `quota`, its `windowSeconds`, what
is `remaining` and the `resetSeconds` until its window resets, and reports it on every error and
to the `onResponse` hook, which is told of every answer:

```ts
const mountaya = new Mountaya({
  credential: { publishableKey: "pk_…", sessionToken },
  onResponse: ({ operationId, rateLimit, requestId, status }) => {
    const minute = rateLimit?.policies.find(({ name }) => name === "minute");
    if (minute?.remaining === 0) {
      console.warn(`${operationId} (${status}, request ${requestId}) spent the minute`);
    }
  },
});
```

The state is for observing, never for steering: the client delays no request on it, since an
organization's figures are its agreement's, and a fault the hook throws changes nothing the call
answers. The Map Studio API sends neither field; its own limits (reads under a key, imports and
previews, routed writes, agent runs, collaboration signals, stream opens, invitations, minting)
answer a `429` with `Retry-After` all the same. `parseRateLimit` reads the two fields off an
answer the client did not make, a tile a map library fetched for instance.

## Request ids

Every answer names its request in `X-Request-Id`, the id the API recorded it under and the one
thing to quote to support. An error the API answered carries it as `requestId`, its message ends
on it, and `onResponse` is told it for every answer, a success's included. A failed stream open
carries it as a failed request does. A `MountayaConnectionError` carries none, since no answer
came.

## Timeouts

Each attempt waits for its response for the client's `timeoutMs`, 30 seconds by default, or for
the operation's own budget plus five seconds where that is longer: an import, which the API may
spend up to 55 seconds on, is not abandoned while the API is still running it, and a Data API
call, which the API spends up to 30 seconds on, waits 35. A call's own `timeoutMs` stands over
both, longer or shorter:

```ts
await mountaya.studio.itineraries.getItinerary({ itinerary_id }, { timeoutMs: 5_000 });
```

The budget bounds each attempt's wait for a response, not the retry sequence and not the body:
a large export still arriving is not cut off, and only the call's `signal` ends it. An attempt
that reaches it fails as a `MountayaConnectionError` that says so, and is retried where the call
is safe to repeat. It bounds a wait for the first session token too.

## Reading a whole listing

Every listing of what an organization or its members create is served a page at a time, by an
opaque cursor: a call names its page size as `limit` (1 to 100, 50 by default), and the answer
names the cursor of the next page at `extensions.metadata.pagination.next_cursor`, null on the
last. `paginate` reads such a listing to its end and answers its rows one at a time:

```ts
import { paginate } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

const members = [];
for await (const member of paginate(new MountayaAdmin(mountaya).members.getOrganizationMembers, {
  organization_id,
})) {
  members.push(member);
}
```

It takes a method of the client and that method's own arguments, filters and `sort` included,
and each row is typed as the method's own. Every request carries those arguments unchanged, since
a cursor is bound to the filters and the order it was issued under. A page is requested only once
the rows before it are read, so a loop that stops early leaves the remaining pages unrequested,
and a `cursor` under `query` starts the walk where an earlier one stopped. The walk ends on a page
whose `next_cursor` is null, however long the listing is; a page that holds no row and names a
cursor is followed all the same, since the rows after it may be ones the API left out of it:

```ts
const controller = new AbortController();

const firstHundred = paginate(
  mountaya.studio.itineraries.getItineraries,
  { query: { organization_id, sort: "-updated_at" } },
  { maxPages: 4, pageSize: 25, signal: controller.signal },
);
```

- `pageSize` is how many rows a request asks for, from 1 to 100. It defaults to 50.
- `maxPages` caps the requests one walk makes, for a reader who wants at most that much. A walk
  that reaches it ends with no error and the rest unread. Left out, the walk reads to the last
  page.
- `retry`, `signal` and `timeoutMs` are a call's own, and every request of the walk is made under
  them. Once the signal aborts, the walk requests no further page and rejects with the signal's
  reason.

A listing that names a cursor the walk has already followed would be read again without end, so
the walk rejects with `MountayaApiError` there rather than answer part of a listing as the whole.
A free function takes its transport first, so it is passed wrapped:

```ts
import { MountayaTransport, paginate } from "@mountaya/client";
import { rest } from "@mountaya/client/admin";

const transport = new MountayaTransport({
  credential: { publishableKey: "pk_…", sessionToken },
});

const keys = paginate(
  (args: Parameters<typeof rest.getOrganizationPublishableKeys>[1], options) =>
    rest.getOrganizationPublishableKeys(transport, args, options),
  { organization_id },
);
```

What `paginate` answers is an `AsyncIterable`, so `await Array.fromAsync(keys)` collects it in
one expression. The API reads by keyset, so a row whose sort key does not change is neither
skipped nor read twice, though a row a write moves across the cursor may be.

## Uploading a file

`postItineraryPreview` takes either an uploaded file or an external id, depending on the
provider. Pass a `FormData` for the file providers (`gpx`, `geojson`, `kml`, `kmz`, `fit`, `tcx`)
and a plain object for the online ones: the encoding follows the body's type, and `Content-Type`
is left to `fetch` so the multipart boundary survives.

```ts
const form = new FormData();
form.append("provider", "gpx");
form.append("file", file);

const { data } = await mountaya.studio.itineraries.postItineraryPreview({ body: form });
```

## Decoding JSON you already hold

A method decodes its response's timestamps as it answers, and reads null at a member its type marks
required and nullable that the response leaves out. JSON that reaches your program some other way, a
fixture baked into the bundle or a record read back from a cache, passes through no method, and a
cast leaves every timestamp in it a string behind a type that says `Date`, and every such member it
leaves out `undefined` behind a type that says null. `decodeRestSchema` gives it the decoding a
response gets, by the name of the schema it holds:

```ts
import { decodeRestSchema } from "@mountaya/client";

const cached: unknown = JSON.parse(storedItinerary);
const itinerary = decodeRestSchema("ItineraryWithDetails", cached);

// A Date, as `getItinerary` answers one. Under a cast this line throws.
console.log(itinerary.created_at.getTime());
```

The name is a key of `RestSchema.components["schemas"]`, and the result is typed as that schema.
It decodes and does not validate: JSON from a source you do not trust is yours to check first.
For a list, decode each member:

```ts
const itineraries = storedItineraries.map((entry) =>
  decodeRestSchema("ItineraryWithDetails", entry),
);
```

## Event streams

A collaboration feed and an agent run's events are `text/event-stream` operations, which have no
end for a request to read to: the client refuses them as methods, before anything is sent. Open
them from `@mountaya/client/events`, which reads a stream frame by frame over the client's own
credential and fetch, resumes it after a position, and reports how it closed:

```ts
import { createAgentTransport } from "@mountaya/client/events";

const agent = createAgentTransport(mountaya.transport);
const { runId } = await agent.startRun({
  message: "Plan a two-day loop from Chamonix.",
  organization_id,
});

let lastEventId: string | undefined;
const close = agent.subscribe(runId, {
  onClose: (reason) => console.log(`closed: ${reason}`),
  onError: (error) => console.error(error),
  onFrame: ({ event, id }) => {
    lastEventId = id ?? lastEventId;
    console.log(event.type);
  },
  onLastEventId: (position) => {
    lastEventId = position;
  },
});
```

To resume after a drop, open again with `{ lastEventId }` as the third argument, and the stream
replays what followed that position. `createCollabTransport` reads an itinerary's, a zone's or an
organization's collaboration feed the same way; its `onError` says whether reopening can help,
with `terminal`. Each of them needs a session token beside the publishable key, and acts as the
user it names; an open waits for a token a `SessionTokenEngine` has on its way.

A stream ends with the credential it was opened with: the API ends it when the session token
expires or the key is revoked. Both transports close such a stream with the reason `reconnect`,
and so a close at or after the expiry of the token the open carried: open it again at once, from
the last event id, with the token the client holds then. A `401` on that open is the credential
gone, which reopening repeats.

## Receiving webhooks

Mountaya delivers each change an organization's webhook endpoints subscribe to as a signed `POST`
to the endpoint's URL. `constructWebhookEvent` of the admin unit verifies the delivery's
`Mountaya-Signature` with the endpoint's signing secret and answers the event, typed by its `type`,
so comparing the type narrows `data` to what it carries:

```ts
import {
  constructWebhookEvent,
  MountayaWebhookSignatureError,
  type WebhookEvent,
} from "@mountaya/client/admin";

export const POST = async (request: Request): Promise<Response> => {
  let event: WebhookEvent;
  try {
    event = await constructWebhookEvent(
      await request.text(),
      request.headers.get("Mountaya-Signature"),
      webhookSecret,
    );
  } catch (error) {
    if (error instanceof MountayaWebhookSignatureError) {
      return new Response(error.reason, { status: 400 });
    }
    throw error;
  }

  switch (event.type) {
    case "organization.member.updated":
      // The membership as it is now, and the role it held before the change.
      console.log(event.data.object.role, event.data.previous_attributes?.role);
      break;
    case "collection.deleted":
      console.log(`collection ${event.data.object.id} deleted`);
      break;
  }

  return new Response(null, { status: 204 });
};
```

Pass the body exactly as it arrived, before any JSON parser reads it: the signature covers those
bytes, and a body parsed and written out again is another string, which does not verify.
`await request.text()` hands over that body in a runtime built on `Request`; in Express,
`express.raw({ type: "application/json" })` hands the route a `Buffer`, which is a `Uint8Array` and
is verified as it is. The secret is the endpoint's, `whsk_` included, answered once by
`postOrganizationWebhookEndpoint` under `webhooks` of `MountayaAdmin`: keep it on the server that
receives the deliveries, the one place this function runs.

A delivery is refused with `MountayaWebhookSignatureError`, whose `reason` says why: `missing-header`,
`malformed-header`, `signature` where no `v1` of the header matches, and `timestamp` where the
signature verifies and was made further from your clock than the tolerance, 300 seconds either way
unless you pass `{ toleranceSeconds }`. Answer it with a `400`. While a rotated secret overlaps its
successor the header carries a `v1` for each, and either secret verifies.

Your clock is the machine's wall clock unless you pass `{ now }`, the instant to judge the
timestamp by: a receiver that keeps a clock of its own hands it over, and a test pins the time
with it rather than faking the system's.

```ts
import { constructWebhookEvent } from "@mountaya/client/admin";

// A delivery recorded at a known instant, verified at it.
const event = await constructWebhookEvent(recordedBody, recordedSignature, webhookSecret, {
  now: new Date("2026-11-14T09:12:49Z"),
});
```

The event's instants are `Date`s, and a member its type marks required and nullable that the
delivery leaves out is null, as a method answers them; `data.previous_attributes` holds only what
was sent. Mountaya delivers an event at least once and in no set order, so keep what you act on
keyed by `event.id`, and answer with a `2xx` within 10 seconds, before any slow work: an attempt
that is not answered in time is repeated. An event of a type a newer contract added is answered with
the type it arrived with, which reaches the `default` of a `switch` over the types this release
knows. `WebhookEvent<"zone.updated">` names the event of one type, and `RestSchema` of the default
entry keeps the contract's envelope, whose `type` is not tied to its `data`, as
`getOrganizationWebhookEvents` lists it.

Endpoints, past events and their deliveries are managed under `webhooks` of `MountayaAdmin`, which
takes the `management` scope and a session token beside the key.

## Other options

```ts
new Mountaya({
  credential: { publishableKey: "pk_…" },
  language: "fr",          // Accept-Language, `*` where left out; the platform localizes its messages
  timeoutMs: 30_000,       // per attempt, until the response arrives
  baseUrls: { rest: "http://localhost:8080" },
  // A relative base is supported too: "" for same-origin, "/api" behind your own gateway.
  fetch: myInstrumentedFetch,
});
```

A Data API call takes its own `timeoutMs` beside `select`, as every call does beside `retry`
([Timeouts](#timeouts)). Each option is checked at construction and refused by name with the
value; `ClientOptions` states every range.

A `fetch` of your own that reads the response it hands back, to log it or to cache it, reads a
clone (`response.clone()`): a body already read cannot be read again.

### The default hosts

| Surface | Default |
| --- | --- |
| `rest` | `https://api.mountaya.com` |
| `tiles` | `https://tiles.mountaya.com` |
| `data` | `https://data.mountaya.com` |

Pass `baseUrls` to point any surface somewhere else, a local stack or a proxy, one surface at a
time. A path or `""` is read against the page's own origin, `location`, which a `<base>` element
does not move; where no page names an `http` or `https` origin, as in Node, a path or `""` is
refused with a `MountayaConfigurationError` as the client is built: pass an absolute address there.

### Persisted queries

Data API calls send a SHA-256 hash of the query document rather than the document, and upload
the document only when the platform answers that it has not seen that hash yet. There is nothing
to configure. The first call for a given document costs two requests against the per-minute
limit, and every call after it costs one small one. Where `crypto.subtle` is unavailable (a page served
over plain HTTP, or React Native without a polyfill) the document is sent in full.

## Tree-shaking

Every operation is also a free function, so importing one pulls in the transport and nothing
else. The core's are `rest` of the package root, and the admin unit's are `rest` of
`@mountaya/client/admin`:

```ts
import { MountayaTransport, rest } from "@mountaya/client";

const transport = new MountayaTransport({ credential: { publishableKey: "pk_…" } });
const { data } = await rest.getItineraries(transport);
```

`MountayaTransport.request` makes a call this client does not bind, under the same credential,
retry policy and error classes. It decodes to a `Date` only the instants its `dates` names, a
`DateMask` such as `{ data: { created_at: true } }`, and reads what the call declares off its
`RequestArgs`: `requiresSecretKey: true` on a call a secret key authenticates,
`takesNoCredential: true` on one that takes none (a secret key is refused on a call that states
neither), `actsAsMember: true` on one that acts as a member, `takesIdempotencyKey: true` on a
write that sends a key, and `serverBudgetMs` where the operation states its own budget.

## Rendering maps

This package is transport only: it never renders anything and never depends on a map library.
For MapLibre GL JS rendering, use `@mountaya/elements`, which takes this package as a peer for its
types and authenticates MapLibre's own tile requests through a `transformRequest` factory.

## Troubleshooting

### A call rejects with `MountayaConfigurationError` before any request is sent

The client reads what each operation declares and refuses a credential that cannot meet it. The
message states the rule and opens with the operation it refused:

- **It "requires a session token beside the publishable key".** Every Data API operation requires
  one, and so does each Map Studio operation the message names. Mint a token on your server
  ([Minting a session token](#minting-a-session-token)) and pass it as `sessionToken`. Where the
  message says the call acts as a member, mint it with `user_id` set to the user it acts as.
  Where it says the engine holds none, its last mint failed, and the error's `cause` is that
  failure.
- **It "does not take a secret key".** A secret key authenticates `postSession` and nothing else.
  Keep one client with `{ secretKey }` on the server that mints, and make every other call
  through a second client built with `{ publishableKey, sessionToken }`, as
  [the program above](#a-program-you-can-run) does.
- **It "acts as the user its session token was minted for", under a token "minted without
  user_id".** The engine's last mint was made without `user_id`: mint with `user_id` set to the
  person signed in ([The user a call acts as](#the-user-a-call-acts-as)).
- **It names `idempotencyKey` or `ifMatch`.** The value is empty or holds a character no request
  header carries: pass the key as you drew it, and the `etag` as the API wrote it.
- **It "answers an event stream".** A collaboration or agent stream is opened from
  `@mountaya/client/events` ([Event streams](#event-streams)).

A call is refused the same way, naming its operation, where its path would not reach the route it
is written for (an identifier that is empty, `.` or `..`) or where its body is one
`JSON.stringify` refuses.

### Constructing a client throws that the credential "carries no publishableKey"

The key reads as absent: it is missing, or empty or whitespace alone, which is what an unset
environment variable leaves (`process.env.MOUNTAYA_PUBLISHABLE_KEY ?? ""`). Set the variable, and
pass the value your organization was issued.

### A `401` from a client that worked a few minutes earlier

A session token expires, and `postSession` answers its `expires_at` beside it. A token passed as a
string is the one the client sends for its whole life, so every call after that instant rejects
with `MountayaAuthenticationError`. Pass a `SessionTokenEngine` as `sessionToken` and hold it
subscribed ([Following a session token that rotates](#following-a-session-token-that-rotates)).
A `401` on a first call is the other cause its message names: a key the API does not know, or one
that is rotated or disabled.

### A `401` on every write, under a session token that reads fine

The token was minted without `user_id`. Every operation that acts as a member (each write, the
streams, each read under `/v1/me`) requires a token naming one, and a token minted without `user_id`
is a `401` there, however fresh. Mint the token with `user_id` set to the person signed in
([Minting a session token](#minting-a-session-token)). A `403` there is that person lacking the
role the call asks.

### A `412` on a write that sent `ifMatch`

The resource changed since the `etag` the write names was read, by somebody else or by another
write of yours: every write to an itinerary's segments and waypoints moves the itinerary's tag.
Read the resource again and send its new `etag` with the write you still mean to make. The client
never repeats a `412` on its own.

### A field reads `undefined` on a result that arrived

One surface's shape is being read on another's result, and
[What a method resolves to](#what-a-method-resolves-to) states both. A Map Studio or Tile API
method resolves to an envelope, so an itinerary's name is at `result.data.name`. A Data API method
resolves to the operation's own field, so `result.routes` is the routes and `result.data` is
`undefined`.

### A `403` on an operation the key should reach

`MountayaForbiddenError` is a scope the key does not carry, a resource outside the key's
organization, a calling page the organization does not allow, or a member without the role the call
asks. A product the organization does not hold is a `MountayaBillingError` instead, and a ceiling a
`MountayaRateLimitError` coded `LIMIT_REACHED`. The scope an operation needs is named in its doc comment, which an
editor shows on hover: `mountaya.studio.itineraries.getItinerary` and
`rest.getItinerary` both name the `publishing` scope, and the `studio-embedded` scope that includes
it. Enable that scope on the key: `tiles`, `data` and
`management` open the Tile API, the Data API and the account, and of the Map Studio's other
operations a read takes `publishing` and one that acts as a member takes `studio-embedded`.

A request a browser sends names its page, and the API accepts a publishable key only from a page
the organization's allowed domains list, before it reads the key's scopes. So a `403` on every
call of a page, whatever its scope, names the page: list its host under
**Organization → Security** in the Mountaya app, and `localhost` with its port, such as
`localhost:5173`, while you develop. Under an agreement, Mountaya lists the sites, so
[tell us](https://mountaya.com/en/contact/) each host, and an owner or admin adds
`localhost` entries there themself. A request from your server names no page
and is never refused for it.

### A `402` on an operation whose scope the key carries

The organization's agreement does not cover the product the scope belongs to, and the API checks
the product before the key's scopes, so it answers a `402` where a missing scope alone is a
`403`. Enabling a scope on the key does not lift it: it clears once the organization's agreement
covers the product. [Talk to us](https://mountaya.com/en/contact/). On the Data API, an
organization billed by card is refused the same way while no payment method is on file, and the
error's message says so: adding one in the organization's billing settings lifts it.

### `error instanceof MountayaApiError` is false for an error this client threw

A second copy of the package is loaded, resolved once as an ES module and once as CommonJS, or
installed twice, and each copy has its own classes. `npm ls @mountaya/client` shows a second
install. `isMountayaError` and `isMountayaApiError` answer the same for an error from either copy.

### Constructing a client throws that a credential member holds a character no request header carries

A request header carries printable ASCII alone, and the key or the token holds another character:
a line break, a tab or another control character, at either end too (a key read from a file with
its closing line break), or a character past ASCII, a letter such as `é` included. A snippet's
placeholder is the usual one: `"pk_…"` is written with an ellipsis, and the message says so where
it finds one. Pass the value your organization was issued. A client's `language`, a call's
`idempotencyKey` and its `ifMatch` are held to the same rule.

### `constructWebhookEvent` refuses every delivery with the reason `signature`

The bytes it verifies are not the bytes Mountaya signed, or the secret is not the one they were
signed with. A body a framework already parsed and serialized again differs from the one that
arrived, by a space or by the order of its members: read the raw body, as
[Receiving webhooks](#receiving-webhooks) does. The secret is the signing secret of the endpoint
the delivery was sent to, `whsk_` included, and not another endpoint's or one rotated away.

### `constructWebhookEvent` refuses a delivery with the reason `timestamp`

The signature verifies, and was made further from the receiving machine's clock than the
tolerance allows, 300 seconds by default. A delivery a queue held back before it was verified
arrives that way, as does one replayed later: verify a delivery as it arrives, then queue it. Where
the machine's clock is wrong, set it right; pass `{ toleranceSeconds }` only for a clock that is
known to drift.

### Constructing a client throws that a secret key must never reach a browser or a mobile application

The credential is a secret key and the code runs on a page or in a React Native application,
where anyone can read a key out of the bundle. Mint a session token on your server and send that
to the browser or the app. Importing from `@mountaya/client/browser` turns the same mistake into a
type error.

## Exports

Everything below is importable from `@mountaya/client`, which is the default entry point.
`@mountaya/client/browser` offers the same contract with the secret-key credential removed: it
adds `BrowserClientOptions` in its place, and declares its own `Mountaya` and
`MountayaTransport`, which take it. `@mountaya/client/admin` is the admin unit: `MountayaAdmin`,
its operations as free functions under `rest`, every type only they and the webhook events reach,
and webhook receiving. Every name in a table is imported from the entry point its heading names; the
first column says where the package declares it (the kind of module, or the package it is
republished from), not what it is and not a second import path.

<!-- exports:start -->

<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->

#### `@mountaya/client`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `SessionTokenEngine` | `SessionTokenEngineOptions`, `SessionTokenSnapshot` |
| rules | `boundFetch`, `decodeRestSchema`, `defaultBaseUrls`, `errorForStatus`, `isMountayaApiError`, `isMountayaError`, `MountayaApiError`, `MountayaAuthenticationError`, `MountayaBadRequestError`, `MountayaBillingError`, `MountayaConfigurationError`, `MountayaConflictError`, `MountayaConnectionError`, `MountayaDataError`, `MountayaError`, `MountayaForbiddenError`, `MountayaIdempotencyKeyInUseError`, `MountayaIdempotentAnswerUnavailableError`, `MountayaMethodNotAllowedError`, `MountayaNotFoundError`, `MountayaPayloadTooLargeError`, `MountayaPreconditionFailedError`, `MountayaRateLimitError`, `MountayaSelectionError`, `MountayaServerError`, `MountayaTransport`, `paginate`, `parseRateLimit`, `PAYMENT_REQUIRED_CODE`, `SCHEMA_VERSION` | `ApiErrorDetails`, `BaseUrlOverrides`, `BinaryBody`, `ClientOptions`, `CookieCredential`, `Credential`, `DataOptions`, `DataResult`, `DateMask`, `ErrorCode`, `ErrorEntry`, `ErrorMetadata`, `FieldTree`, `IdempotentAnswer`, `MountayaResponse`, `PagedResponse`, `PaginateOptions`, `PublishableCredential`, `RateLimitInfo`, `RateLimitPolicy`, `RequestArgs`, `RequestOptions`, `ResourceKind`, `ResourceRef`, `ResponseReport`, `RetryOptions`, `SecretCredential`, `Selected`, `Selection`, `SelectionValue`, `SessionTokenSource`, `ShareCredential`, `StreamSeam`, `Surface` |
| `geojson` | none | `Geometry` |
| generated from the contract | `data`, `DataSelection`, `rest`, `tiles` | `AcceptedResponse`, `Activity`, `ActivityCapabilities`, `ActivitySlug`, `AgentAwaitingInputEvent`, `AgentBudgetDimension`, `AgentBudgetExhaustedEvent`, `AgentChecksUnmetEvent`, `AgentClientToolManifest`, `AgentCloseInput`, `AgentConfirmInput`, `AgentConfirmRequiredEvent`, `AgentDoneEvent`, `AgentErrorCode`, `AgentErrorEvent`, `AgentManifestUpdateInput`, `AgentMessageDeltaEvent`, `AgentMessageEvent`, `AgentReconnectEvent`, `AgentRun`, `AgentRunCreateParams`, `AgentRunEvent`, `AgentRunEventType`, `AgentRunFeedbackParams`, `AgentRunFeedbackRating`, `AgentRunInputParams`, `AgentRunInputType`, `AgentRunProfile`, `AgentRunReason`, `AgentToolAbandonedEvent`, `AgentToolAbandonedReason`, `AgentToolCallEvent`, `AgentToolCallTarget`, `AgentToolErrorCode`, `AgentToolResultEvent`, `AgentToolResultInput`, `AgentUserMessageInput`, `AnalyzeGeometryResult`, `BadRequestResponse`, `Boundaries`, `CategoryActivities`, `CategoryOverlays`, `CollabChangeAction`, `CollabChangeKind`, `CollabCollectionChangedEvent`, `CollabCursorEvent`, `CollabCursorSignal`, `CollabDraftClearEvent`, `CollabDraftClearSignal`, `CollabDraftUpdateEvent`, `CollabDraftUpdateSignal`, `CollabEntity`, `CollabEntityKind`, `CollabItineraryChangedEvent`, `CollabLock`, `CollabLockAcquiredEvent`, `CollabLockAcquireSignal`, `CollabLockReleasedEvent`, `CollabLockReleaseSignal`, `CollabLockSnapshotEvent`, `CollabMember`, `CollabPosition`, `CollabPresenceJoinEvent`, `CollabPresenceLeaveEvent`, `CollabPresenceSnapshotEvent`, `CollabReconnectEvent`, `CollabSegmentChangedEvent`, `CollabSelectionEvent`, `CollabSelectionKind`, `CollabSelectionRef`, `CollabSelectionSignal`, `CollabSignalParams`, `CollabSignalType`, `CollabStreamEvent`, `CollabStreamEventType`, `CollabWaypointChangedEvent`, `CollabZoneChangedEvent`, `Collection`, `CollectionCount`, `CollectionCreateParams`, `CollectionItinerariesAddParams`, `CollectionItineraryUpdateParams`, `CollectionUpdateParams`, `CollectionZonesAddParams`, `ConflictMetadata`, `ConflictResponse`, `CreatedResponse`, `DataSchema`, `DirectionsResult`, `Elevation`, `ElevationTileSize`, `EmbeddedStudioDefaultProps`, `EmbeddedStudioSafetyRules`, `EmbeddedStudioTheme`, `EmbeddedStudioThemeColors`, `Errors`, `ExportFormat`, `ExportItineraryResult`, `ExportVariant`, `ForbiddenResponse`, `GatewayTimeoutResponse`, `GeocodeResult`, `GeoJSONGeometry`, `GeoJSONGeometryCollection`, `GeoJSONLineString`, `GeoJSONMultiLineString`, `GeoJSONMultiPoint`, `GeoJSONMultiPolygon`, `GeoJSONPoint`, `GeoJSONPolygon`, `HTTPError`, `IdempotentReplayed`, `ImportGranularity`, `ImportProvider`, `ImportRecommendationReason`, `ImportWarning`, `InternalErrorResponse`, `IsochronesResult`, `Itinerary`, `ItineraryCount`, `ItineraryCreateParams`, `ItineraryDirectionsStep`, `ItineraryDuplicateParams`, `ItineraryImportConfirmParams`, `ItineraryImportConfirmSegment`, `ItineraryImportConfirmWaypoint`, `ItineraryImportPreview`, `ItineraryPace`, `ItineraryPaceSegment`, `ItineraryResult`, `ItinerarySegment`, `ItinerarySegmentGroup`, `ItineraryStatus`, `ItineraryUpdateParams`, `ItineraryWaypoint`, `ItineraryWithDetails`, `Language`, `Layers`, `LimitKey`, `ListMetadata`, `LocaleMap`, `Locales`, `ManeuverType`, `MatrixResult`, `NotFoundResponse`, `OkResponse`, `Organization`, `OrganizationLookupParams`, `OrganizationRole`, `OrganizationSettings`, `Overlay`, `OverlayCapabilities`, `OverlayContentType`, `OverlaySupportedCapabilities`, `PaginationMetadata`, `PayloadTooLargeResponse`, `PaymentRequiredResponse`, `PoisResult`, `ProposedCandidate`, `ProposedSegment`, `ProposedWaypoint`, `RangeType`, `ReadSurface`, `RelationToUser`, `ResponseMetadataCreatedPart`, `ResponseMetadataIdempotentAnswer`, `ResponseMetadataLimitReached`, `ResponseMetadataLockConflict`, `ResponseMetadataPatchCollection`, `ResponseMetadataPatchItinerary`, `ResponseMetadataPatchZone`, `ResponseMetadataPostCollection`, `ResponseMetadataPostItinerary`, `ResponseMetadataPostZone`, `RestSchema`, `ReverseGeocodeResult`, `RoadAccessInfo`, `RoadAccessRestrictionType`, `SearchResult`, `SegmentConvertParams`, `SegmentCreateParams`, `SegmentGroupCreateParams`, `SegmentGroupUpdateParams`, `SegmentMode`, `SegmentSplitParams`, `SegmentUpdateParams`, `ServiceUnavailableResponse`, `Session`, `SessionSurface`, `ShareLink`, `SlopeInfo`, `SpeedInfo`, `StreamReconnectReason`, `StudioEntitlement`, `SuccessExtensions`, `SuggestionsResult`, `SurfaceInfo`, `SurfaceType`, `Terrain`, `TerrainGridResult`, `TerrainProfileResult`, `TerrainSamplesResult`, `TerrainTileSize`, `TerrainVariant`, `TerrainVariantAsStyle`, `TerrainVariantAsTiles`, `TerrainVariantConfig`, `TerrainVariants`, `Theme`, `TileLayer`, `TileLayerType`, `TileLegend`, `TileLegendKind`, `TileLegendStep`, `TileSchema`, `TileSource`, `TileSourceSize`, `TileSourceType`, `TooManyRequestsResponse`, `TrailDifficultyInfo`, `TrailDifficultyType`, `UnauthorizedResponse`, `UnitLegend`, `UnitLength`, `UnitPace`, `UnitSlope`, `UnitTemperature`, `WaypointAmenity`, `WaypointContact`, `WaypointCreateParams`, `WaypointIcon`, `WaypointLink`, `WaypointMedia`, `WaypointMode`, `WaypointPhoto`, `WaypointProperty`, `WaypointPropertyFormat`, `WaypointTiming`, `WaypointUpdateParams`, `WayType`, `WayTypeInfo`, `Zone`, `ZoneCreateParams`, `ZoneFeature`, `ZoneLevel`, `ZoneMode`, `ZoneSource`, `ZoneSourceKind`, `ZoneStatus`, `ZoneUpdateParams` |
| the entry point | `Mountaya` | none |

#### `@mountaya/client/admin`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `constructWebhookEvent`, `MountayaAdmin`, `MountayaWebhookSignatureError` | `ConstructWebhookEventOptions`, `WebhookEvent`, `WebhookSignatureFailure` |
| generated from the contract | `rest` | `Address`, `AiCredentialField`, `AiProvider`, `AiProviderCatalog`, `AiProviderConfig`, `AiProviderConfigCreateParams`, `AiProviderConfigEventObject`, `AiProviderConfigUpdateParams`, `AssignableOrganizationRole`, `BillingInfo`, `BillingInfoEventObject`, `BillingInfoField`, `BillingInfoTaxIdParams`, `BillingInfoUpdateParams`, `BillingInterval`, `BillingPricing`, `BillingProduct`, `BillingUnitKind`, `Capability`, `CollectionEventObject`, `CollectionItineraryEventObject`, `CollectionShareLinkEventObject`, `CollectionZoneEventObject`, `Invoice`, `InvoiceEventObject`, `InvoiceStatus`, `ItineraryEventObject`, `ItineraryOrigin`, `ItinerarySegmentEventObject`, `ItinerarySegmentGroupEventObject`, `ItineraryShareLinkEventObject`, `ItineraryWaypointEventObject`, `Membership`, `MeterDimension`, `NotificationPreference`, `NotificationPreferences`, `NotificationPreferencesUpdateParams`, `NotificationPreferenceUpdate`, `NotificationType`, `OrganizationBillingPaymentMethodParams`, `OrganizationBillingProvisionParams`, `OrganizationCreateParams`, `OrganizationEntitlementsEventObject`, `OrganizationEventObject`, `OrganizationInvitation`, `OrganizationInvitationCreateParams`, `OrganizationInvitationEventObject`, `OrganizationMember`, `OrganizationMemberDeletionReason`, `OrganizationMemberEventObject`, `OrganizationMemberUpdateParams`, `OrganizationSettingsEventObject`, `OrganizationSettingsPatchParams`, `OrganizationSubscription`, `OrganizationSubscriptionEventObject`, `OrganizationSubscriptionItem`, `OrganizationSubscriptionSummary`, `OrganizationUpdateParams`, `PaymentMethod`, `PaymentMethodCard`, `PaymentMethodEventObject`, `PaymentMethodSepaDebit`, `Preferences`, `PreferencesUpdateParams`, `PromotionCodePreview`, `PublishableKey`, `PublishableKeyCreateParams`, `PublishableKeyEventObject`, `PublishableKeyScope`, `PublishableKeyUpdateParams`, `ResponseMetadataPostOrganizationInvitation`, `SecretKeyEventObject`, `SessionCreateParams`, `SetupIntentSession`, `SubscriptionCollectionMethod`, `SubscriptionDiscount`, `SubscriptionEndReason`, `SubscriptionStatus`, `TaxId`, `UsageClientName`, `UsageDataPoint`, `UsageDataResourceType`, `UsageDataSurface`, `UsageMetric`, `UsageStatusClass`, `UsageTilePoint`, `UsageTileResourceType`, `UsageTileSurface`, `UserInvitation`, `WebhookAttemptOutcome`, `WebhookDelivery`, `WebhookDeliveryAttempt`, `WebhookDeliveryCreateParams`, `WebhookDeliveryOutcome`, `WebhookDeliveryRecipient`, `WebhookDeliveryTestParams`, `WebhookDeliveryTrigger`, `WebhookDeliveryTriggerKind`, `WebhookDeliveryWithAttempts`, `WebhookDestinationKind`, `WebhookEndpoint`, `WebhookEndpointCreateParams`, `WebhookEndpointDisabledReason`, `WebhookEndpointEventObject`, `WebhookEndpointStatus`, `WebhookEndpointUpdateParams`, `WebhookEndpointWithSecret`, `WebhookEventActor`, `WebhookEventActorType`, `WebhookEventCatalogEntry`, `WebhookEventData`, `WebhookEventObject`, `WebhookEventRelatedObject`, `WebhookEventRequest`, `WebhookEventType`, `WebhookEventWithDeliveries`, `WebhookFailureClass`, `WebhookFailureKind`, `WebhookHealth`, `WebhookHealthDestination`, `WebhookHealthFailure`, `WebhookHealthFigures`, `WebhookHealthGranularity`, `WebhookHealthPoint`, `WebhookHealthWindow`, `ZoneEventObject` |

#### `@mountaya/client/browser`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `SessionTokenEngine` | `SessionTokenEngineOptions`, `SessionTokenSnapshot` |
| rules | `boundFetch`, `decodeRestSchema`, `defaultBaseUrls`, `errorForStatus`, `isMountayaApiError`, `isMountayaError`, `MountayaApiError`, `MountayaAuthenticationError`, `MountayaBadRequestError`, `MountayaBillingError`, `MountayaConfigurationError`, `MountayaConflictError`, `MountayaConnectionError`, `MountayaDataError`, `MountayaError`, `MountayaForbiddenError`, `MountayaIdempotencyKeyInUseError`, `MountayaIdempotentAnswerUnavailableError`, `MountayaMethodNotAllowedError`, `MountayaNotFoundError`, `MountayaPayloadTooLargeError`, `MountayaPreconditionFailedError`, `MountayaRateLimitError`, `MountayaSelectionError`, `MountayaServerError`, `paginate`, `parseRateLimit`, `PAYMENT_REQUIRED_CODE`, `SCHEMA_VERSION` | `ApiErrorDetails`, `BaseUrlOverrides`, `BinaryBody`, `CookieCredential`, `DataOptions`, `DataResult`, `DateMask`, `ErrorCode`, `ErrorEntry`, `ErrorMetadata`, `FieldTree`, `IdempotentAnswer`, `MountayaResponse`, `PagedResponse`, `PaginateOptions`, `PublishableCredential`, `RateLimitInfo`, `RateLimitPolicy`, `RequestArgs`, `RequestOptions`, `ResourceKind`, `ResourceRef`, `ResponseReport`, `RetryOptions`, `Selected`, `Selection`, `SelectionValue`, `SessionTokenSource`, `ShareCredential`, `StreamSeam`, `Surface` |
| `geojson` | none | `Geometry` |
| generated from the contract | `data`, `DataSelection`, `rest`, `tiles` | `AcceptedResponse`, `Activity`, `ActivityCapabilities`, `ActivitySlug`, `AgentAwaitingInputEvent`, `AgentBudgetDimension`, `AgentBudgetExhaustedEvent`, `AgentChecksUnmetEvent`, `AgentClientToolManifest`, `AgentCloseInput`, `AgentConfirmInput`, `AgentConfirmRequiredEvent`, `AgentDoneEvent`, `AgentErrorCode`, `AgentErrorEvent`, `AgentManifestUpdateInput`, `AgentMessageDeltaEvent`, `AgentMessageEvent`, `AgentReconnectEvent`, `AgentRun`, `AgentRunCreateParams`, `AgentRunEvent`, `AgentRunEventType`, `AgentRunFeedbackParams`, `AgentRunFeedbackRating`, `AgentRunInputParams`, `AgentRunInputType`, `AgentRunProfile`, `AgentRunReason`, `AgentToolAbandonedEvent`, `AgentToolAbandonedReason`, `AgentToolCallEvent`, `AgentToolCallTarget`, `AgentToolErrorCode`, `AgentToolResultEvent`, `AgentToolResultInput`, `AgentUserMessageInput`, `AnalyzeGeometryResult`, `BadRequestResponse`, `Boundaries`, `CategoryActivities`, `CategoryOverlays`, `CollabChangeAction`, `CollabChangeKind`, `CollabCollectionChangedEvent`, `CollabCursorEvent`, `CollabCursorSignal`, `CollabDraftClearEvent`, `CollabDraftClearSignal`, `CollabDraftUpdateEvent`, `CollabDraftUpdateSignal`, `CollabEntity`, `CollabEntityKind`, `CollabItineraryChangedEvent`, `CollabLock`, `CollabLockAcquiredEvent`, `CollabLockAcquireSignal`, `CollabLockReleasedEvent`, `CollabLockReleaseSignal`, `CollabLockSnapshotEvent`, `CollabMember`, `CollabPosition`, `CollabPresenceJoinEvent`, `CollabPresenceLeaveEvent`, `CollabPresenceSnapshotEvent`, `CollabReconnectEvent`, `CollabSegmentChangedEvent`, `CollabSelectionEvent`, `CollabSelectionKind`, `CollabSelectionRef`, `CollabSelectionSignal`, `CollabSignalParams`, `CollabSignalType`, `CollabStreamEvent`, `CollabStreamEventType`, `CollabWaypointChangedEvent`, `CollabZoneChangedEvent`, `Collection`, `CollectionCount`, `CollectionCreateParams`, `CollectionItinerariesAddParams`, `CollectionItineraryUpdateParams`, `CollectionUpdateParams`, `CollectionZonesAddParams`, `ConflictMetadata`, `ConflictResponse`, `CreatedResponse`, `DataSchema`, `DirectionsResult`, `Elevation`, `ElevationTileSize`, `EmbeddedStudioDefaultProps`, `EmbeddedStudioSafetyRules`, `EmbeddedStudioTheme`, `EmbeddedStudioThemeColors`, `Errors`, `ExportFormat`, `ExportItineraryResult`, `ExportVariant`, `ForbiddenResponse`, `GatewayTimeoutResponse`, `GeocodeResult`, `GeoJSONGeometry`, `GeoJSONGeometryCollection`, `GeoJSONLineString`, `GeoJSONMultiLineString`, `GeoJSONMultiPoint`, `GeoJSONMultiPolygon`, `GeoJSONPoint`, `GeoJSONPolygon`, `HTTPError`, `IdempotentReplayed`, `ImportGranularity`, `ImportProvider`, `ImportRecommendationReason`, `ImportWarning`, `InternalErrorResponse`, `IsochronesResult`, `Itinerary`, `ItineraryCount`, `ItineraryCreateParams`, `ItineraryDirectionsStep`, `ItineraryDuplicateParams`, `ItineraryImportConfirmParams`, `ItineraryImportConfirmSegment`, `ItineraryImportConfirmWaypoint`, `ItineraryImportPreview`, `ItineraryPace`, `ItineraryPaceSegment`, `ItineraryResult`, `ItinerarySegment`, `ItinerarySegmentGroup`, `ItineraryStatus`, `ItineraryUpdateParams`, `ItineraryWaypoint`, `ItineraryWithDetails`, `Language`, `Layers`, `LimitKey`, `ListMetadata`, `LocaleMap`, `Locales`, `ManeuverType`, `MatrixResult`, `NotFoundResponse`, `OkResponse`, `Organization`, `OrganizationLookupParams`, `OrganizationRole`, `OrganizationSettings`, `Overlay`, `OverlayCapabilities`, `OverlayContentType`, `OverlaySupportedCapabilities`, `PaginationMetadata`, `PayloadTooLargeResponse`, `PaymentRequiredResponse`, `PoisResult`, `ProposedCandidate`, `ProposedSegment`, `ProposedWaypoint`, `RangeType`, `ReadSurface`, `RelationToUser`, `ResponseMetadataCreatedPart`, `ResponseMetadataIdempotentAnswer`, `ResponseMetadataLimitReached`, `ResponseMetadataLockConflict`, `ResponseMetadataPatchCollection`, `ResponseMetadataPatchItinerary`, `ResponseMetadataPatchZone`, `ResponseMetadataPostCollection`, `ResponseMetadataPostItinerary`, `ResponseMetadataPostZone`, `RestSchema`, `ReverseGeocodeResult`, `RoadAccessInfo`, `RoadAccessRestrictionType`, `SearchResult`, `SegmentConvertParams`, `SegmentCreateParams`, `SegmentGroupCreateParams`, `SegmentGroupUpdateParams`, `SegmentMode`, `SegmentSplitParams`, `SegmentUpdateParams`, `ServiceUnavailableResponse`, `Session`, `SessionSurface`, `ShareLink`, `SlopeInfo`, `SpeedInfo`, `StreamReconnectReason`, `StudioEntitlement`, `SuccessExtensions`, `SuggestionsResult`, `SurfaceInfo`, `SurfaceType`, `Terrain`, `TerrainGridResult`, `TerrainProfileResult`, `TerrainSamplesResult`, `TerrainTileSize`, `TerrainVariant`, `TerrainVariantAsStyle`, `TerrainVariantAsTiles`, `TerrainVariantConfig`, `TerrainVariants`, `Theme`, `TileLayer`, `TileLayerType`, `TileLegend`, `TileLegendKind`, `TileLegendStep`, `TileSchema`, `TileSource`, `TileSourceSize`, `TileSourceType`, `TooManyRequestsResponse`, `TrailDifficultyInfo`, `TrailDifficultyType`, `UnauthorizedResponse`, `UnitLegend`, `UnitLength`, `UnitPace`, `UnitSlope`, `UnitTemperature`, `WaypointAmenity`, `WaypointContact`, `WaypointCreateParams`, `WaypointIcon`, `WaypointLink`, `WaypointMedia`, `WaypointMode`, `WaypointPhoto`, `WaypointProperty`, `WaypointPropertyFormat`, `WaypointTiming`, `WaypointUpdateParams`, `WayType`, `WayTypeInfo`, `Zone`, `ZoneCreateParams`, `ZoneFeature`, `ZoneLevel`, `ZoneMode`, `ZoneSource`, `ZoneSourceKind`, `ZoneStatus`, `ZoneUpdateParams` |
| the entry point | `Mountaya`, `MountayaTransport` | `BrowserClientOptions`, `MountayaTransport` |

#### `@mountaya/client/events`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `agentTerminalEventTypes`, `createAgentTransport`, `createCollabTransport`, `decodeAgentFrame`, `decodeCollabFrame`, `MAX_SSE_BUFFER_CHARS`, `openSseStream`, `readEventStream`, `SseBufferOverflowError`, `SseFrameParser` | `AgentEvent`, `AgentInput`, `AgentStreamCloseReason`, `AgentStreamFrame`, `AgentStreamHandlers`, `AgentSubscribeOptions`, `AgentTransport`, `AgentWriteOptions`, `CollabDurableChange`, `CollabEvent`, `CollabSignal`, `CollabSignalResult`, `CollabStreamCloseReason`, `CollabStreamErrorOptions`, `CollabStreamFrame`, `CollabStreamHandlers`, `CollabStreamResource`, `CollabSubscribeOptions`, `CollabTransport`, `EventStreamOutcome`, `FrameHandler`, `OpenSseStreamOptions`, `SseFrame` |

<!-- exports:end -->

## Contributing

This package is generated into and published from
[`mountaya/sdk-typescript`](https://github.com/mountaya/sdk-typescript). Its
`*.gen.ts` files come from the public OpenAPI bundles: open an issue against the schema
rather than a pull request against generated output.

[CONTRIBUTING.md](../../CONTRIBUTING.md) covers the rest: the build order the workspace derives,
the gates `npm run lint` runs, and what the guard tests are guarding.
[CHANGELOG.md](CHANGELOG.md) is what changed. A security issue goes to the address in
[SECURITY.md](../../SECURITY.md), not to an issue.

## Licence

Published under the Mountaya SDK License: source-available, for use with the Mountaya services
while an agreement with Mountaya is in force. The terms are in [LICENSE.txt](LICENSE.txt), with a
French translation in [LICENCE.fr.txt](LICENCE.fr.txt). The Data API is self-serve; the Map Studio API
and the Tile API, which this client also calls, come with a signed agreement.
