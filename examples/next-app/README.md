# next-app

A Next.js application, on the App Router, that reads an itinerary in a Server Component and
draws it on a map in a Client Component. It is what the "Prefetching on the server" snippet of
`packages/client-react/README.md` is checked against.

```bash
npm install
npm run build
MOUNTAYA_PUBLISHABLE_KEY=pk_… npm run dev --workspace @mountaya/example-next-app
```

Then open `/itineraries/` followed by the id of an itinerary the key reads. `npm run build` at
the repository root comes first because this example reads the packages' `dist`, as the section
on what an application of yours does not copy says.

The key carries the `publishing` and `tiles` scopes: the itinerary both components read takes
the first, and the map's tiles take the second.

## What this example is for

React Server Components split an application in two, and each `@mountaya/*` package has to land
on the right side of the split without a wrapper module written by the consumer. This
application is that claim, compiled by the framework that enforces it.

- `src/ItineraryRoute.tsx` is a Server Component. It calls `itineraryQueryOptions` from
  `@mountaya/client-react/query`, the entry that carries no `"use client"` directive, and
  prefetches the itinerary before the page is sent.
- `src/ItineraryMap.tsx` is a Client Component. `useItinerary` finds the prefetched read in the
  cache, so the server's HTML already holds the itinerary's name and the hook requests nothing
  in the browser. `MapView` builds its canvas in an effect, so the map is the part that waits
  for the browser. One call draws the itinerary and frames it: `setItinerary` with `fit` reads
  the itinerary's geometry through the client beside its tiles. The camera is framed as the
  itinerary is drawn and never again, so a read in the background leaves the map where the
  reader moved it.
- `src/Providers.tsx` holds the query cache and the browser's client. It is built with the key
  the server read, so both sides hold one credential and write and read one cache entry.

The same function imported from the root of `@mountaya/client-react` builds too, and fails the
request: a Server Component receives a reference in place of a function that entry exports, and
Next.js answers that it attempted to call it from the server.

`next build` passes under both of Next.js's bundlers, Turbopack by default and webpack with
`--webpack`, and each writes the map's tile worker into its output as an asset of its own. That
is the step a bundler takes for the map to draw a tile.

`package.json` names no `@googlemaps/js-api-loader`, the optional peer behind Street View in
`@mountaya/elements-react`, and no page here opens Street View. Both bundlers build an
application installed without it. webpack says so in a warning, `Module not found: Can't resolve
'@googlemaps/js-api-loader'`, and Turbopack prints nothing.

## The key travels as a prop

`src/app/itineraries/[itineraryId]/page.tsx` reads the publishable key from the server's
environment, at each request, and hands it to the Client Components as a prop. A publishable key
is made to be shipped to a browser, so nothing is exposed that was not meant to be, and one
variable configures both halves.

A key alone reads what the organization published. An application that reads its members' own
drafts mints a session token on its server and builds its client over `useSessionToken`'s
`session`, whose first reads wait for the first token, which `examples/elements-react-map` does.

## What Next.js writes, and what is committed

`next build`, `next dev` and `next typegen` write `.next/` and `next-env.d.ts`. Neither is
committed: `.gitignore` names both, as an application made by `create-next-app` does, because
`next dev` and `next build` write different text into `next-env.d.ts`. So a build changes no
tracked file, however many times it runs.

`tsconfig.json` stays as it is written. Next.js rewrites a `tsconfig.json` that stands alone
and leaves one that `extends` another as it finds it, so the plugin and the `include` entries
for `next-env.d.ts` and `.next/types` are stated by hand. `.next/dev/types`, which `next dev`
writes, is left out: `npm run lint` checks the types `next typegen` writes.

`npm run lint` runs `next typegen` before `tsc`, so the check passes on a tree that was never
built. The types it writes hold a check of every route's exports.

## What here an application of yours does not copy

The scripts in `package.json` set `NEXT_TELEMETRY_DISABLED=1`, so no run from this repository
reports to Next.js's telemetry. Whether your own application reports is your choice.

The variable is set as a prefix, which is POSIX shell syntax, as the rest of this repository's
scripts are: on Windows the example runs from WSL or Git Bash. An application of yours leaves
the prefix out, or states the variable the way its own shell does.

`tsconfig.json` extends this repository's base configuration. An application of yours has the
`tsconfig.json` that `create-next-app` writes.

This example builds against the packages' published `dist`, where its neighbours build against
their SOURCE through the `@mountaya/source` export condition. That is the right way round for
an application of yours, and here it means the packages are built before this is: turbo orders
`npm run build:examples` that way, and a change to a package reaches this example after
`npm run build`.

## Where the default exports are

Next.js reads a page, a layout and its own configuration from a default export, so
`src/app/layout.tsx`, the two `page.tsx` files and `next.config.ts` have one. Every other
module exports by name, as the rest of this repository does.
