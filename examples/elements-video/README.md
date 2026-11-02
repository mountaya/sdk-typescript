# `@mountaya/example-elements-video`

A fly-through video over a plain line, built with a bundler and no studio.

```bash
npm run dev --workspace @mountaya/example-elements-video
```

Replace `pk_…` in `src/main.ts` with a publishable key before you start it. The key carries
the `tiles` scope, which the map's tiles take. The route is the page's own line, so the flight
reads no itinerary and the key needs no other scope.

`package.json` is the point of this example. It names `@mountaya/client`, `@mountaya/elements`,
`maplibre-gl` and the encoder, and does **not** name `@mountaya/studio` or
`@mountaya/studio-react`, or React. `npm run build:examples` compiles it with a real bundler, so
that manifest is a claim a build checks rather than a sentence in a document.

Nor does it name a drawing library. The map client the flight drives is `MapLibreViewClient`
from `@mountaya/elements/video`, the client with no edit engine, so the page builds with
`terra-draw`, its MapLibre adapter and the directions plugin absent.

`VideoFlightEngine` is what makes it possible. It holds the flight (the camera plan being
authored, the route it is anchored to, the elevation overlay's settings, the progress a UI reads)
and exposes `getSnapshot`, `subscribe`, the commands, and `dispose`. `src/main.ts` binds that to
buttons and a `<span>`; the same members are what a React `useSyncExternalStore`, a Vue
`shallowRef` or a Svelte store reads, which is why the engine is the layer a second framework
binds to rather than one it reimplements.
