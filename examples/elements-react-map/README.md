# elements-react-map

A Vite application that draws one itinerary on a map with its controls, under a session token
that rotates while the map stays mounted. It is what the "An itinerary on the map, under a
session token" snippet of `packages/elements-react/README.md` is checked against.

```bash
npm install
npm run build
VITE_MOUNTAYA_PUBLISHABLE_KEY=pk_… \
VITE_MOUNTAYA_ITINERARY_ID=itin_… \
MOUNTAYA_SECRET_KEY=sk_… \
  npm run dev --workspace @mountaya/example-elements-react-map
```

`src/main.tsx` reads the publishable key and the itinerary id. Vite writes both into the bundle,
so each has a placeholder to fall back on, and a page started with neither says which request
the placeholder failed. The secret key is read by the dev server alone, which mints the session
token the page asks for. That mint runs in Node, which loads `@mountaya/client` from its built
`dist`, and the map's tile worker is a file `@mountaya/elements` publishes prebuilt, so the
packages are built once before the first run. Everything else on the page is compiled from
their source.

The publishable key carries the `tiles` and `publishing` scopes: the map's tiles take the first,
and the read `setItinerary` makes to frame the itinerary takes the second.

## What this example is for

It is the path most applications take: a map, the controls on it, and an itinerary the
organization owns. What goes wrong on that path goes wrong with no error at the call site, and
the component in `src/ItineraryMap.tsx` handles each case.

- **The token rotates and the map does not rebuild.** One client is built over `session`, so
  its credential reads the current token at each request. A client built per token would hand
  the map a new `client` on every refresh, and a map is constructed once around the client it
  is given.
- **The first read waits for the first token.** A request the client makes before the first mint
  lands waits for it, so `require_session_token` is met and a token naming a member reads the
  draft. The map mounts at once and nothing on the page is held behind the token. This example's
  token is minted without `user_id`, so it reads the published itinerary, as a key alone would:
  add `user_id`, the member your backend signed in and never a value from the request, to read
  drafts.
- **The controls and the itinerary are the map's children.** They render on the map once it is
  ready, under a provider that states it, so the component holds no map in state and mounts no
  provider of its own.
- **A failure reaches the page.** A map's own requests reject no call of yours, so
  `onAccessRequired` and `onError` are wired as the map is built, and the call the component
  makes itself reports through its own rejection. The mint rejects when its endpoint answers an
  error, so a server that mints nothing is a sentence on the page and not a wait.
- **One call draws the itinerary and frames it.** `setItinerary` takes `fit`, so the map reads
  the itinerary's geometry through the client beside its tiles and frames the camera as the
  drawing reaches the map. The component reads no itinerary and computes no bounds of its own.
- **An itinerary the page has moved on from is not drawn, frames nothing and reports nothing.**
  When the id changes, the component aborts the call it made for the previous itinerary. The
  map withdraws that call, so it draws and frames nothing, and the call rejects with the abort,
  which the component does not report. What the map reported about a request of its own names
  no itinerary and stays.

`npm run build` compiles all of it with a real bundler, and the tile worker lands in the output
as its own asset: Vite resolves the worker's address, which is the step a bundler has to take
for the map to draw a tile.

## What here an application of yours does not copy

`vite.config.ts` names the `@mountaya/source` export condition, so this builds against the packages'
TypeScript and not their `dist`. That is what makes the example a gate: a change to a component is
compiled by the next build with nothing in between. A consumer's bundler resolves `dist` under the
default conditions, which is what `scripts/check/packaging/packaging.test.mjs` holds every package
to.

The same file answers `/api/mountaya-session` from the dev server, with the secret key read
from the dev server's environment. That stands in for your backend, and for `vite` alone: a
built application has no dev server, and its own backend serves that address. The call it makes
is the one `packages/client/README.md` shows under "Minting a session token".

## Why the component is its own file

`src/ItineraryMap.tsx` is byte-identical to a fenced block in `packages/elements-react/README.md`,
and `scripts/check/readme/readme-examples.test.mjs` fails when the two drift. The component takes
the key and the id as props for that reason: the block a reader copies names no bundler's
environment.

## What the manifest says

`package.json` names `@mountaya/client-react` beside the elements, for `useSessionToken`, and
`@tanstack/react-query` because it is a peer of that package. It names no studio package, and
`scripts/check/readme/example-boundaries.test.mjs` holds that: a map with an itinerary on it needs
no studio.
