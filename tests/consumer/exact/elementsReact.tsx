/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against
 * `@mountaya/elements-react`.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one: a handler bound only once a parent is
 * ready, a camera read from a URL that may not state it.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import type { ReactNode } from "react";

import type { Mountaya } from "@mountaya/client";
import { MapView } from "@mountaya/elements-react";

/**
 * A map whose handlers and camera are all forwarded. `onReady` and its neighbours are members
 * `MapViewProps` declares; `zoom` and `center` reach it through `Omit` over the map's options,
 * so they are held by what `@mountaya/elements` declares.
 */
export const mapped = (client: Mountaya): ReactNode => (
  <MapView
    center={undefined}
    className={undefined}
    client={client}
    mapStyle={undefined}
    onAccessRequired={undefined}
    onDestroy={undefined}
    onError={undefined}
    onReady={undefined}
    style={undefined}
    transformRequest={undefined}
    zoom={undefined}
  />
);
