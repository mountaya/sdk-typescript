# @mountaya/studio-react

Mountaya's map studio, as components. Mount `MountayaStudio` and you have the editor: the map,
the chrome over it, the panels, the co-pilot and every dialog it raises for itself.
`MountayaStudioViewer` is the same thing read-only. Every surface either of them places is
published on its own, so a product that wants a different arrangement assembles one.

```bash
npm install @mountaya/studio-react @mountaya/studio \
  @mountaya/elements-react @mountaya/elements \
  @mountaya/client-react @mountaya/client \
  @tanstack/react-query maplibre-gl@6.20.0 react
```

Every name after the first is a peer, and every `@mountaya/*` name is installed at one version.
`maplibre-gl` is the map, a required peer of this package (and an optional one of
`@mountaya/elements-react`, which a map needs). It is named at the release `@mountaya/elements`
builds its map worker from, so the renderer and the worker agree; the peer range is wider, for an
application that already holds a renderer, and the elements warn on the first map where the two
differ. The `examples/studio-vite` directory of the repository declares the same list, running.

What is **not** on that line is the design system. Mantine is a real dependency of this package
rather than a peer, so `npm install @mantine/core` is not a step a consumer of an assembled
studio takes. If you want the verbs without the design system,
`@mountaya/studio-react/headless` has no Mantine import anywhere beneath it. It installs the
assembled studio's dependencies all the same, Mantine among them, and bundles none of them: an
application that imports `./headless` alone ships none of their code.

## Two customers, one implementation

`@mountaya/studio-react/headless` publishes the studio's state, lifecycle and actions with no
DOM in them at all, and `@mountaya/studio-react/map` publishes the hooks that bind them to a
map, every one of them at once through `useStudioMapBindings`, which is how `MountayaStudio` binds
its own. This package's root publishes the surfaces that render both.

| You want | You install | You mount |
|---|---|---|
| A map with controls | `@mountaya/elements-react` | `MapView`, `MapControls` |
| Our verbs, your design system | `@mountaya/studio-react` | `MountayaStudioProvider` over `createStudioToolBus`, then `useSegmentList`, `useSegmentRow`, … |
| A working studio | `@mountaya/studio-react` | `MountayaStudioHost` + `MountayaStudio` |
| The same, read-only | `@mountaya/studio-react` | `MountayaStudioHost` + `MountayaStudioViewer` |
| A studio you arrange yourself | `@mountaya/studio-react` | `SegmentList`, `PersistedSegmentRow`, … |

The last four rows run the same logic, which is the only version of that promise worth making: a
drop-in built on a different implementation than the hooks it advertises would diverge on its
first bug fix. The hooks are a SUBPATH rather than a package because they and the components
share every line of that logic: what a consumer skips by importing `./headless` is the markup
and the design system behind it, and `exports` is exactly the boundary that skips a bundle.

`@mountaya/studio-react/copilot` publishes `CopilotPanel`, the co-pilot's column, for a host that
arranges its own studio around `MountayaStudioHost`. It takes no props. It is an entry of its own
because a markdown renderer and a syntax highlighter sit behind it; `<MountayaStudio>` mounts it
already, loaded the first time the co-pilot opens, so a host of the assembled studio imports
nothing from it. The panel docks over the left edge of its nearest positioned ancestor, full
height, and slides in while a co-pilot tab is active over an open itinerary or zone.
`useStudioCopilotInset()` answers how much of that edge it covers (its width while open, 0 while
shut), so the host's own left-anchored chrome moves past it: `left: useStudioCopilotInset() + 16`.
A studio opens on Search, so the host's own control makes a co-pilot tab active, as the assembled
studio's does: `studio.tabs.open` with `{ kind: "copilot" }`. The panel shows no
conversation until `behavior.copilot` states the host's co-pilot seam.
`./embed`, `./import` and `./video` are opt-in the same way.

## A whole studio

<!-- example: examples/studio-vite/src/Studio.tsx -->

```tsx
import { useState } from "react";

import { useSessionToken } from "@mountaya/client-react";
import { Mountaya } from "@mountaya/client/browser";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { MountayaStudio, MountayaStudioHost, type StudioI18nConfig } from "@mountaya/studio-react";
import { frStudioStrings } from "@mountaya/studio/strings/fr";

const PUBLISHABLE_KEY = "pk_…";

// English is built in, and every other language is an entry of its own, so a page that reads in
// English loads no French. This page reads in French: it imports the studio's words and the map
// chrome's, and hands both over once, at module scope, where their identity holds.
const french: StudioI18nConfig = {
  language: "fr",
  studioTranslations: { fr: frStudioStrings },
  translations: { fr: frElementsStrings },
};

// Every request the studio makes, its writes, its map and its search, routing and elevation
// profile, takes a session token beside the key, minted for the studio's own surface. Minting one
// needs the secret key, so your server does it: this endpoint calls `POST /v1/sessions` with
// `{ publishable_key, surface: "studio-embedded", user_id }` and returns the
// `{ token, expires_at, user_id }` it receives. The studio refuses a token minted for any other
// surface, and what it draws and asks under this one is never counted toward your organization's
// limits. `user_id` is the member your own sign-in vouches for, read from your server's session
// and never from the request: every write the studio makes acts as the user the token names, and
// no header names one. The hook refreshes the token before it expires. An answer that is not a
// success rejects, so the hook reports it and asks again, where a body read as it came would be a
// session with no token in it.
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

// The key is stated once, here, and the client is built once over `session`: the studio renders
// once the first token lands, and each refresh reaches the next request and the next tile with
// nothing rebuilt. The map derives its own tile transform from this client (the
// credential, the tile origin allowed to receive it, and the language its labels are rendered
// in), so the French chrome below arrives over French tile labels.
export const Studio = () => {
  const { session } = useSessionToken({ mint: mintSession });
  const [mountaya] = useState(
    () =>
      new Mountaya({
        credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session },
      }),
  );

  return (
    <MountayaStudioHost client={mountaya} i18n={french}>
      <MountayaStudio />
    </MountayaStudioHost>
  );
};
```

That block is `examples/studio-vite/src/Studio.tsx`, byte for byte: `npm run dev --workspace
@mountaya/example-studio-vite` runs it, and `scripts/check/readme/readme-examples.test.mjs` fails if the two
drift. The host mounts the client provider, the query cache, the design system and every seam
the editor reads; `MountayaStudio` is the editor. Each of those is something you can state
instead: pass `client` and the host stops looking for one above it, omit it and it inherits a
`MountayaProvider` you already mounted.

The client is built over `session`, so the host knows a token is on its way: while it is, the
host renders nothing beneath it, and the studio mounts once the first token lands. Nothing it
asks, its map's tiles included, goes out before the token does. "Session tokens" in the
`@mountaya/client-react` README says what a mint that fails leaves.

**The key carries `studio-embedded`, with `tiles` and `data` beside it.** The studio's map draws
through the Tile API and its search and previews ask the Data API, so every key carrying
`studio-embedded` carries both: creating or updating one without either is a `400`, one entry per
missing scope, and nothing is added for you.

**Every studio host rendering the Embedded Studio runs on a session minted for
`studio-embedded`**, the editor and a read-only `MountayaStudioViewer` alike. It is the only token
a `studio-embedded` operation accepts, and what the studio draws and asks under it, its map's
tiles and its Data API requests among them, is recorded apart and never counted toward the
organization's limits, allowances or invoice. The host reads the surface off the token its client
carries and refuses a token minted for any other with a `MountayaConfigurationError`, before the
studio sends anything, and refuses a publishable key given no session token the same way: a studio
has no map of its own to draw under a key alone. A viewer's session acts for no member: leave
`user_id` out of its mint, and keep `surface`. Such a viewer shows what the organization has
published, as the key alone would; to preview drafts, mint the viewer's session for the member who
looks.

The hosts Mountaya runs itself are not held to it: a host whose client carries a share token, as the
share page's does, a host whose client carries the browser's own session and no key, as Mountaya's
web application's does, and a host serving Map Publishing's hosted embed, below.

`data.surface` names the product a host renders, and it is `"studio-embedded"`, the Embedded
Studio, where you state nothing. A host serving Map Publishing's hosted embed from Mountaya's own
origin states `"embedding"`: that product is read-only and the API records it by the origin it is
served from, so the host reads no session token for it, taking a key with a session minted for any
surface or none, and grants `embedding` and `share` alone, refusing `editor` or `authenticated`
with a `MountayaConfigurationError`. Stated on a page of your own, it lifts the host's check and nothing
else: what the studio asks there under an `api` session is counted as your own clients' requests
are, and every `studio-embedded` operation still refuses that session.

**The snippet imports no stylesheet, and the studio needs the one below.** It is imported once,
where the application mounts, which in the example is `examples/studio-vite/src/main.tsx`:

<!-- typecheck:skip side-effect CSS import, which has no declarations to resolve -->

```tsx
import "@mountaya/studio-react/styles.css";
```

`styles.css` carries the design system this package brings and then the whole family in cascade
order, so there is nothing else to import and no order to get wrong. Without it the map's canvas
is misplaced and every dialog, input, menu, panel, row and control the studio draws is unstyled.

The design system is the stylesheets of `@mantine/core`, `@mantine/dates`, `@mantine/dropzone`
and `@mantine/code-highlight`, wrapped in `@layer mantine`, so every rule of it loses to an
unlayered one. An application that already imports `@mantine/core/styles.css` keeps its own
copy in charge, since its rules are unlayered, and imports this sheet all the same: its own
import does not style the date picker, the import's drop target or the embed wizard's code
snippet.

Everything beyond `client`, `itineraryId` and `children` arrives in a **named group**, and each
group is named for the question you are asking: `i18n` (which words, and which regional
conventions), `appearance` (what it looks like), `behavior` (what it does, and what you do instead),
`assets` (where the pictures come from), `data` (what it is showing, and to whom) and `plugins`
(what a third party ADDS to it). The table below lists each group and then its members.

The same group types are what `StudioProvider` on `@mountaya/studio-react/headless` takes, so
moving between the assembled studio and your own arrangement restates nothing.

A group may be written inline, and so may most of its members. The host holds
`appearance.header`, `appearance.paint`, `appearance.tokens`, `behavior.navigation`,
`behavior.seams`, `behavior.url`, `behavior.video`, `data.viewer`, `data.persistence`, the glyph
tables and the word bundles by their members, `appearance.theme` by its content and
`i18n.languages` by its codes, and it reads `behavior.handlers`, `behavior.recognizers`, `behavior.confirm`,
`behavior.onDispatch`, `behavior.threadsUrl`, `behavior.invalidateAiConfig`,
`behavior.invalidateMemberships`, `behavior.onSignInRefused`, `behavior.recoveryAddendum` and
`plugins.onError` when it uses them.

The rest is keyed on its identity, so a new one is a new studio context and every surface
beneath renders again with the host. Declare these once, outside the component: the functions
the studio calls while it renders (`assets.activityIconUrl`, `assets.layerThumbnail`,
`behavior.resolvePeerName`, `i18n.languageMark`), the seams it hands on as given
(`behavior.billing`, `behavior.copilot`, `behavior.navigationBlocker`, `behavior.notify`,
`data.organizations`), `data.activities`, `plugins.install` and `plugins.engine`. Build
`data.store` and `data.queryClient` once per mount, as `useState(createUiStore)` does: one built
in the render body is a new state, or a new cache, at every render.

There is no tile transform to write: the map derives one from whichever client is drawing it,
and `transformRequest` overrides it. `@mountaya/elements`' README says what the derived one
holds and when to write your own, in "`transformRequest` is derived, not required".

The video wizard is the studio's too. "Export as video" in an itinerary's menu opens it, and
`MountayaStudio` mounts it, drawing its preview through the studio map's own client and with a
transform derived as the map's is, which also asks the Tile API for each itinerary's published
snapshot (`surface=published`): a video is a published artifact, so it never records the draft the
editor holds. `behavior.video` states what only you can say about it: `recoveryAddendum`, your
remedy for a failed call of its director, and `transformRequest`, which replaces the derived
transform whole, so one of yours carries the credential and asks for `surface=published` itself.
Its director shares `behavior.invalidateAiConfig` with the co-pilot. The wizard's layout carries
the class `mtya-video-wizard`, for a stylesheet that styles that wizard and no other.

Make it yours without leaving the call:

```tsx
import type { Mountaya } from "@mountaya/client";
import { MountayaStudio, MountayaStudioHost } from "@mountaya/studio-react";

// The client of "A whole studio" above: a publishable key, and a session token minted for the
// member the studio acts as. A studio refuses to mount under a key alone.
declare const mountaya: Mountaya;

export const BrandedStudio = () => (
  <MountayaStudioHost
    appearance={{
      theme: { primaryColor: "grape" },
      tokens: { "--mtya-accent": "#7048e8", "--mtya-panel-border": "#d0bfff" },
    }}
    client={mountaya}
  >
    <MountayaStudio />
  </MountayaStudioHost>
);
```

Three layers, in the order they win: `tokens` are the `--mtya-*` custom properties every surface
here and in the elements beneath it is drawn with; `theme` is a Mantine override folded onto the
studio's own; and plain CSS on a `.mtya-*` class beats both, because our rules are unlayered and
so are yours, and yours come later in the cascade. Nothing here needs `!important`, and this package
ships none.

**The host's root is the studio's frame.** Every dialog the studio opens fills the element
`MountayaStudioHost` draws around what it wraps, not the window, so a studio embedded in one
region of a page dims that region and opens its full-screen surfaces (the waypoint details, the
video wizard) over it, laid out for its width rather than the window's. The element
takes the height its content gives it, so a frame states one through `appearance.className` or
`appearance.style` (`height: 100%` inside a box of a fixed height), and `MountayaStudio` inside
it takes `style={{ height: "100%" }}` in place of its own `100dvh`. Where the root is taller than
the window, as it is when the host wraps a whole page that scrolls, a dialog keeps to the part of
the root on screen.

## Who is reading

`data.viewer` says who reads the studio and what they may use of it. Mountaya answers what a person
may use in each scope (the features in `studio_entitlements`) on the memberships
`new MountayaAdmin(mountaya).users.getMyOrganizations` (from `@mountaya/client/admin`) returns
for the user the session token was minted for, and `usePlatformViewer` builds the viewer from
that answer with nothing decided on the way:

```tsx
import { QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Mountaya } from "@mountaya/client/browser";
import { createMemoryViewer } from "@mountaya/studio";
import { MountayaStudio, MountayaStudioHost, usePlatformViewer } from "@mountaya/studio-react";

const ORGANIZATION_ID = "org_…";
const USER_ID = "user_…";

// A token your server minted with postSession, its user_id set to USER_ID. "A whole studio" above
// keeps one fresh with useSessionToken.
declare const sessionToken: string;

const mountaya = new Mountaya({ credential: { publishableKey: "pk_…", sessionToken } });

export const LicensedStudio = () => {
  const [queryClient] = useState(() => new QueryClient());
  const [person] = useState(() => createMemoryViewer({}, { getUserId: () => USER_ID }));
  const { error, viewer } = usePlatformViewer({
    client: mountaya,
    organizationId: ORGANIZATION_ID,
    queryClient,
    viewer: person,
  });

  return (
    <>
      {error === null ? null : (
        <p role="alert">The studio cannot read what you may use: {error.message}</p>
      )}
      <MountayaStudioHost client={mountaya} data={{ queryClient, viewer }}>
        <MountayaStudio />
      </MountayaStudioHost>
    </>
  );
};
```

A key carrying the `studio-embedded` scope reads the one membership the session's user holds, so the
studio shows what your agreement covers: the overlays, the co-pilot and the video wizard where the
answer lists them, and none of them where it does not. The embed wizard is offered in Mountaya's
web application only: beneath a client carrying a publishable key, an Embedded Studio, the host
withholds `embed`, so no menu offers Embed, `studio.embed.open` refuses, and a mounted
`EmbedWizard` says embeds are configured in the Mountaya web app, because its live preview and
camera capture read over that application's own session. Your organization's safety rules
narrow that answer under a key, as they narrow what the key is served: `profile-insights` only
where `with_profile_analysis` is set, `map-pois` only where the overlay allowlist (`with_overlays`)
admits the points of interest, and `map-overlays` only where it admits another overlay. Where your
studio draws no overlays, check those rules, not your agreement.

Until the read lands, while the session is minted without `user_id`, and where it is refused, the
viewer holds nothing; the studio's surfaces follow it when the answer arrives, and when `organizationId` names
another scope. `viewer` answers the rest: who the person is (the user the session token was minted
for, whose memberships are read), their units and where a preference is kept. A membership states
no itinerary ceiling: the personal space's answer states one. The read runs on the cache you hand the host, or on the
`QueryClientProvider` above.

A viewer that holds nothing looks the same whatever the reason, so the hook says where the read
stands: `status` is `"pending"` until it lands, `"success"` once it has, and `"error"` when it
failed, with `error` holding what the client raised. A 402 says your organization does not hold
Embedded Studio, a 401 that the session token has expired or is unknown, and a 403 that the key does
not carry the `studio-embedded` scope, or that the page is not one of your organization's allowed
domains (Mountaya lists the sites under your agreement, so tell us its host, and an owner or
admin adds `localhost` with its port under **Organization → Security** in the Mountaya app while
you develop): each is a configuration to fix rather than an agreement that covers nothing, and
the co-pilot would otherwise tell your user that a feature is not held. The client sends a read
refused for the quota or by a failing gateway again itself, and the hook asks again, twice at most,
after a server failure the client leaves alone.

Keep `organizationId` equal to the `organization_id` the studio's URL names: the viewer answers
for the scope you state, and the studio's surfaces read the URL's. When what a person holds
changes, as when they accept an invitation, invalidate the read's entry, under
`mountayaKeys.operation(scope, "rest", "getMyOrganizations")`, and the viewer follows.

The personal space is answered by no operation of the public contract, and a publishable key never
reaches it, so with `organizationId: null` the viewer holds nothing unless you hand it an answer as
`personalSpace`: the value your own read holds, which the viewer follows from one render to the
next. An embed or a share link draws the overlays and the points of interest of the organization
that published it, whoever reads it: its viewer states that grant itself, with
`createStaticViewer` of `@mountaya/studio`.

## Who may edit

`data.organizations` says where the reader writes, and so who edits an itinerary. The editor offers
an itinerary's edits to a reader whose `writable.writableOrgIds` holds the organization that owns
it (they hold a write role there: an owner, an admin or a contributor), or to the author of a
personal one, in an organization whose agreement includes Map Studio. Those edits are the segment
and waypoint lists' controls, the waypoint details form, the edit a click on a route line opens,
the context menu's new waypoint, the publish act, the embed's visibility, and the actions menu's
Rename, Edit, Unpublish and Delete. A member whose role reads only gets the same editor read-only:
they inspect, export where their role allows and follow collaborators, and nothing that writes is
offered to them. The actions menu decides from the `organizationId` and the `createdById` it is
handed.

The roster is read at every render, so a host that reads the memberships again after a role
changes shows or hides the edits as the new roster lands. The verbs ask the same question before
they send anything and refuse anyone else with `forbidden`. A host that states no roster asks no
role, and the API refuses what it refuses.

Every write acts as the user the client's session token was minted for. Under a token minted
without `user_id` the studio is read-only, whatever `data.capabilities` grants: it holds neither `editor`
nor `authenticated` until a token naming a user replaces it, and a studio that states
`data.persistence` keeps its grants, since its writes go nowhere a member is asked for.

## A segment list

If you want the parts rather than the editor, every surface is published on its own:

```tsx
import { MountayaStudioProvider, SegmentList } from "@mountaya/studio-react";
```

The stylesheets are the ones [A whole studio](#a-whole-studio) imports, once, wherever the
surfaces mount.

The provider carries the bus, the capabilities and the navigation seam; every surface here
reads them through it. Nothing in this package fetches, and nothing here mutates a store: a
row dispatches a tool and the host decides what that means.

## The same list, your markup

The row above the table's second line: *our verbs, your design system*. Nothing here imports
`@mountaya/studio-react` itself, and no stylesheet is imported anywhere in the application:

<!-- example: examples/studio-headless/src/SegmentList.tsx -->

```tsx
import type { ItineraryViewSource } from "@mountaya/studio";
import { useSegmentList, useSegmentRow } from "@mountaya/studio-react/headless";

// Not one import from `@mountaya/studio-react` itself, and no stylesheet anywhere in this file.
// The verbs below (rename and delete) are the same ones Mountaya's own segment list dispatches;
// what is different is every line of the markup.

const Row = ({ itineraryId, name, segmentId }: SegmentRowProps) => {
  // The type argument is the seam: `rowProps.ref` is the row element the map's hover scrolls
  // into view, and naming `HTMLLIElement` here is what lets it hang on an `<li>`. It defaults to
  // `HTMLDivElement`, which is what Mountaya's own row renders, and a headless consumer whose
  // markup is not a div says so once.
  const row = useSegmentRow<HTMLLIElement>({ itineraryId, segmentId, segmentName: name });

  return (
    <li {...row.rowProps}>
      {row.rename.editing ? (
        <input {...row.rename.inputProps} />
      ) : (
        <button onDoubleClick={row.startRename} type="button">
          {name}
        </button>
      )}
      <button onClick={() => void row.actions.remove()} type="button">
        Delete
      </button>
      {row.actions.lastFailure === null ? null : (
        <span role="alert">Couldn't {row.actions.lastFailure.verb} this segment.</span>
      )}
    </li>
  );
};

interface SegmentRowProps {
  readonly itineraryId: string;
  readonly name: string;
  readonly segmentId: string;
}

export const SegmentList = ({
  itineraryId,
  segments,
}: {
  readonly itineraryId: string;
  readonly segments: ItineraryViewSource["segments"];
}) => {
  const list = useSegmentList({ itineraryId, segments });

  // `liveSegments` rather than `segments`: an edit in flight occupies a visual position without
  // occupying a chain one, so rendering the committed chain would drop the row being drawn.
  return (
    <ul>
      {list.liveSegments.map((segment) => (
        <Row
          itineraryId={itineraryId}
          key={segment.id}
          name={segment.name ?? "Untitled"}
          segmentId={segment.id}
        />
      ))}
    </ul>
  );
};
```

That block is `examples/studio-headless/src/SegmentList.tsx`, byte for byte: `npm run dev
--workspace @mountaya/example-studio-headless` runs it. The example's `src/App.tsx` is the other
half and the honest one: a store, a bus with the studio's handlers registered on it, and the
context the bus dispatches with. `MountayaStudioHost` builds all three for you, and building
them yourself is what the headless entry costs.

`useSegmentRow<HTMLLIElement>` is the one type argument worth knowing about. `rowProps.ref` is
the element the map's hover scrolls into view, and it defaults to the `HTMLDivElement` Mountaya's
own row renders, and a consumer whose markup is a list item, an article or a table row names it
once and the ref fits.

## Dispatching a verb

A surface of your own changes the studio the way Mountaya's do: it dispatches a verb.
`useStudioDispatch`, from the headless entry, hands back the function that runs one and whether
a dispatch this caller started is still running:

```tsx
import { useStudioDispatch } from "@mountaya/studio-react/headless";

export const OpenButton = ({ itineraryId }: { readonly itineraryId: string }) => {
  const { dispatch, pending } = useStudioDispatch();

  const open = async () => {
    const opened = await dispatch("studio.itinerary.openForEdit", { itineraryId });
    if (!opened.ok) {
      // `code` says which refusal this is. `error` is narration for a log, never for a reader.
      console.warn(opened.code, opened.error);

      return;
    }

    // `opened.data` is the data the contract of `studio.itinerary.openForEdit` states, as its
    // handler returned it: no cast, and no narrowing beyond `ok`. `opened` is false for an open
    // a newer one overtook.
    console.log(opened.summary, opened.data.opened);
  };

  return (
    <button disabled={pending} onClick={() => void open()} type="button">
      Open
    </button>
  );
};
```

The verb and its payload are checked against the studio's contracts, so a misspelled name or a
missing field does not compile. The answer is the `ToolResult` of that verb's data. Where its
contract states an `output`, `data` is typed by it after `ok` and a member of it is read
directly; a verb that answers no data reads `undefined`; and a refusal is the `ok: false` arm
under every verb. Nothing is parsed on the way back, so what the verb's handler returned is what
the surface holds.

The hook is bound to the studio's own contracts, so it reads this way whether or not your
program merged `ToolDispatchRegistry` and `ToolOutputRegistry`, which `@mountaya/studio`'s
README describes under "A typed answer for every verb". A name built at run time goes through
`useStudioDispatchUnsafe`, which takes any string and answers `data` as `unknown`.

A stand-in for `dispatch` in a suite of your own, a spy or a stub of the hook, is held to the
same answers, the rule `@mountaya/studio`'s README states for a double of any dispatch. One that
only refuses is a `StudioDispatchFn` as written, since a refusal is the answer of every verb, and
so are a function that forwards to a bus naming `StudioToolOutputs` and a spy typed by the
dispatch, `vi.fn<StudioDispatchFn>()`, resolved with a plain `ok` or a refusal. A function whose
own type answers one `ok` under every verb, an arrow function or a spy built over one, is
refused with TS2322 naming its answer and the dispatch's, because a verb that states data would
read an answer with none: assert it where it is handed over, `spy as StudioDispatchFn`. A suite
that asserts on what a verb answered mounts `StudioProvider` over `studioToolBus()` from
`@mountaya/studio/testing` and takes the hook as it is: that bus answers each verb's own data and
holds it to the verb's contract.

## The seams are the same ones

Glyphs resolve through `useMountayaUiIcons` of `@mountaya/elements-react`, the studio's copy
through its own bundle (`useStudioStrings`) and the map chrome's through `useMountayaStrings` of
`@mountaya/elements-react`, and colour through `--mtya-*` custom properties. A licensee holding a
Nucleo licence passes their own icon table and gets pixel parity with Mountaya's own studio;
everyone else gets the bundled Lucide set. No licensed path data ships here, and no i18n runtime
does either.

A control a host places over the studio's map keeps the studio's edge inset with
`var(--mtya-edge-inset)`, the token every control of the studio is placed by.

The glyph set this package reads is the OUTLINE one, where the map controls read a FILLED one.
That is not a preference: a control sits on a map and has to read as a solid shape over
terrain, and a menu item sits beside text and has to weigh what the words weigh. Passing a
filled family to `uiIcons` draws Mountaya's menus in blobs.

### Words: the provider for the studio, a prop for one surface

`MountayaStudioHost` (or `StudioProvider`) takes `i18n.studioStrings` for the whole editor and
`i18n.strings` for the map chrome, each merged onto the language it was given. That is the seam
for an application that mounts the studio:

```tsx
import type { Mountaya } from "@mountaya/client";
import { MountayaStudio, MountayaStudioHost } from "@mountaya/studio-react";

// The client of "A whole studio" above: a publishable key, and a session token minted for the
// member the studio acts as. A studio refuses to mount under a key alone.
declare const mountaya: Mountaya;

export const RenamedStudio = () => (
  <MountayaStudioHost
    client={mountaya}
    i18n={{
      strings: { controls: { zoomIn: "Closer" } },
      studioStrings: { actions: { cancel: "Close" } },
    }}
  >
    <MountayaStudio />
  </MountayaStudioHost>
);
```

A surface you mount YOURSELF takes one of its own, scoped to the sections it says:

<!-- typecheck:skip an opening tag with no children, which cannot parse and cannot be closed here -->

```tsx
<EmbedWizard strings={{ embed: { title: "Put this map on your site" } }}>
```

It folds onto whatever the provider resolved (an override naming one key leaves the rest of the
section alone), and it reaches the steps, rows and pickers that surface draws. Sections it never
says are a type error rather than a key that compiles and changes nothing.

Which surfaces take it is not a list to memorise: a surface this package places is driven by the
provider above it, and a surface nothing here mounts takes the prop. `apiShape.test.tsx` derives
both halves, so a surface that ships without one fails on the day it ships.

## Adding to it: plugins

The seams above are how you REPLACE what the studio does. `plugins` is how you ADD to it, at the
places the studio opens on purpose: the itinerary, segment, waypoint and zone menus, the map's
control rail and its right-click footer, and the elevation panel's header and plot.

```tsx
import { Mountaya } from "@mountaya/client";
import {
  MountayaStudio,
  MountayaStudioHost,
  type StudioReactPlugin,
} from "@mountaya/studio-react";

declare const sendSegment: (segmentId: string) => Promise<void>;

// The client of "A whole studio" above: a publishable key, and a session token minted for the
// member the studio acts as. A studio refuses to mount under a key alone.
declare const mountaya: Mountaya;

// Module scope, not inline. The registry replaces a stored declaration when its reference
// changes, which is what makes re-localizing labels work, so an array rebuilt on every render
// of your host re-renders the menus beneath it.
const strava: StudioReactPlugin = {
  contributions: [
    {
      gate: { capabilities: ["editor"] },
      id: "send",
      label: "Send to Strava",
      run: (_ctx, target) => void sendSegment(target.segmentId),
      slot: "segment.menu",
    },
  ],
  id: "acme.strava",
};

export const Studio = () => (
  <MountayaStudioHost client={mountaya} plugins={{ install: [strava] }}>
    <MountayaStudio />
  </MountayaStudioHost>
);
```

**A contribution is data.** A `label`, an optional `icon` and a `run` are enough to get a menu
item that reads like the ones beside it (the right type scale, the right glyph slot, the right
destructive tone, the right disabled treatment) without importing anything from this package's
design system. A contribution that needs more than a row carries a `view` instead: a React node,
rendered in place, which is what a control with its own popover or a band over the elevation
curve is.

**Gating is two states, and they are the two this package already uses.** A `gate` that refuses
on a capability, an entitlement or your own predicate HIDES the contribution, the same stance
the video-export item takes for a viewer whose agreement does not include it. An agent run in
progress DIMS it and names why, because it is coming back in a moment.

**One broken plugin cannot take a menu with it.** Every contribution renders inside its own error
boundary whose fallback is nothing at all, and all three failure paths arrive at your `onError` as
one object discriminated on `kind`:

```ts
import { isStudioPluginError } from "@mountaya/studio/plugins";
import type { StudioPluginFailure } from "@mountaya/studio-react/headless";

declare const report: (subject: string, detail: unknown) => void;

export const onError = (failure: StudioPluginFailure) => {
  if (failure.kind === "install") {
    // The registry refused the declaration, so there is no contribution to name: producing one
    // is exactly what the refusal prevented. The defects say why it was refused.
    const detail = isStudioPluginError(failure.error) ? failure.error.defects : failure.error;

    report(failure.plugin.id, detail);

    return;
  }

  // `run` threw, or `view` threw during render. A `view` failure also carries React's own
  // `info`, whose component stack says where inside the plugin's tree it broke.
  report(failure.contribution.qualifiedId, failure.error);
};
```

A boundary clears itself when you swap the declaration, so a fixed plugin comes back without
remounting the studio.

**`install` and the engine compose.** Pass an `engine` of your own (a settings screen that
enables a plugin, a marketplace that loads one on demand), and `install` still reconciles into it:
a reconciliation takes back only what a declared list installed, never what you installed through
the engine yourself. The host attaches its tool bus to whichever engine it ends up with, for
as long as it is mounted, so a plugin's `tools` are dispatchable by the co-pilot either way.

The contract and the registry live in `@mountaya/studio/plugins`, framework-free. The slots are a
closed vocabulary of `@mountaya/studio`, validated with Zod because a manifest can arrive off a
wire; the studio is TypeScript-only, and no other language SDK implements it. `useStudioPlugins()` hands
back the live registry for a host that installs and uninstalls at runtime, and `usePluginSlot()`
is what a surface of your own reads to draw a slot itself.

## Configuring the host

`MountayaStudioHost` is the one component a consumer mounts, so everything there is to decide
about a studio is a prop on it. Every optional prop has a stated absence (omit it and the host
either inherits what is above it or the surface it feeds renders its own off state), so a first
mount is `client` and `children` and nothing else.

<!-- props:start -->

<!-- Generated by scripts/generate/generate-readme-props.mjs. Run `npm run generate:readme`. -->

#### `MountayaStudioHost`

| Prop | Type | |
| --- | --- | --- |
| `assets` | `StudioAssetsConfig` | Where the pictures come from: the glyph tables, the relief raster, the activity and layer thumbnails and the routing guide's pictures. |
| `appearance` | `StudioHostAppearanceConfig` | What it looks like: the scheme, the density, the tokens, the theme, the canvas paint. |
| `behavior` | `StudioHostBehaviorConfig` | What it does, and what you do instead: `handlers`, `seams`, `confirm`, `notify`, the routers. |
| `children` **(required)** | `ReactNode` | What the studio mounts inside every provider it wires: a `MountayaStudio`, a `MountayaStudioViewer`, or surfaces you have arranged yourself. |
| `client` | `Mountaya` | The client every read and write beneath this host runs on. |
| `data` | `StudioHostDataConfig` | What the studio is showing, and to whom: the catalog, the grants, the store, the viewer. |
| `i18n` | `StudioI18nConfig` | Which words, and which regional conventions: the language, the locale, both bundles. |
| `itineraryId` | `string \| null` | The itinerary the studio opens, `null` to clear it, omitted to leave activation to a surface below. |
| `plugins` | `StudioPluginsConfig` | What a third party ADDS to it: the plugins to install, where a failure goes, the engine. |

##### `assets`

| Prop | Type | |
| --- | --- | --- |
| `activityIconUrl` | `(slug: string) => string \| undefined` | Where an activity's silhouette can be fetched as an image, for the surfaces that composite rather than render: the recorder's focus marker and the elevation profile's follow-marker. |
| `controlIcons` | `MountayaElementsProviderProps["controlIcons"]` | Glyphs for the map controls. |
| `demUrl` | `string` | The elevation raster every map in the studio bakes its always-on relief from, as a TileJSON URL. |
| `importRoutingGuidePictures` | `ImportRoutingGuidePictures` | The pictures the import routing guide argues with, each as a URL you serve. |
| `layerThumbnail` | `(kind: StudioLayerKind, slug: string) => string \| undefined` | The picture of a map layer, for the card grids that offer one. |
| `markerIcons` | `MountayaElementsProviderProps["markerIcons"]` | Glyphs for the places an element draws, the waypoint marks on an elevation curve. |
| `uiIcons` | `MountayaElementsProviderProps["uiIcons"]` | Glyphs for the studio's own surfaces, as distinct from the map controls. |

##### `appearance`

| Prop | Type | |
| --- | --- | --- |
| `className` | `string` | A class of your own on the surface's root element, merged with `.mtya-studio`, which the stylesheet's container queries measure and its token block is declared on. |
| `colorScheme` | `"dark" \| "light"` | Which colour scheme to paint in. |
| `density` | `StudioDensity` | How tightly the studio draws its panels, forms and conversation. |
| `header` | `StudioHeaderOverride` | What `<StudioHeader />` draws in place of the Mountaya lockup: a node of your own, or a `{ icon, title, baseline }` rendered in the studio's own treatment. |
| `mantine` | `"inherit" \| "provide"` | Whether this host mounts a `MantineProvider` or inherits the one above it. |
| `paint` | `MapPaintOverrides` | Overrides for what the MAP draws: the itinerary stroke, its casing, the layer ranks, the palette a new segment is assigned from. |
| `style` | `ElementStyle` | Inline style on the surface's root, merged over the layout it needs for itself and over the tokens, so `style={{ "--mtya-accent": "#7048e8" }}` overrides the one property it names. |
| `theme` | `MantineThemeOverride` | The Mantine theme this host merges over the studio's published base: the base first, then the density, then this. |
| `tokens` | `StudioTokens` | Overrides for the `--mtya-*` properties the studio and its elements are drawn with. |

##### `behavior`

| Prop | Type | |
| --- | --- | --- |
| `appOrigin` | `string \| null` | The origin every link that has to work outside this tab is built from: the embed snippet a publisher pastes into their own page, and the share link they send. |
| `billing` | `StudioBillingGateSeam` | The seam a verb outside the viewer's agreement hands its subject to, so the host attaches its own action. |
| `confirm` | `StudioToolContext["confirm"]` | The gate the bus awaits before a destructive verb runs. |
| `copilot` | `StudioCopilotSeam` | The host's binding of the co-pilot: whether it may run for an organization, which model line to name, and what to show in place of the conversation when the host withholds it. |
| `handlers` | `StudioHandlers<StudioToolContext>` | Handlers to add or replace, spread over the published defaults: a key that names a published verb replaces its handler and leaves the rest of the studio as shipped. |
| `invalidateAiConfig` | `(organizationId: string) => void` | Marks an organization's AI configuration stale after a co-pilot run is refused for a fault that turns on it: the configuration is missing, or the reader has no access to it. |
| `invalidateMemberships` | `() => void` | Marks the reader's memberships stale after a co-pilot run is refused or ended for want of access: its start or its stream is answered 402, 403 or 404, a message finds its run gone, or the run ends because its member may not run it there any more (no write role in its organization, or an agreement that does not include Map Studio). |
| `navigation` | `NavigationSeam \| null` | The router the studio sends a reader through when a surface links somewhere. |
| `navigationBlocker` | `StudioNavigationBlocker` | The gate that holds a departure while there is unsaved work. |
| `notify` | `StudioNotify` | How the studio tells a reader something happened. |
| `onDispatch` | `ToolDispatchObserver` | A telemetry observer, called once per dispatch with its outcome and latency, for every verb a reader runs and every verb the co-pilot runs. |
| `onSignInRefused` | `() => void` | Asks the host whether the reader is still signed in after the API refused the browser's own session under a co-pilot run: its start, its stream or a message into it is answered 401, as it is once the reader signs out or their session is revoked. |
| `recognizers` | `readonly ThrownRecognizer[]` | Recognizers for a host's own thrown errors, asked before the status table and before the published ones, which stay. |
| `recoveryAddendum` | `RecoveryAddendum` | The host's own remedy for a co-pilot call that failed, which the model reads after the playbook's recovery for that tool and code: where in this product a reader finds what the failure says is missing. |
| `resolvePeerName` | `StudioPeerNameSeam` | How a collaborator's user id becomes a name, for every surface that names a peer. |
| `routesServerTools` | `boolean` | Whether a co-pilot run names the server tools its model sees, from the tools the conversation's surfaces route to. |
| `seams` | `StudioSeamOverrides` | The capabilities the studio takes from the world around it, wholly or in part. |
| `threadsUrl` | `AgentThreadsUrlSeam` | How the open co-pilot thread is mirrored into the address bar, and read back out of it. |
| `url` | `StudioUrlSeam` | The studio's own slice of the address bar, which a content-open verb patches so a reload reopens what was open. |
| `video` | `StudioVideoConfig` | What the export-as-video wizard `MountayaStudio` opens is bound to: its director's remedy for a failed call, and the transform its preview map's tile requests ride. |

##### `data`

| Prop | Type | |
| --- | --- | --- |
| `activities` | `readonly CategoryActivities[] \| null` | The activity catalog every surface that names an activity reads. |
| `capabilities` | `Iterable<ToolCapability>` | What this studio grants. |
| `organizations` | `StudioOrganizations` | The organizations this reader may write to, for every scope picker in the studio. |
| `persistence` | `StudioPersistence` | Where a committed write GOES. |
| `queryClient` | `QueryClient` | The query client every read beneath this host runs on. |
| `store` | `UiStoreApi` | The studio's state, from `createUiStore()`. |
| `surface` | `"embedding" \| "studio-embedded"` | The product this host renders: `"studio-embedded"`, the Embedded Studio, where none is stated, or `"embedding"`, Map Publishing's hosted embed served from Mountaya's own origin. |
| `viewer` | `StudioViewer` | The person reading this studio: their id, their entitlements, and the units they read in. |

##### `i18n`

| Prop | Type | |
| --- | --- | --- |
| `language` | `MapLanguage` | The language a surface reads in. |
| `languageMark` | `(language: MapLanguage) => ReactNode` | The mark every language picker in the studio draws beside a language name. |
| `languages` | `readonly MapLanguage[]` | Which languages the studio's own pickers offer. |
| `locale` | `string` | The locale a NUMBER, a date and a relative moment are written in. |
| `strings` | `ElementsStringsOverrides` | Copy overrides for the ELEMENTS' own bundle, merged onto the selected language. |
| `studioStrings` | `StudioStringsOverrides` | The studio's own sentences, merged onto the selected language, key by key: an override that names one sentence leaves the rest of its section as shipped. |
| `studioTranslations` | `Translations<StudioStrings>` | The STUDIO's words in each language beyond English the page imported, keyed by language: `{ fr: frStudioStrings }` from `@mountaya/studio/strings/fr`, beside the elements' French in `translations`. |
| `translations` | `Translations<ElementsStrings>` | The elements' words in each language beyond English that the page imported, keyed by language: `{ fr: frElementsStrings }` from `@mountaya/elements/i18n/fr`. |

##### `plugins`

| Prop | Type | |
| --- | --- | --- |
| `engine` | `StudioPluginEngine<ReactNode>` | A plugin engine of your own, instead of the one the host builds. |
| `install` | `readonly StudioReactPlugin[]` | The plugins this studio installs, reconciled by id whenever the array changes. |
| `onError` | `StudioPluginErrorReporter` | Where a failed plugin is reported, as ONE object discriminated on `kind`: a `run` that threw, a `view` that threw during render, or an `install` the registry refused. |

#### `MountayaStudio`

| Prop | Type | |
| --- | --- | --- |
| `className` | `string` | A class of your own on the editor's root element. |
| `style` | `ElementStyle` | Inline style on the editor's root element, merged OVER the layout this surface needs. |
| `mapClient` | `MountayaMapOptions["client"]` | The client the map draws through. |
| `transformRequest` | `TileRequestTransform` | Overrides the transform that stamps a credential onto each tile request. |
| `demTilesUrl` | `string` | The terrain tiles the base map bakes its relief from, as a TileJSON or XYZ template. |
| `config` | `StudioConfig` | Which controls the studio offers, and which terrains and overlays it may show. |
| `preserveDrawingBuffer` | `boolean` | Whether the map's WebGL context preserves its drawing buffer. |
| `constraints` | `StudioConstraintResolver` | The camera's limits: a zoom floor and ceiling, and a boundary it may not leave. |
| `url` | `StudioUrlSeam` | The slice of the host's URL the studio mirrors its map state into, and restores it from on mount. |
| `collabEngine` | `CollabEngine \| null` | The live collaboration session for the open itinerary. |
| `zoneCollabEngine` | `CollabEngine \| null` | The live collaboration session for the open zone. |
| `googleMapsApiKey` | `string` | The Google Maps key the Street View surfaces probe coverage and open a panorama with. |
| `streetViewHandle` | `ReactNode` | The draggable handle a reader drops onto the map to open Street View. |
| `elevationPanel` | `(collapsed: boolean) => ReactNode` | The elevation panel, drawn inside the studio's own docked sheet. |
| `modals` | `ReactNode` | The host's own portalled surfaces, mounted inside the studio's element context so they read the same glyphs, copy and map. |

<!-- props:end -->

## Troubleshooting

### The studio renders unstyled

The application imports no `@mountaya/studio-react/styles.css`, which draws the dialogs, inputs
and menus as well as the map's canvas, the panels, the rows and the controls. A date picker, a
file drop target or a code snippet unstyled in a studio that otherwise looks right is an
application importing `@mantine/core/styles.css` in place of this package's sheet, which carries
more than that one. [A whole studio](#a-whole-studio) has the import.

### `MountayaStudioHost` or a studio hook throws, naming what is missing above it

The host throws when it is mounted with no client: pass `client`, or mount a `MountayaProvider`
from `@mountaya/client-react` above it. A hook of this package that reads a seam throws a
`MountayaElementsError` naming the hook, the component that supplies the seam and, where the
seam is a prop, the prop. The component it names is the one to mount: `MountayaStudioHost` for
the assembled studio, a provider from `@mountaya/studio-react/headless` for an arrangement of
your own.

### `MountayaStudioHost` throws a `MountayaConfigurationError` naming a token minted for `api`

Your endpoint minted the studio's session token without `surface: "studio-embedded"`, so it was
minted for `api`, the surface of your own clients, which a studio does not run on. Add `surface`
beside `publishable_key` in the `POST /v1/sessions` call, for the editor and a read-only viewer
alike. A token whose surface cannot be read off it is one that is not the token `postSession`
answered: hand the client that token as it came.

### `MountayaStudioHost` throws a `MountayaConfigurationError` naming a publishable key given no session token

The client carries `{ publishableKey }` alone, and a studio runs on a session token minted for
`studio-embedded`, a read-only viewer included. Have your server mint one with `POST /v1/sessions`
and `{ publishable_key, surface: "studio-embedded" }`, with `user_id` naming the member an editor
acts as, and build the client over `useSessionToken`'s `session`, as
[A whole studio](#a-whole-studio) does. The same refusal names `MountayaStudio`'s or
`MountayaStudioViewer`'s `mapClient` when a map client of its own carries a key alone.

### `MountayaStudioHost` throws a `MountayaConfigurationError` naming the hosted embed

The host states `data.surface` as `"embedding"`, which is read-only, and `data.capabilities` grants
`editor` or `authenticated` beside it. Set `data.capabilities` to `["embedding", "share"]` or leave
it out, or leave `data.surface` out for an Embedded Studio that edits.

### The studio renders nothing, and the page shows no error

The client's session token is still on its way, and the host renders nothing beneath it until it
lands: your endpoint has not answered the first mint yet. Once a mint fails, the studio mounts,
and what it reads is refused with the mint's error as its `cause`, which `useSessionToken` also
reports as `error` while it keeps trying.

### The map draws, and search, routing or the elevation profile fail

Those read the Data API, which requires a session token beside the publishable key, and the
client held none when it sent them: the mint failed (the error's `cause` is the mint's own), or
the client was built over `getToken` rather than `session`, so it sent the key alone before the
first token. Build the client over `session`, as [A whole studio](#a-whole-studio) does.

### The studio opens the published itinerary and not the draft, or its read answers `404`

The itinerary was read under the publishable key alone, which the API answers with the last
published snapshot, whose segments and waypoints carry ids of their own that name nothing in the
draft, and with `404` for an itinerary never published. The client was built over `getToken`
rather than `session`, or the first mint failed. Build the client over `session`, as
[A whole studio](#a-whole-studio) does. Or the token was minted without `user_id`: such a token
reads as the key alone, so mint the editor's with `user_id` set to the member your backend signed
in.

### The map mounts and draws no tile, with nothing thrown

The tile worker's address was resolved by no bundler, which the development console names once.
Vite resolves it, as `examples/studio-vite` builds, and so do both of Next.js's bundlers, as
`examples/next-app` builds: each writes the worker into its output as an asset of its own. The
Troubleshooting section of `@mountaya/elements`' README has the fix for a build that does not.

### The co-pilot panel never opens

The host states no `behavior.copilot`: a studio with no co-pilot seam runs no co-pilot. State the
seam on `MountayaStudioHost`.

### "Export as video" opens two wizards, or a wizard whose preview stays black

A `VideoExportWizard` of your own is mounted beside `MountayaStudio`, which mounts one itself. The
one beside it reads the map's layer catalogue from no map, so its preview resolves no base map.
Remove yours, and state its `recoveryAddendum` and `transformRequest` on `behavior.video`.

Or the viewer is not granted the `copilot` entitlement, and the co-pilot seam states no
`withheldNotice` to show in the conversation's place. A viewer the co-pilot is withheld from has
no conversation to reach, so with no node from the host the panel has nothing to draw and stays
closed. The viewer a host that states none is given holds no entitlement. Build `data.viewer`
with `usePlatformViewer` ([Who is reading](#who-is-reading)), which holds `copilot` where Mountaya's
answer for the scope in view lists it. Or supply the node: answer a `withheldNotice` from
`behavior.copilot` for the viewers the co-pilot is withheld from.

### The co-pilot tells a member without edit access about an agreement

Mountaya withholds the `copilot` entitlement from a role that does not write in the organization,
even where the organization's agreement covers the co-pilot, and the panel shows the seam's
`withheldNotice` for every viewer without it. Answer `CopilotNoAccessCard` as the notice for that
reader: it says the co-pilot is for an owner, an admin or a contributor, where words about an
agreement would be false.

### The editor opens an itinerary read-only

The reader may not edit it. `data.organizations` states a `writable.writableOrgIds` that leaves
out the organization that owns the itinerary, because the reader's role there reads only; or the
itinerary is personal and somebody else's; or the organization's agreement does not include Map
Studio, which the roster's `writeRefusal` answers as `agreement`. After a role changes, read the
memberships again and hand the host the roster they produce ([Who may edit](#who-may-edit)). A
studio opened under a session token minted with no `user_id` is read-only throughout: mint the
token for the member signed in.

### A menu, a modal or a tooltip does not show

The surface is drawn in a node no document holds. `mountayaStudioTheme` points every portalled
surface at one node, by its class, and a tree drawn with the theme in a document that holds no
such node shows no menu, no modal and no tooltip: Mantine draws a surface whose target matches
nothing in a node it attaches nowhere. `MountayaStudioHost` mounts the node itself. An
arrangement of your own mounts `StudioPortalScope` inside its root, around its content. The
scope hands each surface its node as an element, so a studio drawn inside a shadow root keeps
its surfaces inside it, where the class is found by nobody.

### Cmd or Ctrl+S, Enter or Escape does nothing while an edit is armed

A key handler of the page prevents the key's default on the window or the document ahead of the
studio, often to keep the browser's save dialog off Cmd or Ctrl+S (Mantine's `useHotkeys`
included), and the studio leaves a key whose default a nearer surface prevented. Prevent the
default only where the studio is not mounted, or let the press through while it is. A second
editing keymap on the page is the same case: the first to hear the press prevents its default,
and the other leaves it, so the press acts on the studio whose keymap heard it first.

### A surface in a suite throws "useMountaya was called outside a `<MountayaProvider>`"

The surface reads through the transport, and the suite mounts it with no client above it. Mount
it inside `WithMountayaClient` from `@mountaya/studio-react/testing`, with an answer for each
request it reads keyed by its method and path (`"GET /v1/users/user-1/collections"`). A request
the table does not name is answered `404`, and none leaves the machine. An answer written
`{ status, body }` is answered under that status, so a suite reaches a surface's `401`, `403` and
`5xx` paths through the client's own errors.

### A build cannot resolve `terra-draw`, or the video export fails to load `mediabunny`

The installer runs with hoisting off (pnpm under `hoist=false`), so the editor's peers that this
package installs for `@mountaya/elements` and `@mountaya/elements-react` are not reachable from
them; npm's default layout, npm's linked layout and pnpm's default each place them where they
resolve. Add them to the application: `terra-draw`, `terra-draw-maplibre-gl-adapter`,
`@maplibre/maplibre-gl-directions`, `mediabunny` and `@googlemaps/js-api-loader`, at the ranges
this package's manifest states.

### A type-check rejects `import "@mountaya/studio-react/styles.css"` with `TS2882`

TypeScript checks a side-effect import, and has no declaration for a stylesheet. Vite and Next.js
declare one for the application; an application bundled by esbuild alone, or by another bundler
that ships no such declaration, states it in a `.d.ts` file of its own:
`declare module "*.css";`.

### `npm install` fails with `ERESOLVE`

A peer cannot be satisfied by a single version. Every `@mountaya/*` package is published
together at one version and each pins the others to exactly that version, so installing one at
another version fails: install every name on the install line at the same one. `maplibre-gl`,
`react` and `@tanstack/react-query` are ranges, and an application or another package asking
for a release outside one fails the same way.

## Exports

<!-- exports:start -->

<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->

#### `@mountaya/studio-react`

The root also publishes every export of `@mountaya/studio-react/headless` and `@mountaya/studio-react/map`, listed under their own headings.

| Declared under | Values | Types |
| --- | --- | --- |
| components | `ActivityIcon`, `AgentEntityIndicator`, `AllowlistField`, `AppModal`, `ConfirmModal`, `CopilotNoAccessCard`, `DescriptiveMenuItem`, `DialogSubject`, `DisabledActionsButton`, `DraftProvenanceBanner`, `DraftSegmentRow`, `EditorListSection`, `EditorSaveFooter`, `EmptyState`, `ErrorAlert`, `FormErrorAlert`, `FullscreenHeader`, `FullscreenModal`, `ItineraryActionsMenu`, `ItineraryForm`, `ItineraryHeaderIdentity`, `ItineraryHeaderMeta`, `ItineraryHeaderTitle`, `ItineraryProfilePanel`, `ItinerarySegmentList`, `ItinerarySubHeader`, `ItineraryWaypointList`, `LanguageSelect`, `ListSkeleton`, `LockedActionsButton`, `METADATA_SEPARATOR`, `ModalFooter`, `MountayaStudio`, `MountayaStudioHost`, `MountayaStudioViewer`, `OrganizationScopeIcon`, `OrganizationScopeItem`, `OrganizationScopeOptionRow`, `PeerEntityIndicator`, `PeerLockTooltip`, `PersistedSegmentRow`, `PresenceRoster`, `PrivacyControl`, `PublicationNotice`, `RadioOptionCard`, `ReadOnlySegmentList`, `RenameInput`, `RowMetadata`, `SegmentGroupModal`, `SegmentList`, `SegmentSeam`, `SegmentSelect`, `ShareViewModal`, `SidenavContentBody`, `SidenavContentHeader`, `SidenavFormActions`, `StagingCreateFooter`, `StudioControls`, `StudioHeader`, `StudioPortalScope`, `StudioSectionBoundary`, `StudioToggleRow`, `SuggestForm`, `UnitPickerField`, `UnpublishedPanel`, `WarningAlert`, `WaypointIconCircle`, `WaypointList`, `WaypointRow`, `ZoneActionsMenu`, `ZoneForm`, `ZoneSubHeader` | `ActivityIconProps`, `AddSegmentButtonProps`, `AgentEntityIndicatorProps`, `AllowlistFieldProps`, `AllowlistVariant`, `AppModalProps`, `ConfirmModalProps`, `DescriptiveMenuItemProps`, `DialogSubjectProps`, `DisabledActionsButtonProps`, `DraftProvenanceBannerProps`, `DraftProvenanceBannerStrings`, `DraftSegmentRowProps`, `EditorListSectionProps`, `EditorSaveFooterProps`, `EditorSaveFooterStrings`, `EmptyStateProps`, `EmptyStateSize`, `ErrorAlertProps`, `FormErrorAlertProps`, `FullscreenHeaderProps`, `FullscreenModalProps`, `ItineraryActionsMenuProps`, `ItineraryActionsMenuStrings`, `ItineraryFormProps`, `ItineraryFormStrings`, `ItineraryHeaderTitleProps`, `ItineraryHeaderTitleStrings`, `ItineraryProfilePanelProps`, `LanguageSelectProps`, `ListSkeletonProps`, `LockedActionsButtonProps`, `MessageRating`, `ModalFooterProps`, `MountayaStudioHostProps`, `MountayaStudioProps`, `MountayaStudioViewerProps`, `OrganizationScopeIconProps`, `OrganizationScopeItemProps`, `OrganizationScopeItemStrings`, `OrganizationScopeOptionRowProps`, `PeerEntityIndicatorProps`, `PeerLockTooltipProps`, `PersistedSegmentRowProps`, `PresenceRosterProps`, `PresenceRosterStrings`, `PrivacyControlProps`, `PublicationNoticeProps`, `RadioOptionCardProps`, `ReadOnlySegmentListProps`, `RenameInputProps`, `RowMetadataProps`, `SegmentListProps`, `SegmentListRow`, `SegmentOption`, `SegmentRowChainActions`, `SegmentRowChainOptions`, `SegmentRowGroupActions`, `SegmentRowGroupRail`, `SegmentRowProps`, `SegmentSeamGroup`, `SegmentSeamProps`, `SegmentSelectProps`, `ShareViewModalProps`, `ShareViewModalStrings`, `SidenavContentBodyProps`, `SidenavContentHeaderProps`, `SidenavFormActionsProps`, `StagingCreateFooterProps`, `StagingCreateFooterStrings`, `StudioControlsProps`, `StudioPortalScopeProps`, `StudioSectionBoundaryProps`, `StudioToggleRowProps`, `UnitPickerFieldProps`, `UnpublishedPanelProps`, `ViewerProfileOptions`, `WarningAlertProps`, `WaypointIconCircleProps`, `WaypointListProps`, `WaypointListRow`, `WaypointRowProps`, `ZoneActionsMenuProps`, `ZoneActionsMenuStrings` |
| hooks | `scopeSubjectToSegment`, `useDiscardGuard`, `useItinerarySubject`, `useItineraryUsage`, `useLayerCatalogOptions`, `usePeerLockLabels`, `usePublishableScope`, `usePublishedItinerary`, `useStudioItinerary` | `AgreementLimits`, `CatalogOptionGroup`, `DiscardGuard`, `DiscardGuardCopy`, `DiscardGuardOptions`, `ItinerarySubject`, `ItineraryUsage`, `LayerCatalogOptions`, `PublishedItinerary` |
| providers | `AgentThreadsProvider`, `ItineraryViewProvider`, `StudioHostRegistryProvider`, `useAgentThreads`, `useStudioHostRegistry` | `AgentThreadsProviderProps`, `AgentThreadsValue`, `ItineraryViewProviderPersistedProps`, `ItineraryViewProviderPreviewProps`, `StudioHostRegistry`, `StudioHostRegistryProviderProps` |
| rules | `ACTIVITY_BADGE_BACKGROUND`, `ACTIVITY_GLYPH_COLOR`, `iconSizes`, `INPUT_LABEL_MARGIN_BOTTOM`, `menuActionIcons`, `mountayaStudioTheme`, `resolvePoiGlyph`, `STUDIO_NAVBAR_WIDTH`, `SWATCH_SECTION_WIDTH`, `SWATCH_SIZE`, `WAYPOINT_FALLBACK_ICON` | `MenuAction`, `StudioHostAppearanceConfig`, `StudioHostBehaviorConfig`, `StudioHostDataConfig`, `StudioPluginsConfig`, `StudioSize`, `StudioSpace`, `StudioTone`, `StudioVideoConfig` |
| `@mountaya/elements-react` | none | `ElementStyle` |
| `@mountaya/elements/profile` | none | `UnitFormatOptions` |
| `@mountaya/studio/agent` | none | `AgentThreadsStore`, `AgentThreadsStoreApi` |
| `@mountaya/studio` | none | `CatalogOption`, `EmbedZoomRange` |

#### `@mountaya/studio-react/copilot`

| Declared under | Values | Types |
| --- | --- | --- |
| components | `CopilotPanel` | none |
| hooks | `useStudioCopilotInset` | none |

#### `@mountaya/studio-react/embed`

| Declared under | Values | Types |
| --- | --- | --- |
| components | `EmbedBaseMapPicker`, `EmbedFieldControl`, `EmbedThemePicker`, `EmbedTintPicker`, `EmbedToggleSwitch`, `EmbedWizard` | `BaseMapOption`, `EmbedBaseMapPickerProps`, `EmbedConfigPatch`, `EmbedFieldControlProps`, `EmbedThemePickerProps`, `EmbedTintPickerProps`, `EmbedToggleSwitchProps`, `EmbedWizardProps`, `EmbedWizardStrings`, `StudioEmbedKeysSeam`, `StudioEmbedOrganization`, `StudioEmbedOrganizationSeam` |

#### `@mountaya/studio-react/headless`

| Declared under | Values | Types |
| --- | --- | --- |
| hooks | `STREETVIEW_CORRIDOR_METERS`, `useActiveCollabResources`, `useActiveItineraryResource`, `useActiveZoneResource`, `useAgentDriving`, `useBeginSegmentEdit`, `useBeginWaypointEdit`, `useCollectionScope`, `useDeferredClick`, `useEditActions`, `useEscapeKey`, `useInlineRename`, `useLiveAwareSegments`, `useMapHoveredRow`, `usePeerLockHolderId`, `usePlatformViewer`, `usePluginSlot`, `useSegmentList`, `useSegmentRow`, `useSegmentRowActions`, `useShallowSelector`, `useStoreSlice`, `useStreetViewCorridor`, `useStudioApi`, `useStudioCache`, `useStudioDispatch`, `useStudioDispatchUnsafe`, `useStudioEntitlement`, `useStudioFailureAlert`, `useStudioObserve`, `useStudioPreferences`, `useStudioResourceKey`, `useStudioSignedIn`, `useStudioStore`, `useStudioUnits`, `useStudioUrl`, `useStudioUserId`, `useStudioViewer`, `useStudioViewerEntitlement`, `useStudioViewerItineraryLimit`, `useStudioViewerPreferences`, `useStudioViewerUnits`, `useStudioViewerUserId`, `useUiStore`, `useUiStoreApi`, `useUiStoreShallow`, `useWaypointList`, `useWaypointRow`, `useWaypointRowActions` | `BeginSegmentEdit`, `BeginWaypointEdit`, `DeferredClick`, `EditActionsModel`, `InlineRename`, `MapHoveredRow`, `PlatformViewerState`, `ReadableStore`, `SegmentDraftSource`, `SegmentListActions`, `SegmentListModel`, `SegmentRow`, `SegmentRowActions`, `SegmentRowFailure`, `SegmentRowPostureState`, `SegmentRowVerb`, `SegmentSeamModel`, `StreetViewCorridor`, `StudioDispatchFn`, `StudioDispatchOverrides`, `StudioDispatchUnsafeFn`, `StudioFailureReporter`, `StudioPluginItem`, `UseEditActionsOptions`, `UseInlineRenameOptions`, `UsePlatformViewerOptions`, `UseSegmentListOptions`, `UseSegmentRowActionsOptions`, `UseSegmentRowOptions`, `UseStudioDispatch`, `UseStudioDispatchUnsafe`, `UseWaypointListOptions`, `UseWaypointRowActionsOptions`, `UseWaypointRowOptions`, `WaypointListModel`, `WaypointRowActions`, `WaypointRowFailure`, `WaypointRowModel`, `WaypointRowVerb` |
| providers | `MountayaStudioProvider`, `StudioBillingGateProvider`, `StudioCopilotProvider`, `StudioNavigationBlockerProvider`, `StudioNotifyProvider`, `StudioOrganizationsProvider`, `StudioPluginsProvider`, `StudioProvider`, `StudioStringsScope`, `useCapability`, `useCopilotAvailability`, `useCopilotModelLine`, `useCopilotSetupAction`, `useCopilotWithheldNotice`, `useStudioActivities`, `useStudioActivityIconUrl`, `useStudioAppOrigin`, `useStudioBillingGate`, `useStudioClock`, `useStudioContext`, `useStudioControlAnchors`, `useStudioDemUrl`, `useStudioDensity`, `useStudioFormatters`, `useStudioGeolocation`, `useStudioHeader`, `useStudioLanguageMark`, `useStudioLanguages`, `useStudioLayerThumbnail`, `useStudioLinks`, `useStudioMapSeams`, `useStudioNavigationBlock`, `useStudioNotify`, `useStudioOrganizations`, `useStudioPeerName`, `useStudioPlugins`, `useStudioScopedStrings`, `useStudioStorage`, `useStudioStrings`, `useStudioTokens`, `useStudioToolContext`, `useStudioWritableOrganizations` | `CopilotAvailability`, `MountayaStudioProviderProps`, `NavigationSeam`, `OrganizationScopeOption`, `ScopedStudioStrings`, `StudioBillingGate`, `StudioBillingGateProviderProps`, `StudioBillingGateSeam`, `StudioBillingSubject`, `StudioContextValue`, `StudioControlAnchors`, `StudioControlKind`, `StudioCopilotProviderProps`, `StudioCopilotSeam`, `StudioLayerKind`, `StudioNavigationBlockerProviderProps`, `StudioNotifyProviderProps`, `StudioOrganizations`, `StudioOrganizationsProviderProps`, `StudioPeerNameSeam`, `StudioPluginErrorReporter`, `StudioPluginFailure`, `StudioPluginsBinding`, `StudioPluginsProviderProps`, `StudioProviderDataConfig`, `StudioProviderProps`, `StudioReactPlugin`, `StudioReactPluginContribution`, `StudioReactPluginEntry`, `StudioReactPluginSubject`, `StudioSeamOverrides`, `StudioStringsScopeProps`, `StudioWritableOrganizations`, `WritableOrganizationOption` |
| rules | `createStudioCache`, `isStudioHeaderBrand` | `ImportRoutingGuidePictures`, `StudioAppearanceConfig`, `StudioAssetsConfig`, `StudioBehaviorConfig`, `StudioDataConfig`, `StudioDensity`, `StudioHeaderBrand`, `StudioHeaderOverride`, `StudioI18nConfig`, `StudioTokenName`, `StudioTokens` |

#### `@mountaya/studio-react/import`

| Declared under | Values | Types |
| --- | --- | --- |
| components | `DraftEntityList`, `ImportItineraryContent`, `ImportPreviewLegend`, `ImportRoutingGuideLink` | `DraftEntityListProps`, `DraftEntityListStrings` |
| providers | `ImportRoutingGuideProvider`, `useImportRoutingGuide` | `ImportRoutingGuideControls`, `ImportRoutingGuideProviderProps` |
| rules | none | `ImportRoutingGuidePictures` |

#### `@mountaya/studio-react/map`

| Declared under | Values | Types |
| --- | --- | --- |
| hooks | `useStudioConstraints`, `useStudioContextMenu`, `useStudioEnrichment`, `useStudioItinerarySelection`, `useStudioLayersScope`, `useStudioMapBindings`, `useStudioMapSync`, `useStudioOverlay`, `useStudioOverlayWithdrawal`, `useStudioPeerDrafts`, `useStudioPoiLayers`, `useStudioPreviewSync`, `useStudioSegmentEditing`, `useStudioSegmentViaPrompt`, `useStudioSplitPicking`, `useStudioSuggestionPicking`, `useStudioTimestamp`, `useStudioUrlState`, `useStudioWaypointEditing`, `useStudioZoneEditing`, `useStudioZoneOriginPicking`, `useStudioZoneSelection` | `PeerDraftSink`, `StudioMapContext`, `StudioMapSeams`, `UseStudioItinerarySelectionOptions`, `UseStudioMapBindingsOptions`, `UseStudioSplitPickingOptions`, `UseStudioZoneSelectionOptions` |
| `@mountaya/elements/collab` | `LIVE_SEGMENT_THROTTLE_MS` | none |

#### `@mountaya/studio-react/testing`

| Declared under | Values | Types |
| --- | --- | --- |
| testing | `fakeStudioHostRegistry`, `itineraryFixture`, `makeCollection`, `makeItinerary`, `makeItineraryFixture`, `makeLineSegment`, `makePoiWaypoint`, `unsettledViewer`, `viewerWith`, `WithMountayaClient`, `WithStudioHostRegistry`, `WithViewer` | `MountayaClientAnswers`, `ViewerFixture`, `WithMountayaClientProps`, `WithStudioHostRegistryProps`, `WithViewerProps` |

#### `@mountaya/studio-react/video`

| Declared under | Values | Types |
| --- | --- | --- |
| components | `VideoExportWizard` | `VideoExportWizardProps`, `VideoExportWizardStrings` |

<!-- exports:end -->

## Contributing

Published from
[`packages/studio-react`](https://github.com/mountaya/sdk-typescript/tree/main/packages/studio-react)
in `mountaya/sdk-typescript`, alongside the rest of the TypeScript SDKs and releasing with
them. The rules this package renders are
[`packages/studio`](https://github.com/mountaya/sdk-typescript/tree/main/packages/studio) in the same
repository, so a change spanning both is one commit. The exports and props tables above are
generated: run `npm run generate:readme` rather than editing them, and `npm run lint` checks
both.

[CONTRIBUTING.md](../../CONTRIBUTING.md) covers the setup, the gates `npm run lint` runs, and
what the guard tests are guarding. [CHANGELOG.md](CHANGELOG.md) is what changed. A security
issue goes to the address in [SECURITY.md](../../SECURITY.md), not to an issue.

## Licence

Published under the Mountaya SDK License: source-available, for use with the Mountaya services
while an agreement with Mountaya is in force. The terms are in [LICENSE.txt](LICENSE.txt), with a
French translation in [LICENCE.fr.txt](LICENCE.fr.txt). Embedded Studio, which this package assembles,
comes with a signed agreement.

The work this package bundles from other projects is listed, with each project's licence, in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
