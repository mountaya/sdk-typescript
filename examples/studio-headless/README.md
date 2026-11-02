# studio-headless

A Vite application that renders a segment list out of its own markup, on the studio's own verbs,
and the thing `packages/studio-react/README.md`'s "The same list, your markup" snippet is checked
against.

```bash
npm install
npm run dev --workspace @mountaya/example-studio-headless
```

Replace `pk_…`, `user_…` and `itin_…` in `src/App.tsx` with a publishable key, the id of the
member the writes act as and an itinerary id, serve `/api/mountaya-session` from your own
backend, and the list is live. That endpoint mints the session token the draft is read and
written under, with `surface: "studio-embedded"`, which takes your secret key, so it runs on your
server and nowhere else (`@mountaya/client`'s README shows the call).

The key carries the `studio-embedded` scope, beside the `tiles` and `data` scopes every key carrying
it holds: the writes take the first, and it includes the `publishing` scope the draft's read takes.

## What this example is for

`examples/studio-vite` mounts the assembled studio, which is one line and brings a design system.
This one takes the other row of the README's table: `@mountaya/studio-react/headless`, whose
application bundle holds no Mantine and no maplibre-gl, with no stylesheet import anywhere in it.
`src/SegmentList.tsx` is plain `ul`/`li`/`button` and dispatches the same rename and delete the
assembled studio does.

## The wiring is the honest part

`src/App.tsx` builds by hand what `MountayaStudioHost` builds for you: a UI store, a tool bus with
the studio's handlers registered on it, and the context the bus dispatches with. It is not long
and it is not guessable, which is why it is here in full rather than described.

The context is typed `StudioToolContext` and holds every seam a handler of this page reads, so
one left out is a compile error and not a throw inside a dispatch:

- `api` is where a write goes and what it makes stale: the client, `restStudioPersistence` over
  it, and the cache seam, which is `useStudioCache` from `@mountaya/studio-react/headless` over
  the query cache this application reads through.
- `viewer` is who is reading: `createStaticViewer` with the member's id, and no entitlement.
- `confirm` is the question the bus asks before a verb that destroys something. With none, the
  bus refuses the delete and nobody is asked.

The client names the acting user and is built over `session`, so a request made before the
first token waits for it: the list's first read is the draft's, never the published itinerary a
key alone is served.

It is also where the cost shows up: `@mountaya/studio/handlers` is most of this application's
bundle. `createStudioToolBus()` registers every default handler, and
`createStudioToolBus({ handlers: { ...picked } })` registers only the verbs it is handed, but the
handlers come from `createStudioHandlers()`, which builds every one of them, so the import has
already pulled every handler and every schema behind it before the map narrows anything.

The saving against `examples/studio-vite` is therefore the design system and the renderer, not
the rules, and that is the trade the entry is shaped for: `@mountaya/studio/handlers` is opt-in
because it is the answer Mountaya's own studio gives, a graph that reaches the REST adapter, the
routing engines and the video camera plan, and a surface that renders an elevation profile pays
for none of it by never importing the entry at all.

The handlers are not published one by one. One verb is replaced with `overrideStudioHandler`,
which keeps the policy a default carries beside its function (whether the bus asks before it
runs), where a wrapper written against a bare handler would drop it.

## What here a real application would not copy

`vite.config.ts` names the `@mountaya/source` export condition, so this builds against the
packages' TypeScript rather than their `dist`. That is what makes the example a gate: a change to
a hook is compiled by the next build with nothing in between.

`capabilities` is stated as a literal set. A real application derives it from the viewer's
membership: a surface that hard-codes `editor` renders controls the server refuses.
