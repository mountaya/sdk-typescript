# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
package follows [semantic versioning](https://semver.org/spec/v2.0.0.html).

The package version and the contract version are two different numbers. This file records
the first; `SCHEMA_VERSION` records the contract tag a release was generated from, and a
contract change reaches this file only when it changes something a caller can see.

The `@mountaya/*` packages are ONE release train. Each pins its siblings as an
EXACT peer rather than a range, so a version published on its own names siblings that do not
exist and fails at a consumer's install. They are versioned and published together: install
every `@mountaya/*` package at one version.

## [Unreleased]

## [0.1.0]

Initial public release: the package root, and the entry points `./admin`, `./browser`, `./events`.

The client ships as two units, as every Mountaya SDK does. The package root and `./browser` are the
core: `Mountaya` holds the Map Studio API's map half as `studio` and `agent`, the Data API as `data`
and the Tile API as `tiles`, and `rest` and the types the root names are the core's operations and
schemas. `./admin` is the admin unit, which an application that draws a map, edits an itinerary or
reads the Data API never imports: `MountayaAdmin` is built over a client of either entry point and
holds the organization's operations bound to its transport, as
`new MountayaAdmin(mountaya).<resource>.<operationId>` (billing, organizations, webhook endpoints,
the acting user's memberships and preferences, keys, invitations, members, and minting a session
token), binding them once per transport, `rest` holds them as free functions, and
every schema only they and the webhook events reach is named there. `RestSchema` of
the root keeps the whole Map Studio document, both units. Resolving the organization a publishable
key belongs to, `studio.organizations.postOrganizationLookup`, is the core's, since an embed
and a map read it with the key alone; `Organization`, `OrganizationSettings` and the embed theme
types it answers with are named at the root. `MountayaTransport.restBaseUrl` answers the address
the Map Studio API is reached at, as `MountayaTransport.tilesBaseUrl` does the Tile API's, so a
read shared across clients is shared only between clients sending to one API.

The admin unit verifies a webhook delivery: `constructWebhookEvent` checks its signature and
timestamp, answers the event as a `WebhookEvent` narrowed by its type, and refuses a delivery it
cannot trust with a `MountayaWebhookSignatureError` naming the reason. The timestamp is judged
against the machine's wall clock, or against the instant the caller states in its options, so a
receiver's tests pin the time and a receiver that keeps its own clock hands it over. A secret that
does not start with `whsk_`, the prefix of every endpoint's signing secret, a tolerance below 0
and a stated instant that is no `Date` are each a `MountayaConfigurationError`.

`MountayaResponse`, which both entries publish, is what a Map Studio API or Tile API method
resolves to: the response envelope whole, the operation's payload at `data` and the metadata the
operation documents at `extensions.metadata`, a resource the contract tags carrying its `etag`
inside `data` as the API sent it. Each method types its own answer by its operation, and a caller
names `MountayaResponse<T>` to hold one or to write a function over any of them.

A client given no language sends `Accept-Language: *` on every request and every event stream's
open. A request header carries printable ASCII alone: a credential member, the language, a call's
idempotency key, its `If-Match` tag and the media type it accepts, and a stream's last event id are
each refused with a `MountayaConfigurationError` before any request, and never retried, where they
hold another character, a line break or a tab at either end included. A scheme-less web address in a
body member the caller builds is refused the same way, and one an answer carries is kept as the
text the wire sent. Once a call's idempotency key is fixed, it rides every error the call raises, a
credential refused before the first attempt and a first-token wait its budget ends included. A
`Retry-After` date rounds up to whole seconds. A success whose body does not decode raises the base
`MountayaApiError`, with its status, its request id and the parse failure as `ApiErrorDetails`'s
cause, and `constructWebhookEvent` refuses a verified delivery that holds no event with a
`MountayaConfigurationError`.

`AgentStreamHandlers.onSkippedFrame`, `CollabStreamHandlers.onSkippedFrame` and
`CollabStreamHandlers.onOpen` tell a reader each frame a stream passes over and the user an open's
session token names, which `StreamSeam.sessionUserId` reads. `SessionTokenEngine` hands each mint
the abort controller it runs under. A mint the application cancels, aborting that controller with a
reason of its own or none, or rejecting with an error named AbortError, ends that run of minting,
and one that fails or times out, a reason named TimeoutError included, is asked again on the
engine's schedule: five seconds later, each failed mint in a row waiting twice as long as the last
up to a minute, failed mints, mints it abandons for want of an answer and tokens that arrive already
spent counting in one run that a token with life left ends. The credential a client keeps, a
`SessionTokenSnapshot` and the projection `MountayaTransport.mapCredential` hands a renderer print a
secret by its prefix alone (`sess_…`) and read it whole, and `MountayaTransport.credentialScope`
names a share token and a session token held as a string by a digest that holds neither.

Every request the client makes names the SDK that made it, as
`X-Mountaya-Client: mountaya-typescript/<version>`, where the version is this package's own and
never the contract tag `SCHEMA_VERSION` states: a call to each surface, an operation that takes no
credential and the open of every event stream alike, beside the credential and never part of it.
The header is the client's to write. No option or method takes it, a call made through
`MountayaTransport.request` names no header of its own beyond the media type it accepts, its key
and its tag, and `MountayaTransport.applyAuth` writes it over a value the init it is handed
states.

A field the contract declares an instant that holds a string naming none fails the answer it arrived
in: a REST, Tile API or Data API call raises the base `MountayaApiError`, carrying the status, the
request id and a cause naming the field, and a collaboration frame holding one is passed over. An
instant is written with an uppercase T and Z, a second up to 59, and an offset with its colon up
to 23:59. A credential carrying a secret key beside a publishable key, a session token or a share
token is refused with a `MountayaConfigurationError` before any request. A base URL that is a path
or empty is refused as the client is built where no page names an http or https origin, as in Node.
A retry's wait keeps the draw's fraction of a millisecond, a `Retry-After` count past 64 bits is
ignored, and a `RateLimit` member named twice is read from the first. A Data API server that
declines persisted queries when the document is registered is read as declining them: the document
is sent once more alone, and the transport stops probing. `constructWebhookEvent` writes a timestamp
past the year 9999 as the header gave it.

A member the contract types required and nullable reads null where a REST answer, a webhook event
`constructWebhookEvent` verifies, a collaboration frame or the JSON `decodeRestSchema` decodes
leaves it out, at whatever depth it stands, and in an object of a union by its own variant's
members. A member it types optional is left out as it arrived, and a webhook event's previous
attributes hold only what the delivery sent.
