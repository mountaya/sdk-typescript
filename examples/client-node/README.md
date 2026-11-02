# client-node

The client from a Node process, with no bundler, no DOM and no React, and the thing
`packages/client/README.md`'s "A program you can run" snippet is checked against.

```bash
npm install
npm run build
MOUNTAYA_PUBLISHABLE_KEY=pk_… MOUNTAYA_SECRET_KEY=sk_… npm run dev --workspace @mountaya/example-client-node
```

`src/main.ts` runs on Node's own TypeScript support, which every Node the packages accept
(22.18 and later) turns on by default, so there is no build step between editing
it and running it. Node loads `@mountaya/client` from its built `dist`, so the packages are built
once before the first run.

The publishable key carries the `publishing` and `data` scopes: the itinerary listing takes the
first, and the directions take the second, beside the session token the secret key mints.

## What this example is for

Every example here that has a bundler answers the same question a different way: can a real
bundler build a page out of these packages. None of them answers the one a server integration
asks first: does this work with no bundler at all. This example asks it of the client, and
`examples/studio-node` of the studio.

That question has a different set of failure modes. A `dist` whose `import` condition resolves
somewhere Node cannot load it. A package that reaches for `window` on construction. An import
that a bundler happily rewrites and `node` refuses. `publint` and `attw` read the published
layout and the published types; neither runs a line of it.

So this example's `tsconfig.json` says `"module": "nodenext"` rather than the repository base's
`Bundler`, and its `lib` is `["ES2023"]` with no DOM anywhere. An import that type-checks under
those two is one Node can load, and `npm run dev` then loads it.

## The two compiles, and why they differ

`npm run lint` type-checks against the packages' published `dist` declarations: what a
consumer's editor sees, and what their own `tsc` reads.

`npm run build` type-checks against the packages' SOURCE, through the `@mountaya/source` export
condition named in `tsconfig.source.json`. That is the gate half, and it is the job each
Vite example's `vite.config.ts` does: a change to the client is compiled by the next run, with
nothing in between.

The two configs disagree about one setting, and the disagreement is the interesting part.
Compiling the client's SOURCE needs the DOM lib, because its transport is declared in terms of
`BodyInit` and `RequestCredentials`, WHATWG fetch types that Node implements and that
TypeScript ships in `lib.dom`. Compiling against `dist` does not, because `skipLibCheck` never
opens a `.d.ts`. A Node consumer therefore never encounters it; an in-repository source build
always does.

## What here a real integration would not copy

`tsconfig.source.json` names `@mountaya/source`, for the reason the browser examples' Vite
configs do: it is what makes this a gate rather than a demo, and a consumer's toolchain resolves
the published `dist` under the default conditions instead.

Both keys are read from the environment, and the session token is minted in the same process
that uses it. The Data API requires a session token beside the publishable key on every request,
so a program that calls it has to hold one, and a program with no browser mints it for itself. A
server integration acting on behalf of a user splits the two instead: it holds the **secret**
key, mints the token, and sends only the token to the browser. `packages/client/README.md` has
that sequence under "Minting a session token", and the secret key never appears in a file
anybody could commit.
