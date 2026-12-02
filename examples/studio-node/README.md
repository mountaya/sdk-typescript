# studio-node

The studio's tool bus, dispatched from a Node process with no bundler, no DOM and no React. It
is what the "A tool bus, with no page" snippet of `packages/studio/README.md` is checked against.

```bash
npm install
npm run build
npm run dev --workspace @mountaya/example-studio-node
```

`src/main.ts` runs on Node's own TypeScript support, which every Node the packages accept
(22.18 and later) turns on by default, so there is no build step between editing
it and running it. Node loads `@mountaya/studio` from its built `dist`, so the packages are built
once before the first run. The program takes no key and makes no request, and it prints one line
per dispatch:

```text
studio.state.get: Studio state: no itinerary open.
studio.map.zoomIn: refused with no-map (no map is currently mounted)
```

## What this example is for

`@mountaya/studio` says of itself that it renders nothing, names no framework and reaches the
browser through a seam alone. A boundary test reads that off the source tree. This program is the
same claim at runtime: it imports the package root, `./handlers` and `./seams`, registers every
verb the studio has, and runs where `document` and `window` do not exist. An entry point that
touched either while loading would end the process before its first line, and so would a handler
that reached past its seams when dispatched.

It dispatches once for each outcome a tool has. `studio.state.get` reads the stores and
answers. `studio.map.zoomIn` drives a map, there is none, and the bus resolves with the refusal:
`{ ok: false, code: "no-map" }` is a result the program branches on, not an exception it
catches. The process exits non-zero when either outcome is not the expected one, which is what
makes the run a check and not a demonstration.

## The seams are the inert ones

The context a handler is invoked with is built from `createInertStudioSeams()`: a geolocation
that answers that there is no device and a save that writes nowhere, beside ids, a clock and a
camera planner that work as they do in a page. The viewer is `inertViewer`, a reader with no
account. Every one of them is published for a host like this one, a server render or a worker,
and none is a test double. A host that wants the same ids on every run names
`sequentialStudioIds()` on its context: a predictable id is a choice, never a default.

There is no `api` on the context either. A tool that persists answers `no-api`, the same way
the map verb answers `no-map`. A host that persists hands the context a client, a cache and a
`StudioPersistence`, and `memoryStudioPersistence` is the one that keeps its writes in the
process.

## The two compiles, and why they differ

`npm run lint` type-checks against the packages' published `dist` declarations, which is what a
consumer's editor and a consumer's `tsc` read. Its `lib` is `["ES2023"]` with no DOM, so this
program cannot name a DOM global and compile.

`npm run build` type-checks against the packages' SOURCE, through the `@mountaya/source` export
condition named in `tsconfig.source.json`. That is the gate half: a change to a handler is
compiled by the next run with no build of the packages in between. It adds the DOM lib back,
because the packages' source names fetch types and the browser seams name `document` inside the
functions a page calls. An application of yours compiles against `dist` and needs neither the
condition nor the lib.

## What the manifest says

`package.json` names `@mountaya/studio`, the `@mountaya/elements` it is built on and
`@mountaya/client`, whose types the tool context names. It names no React, no React binding and
no `maplibre-gl`, and `scripts/check/readme/example-boundaries.test.mjs` holds each absence by name.
