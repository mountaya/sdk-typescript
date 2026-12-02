# @mountaya/studio

The map studio's logic, with no renderer and no framework attached: the rules a segment chain
obeys, the contracts a tool call is validated against, the stores a surface reads, and the tool
bus that runs them. `@mountaya/studio-react` renders it, and everything here runs in a worker, a
server render, a Node script or a React Native runtime with no DOM at all. The rules ship here
once, so a host whose list looks nothing like ours calls the same ones the studio does.

## Install

```bash
npm install @mountaya/studio @mountaya/elements
```

`@mountaya/elements` is an exact peer: this package is built on its renderer-free entries, and
the exact pin is what makes the one-version release train installable. `@mountaya/client` is an
optional, type-only peer: the wire vocabulary is named here and fetched nowhere. `maplibre-gl` is
not on that line: it is an optional peer of `@mountaya/elements`, and this package renders
nothing and imports it nowhere.

## A tool bus, with no page

Everything a studio does is a tool dispatched on a bus, and neither needs a renderer, a
framework or a DOM. `createStudioToolBus` builds the bus with every verb of the studio on it, and
a dispatch answers a result rather than throwing:

```ts
import { createUiStore, inertViewer, type StudioToolContext } from "@mountaya/studio";
import { createStudioToolBus } from "@mountaya/studio/handlers";
import { createInertStudioSeams } from "@mountaya/studio/seams";

const bus = createStudioToolBus();
const context: StudioToolContext = {
  bus: bus.dispatcher,
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: createInertStudioSeams().saveFile,
  ui: createUiStore(),
  viewer: inertViewer,
};

const result = await bus.dispatch(context, "studio.state.get", {});
console.log(result.ok ? result.data : result.error);
```

This is the same, as a whole program run by `node` with no bundler in front of it:

<!-- example: examples/studio-node/src/main.ts -->
```ts
import {
  createUiStore,
  inertViewer,
  type StudioToolContext,
  type ToolResult,
} from "@mountaya/studio";
import { createStudioToolBus } from "@mountaya/studio/handlers";
import { createInertStudioSeams } from "@mountaya/studio/seams";

// The claim this program runs to prove: the studio's rules need no page. Nothing here defines a
// DOM global, and an entry point that reached for one while loading would have thrown above.
if ("document" in globalThis || "window" in globalThis) {
  throw new Error("Run this where there is no DOM: it proves the studio needs none.");
}

/**
 * The bus, holding the studio's own verbs, each validated against its published contract before
 * its handler runs.
 */
const bus = createStudioToolBus();

/**
 * What a handler is invoked with. `bus` is the bus's dispatch surface and nothing else of it, so a
 * handler or a plugin chains into another verb and can take none off. `saveFile` is the one
 * `createInertStudioSeams` ships, with no disk to save to, and a seam the context leaves out (the
 * clock, the ids, the device's position, the camera planner) is answered by the studio's own
 * default. There is no `api` and no `map`, and a tool that needs either answers with a result,
 * never a throw.
 */
const context: StudioToolContext = {
  bus: bus.dispatcher,
  capabilities: new Set(["authenticated", "editor", "embedding"]),
  map: null,
  saveFile: createInertStudioSeams().saveFile,
  ui: createUiStore(),
  viewer: inertViewer,
};

/**
 * Prints one dispatch. `summary` and `error` are written for a log and for a model, and this is
 * a log: a surface a person reads branches on `code` and words the refusal itself.
 */
const report = (name: string, result: ToolResult): void => {
  console.log(
    result.ok
      ? `${name}: ${result.summary}`
      : `${name}: refused with ${result.code ?? "no code"} (${result.error})`,
  );
};

/** A read: the studio's state as a whole, straight from its stores. */
const state = await bus.dispatch(context, "studio.state.get", {});
report("studio.state.get", state);

/** A refusal: a verb that drives the map, dispatched where no map is mounted. */
const zoom = await bus.dispatch(context, "studio.map.zoomIn", {});
report("studio.map.zoomIn", zoom);

// Dispatch resolves either way, so the two outcomes are checked and not caught.
if (!state.ok || zoom.ok || zoom.code !== "no-map") {
  process.exitCode = 1;
}
```

That block is `examples/studio-node/src/main.ts`, byte for byte, and
`npm run dev --workspace @mountaya/example-studio-node` runs it. It prints one line per
dispatch:

```text
studio.state.get: Studio state: no itinerary open.
studio.map.zoomIn: refused with no-map (no map is currently mounted)
```

`createStudioHandlers` returns the studio's own verbs as a plain map and `registerStudioTools`
puts them on the bus, each behind the contract its name identifies. The context is what makes
the same verbs do more: a host that draws hands it a `MapClient` as `map`, one that persists
hands it an `api`, and [The seams](#the-seams) says what each seam on it is for. The refusal
is the other half of the example. `dispatch` resolves with it, so the program checks `ok` and
catches nothing, which [Troubleshooting](#troubleshooting) says of every dispatch.

`studio.video.open` opens the video wizard with no route, so a host that drives it through the
bus follows with `studio.video.route.set`: the route built with `itineraryToRouteGeometry` of
`@mountaya/elements/camera`, and the profile with `videoProfileSource`, whose docblock has the
example.

## The entry points

| Entry | Take it when |
| --- | --- |
| `@mountaya/studio` | you want the rules, the contracts, the stores and the tool bus |
| `@mountaya/studio/handlers` | you are registering the default tool surface on a bus |
| `@mountaya/studio/engines` | you are binding a surface of your own to one of the studio's machines |
| `@mountaya/studio/seams` | you are wiring what the studio takes from the world around it |
| `@mountaya/studio/strings` | you are rendering the studio's own copy, or overriding it |
| `@mountaya/studio/strings/fr` | your page reads in French: the studio's copy in French |
| `@mountaya/studio/agent` | you are routing an assistant through the studio's tools, or running its conversations |
| `@mountaya/studio/plugins` | you are adding something of your own to a studio's surfaces |
| `@mountaya/studio/time` | you need the sun's position for a point and an instant |
| `@mountaya/studio/testing` | you are writing a test against a studio surface |

Each subpath is opt-in: the root barrel does not mirror them, so a consumer who wants the rules
a segment chain obeys never resolves the studio's whole copy, a routing table, or `suncalc`.

## What it never does

- **It never calls `fetch`.** A handler is handed a client and calls it; the transport is
  `@mountaya/client`'s and the decision to make a request is the caller's.
- **It never names React, MapLibre or a design system.** `boundary.test.ts` asserts it against
  the source tree and against the built artifact, so the promise is a property of what ships.
- **It never reaches a renderer-bound entry.** `@mountaya/elements` itself and its `./editor`,
  `./testing`, `./video` and `./view` entries are named nowhere, types included: the map client's
  shapes come from `@mountaya/elements/map-client` and the label languages from
  `@mountaya/elements/i18n`, so the declarations type-check with no `maplibre-gl` installed, and
  `src/boundary.test.ts` fails a built entry that reaches `maplibre-gl`.

## A typed answer for every verb

What a dispatch takes and what it answers are both read off the verb's contract. A contract
states `input` and, beside it, `output`: the Zod schema of the `data` its tool answers. The
handler's return is typed by that schema, `StudioToolOutputs` maps each tool name to the data it
infers, and a `dispatch` by name answers it.

A host binds the studio's names to its own program by merging them into the registries, in a
module of its own tree:

```ts
import {
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  ToolBus,
} from "@mountaya/studio";

declare module "@mountaya/studio" {
  interface ToolDispatchRegistry extends StudioToolInputs {}
  interface ToolOutputRegistry extends StudioToolOutputs {}
}

/** Typed by both registries: the context is the only type argument left to name. */
export const bus = new ToolBus<StudioToolContext>();
```

`ToolDispatchRegistry` is what `dispatch` checks a name and its payload against, and
`ToolOutputRegistry` is what it answers. With both merged, a bus and a dispatch slice that name
no maps of their own are the studio's:

```ts
const view = await bus.dispatch(ctx, "studio.map.getView", {});

if (view.ok) {
  // `view.data` is the data the contract of `studio.map.getView` states, as its handler
  // returned it: no cast, and no narrowing beyond `ok`.
  console.log(view.summary, view.data.zoom);
} else {
  console.log(view.code, view.error);
}
```

Where a verb's data is an object, `data` is a required member of the `ok` answer and a reader
takes a member of it directly. A verb that answers no data states `toolNoDataSchema`, and its
`data` is `undefined`. A contract that states no `output` answers `data` as `unknown`, and so
does a name built at run time, which is what `dispatchUnsafe` is for.

The outputs line is the host's to add. A host that merges the inputs alone compiles as it is
and reads every `data` as `unknown`. A host that names its maps as type arguments names both,
`new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>()`: a bus instance that
names no outputs is no `bus` for a context whose verbs state them, though its `dispatcher` is,
since the slice is the same object under either map.

**The bus parses no answer.** What a handler returns is what a reader reads, so `output` is
transform-free, and a handler whose data misses a member of it, or types one otherwise, does not
compile. A member more than it states is one the compiler takes, and a value whose type lies is
another: both are caught where a suite runs. `studioToolBus()` and `emptyStudioToolBus()`, from
`@mountaya/studio/testing`, hold every `ok` answer to the `output` its tool states, and a
dispatch whose answer is outside it rejects with an error naming the tool. So write an object
output as `z.strictObject`, where a member more is an answer outside it.

A tool of your own states `output` the same way. `Tool` takes the schema as a type argument
after its capability and types the handler by it, and a bare `Tool<Ctx>` answers `data` as
`unknown` with or without one. A function of your own that forwards a name it has not resolved
returns `ToolResultOf<StudioToolOutputs, TName>`, the type `dispatch` itself answers.

**A double of a dispatch is held to the same answers.** A refusal is the answer of every verb,
so a dispatch written by hand that only refuses fits a typed slot as it stands, and a wrapper
generic in the name returns a refusal of its own. One that answers the same `ok` under every
name does not fit where a verb of the slot states data, since it would hand a reader an answer
with nothing to read. A suite dispatches through `studioToolBus()`, which runs the studio's
handlers and holds each answer to its `output`, or types its double by the names it answers.
The slots are a bus slice (`ToolBusDispatch`), a context's `bus`, and an engine's `dispatch`,
`ZoneFormDispatch` among them.

## A refusal ahead of the confirmation

A tool marked `requiresConfirmation` asks its reader before its handler runs. A tool that can
already tell it refuses a call states a `precondition`, and the bus runs it after the input
parses and before it asks. A refusal it answers is the dispatch's answer: no prompt is raised and
the handler does not run, so nobody is asked to approve what the tool then refuses.

```ts
import { registerStudioTools } from "@mountaya/studio";

registerStudioTools(bus, {
  "studio.itinerary.segment.rename": {
    handler: (_ctx, { name, segmentId }) => ({
      ok: true,
      summary: `Renamed ${segmentId} to ${name}.`,
    }),
    precondition: (ctx, { segmentId }) =>
      ctx.ui.getState().activeItinerary?.segments.some((segment) => segment.id === segmentId)
        ? null
        : { code: "not-found", error: `no segment ${segmentId} is open`, ok: false },
    requiresConfirmation: true,
  },
});
```

It takes the context and the parsed input the handler takes, and answers at once: `null` to
carry on, or the refusal. It reads state and writes nothing. The handler keeps every refusal its
precondition states, because what the precondition read can change while the reader is asked.
One that throws is answered as a handler that throws is, and a tool that asks nothing is held to
its precondition as well. A tool of your own states it the same way, as a member of the `Tool`
it registers.

## Plugins

The seams above are how a host REPLACES what the studio does. `@mountaya/studio/plugins` is how
one ADDS to it: a declaration (an id, what it contributes to named slots, and optionally tools
for the bus) that a studio installs.

```ts
import * as z from "zod";

import { StudioPluginEngine, type StudioPlugin } from "@mountaya/studio/plugins";

const strava: StudioPlugin = {
  contributions: [
    {
      gate: { capabilities: ["editor"] },
      id: "send",
      label: "Send to Strava",
      // `dispatchUnsafe` rather than `dispatch`: the typed one is keyed on the STUDIO's own
      // tool names, and a plugin's verb is not one of them. The bus still parses the input
      // against the tool's own Zod schema.
      run: (ctx, target) => void ctx.bus?.dispatchUnsafe(ctx, "acme.strava.send", target),
      slot: "segment.menu",
    },
  ],
  id: "acme.strava",
  // The verb the contribution dispatches, declared so the bus holds it while the plugin is
  // installed and a co-pilot can reach it too.
  tools: {
    "acme.strava.send": {
      capability: "editor",
      description: "Send a segment to Strava.",
      handler: () => ({ ok: true, summary: "Sent the segment to Strava." }),
      input: z.object({ itineraryId: z.string().nullable(), segmentId: z.string() }),
      name: "acme.strava.send",
    },
  },
};

const engine = new StudioPluginEngine({ install: [strava] });
```

**A contribution is data, with a component escape hatch.** Most slots are uniformly
action-shaped (a label, a glyph, something to run), which is what lets a studio draw a
native-looking, correctly-gated, correctly-disabled item from an author who never installed its
design system. `view` is the other half, and it is what makes a layer over the elevation curve or
a control with its own popover possible.

**The slots are a closed vocabulary of `@mountaya/studio`.** `itinerary.menu`, `map.contextMenu`,
`map.controls`, `profile.header`, `profile.plot`, `segment.menu`, `waypoint.menu`, `zone.menu`.
They are a Zod enum rather than a union alias because a manifest can arrive off a wire. The studio
is TypeScript-only: no other language SDK implements it.

**The names are a rule, not a list.** A plugin id is vendor-namespaced (`acme.strava`), `mountaya`
and `studio` are reserved as vendor segments, and every tool a plugin registers is prefixed with
its own id and goes on past it (`acme.strava.send`: a name that ends at the dot names no tool and
is refused). Those three together are what protect the studio's own `studio.*` verbs, where a
list of reserved names would go stale with the next studio tool.

**A plugin cannot remove a verb, and that is reachability rather than naming.** `ctx.bus` carries
`ToolBus.dispatcher` (`dispatch` and `dispatchUnsafe`, and nothing else on the object), so a
plugin's `run` cannot reach `unregister`, in TypeScript or out of it, and a reach for one throws
where the mistake is. Behind that, the bus takes the same two reserved segments as `reserved` and
will not give back a name under one, which covers whoever holds a concrete bus. A plugin's own
verbs are never under a reserved segment, so its uninstall is untouched.

Neither is a sandbox, and neither is trying to be: a plugin runs in your realm and can dispatch
every verb and write every store whatever its name is. What they buy is that an accident fails
loudly instead of leaving the studio quietly unable to save for the rest of the session.

`StudioPlugin`'s view type defaults to `never`, which makes a bare declaration exactly the
TOOLS-ONLY plugin: no renderer, no framework, and the first milestone a port ships.
`@mountaya/studio-react` binds it to `ReactNode` and mounts the renderers.

## The seams

What the studio cannot do for itself and a host can do differently: where a device fix comes
from, what time it is, where an id comes from, where a preference is kept, where a produced
file goes, and whether there is anywhere outside the product to send someone.

```ts
import { createDefaultStudioSeams, memoryStudioStorage } from "@mountaya/studio/seams";

const seams = { ...createDefaultStudioSeams("fr-CH"), storage: memoryStudioStorage() };
```

Three properties hold for every one of them, and they are what make this a seam rather than a
bag of options. **Framework-free**: nothing here names React, a hook or the DOM. **A defined
absence**: each has a shipped implementation that does nothing, and doing nothing is a state
every surface already renders, so turning one off needs no new branch anywhere. **Total**: no
method throws, because a private-mode browser refusing storage and a blocked permissions
descriptor are answers rather than exceptions a surface has to wrap.

`createInertStudioSeams()` turns every one off at once, which is the shape of a studio rendered
somewhere with no browser to ask. Its clock still moves: a studio whose timers never fire is a
studio whose alerts never clear.

A `StudioToolContext` you build yourself names its `saveFile`, which the context requires: the
export and video download tools write through it and never reach for a page's document on their
own. Pass `browserSaveFile` in a page, `inertStudioSaveFile` where nothing may be written, or a
save of your own. `MountayaStudioHost` and `fakeStudioToolContext` name one already.

A context may leave out its clock, its ids, its geolocation and its camera planner. Each is then
answered as `createInertStudioSeams` answers it: the system clock, the platform's UUID, a
geolocation that reports no device, and a planner on the calling thread.

## The session a studio runs on

A studio runs on a session token minted for `studio-embedded`, the editor and a read-only viewer
alike: your server mints it with `postSession`'s `surface` set to `"studio-embedded"`. It is the
only token a `studio-embedded` operation accepts, and what the studio draws and asks under it is
recorded apart and never counted toward the organization's limits, allowances or invoice. A studio
host is the one place an SDK reads a token, and it refuses any other before it sends a request.
`isStudioSessionToken` is that rule, and `sessionTokenSurface` names the surface a token was
minted for, which a refusal can quote:

```ts
import { isStudioSessionToken, sessionTokenSurface } from "@mountaya/studio";

declare const token: string;

if (!isStudioSessionToken(token)) {
  throw new Error(`Mint the studio's token for studio-embedded, not ${sessionTokenSurface(token)}.`);
}
```

Both read the token's payload, `sess_` then unpadded base64url JSON before the `.`, and never its
signature, which is the API's to check. A payload naming no surface was minted for `api`.
`MountayaStudioHost` of `@mountaya/studio-react` applies the rule to the client it is given.

## The viewer

The context's `viewer` answers who reads the studio and what they may use of it:
`hasEntitlement` for each feature the studio gates (`studioEntitlementSchema`) and
`getItineraryLimit` for the ceiling of a scope. Mountaya resolves the features from the
organization's agreement and the person's role, and answers them on every membership
`getMyOrganizations` of `@mountaya/client` returns, as `studio_entitlements`. A key carrying the
`studio-embedded` scope reads the one membership the session's user holds, and the organization's
safety rules narrow that answer, as they narrow what the key is served: `profile-insights` only
where `with_profile_analysis` is set, `map-pois` only where the overlay allowlist (`with_overlays`)
admits the points of interest, and `map-overlays` only where it admits another overlay. Where a
studio under your key draws no overlays, check those rules, not your agreement.
`createPlatformViewer` builds the viewer from that answer and decides none of it:

```ts
import type { Membership } from "@mountaya/client/admin";
import {
  createMemoryViewer,
  createPlatformViewer,
  type PlatformAnswerReader,
} from "@mountaya/studio";

// Your session's own reads: the memberships `getMyOrganizations` answered for the signed-in
// person (undefined until the read lands), and the organization the studio is showing.
declare const memberships: PlatformAnswerReader<readonly Membership[] | undefined>;
declare const organizationInView: PlatformAnswerReader<string | null>;

const viewer = createPlatformViewer({
  memberships,
  scope: organizationInView,
  viewer: createMemoryViewer({}, { getUserId: () => "user_…" }),
});
```

A feature is held exactly where the membership of the scope in view lists it. A membership states
no itinerary ceiling: an organization's is met by the platform's own `limit-reached` refusal, and
the personal space's answer (below) states its `itinerary_limit`, null for none. A scope with no
answer holds nothing and states no ceiling: memberships not landed yet, an organization the person
is no member of. `viewer` answers
the rest (who the person is, their units, where a preference is kept), and `subscribe` tells a
surface when the memberships, the scope or that rest change. A scope reader that fires without the
scope moving, as a URL does at every camera move, tells nobody.

The personal space is answered by no operation of the public contract, and a publishable key never
reaches it, so left out it holds nothing. A host that holds an answer for it hands a reader of it as
`personalSpace`, and one that spells it with an organization id states `isPersonalScope`, whose
answer for an id holds for the life of the viewer: nothing subscribes to it, so a predicate that
comes to answer otherwise is a new viewer.

A published surface keeps its own rule: an embed and a share link draw the overlays and the points
of interest of the organization that published them, whoever reads them, so their viewer states
that grant through `createStaticViewer`. In React, `usePlatformViewer` of `@mountaya/studio-react`
reads the memberships through the client and returns this viewer, with whether the read is pending,
failed or landed.

## Who may edit an itinerary

An itinerary is edited by a write role (an owner, an admin or a contributor) of the organization
that owns it, or by its author when it is personal, and only in a scope that takes an itinerary
write: an organization whose agreement does not include Map Studio keeps its itineraries readable.
`canEditItinerary` answers both for a surface deciding what to offer, and `canEditOwnedResource`
the first alone, which is what deleting an itinerary and withdrawing its publication ask.

```ts
import { canEditItinerary, type Itinerary, type StudioScopeSeam } from "@mountaya/studio";

declare const itinerary: Itinerary;
declare const scope: StudioScopeSeam;
declare const userId: string;

const editable = canEditItinerary(
  { createdById: itinerary.created_by.id, organizationId: itinerary.organization_id },
  userId,
  scope.writable?.writableOrgIds ?? new Set<string>(),
  scope.writeRefusal,
);
```

The verbs that change the open itinerary ask the same of their context before they send
anything. A reader for whom the `scope` seam's `writable` names no write role in the owning
organization, or who is not the author of a personal itinerary, is refused with `forbidden`, and a
begin verb refuses before it arms an edit or asks for a lock. A scope that states no `writable`
asks no role, and the API decides.

## Engines

`@mountaya/studio/engines` publishes the studio's stateful machines, with their option and
configuration types. Each is `getSnapshot` and `subscribe` over one object, `configure` for the
inputs that change on every render, and `dispose()` for an owner that is not a component. Take it
when you bind a surface of your own: the studio's components already bind theirs.

```ts
import { ItineraryPaceEngine } from "@mountaya/studio/engines";

const client = ctx.api?.client;
const pace = new ItineraryPaceEngine({ client, itineraryId: "itin-1", speedKmh: 4.5 });
const release = pace.subscribe(() => {
  console.log(pace.getSnapshot()?.durationSeconds);
});

pace.configure({ client, itineraryId: "itin-1", speedKmh: 5 });
release();
```

Constructing an engine does nothing. The first subscriber starts it and the last unsubscribe
parks it, which is what keeps a framework's mount, unmount and mount again down to one request.
A debounce or a throttle is an option of the engine (`debounceMs`, `throttleMs`) rather than a
read of the `clock` seam: each keeps a rate a machine can keep up with, and a host that froze its
clock would freeze every engine with it.

`dispose()` ends an engine for good, and every later call does nothing. `ItineraryPaceEngine`,
`EmbedFramingEngine`, `EmbedReadyEngine` and `ShareLinkEngine` change nothing a reader holds as
they are disposed: `getSnapshot()` goes on returning the snapshot the engine showed. A listener
of theirs that throws stops neither the engine nor the listeners after it, and its fault reaches
the program as an uncaught error, never as the outcome of the call that told it.

`ItineraryPaceEngine` keeps an answer per itinerary, revision, rate and surface, up to a fixed
number of them, the least recently read leaving first. Hand it a
`revision` that differs whenever the itinerary changed under the id it keeps (its last-update
instant, or a counter stepped on each edit), so a draft edited since is re-timed and never served
the figures of the route it was.

`SegmentDraftEngine` is the machine behind a segment edit's drafts: it arms the map's segment
editor for the session open in the store, records one undo step per gesture, paces the routed
profile onto the live segment and asks once about a route's hazards. A begin the map's editor
refuses leaves no session open: `studio.itinerary.segment.editBegin` refuses a directions edit
that names no activity (`invalid-input`) or runs in a context with no API client (`no-api`)
before it opens one, and for a session opened some other way the engine ends it through
`studio.itinerary.segment.editCancel` and the refusal reaches your program as an uncaught error.
The reader is told as well: the engine raises `studio.alert.show` with the sentence its strings
state under `editing.segmentEditBeginFailed`.
The zone and waypoint edits
hold no timer and no state of their own, so they are rules on the root instead,
`recordZoneDraftChange` and `recordWaypointDraftChange`, beside the `draftChangeDisposition` all
three share.

`EmbedFramingEngine` and `EmbedReadyEngine` are the machines behind an embed's cold load. The
framing engine frames the active itinerary once, or a collection's extent when no itinerary
frames the embed, locks the camera to the view it frames, and reports when that view has painted; the zoom range and the pan lock are `embedConstraintsFor` on
the root, a rule a surface of your own can apply without the engine. The ready engine holds the
loading cover until the view has painted and posts the ready event to the page hosting the embed,
lifting the cover anyway after a deadline (`EMBED_COVER_MAX_MS` unless you pass `timeoutMs`). That
deadline is a duration the product chose rather than a rate, so it is the one wait here that takes
the `clock` seam: a host rendering an embed frame by frame, or testing one, moves it by hand.

`ZoneFormEngine` is the machine behind the zone form. It holds the form's fields, seeds them from
the zone the store binds and keeps what the reader typed when that zone is written again, keeps a
create's name following its parameters until the reader types one, asks for a reachability zone's
preview once its parameters hold still (`debounceMs`), and saves through the one tool the form's
state calls for. The `dispatch` you hand it is typed by the studio's outputs (`ZoneFormDispatch`),
so the form reads a create's answer with no parse of its own. The id of a zone about to be drawn
comes from the `ids` seam you hand it. Its
snapshot names the zone it answers for, and the failures it carries (`saveFailure`,
`sourceFailure`, `previewFailure`, `drawFailure`) never outlive that zone, or the query or the
draw they were about. A save the API refuses for the reachability query the fields state is
`sourceFailure`, to show beside those fields, and any other refused save is `saveFailure`. What
it decides with are rules on the root, `zoneAutoName`, `isZoneMetadataDirty` and
`zoneSaveRequest`, so a form of your own over your own state reads the same answers without the
engine. Its commands (`edit`, `save` and the ones beside them) do nothing while nobody
subscribes, as the conversation engines' do not.

`ShareLinkEngine` is the machine behind a resource's share link. The first subscriber reads the
link of a resource an organization owns through the `read` you hand it (`readShareLink` of
`@mountaya/studio/handlers` is the studio's own), which sets nothing: opening a share surface hands
no link out, and a mount, an unmount and a mount again join the one read in flight. A read that
finds none leaves the snapshot `known` with no token, and `mint` creates the link through
`studio.shareLink.mint` when the reader asks. It keeps the token, or the reason a read or a create
gave none with whether a retry is worth offering, and its `rotate` and `disable` run Reset and
Disable through the tool bus and resolve with what each came to: a withheld confirmation is
`"withheld"` and carries no failure to show, and a disable that finds no link on a personal
resource settles as done. Each write's answer is the link as it then stands, so nothing is read
again after one. A reset or a disable outranks a read or a create sent before it settled: that
answer is dropped, so it brings back neither the token a reset retired nor a link its reader
disabled. Its snapshot names the target it answers for. What it decides with are rules on the root,
`isRetryableShareLinkFailure`, `isShareLinkDisableSettled` and `shareLinkActions`, so a surface of
your own over your own state reads the same answers without the engine.

The machines behind the studio's conversations are published from `@mountaya/studio/agent`
instead, beside the routing tables they drive: `AgentThreadsEngine` runs the co-pilot's
concurrent conversations and `DirectorChatEngine` the video wizard's director. They take the same
shape, and a command sent to one that nobody subscribes to does nothing, since a run opened with
nobody watching could be neither seen nor stopped.

## The map

What a studio's state puts on its map is decided here, by rules that take the store's values and
the layers manifest and answer what a map client should hold. None of them touches a map.
`@mountaya/studio-react/map` applies each in one effect, and a surface of your own calls the same
functions and writes its own:

```ts
import type { Layers } from "@mountaya/client";
import {
  permittedClassicOverlay,
  permittedEnrichmentOverlays,
  resolveBaseTerrain,
  resolveDemUrl,
  zoneTimeReferenceSeconds,
} from "@mountaya/studio";

const paint = (layers: Layers, nowMs: number): void => {
  const { activeEnrichments, activeOverlay, overlayTimestamp, terrain, terrainVariant } =
    store.getState();
  // Held where Mountaya's answer for the scope in view lists them (see "The viewer").
  const overlaysEntitled = ctx.viewer.hasEntitlement("map-overlays");
  const poisEntitled = ctx.viewer.hasEntitlement("map-pois");

  const demUrl = resolveDemUrl(layers, undefined);
  const base = resolveBaseTerrain(layers.terrains, terrain, terrainVariant, demUrl);
  if (base) {
    ctx.map?.setBaseTerrain(base);
  }

  ctx.map?.setCategoryOverlay(permittedClassicOverlay(layers, activeOverlay, overlaysEntitled));

  for (const overlay of permittedEnrichmentOverlays(
    layers,
    activeEnrichments,
    overlaysEntitled,
    poisEntitled,
  )) {
    ctx.map?.addEnrichmentOverlay(overlay);
  }

  ctx.map?.setZoneTimeReference(zoneTimeReferenceSeconds(overlayTimestamp, nowMs));
};
```

| Rule | What it answers |
| --- | --- |
| `resolveBaseTerrain`, `resolveDemUrl` | the base map for a terrain slug and a tint, and the elevation raster its relief is baked from |
| `previewProjection` | which source owns the one preview overlay (a zone's reachability bands, a draft, a suggested route, an itinerary no tile holds), and what it paints |
| `peerDraftGhosts` | the ghosts of collaborators' in-flight edits, and none for the entity you are editing |
| `permittedClassicOverlay` | the active classic overlay this viewer's map draws, or none |
| `permittedEnrichmentOverlays` | the active enrichments the map draws: the points of interest under `map-pois`, every other one under `map-overlays` |
| `poiLayerVisibility` | which points-of-interest layers show for the active groups |
| `timestampedSources` | the tile sources to fetch again for an instant, with the urls that ask for it |
| `zoneTimeReferenceSeconds` | the instant a zone's time window is read against: a pinned one, or the clock's minute |
| `activeSegmentLines` | the lines a waypoint being placed snaps to |

Each answer is the whole of what the map should hold for its inputs, so a binding applies it
again whenever an input changes and writes only what differs from what it wrote last. That is
what keeps a pan cheap: `zoneTimeReferenceSeconds` moves once a minute, however many camera frames
ask.

`resolveBaseTerrain` falls back to the manifest's first terrain for a slug it does not hold,
where `MountayaMap.setTerrain` in `@mountaya/elements` throws for one. The slug a studio holds is
a stored preference, read from a link or a past session against a manifest that can change
from one visit to the next, and a studio that opened on no base map would punish a reader for a
link they did not write. A slug passed to `setTerrain` is an argument a developer wrote, and a
typo there is worth failing on.

## The studio's words

`@mountaya/studio/strings` holds the studio's copy in English, built in. Every other language
Mountaya translates the studio into is an entry of its own, `@mountaya/studio/strings/fr` for
French, so a page that reads in English loads no other language.
`resolveStudioStrings(language, overrides, translations)` picks a language and folds an override
onto it: a flat partial overrides the selected language, and a record keyed by language overrides
each language it names. A language asked for and not handed over reads in English and says so
once in development, and `studioLanguageOptions(translations)` is what a language picker offers.

```ts
import { resolveStudioStrings } from "@mountaya/studio/strings";
import { frStudioStrings } from "@mountaya/studio/strings/fr";

const words = resolveStudioStrings(
  "fr",
  { fr: { share: { copy: "Copier" } } },
  { fr: frStudioStrings },
);
```

## Collaboration

A host hands `studioCollabTools` to the elements' `CollabEngine` as `tools`, with the dispatch of
its studio bus as `bus` and its tool context as `ctx`, so every frame the stream delivers is
applied through a studio verb, under the same contracts a reader's own edit meets.

## Testing against the studio

`@mountaya/studio/testing` names no test runner. `studioToolBus()` is a bus with every default
handler that rejects a dispatch whose answer is outside its tool's `output`,
`fakeStudioToolContext()` is a context with the smallest honest value for each member, and
`fakeViewer()` is a viewer whose entitlements a suite moves. `fakeStudioCache()` records what a
dispatch made stale (`cache.invalidated`) once it is handed to the context's `api`.

```ts
import { fakeStudioToolContext, fakeViewer, studioToolBus } from "@mountaya/studio/testing";

const bus = studioToolBus();
const context = fakeStudioToolContext({ viewer: fakeViewer() });

const result = await bus.dispatch(context, "studio.state.get", {});
```

## Troubleshooting

### A `try`/`catch` around a dispatch catches nothing

`dispatch`, `dispatchUnsafe` and `dispatchFromModel` always resolve. A refusal is a result and
not a throw: `{ ok: false, code, error }`, where `code` is the reason a surface branches on and
`error` is a sentence for a log or an agent. A handler that throws, a schema that throws while
parsing and a confirm that throws all arrive the same way. Branch on `ok`.

### Every dispatch answers `unknown-tool`

The bus holds no handler under that name. `new ToolBus()` builds an empty bus, and the studio's
own verbs join it when `registerStudioTools` is handed the map `createStudioHandlers` returns,
from `@mountaya/studio/handlers`. `createStudioToolBus` of `@mountaya/studio/handlers` builds a
bus that holds them already. A plugin's verb is registered under the plugin's own id as a
prefix, so a name without that prefix is not on the bus either.

### A destructive tool answers `confirmation-denied`, and nobody was asked

The context names no `confirm`. The bus owns the confirmation gate for a click and for an
agent's call alike, and it denies a tool marked `requiresConfirmation` where there is nobody to
ask, since a question nobody answered is not consent. Hand the context a `confirm` that asks
your reader. `isConfirmationWithheld` tells that refusal from a failure, for a surface that shows
nothing for it.

### An uncaught error is raised after a dispatch that answered

A callback of yours throws: an observer handed to `bus.observe`, or a listener of an engine. It
changes no answer and stops no callback after it. Its fault leaves the studio's flow and reaches
your program as an uncaught error on a microtask, since a fault thrown through the bus would
read as the tool failing and one dropped would hide a defect of the sink. Where more than one
callback throws in a round, the first fault is the one raised. Catch inside the callback what it
can recover from.

### A tool answers `no-api`, `no-map` or `no-session`

These describe the studio and not the request. `no-api` is a handler that needs a data seam the
context does not carry (`ctx.api`, with its `client`), or a verb only a backend answers
(publishing, sharing, a merge) asked of a session kept by `localStudioPersistence`, on a bus built
with `STUDIO_HANDLER_RECOGNIZERS`. `no-map` is a verb that drives the map
while none is mounted. A canvas still loading answers it too, so a surface says to try again.
`no-session` is a verb aimed at a draft, a wizard or a pick that is not open.

### A tool answers `canceled` or `unavailable`

Neither is a fault of the studio, so a surface words each apart from `internal`. `canceled` is a
run its caller ended before it produced its answer: a recording that a cancel, a close or a newer
recording stopped. `unavailable` is a device or a page that does not give what the verb needs: a
position the device cannot determine, or a page with no geolocation. A permission the reader or
the device refused answers `forbidden`. The agent's wire carries both, so a model reads each as
it is.

### A verb answers `upgrade-required`

The viewer seam answered false for the entitlement the verb needs: `video-export` for the video
wizard, `video-organization-modes` for director mode, the shot verbs, an orbit and a custom output,
`embed` and `publish` for the embed wizard, `publish` for publishing an itinerary or a zone,
`copilot` for a co-pilot tab. The refusal's `error` names it. The
studio states the fact and links nowhere: add your own remedy to what the agent reads after the
refusal through a `RecoveryAddendum` of `@mountaya/studio/agent`. For what your agreement covers,
[talk to us](https://mountaya.com/en/contact/).

`map-overlays` gates the overlay verbs (`studio.overlay.set` naming an overlay,
`studio.overlay.enrichment.set` turning one on, `studio.overlay.sampleAlongSegment`,
`studio.overlay.sampleAt`), and `map-pois` the points of interest: their enrichment, a show of a
POI group (`studio.overlay.pois.group.set`, `studio.overlay.pois.display.set`) and a POI pick of
`studio.itinerary.waypoint.editBegin`.

None of these is yours to work out. Mountaya answers every one of them for each scope, and a
viewer built with `createPlatformViewer` holds exactly what the answer for the scope in view lists
([The viewer](#the-viewer)). It answers false until the memberships land, in an organization the
person is no member of, under an invitation not answered yet, and in the personal space unless you
hand it an answer for it. An embed's or a share link's viewer states its grant itself, since those
surfaces draw the overlays and the points of interest of the organization that published them,
whoever reads them.

### A write answers `forbidden` or `upgrade-required` for its organization

The `scope` seam's `writeRefusal` refused the organization the write lands in. `personal` answers
`forbidden`: the personal space keeps no zone. `agreement` answers `upgrade-required`: the
organization's agreement does not include Map Studio, so its itineraries, collections and zones
are read and deleted there, never created or edited. A host that states no `writeRefusal`
refuses nothing.

### An edit of the open itinerary answers `forbidden`

The `scope` seam's `writable` names no write role for the reader in the organization that owns the
open itinerary, or the itinerary is personal and the reader is not its author. The editing verbs
refuse that write before they send it, as the API refuses it. After a role changes, read the
memberships again and state the new set ([Who may edit an itinerary](#who-may-edit-an-itinerary)).

### A video, embed or share verb answers `forbidden` for an itinerary

The itinerary or the collection is personal: its record names no organization, or the `scope`
seam calls its organization personal. A video, an embed and a share link belong to an
organization, so the studio refuses them before asking the server, which refuses them too. A
resource whose owner the session has not read yet is let through.

### An engine's snapshot never changes, or its command does nothing

Nothing subscribes to it. Constructing an engine does nothing: the first subscriber starts it
and the last unsubscribe parks it, and an engine that takes commands ignores them while nobody
subscribes. Subscribe before you command it, and keep the subscription for as long as the
surface shows what the engine answers.

### A Node type-check reports `Cannot find name 'HTMLElement'`

The studio's declarations reach `MarkerOptions` of `@mountaya/elements`, whose `render` returns an
`HTMLElement`. A Node program that checks declarations with `skipLibCheck: false` adds `"DOM"` to
its `lib`, as the elements' README says of its own entry.

### A build asks for `maplibre-gl` in an application that draws no map

The application's own code imports the root of `@mountaya/elements`, or its `./editor`,
`./testing`, `./video` or `./view` entry, each of which names the renderer at the top of its
bundle. This
package reaches none of them. Import the name from the renderer-free entry that publishes it
(`@mountaya/elements/geo`, `./profile`, `./units`, `./map-client` for the map client's types),
and `maplibre-gl` stays off the install.

## Exports

Every name in a table is imported from the entry point its heading names; the first column says
where the package declares it (the kind of module, or the package it is republished from), not
what it is and not a second import path.

<!-- exports:start -->

<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->

#### `@mountaya/studio`

| Declared under | Values | Types |
| --- | --- | --- |
| contracts | `cameraBearingModeSchema`, `cameraFpsSchema`, `cameraModeSchema`, `cameraOutputBaseSchema`, `cameraOutputFormatSchema`, `cameraOutputSchema`, `cameraPlanSchema`, `cameraResolutionSchema`, `cameraShotBaseSchema`, `cameraShotSchema`, `climbCategorySchema`, `DUPLICATE_SEGMENT_IDS_MAX`, `DUPLICATE_WAYPOINT_IDS_MAX`, `poiGroupIdSchema`, `profileDesignSchema`, `profileSourceSchema`, `qualitySchema`, `routeGeometrySchema`, `routeProfilePointSchema`, `segmentSpanSchema`, `studioToolContracts`, `toolNoDataSchema`, `videoPresetSchema` | `SetPoiDisplayInput`, `SetPoiGroupInput`, `StudioToolInputs`, `StudioToolName`, `StudioToolOutputs`, `StudioVideoDurationSetInput`, `StudioVideoModeSetInput`, `StudioVideoOpenInput`, `StudioVideoOrbitInput`, `StudioVideoOutputSetInput`, `StudioVideoPresetSetInput`, `StudioVideoPreviewSeekInput`, `StudioVideoProfileDesignSetInput`, `StudioVideoProfileLanguageSetInput`, `StudioVideoProfileToggleInput`, `StudioVideoProfileUnitsSetInput`, `StudioVideoRouteSetInput`, `StudioVideoShotAddHoldInput`, `StudioVideoShotAddInput`, `StudioVideoShotRemoveInput`, `StudioVideoShotSetInput`, `StudioVideoStepSetInput`, `ZoneRangeType` |
| rules | `activeSegmentLines`, `activeStudioScope`, `activityForId`, `AGENT_PANEL_SEARCH_KEYS`, `agentHandoffTarget`, `allowlistForMode`, `allowlistMode`, `allowlistUnrestricted`, `applyEmbedOverrides`, `availableEnginesForActivity`, `beginDraftSegmentEdit`, `buildEmbedIframe`, `buildEmbedSearch`, `buildEmbedSessionScript`, `buildEmbedSrc`, `buildEmbedTableCode`, `buildEmbedViewHash`, `buildExportFilename`, `buildReadyPayload`, `buildSegmentChainMerges`, `buildSegmentEditCommitInput`, `buildSegmentEditOptions`, `buildSegmentGroupRuns`, `buildShareSearch`, `buildShareSrc`, `buildShareText`, `buildShareViewConfig`, `buildVideoSnapshot`, `CAMERA_MESSAGE`, `cameraMessageSchema`, `canDeleteCollection`, `canEditCollection`, `canEditCollectionMetadata`, `canEditItinerary`, `canEditOwnedResource`, `clampConfigToAllowlists`, `clampConfigToFieldDependencies`, `clampConfigToSafetyRules`, `clampEmbedConfigToSecurity`, `clampSeedPoint`, `clampStudioConfigToSafetyRules`, `classicOverlays`, `codeForThrown`, `collectAttributions`, `collectionCreateScope`, `collectionFormSchema`, `confirmationToneSchema`, `contextMenuReadout`, `contiguousRunBounds`, `createFormChanged`, `createMemoryViewer`, `createPlatformViewer`, `createSearchFetch`, `createStaticViewer`, `DEFAULT_ENABLED_POI_GROUP_IDS`, `DEFAULT_HOLD_MS`, `DEFAULT_SHOT_PITCH_DEG`, `DEFAULT_SHOT_ZOOM`, `DEFAULT_TERRAIN`, `DEFAULT_ZONE_CREATE_METHOD`, `DEFAULT_ZONE_LEVEL`, `DEFAULT_ZONE_MODE`, `defaultEmbedTableOptions`, `defaultEngineForActivity`, `defaultSegmentGroupName`, `defaultSegmentName`, `defaultSpeedForActivity`, `defaultStudioConfig`, `defaultStudioScope`, `defaultWaypointName`, `defineRegistry`, `describeInvalidInput`, `DESCRIPTION_MAX_LENGTH`, `descriptionSchema`, `destinationPoint`, `detectFileProvider`, `DISPLAY_NAME_MAX_LENGTH`, `DISPLAY_NAME_MIN_LENGTH`, `displayNameSchema`, `displaySeedDispatches`, `draftActivityInput`, `draftChangeDisposition`, `draftCollectionsInput`, `draftFromWaypoint`, `draftGeometries`, `draftNameInput`, `draftOrganizationInput`, `draftPositionCount`, `draftPrivateInput`, `drawnByItinerary`, `editHijacksNativeShortcut`, `editKeyIntent`, `editorItineraryView`, `editShortcuts`, `editToolName`, `EMBED_CONFIG_FIELDS`, `EMBED_COVER_MAX_MS`, `EMBED_ELEMENTS`, `EMBED_IFRAME_RADIUS_PX`, `EMBED_SECTION_ORDER`, `EMBED_SEGMENT_TABLE_COLUMNS`, `EMBED_SESSION_ENDPOINT`, `EMBED_TABLE_INSTALL_COMMAND`, `EMBED_WAYPOINT_TABLE_COLUMNS`, `embedAuthSearchSchema`, `embedConfigSchema`, `embedConfigSearchSchema`, `embedConfigToStudioConfig`, `embedConstraintsFor`, `embedElementSectionFields`, `embedElementSections`, `embedElementSupportsField`, `embedFieldDependencies`, `embedLayerOptions`, `embedSearchSchema`, `embedSectionChanges`, `embedSectionFieldKeys`, `embedTableChanges`, `embedTableColumns`, `embedThemeSchema`, `EMPTY_SEGMENTS`, `enrichmentOverlays`, `enumFieldOptions`, `exceedsMergeViaCeiling`, `EXPORT_FORMATS`, `EXPORT_VARIANTS`, `exportExtension`, `exportFileStem`, `exportFormatVariants`, `extractOverlayBand`, `failureFromThrown`, `featureHitSchema`, `fieldDependenciesUnmet`, `filterEnrichmentOverlays`, `filterOverlayCategories`, `filterTerrains`, `findHillshadeOverlay`, `firstActivityId`, `firstSegmentEditInput`, `fitDisplayName`, `generateFriendlyName`, `hexColorSchema`, `HILLSHADE_OVERLAY_SLUG`, `IMPORT_FILE_FORMATS`, `IMPORT_FILE_MAX_SIZE`, `importDropzoneAccept`, `importReasonSentence`, `importSegmentCounts`, `importWarningSentence`, `inboundBridgeMessageSchema`, `inertStudioUrlSeam`, `inertViewer`, `isConfirmationWithheld`, `isContiguousRun`, `isDefaultSegmentName`, `isEmbedTableElement`, `isFieldRestricted`, `isLoopbackDomain`, `isPublishableScope`, `isRetryableShareLinkFailure`, `isShareLinkDisableSettled`, `isStudioSessionToken`, `isWaypointEmail`, `isWaypointPhone`, `isWaypointPropertyKey`, `isWaypointWebUrl`, `isZoneMetadataDirty`, `isZoneWorkUnsaved`, `ITINERARY_FIT_MAX_ZOOM`, `itineraryCeiling`, `itineraryClickTarget`, `itineraryEmphasisFor`, `itineraryLayerIdsOf`, `itinerarySpriteIcons`, `itineraryTileFeature`, `languageSchema`, `lateBoundTools`, `layersControlOffered`, `layerToolContext`, `localStudioPersistence`, `makeWaypointId`, `MAP_STATE_SEARCH_KEYS`, `mapBoundsSchema`, `mapInteractionScope`, `mapStateShape`, `memoryStudioPersistence`, `mintRowId`, `nextPropertyKey`, `nextWaypointDefaultName`, `normalizeDefaultProps`, `overlayFeatureSchema`, `overlayReadoutFor`, `overlaySampleResultSchema`, `overlaysOffered`, `patchFromDraft`, `peerDraftGhosts`, `permittedClassicOverlay`, `permittedEnrichmentOverlays`, `persistedItineraryView`, `POI_GROUP_COUNT`, `POI_GROUP_IDS`, `POI_GROUPS`, `poiGroupSchema`, `poiInfoSchema`, `poiLayerVisibility`, `pointAtFraction`, `PREVIEW_PLAN_REFRESH_DEBOUNCE_MS`, `previewProjection`, `previewRefreshDisposition`, `previewWaypoint`, `profileCursorReadout`, `profileMarkerIcon`, `projectEntityCollections`, `projectOnSegment`, `REACHABILITY_GLYPH`, `READY_MESSAGE`, `readyErrorSchema`, `readyMessageSchema`, `recordWaypointDraftChange`, `recordZoneDraftChange`, `registerStudioTools`, `renumberDefaultSegments`, `REQUEST_CAMERA_MESSAGE`, `REQUEST_SESSION_TOKEN_MESSAGE`, `requestCameraMessageSchema`, `requestSessionTokenMessageSchema`, `requireWritableScope`, `resolveActivity`, `resolveBaseTerrain`, `resolveDemUrl`, `resolveEmbedConfig`, `resolveEmbedDefaults`, `resolveFramedError`, `resolveOrgEmbedDefaults`, `resolveViewerUnits`, `resolveWaypointName`, `restStatusCodes`, `restStudioPersistence`, `routeHazardConfirmation`, `sameViewerValues`, `sectionDefaultPropsFields`, `sectionFields`, `seedFromCoordinates`, `seedFromPersistedSegment`, `segmentChainEnds`, `segmentEditTooltipContent`, `segmentGroupDissolvesOnLeave`, `segmentGroupForm`, `segmentGroupSavePlan`, `segmentLengthMeters`, `segmentsColorSchema`, `selectActiveEditEngine`, `selectedCandidate`, `selectEditorTakenBy`, `selectSuggestionSession`, `selectUnsavedWork`, `sessionTokenSurface`, `SET_ITINERARY_MESSAGE`, `SET_SESSION_TOKEN_MESSAGE`, `setSessionTokenMessageSchema`, `shareLinkActions`, `shareLinkScope`, `shareLinkTargetSchema`, `shareSearchSchema`, `simplifyToVias`, `SOCIAL_SHARE_TARGETS`, `SPLIT_MIN_END_DISTANCE_METERS`, `SPLIT_PICK_TOLERANCE_PX`, `splitPickVerdict`, `splitSegmentNames`, `studioCapabilitySchema`, `studioCollabTools`, `studioConfigSchema`, `studioEntitlementSchema`, `studioMapStateSearchSchema`, `StudioPersistenceRefusedError`, `studioRegistry`, `substituteLiveSegment`, `substituteLiveWaypoint`, `SUGGESTION_MAX_KEPT`, `SUGGESTION_TARGET_COUNT`, `suggestRouteTypeSchema`, `switchOverridesSchema`, `terrainVariantOptions`, `terrainVariantSchema`, `themeSchema`, `TIME_OFFSET_MAX_MINUTES`, `TIME_OFFSET_MIN_MINUTES`, `toggleableSegmentIds`, `toggleEmbedTableColumn`, `ToolBus`, `toolCapabilitySchema`, `toolConfirmationSchema`, `toolErrorCodeSchema`, `truncateKey`, `unitLengthSchema`, `unitPaceSchema`, `unitSlopeSchema`, `unitTemperatureSchema`, `urlBoolean`, `userWaypointIconSchema`, `VIDEO_STEP_ORDER`, `videoProfileSource`, `videoRouteSpans`, `videoSnapshotSchema`, `WAYPOINT_SECTIONS`, `waypointAmenitySchema`, `waypointDefaultName`, `waypointDefaultNames`, `waypointDetailLimits`, `waypointDetailsForm`, `waypointEditTooltipText`, `waypointIconLabel`, `waypointIconOccurrence`, `waypointIconSchema`, `waypointPropertyFormatSchema`, `waypointPropertyValueMatchesFormat`, `waypointSavePlan`, `waypointSectionLabel`, `withItineraryAnalysis`, `wrapZoneGeometryPastRange`, `ZONE_PREVIEW_DEBOUNCE_MS`, `ZONE_TIME_REFERENCE_INTERVAL_MS`, `zoneAutoName`, `zoneCircleGeometry`, `zoneCircleParamsSchema`, `zoneClickTarget`, `zoneDescriptionSchema`, `zoneEditTooltipText`, `zoneNameSchema`, `zoneReachPole`, `zoneSaveRequest`, `zoneSectorGeometry`, `zoneSectorParamsSchema`, `zoneSensorGeometry`, `zoneSensorParamsSchema`, `zoneTimeReferenceSeconds` | `ActiveEditEngine`, `Activity`, `ActivityCapabilities`, `AgentHandoffTarget`, `AllowlistMode`, `AllowlistVariant`, `BuildEmbedIframeInput`, `BuildEmbedSearchInput`, `BuildEmbedSessionScriptInput`, `BuildEmbedTableCodeInput`, `BuildSegmentEditCommitParams`, `CameraMessage`, `CatalogOption`, `CategoryActivities`, `ChainRunBounds`, `ChainSegment`, `CollabEntityKind`, `CollabEntityRef`, `CollabSeam`, `Collection`, `CollectionFormValues`, `ConfirmationRequest`, `ConfirmationTone`, `ConfirmationValues`, `ContextMenuReadoutKey`, `ContextMenuReadoutRow`, `CreateFormState`, `DependentFieldKey`, `DisplaySeedDispatch`, `DraftChangeDisposition`, `DraftSegmentEditAnchor`, `EditFamily`, `EditKeyIntent`, `EditKeyIntentOptions`, `EditKeyStroke`, `EditorItineraryViewSources`, `EditorTakenBy`, `EditShortcut`, `EditShortcutAction`, `EditShortcutKey`, `EditShortcutsInput`, `EditTooltipTone`, `EmbedAuthSearch`, `EmbedCanvasSize`, `EmbedConfig`, `EmbedConfigField`, `EmbedConfigFieldKey`, `EmbedConfigFieldKind`, `EmbedConfigSearch`, `EmbedConstraintsInput`, `EmbeddedStudioDefaultProps`, `EmbeddedStudioSafetyRules`, `EmbedDisplaySeed`, `EmbedElement`, `EmbedElementSection`, `EmbedLayerOptions`, `EmbedOptionGroup`, `EmbedSafetyRules`, `EmbedSearch`, `EmbedSectionId`, `EmbedTableElement`, `EmbedTableOptions`, `EmbedTheme`, `EmbedViewAnchor`, `EmbedZoomRange`, `EntityCollection`, `ExportFormat`, `ExportVariant`, `FriendlyNameCopy`, `GatedBooleanKey`, `ImportCandidate`, `ImportProviderId`, `ImportRecommendationReason`, `ImportSegmentCounts`, `ImportSession`, `ImportSubmissionStatus`, `ImportWarning`, `InboundBridgeMessage`, `Itinerary`, `ItineraryCeiling`, `ItineraryClickTarget`, `ItineraryDraft`, `ItineraryDraftSegment`, `ItineraryDraftWaypoint`, `ItinerarySpriteIcon`, `ItinerarySpriteSource`, `ItinerarySurface`, `ItineraryTileFeature`, `ItineraryView`, `ItineraryViewMode`, `ItineraryViewSource`, `JsonSchema`, `KnownToolInput`, `KnownToolOutput`, `LinkDraft`, `LiveSegmentRoute`, `LiveSegmentRouteAnalysis`, `LiveSegmentRouteElevation`, `Locales`, `LocalPersistenceOptions`, `ManeuverType`, `MapInteractionScope`, `MapStateSearchKey`, `MergeCandidate`, `MirroredSearch`, `OrganizationRole`, `OverlayReadout`, `OverlaySampleResult`, `PeerDraftGhost`, `PeerDraftGhostsInput`, `PhotoDraft`, `PickTarget`, `PlatformAnswerReader`, `PlatformMembership`, `PlatformScopeAnswer`, `PlatformViewerOptions`, `PoiGroup`, `PoiGroupId`, `PoiLayerVisibility`, `PreviewGlyphs`, `PreviewProjection`, `PreviewProjectionInput`, `PreviewRefreshDisposition`, `ProfileCursorBands`, `ProfileCursorReadout`, `ProfileMarkerBadge`, `PropertyDraft`, `PublishableKeySeam`, `ReadyMessage`, `RequestCameraMessage`, `RequestSessionTokenMessage`, `RestActivitySlug`, `RestLanguage`, `RouteAdvisory`, `RouteHazardMemo`, `RouteHazardPromptTexts`, `SearchDispatch`, `SegmentArmingSeams`, `SegmentChainEnds`, `SegmentChainMerge`, `SegmentChainMerges`, `SegmentEditCommitInput`, `SegmentEditSeed`, `SegmentEditTooltipContent`, `SegmentEditTooltipTexts`, `SegmentGroupForm`, `SegmentGroupOpened`, `SegmentGroupRefusal`, `SegmentGroupRun`, `SegmentGroupSavePlan`, `SegmentGroupSaveStep`, `SegmentLike`, `SegmentMergeRefusal`, `SegmentPoint`, `SegmentProjection`, `SetSessionTokenMessage`, `ShareLinkActionAvailability`, `ShareLinkActions`, `ShareLinkActionsInput`, `ShareLinkInput`, `ShareLinkScope`, `ShareLinkScopeInput`, `ShareLinkTarget`, `ShareSearch`, `SocialShareTarget`, `SocialShareTargetId`, `SplitPickVerdict`, `StoredEmbedDefaults`, `StudioApi`, `StudioCache`, `StudioCacheRef`, `StudioCacheValues`, `StudioCameraConstraints`, `StudioCapability`, `StudioConfig`, `StudioConstraintResolver`, `StudioEntitlement`, `StudioHandlers`, `StudioMapStateSearch`, `StudioPersistence`, `StudioPublishableKey`, `StudioRegistry`, `StudioScopeSeam`, `StudioTool`, `StudioToolContext`, `StudioToolHandler`, `StudioToolManifestEntry`, `StudioToolSink`, `StudioUrlSeam`, `StudioViewer`, `StudioWriteRefusal`, `StudioWriteResource`, `SuggestionCandidate`, `SuggestionPreviewInputs`, `SuggestionSession`, `SuggestionStatus`, `SuggestRouteType`, `SurfaceType`, `SwitchOverrides`, `TabSurface`, `TerrainVariant`, `ThrownRecognizer`, `Tool`, `ToolBusContext`, `ToolBusDispatch`, `ToolBusObserve`, `ToolBusObserveOverrides`, `ToolBusOptions`, `ToolCapability`, `ToolConfirmation`, `ToolDispatchEvent`, `ToolDispatchObserver`, `ToolDispatchRegistry`, `ToolErrorCode`, `ToolFailure`, `ToolOutputRegistry`, `ToolResult`, `ToolResultOf`, `TrailDifficultyType`, `UnitPace`, `UnitTemperature`, `UnsavedWorkState`, `VideoSnapshot`, `VideoStep`, `ViewerPreferences`, `ViewerSeam`, `WaypointAmenity`, `WaypointDetailsDraft`, `WaypointDetailsForm`, `WaypointDetailsRefusal`, `WaypointEditorSection`, `WaypointEditTooltipTexts`, `WaypointIcon`, `WaypointIconLike`, `WaypointIconNames`, `WaypointPreviewFields`, `WaypointPropertyFormat`, `WaypointSavePlan`, `WaypointSaveStep`, `WaypointTiming`, `WayType`, `Zone`, `ZoneAutoNameInput`, `ZoneCircleParams`, `ZoneClickTarget`, `ZoneEditTooltipTexts`, `ZoneFormFields`, `ZonePole`, `ZoneSaveInput`, `ZoneSaveRequest`, `ZoneSectorParams`, `ZoneSensorParams` |
| stores | `COLLAB_PEER_COLORS`, `collabLockEntrySchema`, `collabLockKey`, `collabLockKindSchema`, `collabPeerColor`, `collabPeerColorIndex`, `collabPresencePeerSchema`, `collabResourceKey`, `collabResourceKindSchema`, `collabResourceSchema`, `collectionsTargetSchema`, `contextMenuSchema`, `contextMenuZoneSchema`, `createUiStore`, `createVideoDirectorStore`, `defaultVideoExportProfile`, `directionsTargetSchema`, `editingCollectionSchema`, `embedUiBaseline`, `exportTargetSchema`, `mapAlertSchema`, `peerSegmentDraftsOf`, `profileSheetSnapSchema`, `renumber`, `segmentEditModeSchema`, `segmentGroupEditTargetSchema`, `segmentInsertAnchorSchema`, `segmentSplitPickSchema`, `selectActiveDraft`, `selectActiveDraftSession`, `selectAgentEntityLocked`, `selectAgentHandoffArmed`, `selectBaseMapLocked`, `selectCollabLockHolder`, `selectCollabLockHolderIds`, `selectCollabPeerDrafts`, `selectCollabPeers`, `selectDirecting`, `selectDirections`, `selectEditDirtyTick`, `selectEmbed`, `selectEmbedContent`, `selectImportSession`, `selectProfilePaceKmh`, `selectProfileSheetSnap`, `selectSegmentGroupEdit`, `selectSegmentSplitPick`, `selectSegmentViaPrompt`, `selectSelectedSuggestionCandidate`, `selectShare`, `selectVideoExport`, `selectVideoExportPlan`, `selectVideoExportRoute`, `selectVideoExportStatus`, `selectWaypointDetails`, `selectZoneCreateSetup`, `selectZoneEditDirty`, `streetviewPositionSchema`, `studioAlertCodeSchema`, `studioContentSchema`, `studioModalSchema`, `studioPanelSchema`, `synthesizeDraftSegment`, `synthesizeDraftWaypoint`, `videoExportProfileSchema`, `videoExportSchema`, `videoExportStatusSchema`, `waypointDraftSchema`, `waypointEditIntentSchema`, `waypointEditModeSchema`, `waypointPoiSeedSchema`, `zoneCreateMethodSchema`, `zoneEditBeginSchema`, `zoneEditLevelSchema`, `zoneEditModeSchema`, `zonePreviewQueryKey` | `ActiveDraftSliceActions`, `AgentHandoff`, `ChromeSliceActions`, `ChromeSliceState`, `CollabLockEntry`, `CollabLockKind`, `CollabPeer`, `CollabPeerDraft`, `CollabPeerSegmentDraft`, `CollabPeerZoneDraft`, `CollabPresencePeer`, `CollabResource`, `CollabResourceKind`, `CollabResourceState`, `CollabSliceActions`, `CollabSliceState`, `CollectionsSliceActions`, `CollectionsSliceState`, `CollectionsTarget`, `ContextMenu`, `DirectionsSliceActions`, `DirectionsSliceState`, `DirectionsTarget`, `DraftSegmentParams`, `DraftWaypointParams`, `EditingCollection`, `EditorReservation`, `EditorReservationSliceActions`, `EditorReservationSliceState`, `EmbedContent`, `EmbedContentSliceActions`, `EmbedContentSliceState`, `EmbedSliceActions`, `EmbedSliceState`, `ExportTarget`, `ImportSessionSliceActions`, `ImportSessionSliceState`, `ItineraryDuplicateSliceActions`, `ItineraryDuplicateSliceState`, `ItineraryDuplicateTarget`, `ItinerarySelection`, `ItinerarySliceActions`, `ItinerarySliceState`, `LayersSliceActions`, `LayersSliceState`, `MapAlert`, `ProfilePaceOverride`, `ProfileSheetSnap`, `RoadAccessDialogSliceActions`, `RoadAccessDialogSliceState`, `RoadAccessDialogTarget`, `SearchSliceActions`, `SearchSliceState`, `SegmentDraftSnapshot`, `SegmentEditBegin`, `SegmentEditSession`, `SegmentEditSliceActions`, `SegmentEditSliceState`, `SegmentGroupEditSliceActions`, `SegmentGroupEditSliceState`, `SegmentGroupEditTarget`, `SegmentInsertAnchor`, `SegmentSplitPick`, `SegmentSplitSliceActions`, `SegmentSplitSliceState`, `SegmentViaPrompt`, `ShareSliceActions`, `ShareSliceState`, `StreetviewPosition`, `StudioAlertCode`, `StudioContent`, `StudioModal`, `StudioPanel`, `SuggestSessionSliceActions`, `SuggestSessionSliceState`, `UiActions`, `UiState`, `UiStore`, `UiStoreApi`, `VideoDirectorActions`, `VideoDirectorState`, `VideoDirectorStore`, `VideoDirectorStoreApi`, `VideoExport`, `VideoExportProfile`, `VideoExportSliceActions`, `VideoExportSliceState`, `VideoExportStatus`, `WaypointDetailsPatch`, `WaypointDetailsSliceActions`, `WaypointDetailsSliceState`, `WaypointDetailsTarget`, `WaypointDraft`, `WaypointEditBegin`, `WaypointEditIntent`, `WaypointEditSession`, `WaypointEditSliceActions`, `WaypointEditSliceState`, `WaypointPoiSeed`, `ZoneCreateMethod`, `ZoneCreateSeed`, `ZoneDraftSnapshot`, `ZoneEditBegin`, `ZoneEditLevel`, `ZoneEditMode`, `ZoneEditSession`, `ZoneEditSliceActions`, `ZoneEditSliceState`, `ZonePreview`, `ZonePreviewBand` |
| `@mountaya/elements/data` | none | `ItinerarySegmentGroup` |
| `@mountaya/elements/layers` | `overlayInstant`, `POIS_OVERLAY_SLUG`, `TIME_WINDOW_FUTURE_HOURS`, `TIME_WINDOW_PAST_HOURS`, `timeSliderWindow`, `timestampedSources` | `TimeSliderWindow`, `TimestampedSource` |

#### `@mountaya/studio/agent`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `AgentThreadsEngine`, `DirectorChatEngine` | `AgentThreadsConfig`, `AgentThreadsEngineOptions`, `AgentThreadsTabsSeam`, `DirectorChatConfig`, `DirectorChatEngineOptions` |
| rules | `agentErrorCopy`, `copilotOrganizationId`, `PLAYBOOK`, `recoveryFor`, `SEARCH_TAB_ID`, `selectSurfaces`, `SURFACES`, `surfaceTools` | `AgentThreadMirror`, `AgentThreadsUrlSeam`, `GeneratedPlaybookEntry`, `GeneratedRecovery`, `GeneratedSurface`, `RecoveryAddendum`, `RouterDecision`, `RouterState` |
| stores | `createAgentThreadsStore`, `selectAgentDriving`, `WITHHELD_TAB_ID` | `AgentThreadsActions`, `AgentThreadsState`, `AgentThreadsStore`, `AgentThreadsStoreApi`, `ThreadState` |

#### `@mountaya/studio/engines`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `askFramingPageForSession`, `EmbedFramingEngine`, `EmbedReadyEngine`, `FRAMING_PAGE_SESSION_TIMEOUT_MS`, `ItineraryPaceEngine`, `ProfileMarkerEngine`, `SegmentDraftEngine`, `ShareLinkEngine`, `ZoneFormEngine` | `AskFramingPageForSessionOptions`, `EmbedFramingCollection`, `EmbedFramingConfig`, `EmbedFramingSnapshot`, `EmbedReadyConfig`, `EmbedReadyEngineOptions`, `EmbedReadySnapshot`, `FramingPageMessage`, `FramingPageWindow`, `ItineraryPaceConfig`, `ItineraryPaceEngineOptions`, `ProfileMarkerEngineOptions`, `SegmentDraftConfig`, `SegmentDraftContext`, `SegmentDraftEngineOptions`, `SegmentDraftEngineSnapshot`, `ShareLinkActionOutcome`, `ShareLinkConfig`, `ShareLinkDispatch`, `ShareLinkEngineOptions`, `ShareLinkFailure`, `ShareLinkRead`, `ShareLinkReadResult`, `ShareLinkSnapshot`, `ZoneFormConfig`, `ZoneFormDispatch`, `ZoneFormEngineOptions`, `ZoneFormSnapshot` |
| handlers | none | `ItineraryPaceResult` |

#### `@mountaya/studio/handlers`

| Declared under | Values | Types |
| --- | --- | --- |
| handlers | `acquireCollabLock`, `COLLAB_LOCKED_PREFIX`, `createVideoDirectorBus`, `isEditInProgressError`, `MAX_OPEN_COPILOT_TABS`, `maybeResetCopilotOnSwitch`, `poiCategoryWaypointStyle`, `readShareLink`, `releaseCollabEntity`, `teardownActiveEditSession` | `VideoDirectorToolBus`, `VideoDirectorToolInputs`, `VideoDirectorToolOutputs`, `WaypointSeedStyle` |
| rules | `createStudioHandlers`, `createStudioToolBus`, `hasErrorCode`, `overrideStudioHandler`, `SEARCH_TAB_ID`, `STUDIO_HANDLER_RECOGNIZERS` | `StudioToolBusOptions`, `StudioToolDefaults` |

#### `@mountaya/studio/plugins`

| Declared under | Values | Types |
| --- | --- | --- |
| contracts | `RESERVED_PLUGIN_NAMESPACES`, `studioContributionIdPattern`, `studioPluginIdPattern`, `studioPluginSlotSchema` | `StudioPlugin`, `StudioPluginContribution`, `StudioPluginEntry`, `StudioPluginGate`, `StudioPluginItineraryMenuTarget`, `StudioPluginMapContextMenuTarget`, `StudioPluginMapControlsTarget`, `StudioPluginProfileTarget`, `StudioPluginSegmentMenuTarget`, `StudioPluginSlot`, `StudioPluginSlotTargets`, `StudioPluginSubject`, `StudioPluginTarget`, `StudioPluginWaypointMenuTarget`, `StudioPluginZoneMenuTarget`, `StudioSlotContribution`, `StudioSlotEntry` |
| engines | `StudioPluginEngine` | `StudioPluginEngineOptions`, `StudioPluginObserver`, `StudioPluginRefusalReporter`, `StudioPluginRunEvent`, `StudioPluginRunOutcome`, `StudioPluginToolSink` |
| rules | `availableStudioContributions`, `isStudioContributionAvailable`, `isStudioPluginError`, `isStudioPluginToolName`, `qualifyStudioContributionId`, `sortStudioContributions`, `studioPluginDefectCodeSchema`, `StudioPluginError`, `studioPluginToolPrefix`, `validateStudioPlugin` | `StudioGatedContribution`, `StudioOrderedContribution`, `StudioPluginDefect`, `StudioPluginDefectCode`, `StudioPluginValidationScope` |

#### `@mountaya/studio/seams`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `browserSaveFile`, `createDefaultStudioSeams`, `createInertStudioSeams`, `createIntlFormatters`, `googleMapsLinks`, `inertNavigationBlocker`, `inertNavigationHold`, `inertStudioLinks`, `inertStudioNotify`, `inertStudioSaveFile`, `isStudioOwnNavigation`, `localPersistenceDrawer`, `localStudioStorage`, `memoryPersistenceDrawer`, `memoryStudioStorage`, `openStreetMapLinks`, `sequentialStudioIds`, `systemStudioIds` | `StudioFile`, `StudioFormatters`, `StudioIds`, `StudioLinks`, `StudioNavigationAttempt`, `StudioNavigationBlocker`, `StudioNavigationHold`, `StudioNavigationTarget`, `StudioNotify`, `StudioPersistenceDrawer`, `StudioRelativeUnit`, `StudioSaveFile`, `StudioSeams`, `StudioStorage`, `StudioStorageKey` |
| `@mountaya/elements/seams` | `manualClock`, `repeatEvery`, `systemClock` | `Clock` |

#### `@mountaya/studio/strings`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `ASPECT_OPTIONS`, `CONFIRM_COPY_LABELS`, `confirmSentence`, `EMPTY_STRINGS`, `failureAlertFor`, `FORMAT_OPTIONS`, `FPS_OPTIONS`, `lengthUnitOptions`, `maneuverIcon`, `maneuverText`, `mapRestError`, `mapToolError`, `mergeDisabledHintKey`, `paceUnitOptions`, `publicationColor`, `publicationLabel`, `publicationStateOf`, `QUALITY_OPTIONS`, `RESOLUTION_OPTIONS`, `resolveStudioStrings`, `searchLabelWord`, `slopeUnitOptions`, `splitDisabledHintKey`, `studioLanguageOptions`, `studioStrings`, `temperatureUnitOptions`, `toolNamesFor` | `ConfirmationValues`, `DraftEditorFlow`, `DraftEditorToolNames`, `FormErrorCopy`, `FormErrorOptions`, `FormErrorResource`, `ManeuverCopy`, `ManeuverGlyph`, `ManeuverType`, `PartialCopy`, `PublicationCopy`, `PublicationState`, `RestFormError`, `SearchLabelCopy`, `SegmentMergeDisabledReason`, `SegmentMergeRefusal`, `SegmentSplitDisabledReason`, `StudioStrings`, `StudioStringsOverrides`, `ToolResult`, `UnitCopy`, `UnitLength`, `UnitOption`, `UnitPace`, `UnitSlope`, `UnitTemperature` |

#### `@mountaya/studio/strings/fr`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `frStudioStrings` | none |

#### `@mountaya/studio/testing`

| Declared under | Values | Types |
| --- | --- | --- |
| testing | `emptyStudioToolBus`, `fakeStudioCache`, `fakeStudioToolContext`, `fakeStudioToolSink`, `fakeStudioUrlSeam`, `fakeViewer`, `studioToolBus` | `FakeStudioBus`, `FakeStudioCache`, `FakeStudioToolSink`, `FakeStudioUrlSeam`, `FakeViewer` |

#### `@mountaya/studio/time`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `solarPosition` | `SolarPosition` |

<!-- exports:end -->

## Contributing

Published from
[`packages/studio`](https://github.com/mountaya/sdk-typescript/tree/main/packages/studio) in
`mountaya/sdk-typescript`. The assembled editor built on these rules is
[`packages/studio-react`](https://github.com/mountaya/sdk-typescript/tree/main/packages/studio-react)
in the same repository, so a change spanning both is one commit. The exports table above is
generated: run `npm run generate:readme` rather than editing it, and `npm run lint` checks it.

[CONTRIBUTING.md](../../CONTRIBUTING.md) covers the setup, the gates `npm run lint` runs, and
what the guard tests are guarding. [CHANGELOG.md](CHANGELOG.md) is what changed. A security
issue goes to the address in [SECURITY.md](../../SECURITY.md), not to an issue.

## Licence

Published under the Mountaya SDK License: source-available, for use with the Mountaya services
while an agreement with Mountaya is in force. The terms are in [LICENSE.txt](LICENSE.txt), with a
French translation in [LICENCE.fr.txt](LICENCE.fr.txt).
