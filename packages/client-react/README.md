# @mountaya/client-react

React bindings for [`@mountaya/client`](https://www.npmjs.com/package/@mountaya/client): a provider,
the session-token lifecycle, and query hooks.

It renders nothing and holds no transport. For map rendering, use `@mountaya/elements-react`;
the two are separate packages so a headless React application never pulls a MapLibre peer
it does not load.

```bash
npm install @mountaya/client-react @mountaya/client @tanstack/react-query react
```

npm installs every peer on the line; each is listed because it lands in your lockfile.

## Setup

```tsx
import type { ReactNode } from "react";
import { Mountaya } from "@mountaya/client/browser";
import { MountayaProvider } from "@mountaya/client-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const queryClient = new QueryClient();
const mountaya = new Mountaya({ credential: { publishableKey: "pk_…" } });

export const App = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <MountayaProvider client={mountaya}>{children}</MountayaProvider>
  </QueryClientProvider>
);
```

Every chunk of `@mountaya/client-react` is marked `"use client"`, so a React Server Components
application can import from it inside a server tree without writing a wrapper module first.
The hooks still run on the client, as hooks do: the directive is how the bundler is told
that, instead of reporting it against your file. A Server Component that has to call one of
this package's functions imports it from `@mountaya/client-react/query`, which carries no
directive (see [Prefetching on the server](#prefetching-on-the-server)).

## Queries

A resource hook reads one resource by its id and answers its record:

```tsx
import { isMountayaApiError } from "@mountaya/client";
import { useItinerary } from "@mountaya/client-react";

const Itinerary = ({ itineraryId }: { itineraryId: string }) => {
  const { data, error, isPending } = useItinerary(itineraryId);

  if (isPending) return <Spinner />;
  if (error) {
    // The platform's own sentence where it answered; a timeout or a dropped connection has none.
    const message = isMountayaApiError(error) ? error.errors[0]?.message : error.message;
    return <ErrorBanner message={message} />;
  }

  return <h1>{data.name}</h1>;
};
```

The resource hooks are `useItinerary`, `useItinerarySpecification`, `useCollection`,
`useCollectionSpecification`, `useZone`, and the two catalogs, `useActivities` and `useLayers`.
Each takes TanStack's options last, and its `select` projects the record:
`useItinerary(itineraryId, { select: (record) => record.name })` answers a string.
`useItinerary(itineraryId, { surface: "published" })` reads the last publication rather than
the draft.

A listing hook reads a listing a page at a time, filtered and sorted by the query it is given,
and answers the rows of every page read so far:

```tsx
import { useItineraries } from "@mountaya/client-react";

const Published = () => {
  const { data, fetchNextPage, hasNextPage } = useItineraries({
    sort: "name",
    status: "published",
  });

  return (
    <ul>
      {data?.map((itinerary) => <li key={itinerary.id}>{itinerary.name}</li>)}
      {hasNextPage ? (
        <li>
          <button onClick={() => void fetchNextPage()} type="button">
            More
          </button>
        </li>
      ) : null}
    </ul>
  );
};
```

The listing hooks are `useItineraries`, `useCollections` and `useZones`. `hasNextPage` says
whether the listing goes on and `fetchNextPage` reads the next page; `select` is handed the rows.
`useCollections({ itinerary_id })` lists the collections holding one itinerary, and
`useCollections({ zone_id })` those holding one zone. `mountayaInfiniteQueryOptions` reads any
other listing that pages, `getOrganizationMembers` for instance, as TanStack's infinite query.

`error` is typed as `MountayaError`, the family every failed call belongs to: a timeout or a
dropped connection arrives as `MountayaConnectionError` and a read whose id is missing as
`MountayaConfigurationError`, and neither carries `status` or `errors`. `isMountayaApiError`,
from `@mountaya/client`, narrows to a failure the platform answered, and the typed classes
narrow without a cast:

```tsx
if (error instanceof MountayaForbiddenError) return <AccessNotice />;
if (error instanceof MountayaBillingError) return <AgreementNotice />;
```

A `402` states a fact about the organization's agreement: the organization does not hold the
product, or, on the Data API, no payment method is on file or an invoice is still owed, and the
message says which. It is answered outside the code: a product of the agreement is changed with
Mountaya ([talk to us](https://mountaya.com/en/contact/)), and a missing payment method is added,
or an invoice still owed paid, in the organization's billing settings. A call past a ceiling of the
agreement, such as its seats, is a `MountayaRateLimitError` coded `LIMIT_REACHED` instead, which
no wait lifts.

### Any operation

`useMountayaQuery` reads any operation of the REST, Tile or Data API surface by its name and
arguments, and answers what the client returns for it: the whole body of a REST or Tile
operation, `data` and `extensions` alike.

```tsx
const { data } = useMountayaQuery("rest", "getItinerary", { itinerary_id: itineraryId });
const title = data?.data.name;
```

On the Data API, `request` takes the call's field selection and its own timeout. The selection
shapes the answer, so it is part of the key:

```tsx
const { data: places } = useMountayaQuery(
  "data",
  "geocode",
  { query: "Chamonix" },
  { request: { select: { places: { name: true } } } },
);
```

A read that no single operation answers, several calls combined for instance, runs through
`useMountayaCustomQuery(key, fn, options?)` under a key you build with `useMountayaKeys`.

### One entry, one shape

An operation's entry holds the operation's answer as the client returns it, whichever hook or
builder wrote it. A resource hook reads the same entry as `useMountayaQuery` of its operation,
and projects the record out of the body, so the two share one request and each answers its own
shape. Seed an entry with `queryClient.setQueryData` under a builder's `queryKey`, which is typed
by the body it holds.

### Retries are off by default, deliberately

`@mountaya/client` already retries, with backoff, honouring `Retry-After`, and only on
statuses worth repeating. TanStack Query retries three times by default. Composed
naively that turns one failed call into **twelve requests**, which against the Data API's
60-per-minute quota converts a slow minute into a rate-limited one, then retries into the
rate limit.

So these hooks, and every `*QueryOptions` builder handed to TanStack's own `useQuery`, set
`retry` to `false` and leave the policy in the client, which is the only layer that can see
`Retry-After`. Override per call if you have a reason:

```tsx
useMountayaQuery("rest", "getActivities", undefined, { retry: 1 });
```

### Invalidation

Keys are namespaced under `"mountaya"` and narrow by prefix. `useMountayaKeys` binds the
current credential, so every key it builds narrows under that credential too:

```ts
const keys = useMountayaKeys();

queryClient.invalidateQueries({ queryKey: keys.all() });                 // every credential
queryClient.invalidateQueries({ queryKey: keys.scope() });               // this one's reads
queryClient.invalidateQueries({ queryKey: keys.surface("rest") });       // one surface of it
queryClient.invalidateQueries({ queryKey: keys.operation("rest", "getItinerary") });
```

`keys.scope()` is what a sign-out wants, and what a rotated share token wants: it drops
exactly the reads made under the credential that is going away and leaves the others alone.
On the Data API, `keys.operation("data", operationId, input, select)` names one selection, and
the key without `select` is the prefix of every selection of that input.

### Why the credential is part of the key

One query cache serves the whole application, so the same resource read under two
credentials would land on one entry unless something separated them, and the failure that
causes is not a stale render. A share link uses its first read as the token's authorization
probe, so an entry seeded by a different credential would let a rotated or foreign token
resolve out of cache without ever reaching the platform.

`useMountayaKeys` exists so that segment cannot be forgotten. `mountayaKeys` takes it as an
explicit first argument for callers outside React; `MountayaTransport.credentialScope` is the
value, and it is opaque: compare it, do not parse it. It marks whether a session token is
present, and the user it names where its source reports one, and never holds the token itself,
which rotates on a timer. `MountayaProvider` reads it at every render and follows the client's
`subscribeCredentialScope`, so a read beneath it is keyed under the session its client carries
now, and when the scope of its client changes it drops the entries read under the scope it left,
from the query client mounted above it: mount `MountayaProvider` inside `QueryClientProvider`, as
the setup above does.

Every read this package makes holds while `MountayaTransport.credentialScopePending` is true: from
a session token source's construction until its first token lands, which names the person the
scope settles on. A read held then is keyed and sent once, under that person, where one sent
before would be read again once the scope moved; and it loses no time, since its request would
have waited for the same token. Each builder states it as its `enabled`, which `useQuery` reads
and `prefetchQuery` does not. A listing keeps the rows on screen while a filter changes, never
across a change of scope, so the rows one person read are not shown while the next person's load.

### Prefetching on the server

`@mountaya/client-react/query` publishes the key builders and every `*QueryOptions` read with
no `"use client"` directive and no React behind them. A Server Component receives a reference
in place of each function the root exports, so it prefetches through this entry instead, and
the client component that renders the read finds it in the cache:

<!-- example: examples/next-app/src/ItineraryRoute.tsx -->
```tsx
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { Mountaya } from "@mountaya/client";
import { itineraryQueryOptions } from "@mountaya/client-react/query";

interface ItineraryRouteProps {
  readonly children: ReactNode;
  readonly itineraryId: string;
  readonly publishableKey: string;
}

/**
 * A Server Component: it reads the itinerary before the page is sent, and hands what it read to
 * the Client Components beneath it.
 */
export const ItineraryRoute = async ({
  children,
  itineraryId,
  publishableKey,
}: ItineraryRouteProps) => {
  // One query client per request, so nothing one visitor read is served to another.
  const queryClient = new QueryClient();
  // The credential the browser's client holds. Its scope is part of the key the read is cached
  // under, so the component that renders it looks up the entry this writes.
  const mountaya = new Mountaya({ credential: { publishableKey } });

  await queryClient.prefetchQuery(itineraryQueryOptions(mountaya, itineraryId));

  return <HydrationBoundary state={dehydrate(queryClient)}>{children}</HydrationBoundary>;
};
```

That block is `examples/next-app/src/ItineraryRoute.tsx`, byte for byte, in a Next.js
application whose route reads the key, renders this component and places the one that draws the
map beneath it. `npm run dev --workspace @mountaya/example-next-app` runs it.

A component under it calling `useItinerary(itineraryId)` renders the prefetched itinerary
without a request of its own, on the server as in the browser: the entry holds the operation's
body and the hook projects the record out of it. That holds when the server's client holds the
browser's credential (the same publishable key, or the same share token, and a session or none
on both sides), because the credential's scope is part of the key each `*QueryOptions` builder
puts in its options. A browser that holds a session reads its own entry rather than one the
server read under the key alone. `activitiesQueryKey` is shared by every credential, since the
activity taxonomy is the same list for all of them.

The client decodes every instant it declares to a `Date`. React's server-to-client
serialization keeps a `Date`; a loader that dehydrates through `JSON.stringify` hands the browser
strings, so pass a `serializeData` to `dehydrate` and a `deserializeData` to `hydrate` that keep
them.

A secret key authenticates `postSession` alone, so the client refuses it on every read a
`*QueryOptions` builder describes, with `MountayaConfigurationError`, before anything is sent.
`prefetchQuery` does not throw that refusal, and `dehydrate` leaves the failed read out, so the
page renders and the browser makes the read itself.

The root republishes every name `./query` publishes, so a client component imports them from
either entry, and a key built through one equals the key built through the other.

## Session tokens

A session token scopes a publishable key up to an organization. Minting one requires a
**secret** key, so it can only happen on your server: this hook calls your endpoint and owns
the part that is identical for everyone, refreshing *before* expiry.

```tsx
import { type ReactNode, useState } from "react";
import { Mountaya } from "@mountaya/client/browser";
import { MountayaProvider, useSessionToken } from "@mountaya/client-react";

// Your endpoint answers `{ token, expires_at }`. An answer that is not a success rejects, so the
// hook reports it as `error` and asks again on its schedule.
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

export const Session = ({ children }: { children: ReactNode }) => {
  const { session } = useSessionToken({ mint: mintSession });
  // One client for the component's life: a request waits for the first token, and a refresh
  // reaches the next request and every map built on the client.
  const [mountaya] = useState(
    () => new Mountaya({ credential: { publishableKey, sessionToken: session } }),
  );

  return <MountayaProvider client={mountaya}>{children}</MountayaProvider>;
};
```

`session` is one object for the component's life, so the client built over it is built once, and a
refresh changes nothing a memo, a query key or a map is keyed on. Render the provider from the
component that calls `useSessionToken`, as above: the hook renders that component again whenever the
session changes, and the provider reads the session at every render and follows its moves besides. `token` is the current value as
state, for a surface that shows it, and `getToken` reads it at the call, for a header of your own.

A request made before the first token waits for it, bounded by its `signal` and its
`timeoutMs`, so the first reads of a page carry the session rather than going out under the key
alone, and the reads of this package hold until it lands, so each is sent once, under the user the
token names. `isLoading` is true while a token is on its way, from the first render until the first
mint lands, which is what a host shows a spinner on if it wants one. Where the mint fails, an
operation that requires a session is refused with the mint's error as its `cause`, and any other
goes out under the key alone, keyed apart from the session's reads.

Pass `enabled: false` while signed out. That stops minting and clears the token, so the
hook cannot hand a signed-out visitor the previous user's credential: `token` is `undefined` in
the render that signs out, and `session` holds none once that render commits, a request made from
a child's layout or passive effect in that commit included.

`refresh` called while a mint is out joins it rather than starting another, so repeated calls
cost one call to your endpoint, and a mint still unanswered after a minute is abandoned and tried
again. In a browser the hook re-reads the clock when the page becomes visible, comes back online
or is restored from the back-forward cache, so a token that expired while the machine slept is
replaced at once rather than at the next scheduled check.

Your endpoint calls `POST /v1/sessions` with `{ publishable_key }` and returns the
`{ token, expires_at, user_id }` it receives. `mintSession` rejects on any other answer, because a
failure read as JSON holds no token: checking `response.ok` is what tells the hook the endpoint
failed and why.

A token names the member it acts as, and every `studio-embedded` operation, each write among
them, requires one that does. Your endpoint then adds `user_id`, the user your own sign-in vouches
for, read from your server's session and never from the request, and returns the `user_id` the
session answers beside the token. The token is the whole statement of who acts: no header names a
user, and the client refuses locally a call that acts as a member under a token minted without
`user_id`, which the API would answer with a `401`. A change of person is a new session: mount the
component that calls the hook under a `key` naming the user, so the token minted for the last
person is never sent on the next one's behalf. The cache keys every read under the user the
token names, so a read made for one person is never served to the next.

A client an Embedded Studio runs on, the editor and its read-only viewer alike, needs a token
minted for the studio's own surface: your endpoint adds `surface: "studio-embedded"` beside
`publishable_key`. It is the only token a `studio-embedded` operation accepts, the studio refuses
any other before it sends a request, and what the studio asks of the Data API and the Tile API is
recorded apart and never counted toward the organization's limits, allowances or invoice.

Refreshing on a 401 instead is the arrangement most people reach for first, and it fails in
the way that is hardest to reproduce: the token expires mid-flight on one request out of a
burst, so a single call in a page load fails while its neighbours succeed.

## Troubleshooting

### A query fails on first paint with `MountayaConfigurationError` naming the session token

Its operation requires a session, and the client held none when it was sent: the mint failed
(the error's `cause` is the mint's own), or the client was built over `getToken` rather than
`session`, so it sent the key alone before the first token. Hand the client `session`, as
[Session tokens](#session-tokens) does.

### A hook returns the published itinerary, or a listing without the private ones

The read went out under the key alone, which the API answers at the read tier a key alone
opens: the client was built over `getToken` rather than `session`, or the first mint failed.
Hand the client `session`, as [Session tokens](#session-tokens) does. Or the token was minted
without `user_id`: such a token reads as the key alone, so mint with `user_id` set to
the member your backend signed in.

### `data.name` is `undefined` on an answer of `useMountayaQuery`

`useMountayaQuery` answers the operation's body, and the record is its `data`: read
`data?.data.name`, pass `select: (body) => body.data`, or use the resource hook of the
operation (`useItinerary` for `getItinerary`), which answers the record.

### A prefetch rejects with `itineraryQueryOptions: the itinerary id is undefined`

`ensureQueryData` and `prefetchQuery` run a read's fetcher whatever its `enabled` says, and the
`*QueryOptions` builder was handed no id: `undefined`, or an empty string, which names no
resource either. The fetcher refuses it with `MountayaConfigurationError` before anything is
sent. Resolve the id before prefetching. A hook needs no such care: it stays idle until its id
exists.

### `useMountaya` throws that it was called outside a `<MountayaProvider>`

No `MountayaProvider` is above the component that called it, or above the hook of this package
that did. Mount one near the root with the client, as [Setup](#setup) does. A component that
renders with or without a client reads `useMountayaOrNull`, which answers `null` in place of
the throw.

### A write rejects with `MountayaConfigurationError` before it is sent

The write acts as a member, and the session token was minted without `user_id`: your endpoint called
`POST /v1/sessions` without `user_id`. Mint the token for the signed-in user
([Session tokens](#session-tokens)). A token minted without `user_id` still reads.

### A write rejects with a `401` or a `403`

A `401` says the session token is minted without `user_id`, or has expired: the client is not
told whom a token held as a string names, so it sends the write for the API to decide. Mint the token for the
signed-in user and hand the client `session`. A `403` says the member the token was minted for
lacks the role the write asks, or the key lacks the scope.

### One failed read becomes a burst of requests, then a `429`

The read runs through TanStack's own `useQuery` with options of your own, which retries on its
own schedule, on top of the client, which already retries with backoff. Every hook here and
every `*QueryOptions` builder turns TanStack's retries off for that reason
([Retries are off by default, deliberately](#retries-are-off-by-default-deliberately)): use
them, or pass `retry: false` to the `useQuery` you wrote.

### A Server Component cannot call a function it imports from this package

It imports the function, `itineraryQueryOptions` or `mountayaKeys` for instance, from
`@mountaya/client-react`, whose every chunk is marked `"use client"`: a server tree receives a
reference in place of each function that entry exports. Next.js builds such a page and fails
the request for it, saying that it `Attempted to call itineraryQueryOptions() from the server
but itineraryQueryOptions is on the client`. Import it from `@mountaya/client-react/query`,
which publishes the key builders and every `*QueryOptions` read with no directive and no React
([Prefetching on the server](#prefetching-on-the-server)). `examples/next-app` is the working
arrangement: `src/ItineraryRoute.tsx` is the Server Component, and `src/ItineraryMap.tsx` the
Client Component that renders what it read.

### A read prefetched on the server is requested again in the browser

The key the server wrote is not the key the browser reads. The credential's scope is part of
every key a `*QueryOptions` builder writes, so the prefetch is found only where the server's
client holds the browser's credential: the same publishable key, or the same share token, and a
session on both sides or on neither. A browser holding a session reads its own entry. A server
client built with a secret key prefetches nothing: the client refuses the read before sending
it, `prefetchQuery` does not throw that refusal, and `dehydrate` leaves the failed read out.

## Exports

Everything below is importable from the entry point that heads its table.
`@mountaya/client-react` is marked `"use client"`; `@mountaya/client-react/query` publishes its
key builders and read options again without the directive, for a Server Component.
Every name in a table is imported from the entry point its heading names; the first column says
where the package declares it (the kind of module, or the package it is republished from), not
what it is and not a second import path.

<!-- exports:start -->

<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->

#### `@mountaya/client-react`

The root also publishes every export of `@mountaya/client-react/query`, listed under its own heading.

| Declared under | Values | Types |
| --- | --- | --- |
| hooks | `useActivities`, `useCollection`, `useCollections`, `useCollectionSpecification`, `useItineraries`, `useItinerary`, `useItinerarySpecification`, `useLayers`, `useMountayaCustomQuery`, `useMountayaKeys`, `useMountayaMutation`, `useMountayaQuery`, `useSessionToken`, `useZone`, `useZones` | `MountayaKeys`, `MountayaListingQueryOptions`, `MountayaQueryOptions`, `MountayaResourceQueryOptions`, `UseSessionTokenOptions`, `UseSessionTokenResult` |
| providers | `MountayaProvider`, `useMountaya`, `useMountayaOrNull` | `MountayaProviderProps` |

#### `@mountaya/client-react/query`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `activitiesQueryKey`, `activitiesQueryOptions`, `collectionQueryOptions`, `collectionsInfiniteQueryOptions`, `collectionSpecificationQueryOptions`, `itinerariesInfiniteQueryOptions`, `itineraryQueryOptions`, `itinerarySpecificationQueryOptions`, `layersQueryKey`, `layersQueryOptions`, `mountayaInfiniteQueryOptions`, `mountayaKeys`, `mountayaQueryOptions`, `studioResourceKey`, `zoneQueryOptions`, `zonesInfiniteQueryOptions` | `ItineraryReadOptions`, `OperationAnswerOf`, `OperationArgsOf`, `OperationIdOf`, `OperationInfiniteQueryOptions`, `OperationQueryOptions`, `OperationRequestOptions`, `OperationSelectionOf`, `PagedOperationIdOf`, `StudioInfiniteQueryOptions`, `StudioQueryOptions`, `ZoneReadOptions` |

<!-- exports:end -->

Some of these say less in a table than they deserve. `useMountaya` throws outside a
provider rather than returning undefined for every call site to re-check. `useMountayaMutation`
is the write counterpart of `useMountayaCustomQuery`: it runs your function, and like every read
here it leaves retries to the client.

A resource hook answers for the id it is given and for no other: while the next id's answer is
in flight, and while there is no id, `data` is `undefined` and the read is pending.

A listing hook keeps its previous rows on screen while the listing of a changed query loads,
and says so through `isPlaceholderData`. It keeps none while you hold it disabled, and none under
an `enabled` you pass as a function, which the hook cannot ask at render: pass
`placeholderData: keepPreviousData` yourself to keep the previous rows under such a gate. A filter
left `undefined` is not sent, so gate a listing whose filter is still loading with `enabled`
rather than reading the wider listing meanwhile. A listing always covers your key's organization,
and the session decides which of its resources appear: the public ones under the key alone, every
one with a session token naming a member. Naming another organization is refused with a 403, and a key lists no
personal collection: read a public one by its id with `useCollection`.

Error classes, and the `isMountayaError` and `isMountayaApiError` predicates that classify them,
are not re-exported here: import them from `@mountaya/client`, which is where they are declared
and where a non-React caller already reaches for them.

## Contributing

Published from [`mountaya/sdk-typescript`](https://github.com/mountaya/sdk-typescript).

[CONTRIBUTING.md](../../CONTRIBUTING.md) covers the setup, the
gates `npm run lint` runs, and what the guard tests are guarding.
[CHANGELOG.md](CHANGELOG.md) is what changed. A security issue goes to the address in
[SECURITY.md](../../SECURITY.md), not to an issue.

## Licence

Published under the Mountaya SDK License: source-available, for use with the Mountaya services
while an agreement with Mountaya is in force. The terms are in [LICENSE.txt](LICENSE.txt), with a
French translation in [LICENCE.fr.txt](LICENCE.fr.txt).
