import type { ItineraryWithDetails } from "@mountaya/client";

import { NAMESPACE } from "./storage.js";

/**
 * StudioPersistenceDrawer is where a LOCAL studio session keeps its records.
 *
 * Two methods over one JSON document, and the narrowness is the same contract {@link StudioStorage}
 * draws: a drawer that serialized per record would own a key shape, and a host wiring their own
 * (a server-side scratch table, an app's own sandbox file, an encrypted bucket) would have to
 * reproduce it rather than implement two functions.
 *
 * It exists as its own seam for one reason and it is structural: `@mountaya/studio` reaches the
 * browser only from `seams/`, which `boundary.test.ts` enforces by walking the tree for
 * `localStorage`, `crypto`, `Date.now` and `Math.random`. {@link localStudioPersistence} is a
 * rule (it does arithmetic over itinerary records), and the one thing in it that is not
 * arithmetic is this. So the reach lives here, alone, and the rule composes it.
 *
 * Nothing above {@link StudioPersistence} sees this type. A host choosing where a demo's writes
 * go picks a persistence, not a drawer.
 */
export interface StudioPersistenceDrawer {
  /**
   * Every record held, or null when the drawer holds no document this drawer wrote: nothing has
   * been written yet, or what is stored is a document in another shape. Never throws.
   */
  read: () => Record<string, ItineraryWithDetails> | null;
  /** Replaces the whole document. Does nothing where it cannot; never throws. */
  write: (records: Record<string, ItineraryWithDetails>) => void;
}

/**
 * The key one session's whole document lives under, beneath the {@link NAMESPACE} of
 * {@link localStudioStorage}, so a developer looking at Application -> Local Storage can tell at a
 * glance which keys are the SDK's.
 */
const keyFor = (namespace: string) => `${NAMESPACE}persistence:${namespace}`;

/**
 * INSTANT is the one member of the object a stored document writes an instant as:
 * `{ "$instant": "2026-01-15T08:00:00.000Z" }`.
 *
 * The client decodes the instants the contract declares on the way off the wire, so every
 * itinerary record above this line holds real `Date` instances in those fields and every
 * formatter downstream calls methods on one. `JSON.stringify` writes a `Date` as a string, so a
 * document read back with no rule would hand the segment rail and the elevation profile strings
 * TYPED as dates: no type error anywhere, and a `TypeError` in the first formatter that ran.
 *
 * Reviving every string shaped like a timestamp is no rule either. A segment named with a
 * timestamp, or a waypoint property whose value is one, would read back as a `Date` its type
 * says it is not, and a date-shaped string naming no real instant (`2026-02-30T00:00:00Z`) would
 * roll over into another day. So the writer tags each value that IS a `Date` when written, and
 * the reader revives exactly those: a record reads back with the types it was written with,
 * whatever its fields hold.
 *
 * A `Date` that holds no instant has no ISO form and is written as `{ "$instant": null }`. It
 * reads back as a `Date` that holds none, where a bare `null` would read back as a null typed
 * as a `Date`.
 */
const INSTANT = "$instant";

/**
 * DOCUMENT_VERSION marks the one document shape {@link localPersistenceDrawer} writes and reads,
 * with every instant tagged as {@link INSTANT} says.
 *
 * A record map stored bare, its instants as plain strings, reads as an empty drawer rather than
 * being guessed at: nothing in it tells an instant from a string that looks like one.
 */
const DOCUMENT_VERSION = 1;

/**
 * isDate reports whether a value is a `Date`, of this realm or of another.
 *
 * By the tag every realm gives one and never by `instanceof`: a record built in a frame or a
 * worker holds that realm's `Date`, which is no instance of this one's constructor.
 */
const isDate = (value: unknown): boolean =>
  Object.prototype.toString.call(value) === "[object Date]";

/**
 * tagInstants is the replacer the writer serializes with: a value that is a `Date` in the
 * record becomes `{ "$instant": <its ISO 8601 form> }`, and one that holds no instant
 * `{ "$instant": null }`.
 *
 * A `function` rather than an arrow because the value `JSON.stringify` hands a replacer has
 * already been through `Date.prototype.toJSON`, which answers a string or, for a `Date` that
 * holds no instant, null. Only the holder, `this`, still has the `Date`.
 */
function tagInstants(
  this: Readonly<Record<string, unknown>>,
  key: string,
  value: unknown,
): unknown {
  return isDate(this[key]) && (typeof value === "string" || value === null)
    ? { [INSTANT]: value }
    : value;
}

/**
 * reviveInstants is the reviver the reader parses with: a tagged instant becomes its `Date`, and
 * a tagged null a `Date` that holds no instant.
 */
const reviveInstants = (_key: string, value: unknown): unknown => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }

  const members = Object.keys(value);
  if (members.length !== 1 || members[0] !== INSTANT) {
    return value;
  }

  const instant: unknown = Reflect.get(value, INSTANT);
  if (typeof instant === "string") {
    return new Date(instant);
  }

  // Never `new Date(null)`, which is the epoch.
  return instant === null ? new Date(Number.NaN) : value;
};

/** recordsOf reads the records out of a parsed document, or null for any other shape. */
const recordsOf = (document: unknown): Record<string, ItineraryWithDetails> | null => {
  if (
    typeof document !== "object" ||
    document === null ||
    !("records" in document && "version" in document)
  ) {
    return null;
  }

  const { records, version } = document;

  // A document of this version is this drawer's own write, so its records are read as the type
  // they were written with. The assertion says that much: no rule here checks an itinerary
  // member by member.
  return version === DOCUMENT_VERSION && typeof records === "object" && records !== null
    ? (records as Record<string, ItineraryWithDetails>)
    : null;
};

/**
 * localPersistenceDrawer keeps the records in `localStorage`, namespaced, and degrades to keeping
 * nothing.
 *
 * Each namespace holds one versioned document, `{ "records": { ... }, "version": 1 }`, in which
 * every value that was a `Date` when written is tagged as
 * `{ "$instant": "2026-01-15T08:00:00.000Z" }`. A record reads back with the types it was written
 * with: its instants as `Date`s, a `Date` of another realm and one that holds no instant
 * included, and every string as the string it was, a name or a property value shaped like a
 * timestamp included. A stored document in any other shape, a bare record map
 * included, reads as an empty drawer, which a session answers by opening on its seed.
 *
 * The degradation is {@link localStudioStorage}'s, verbatim, including the case a `typeof` guard
 * cannot catch: `localStorage` is ABSENT in a worker and in Node, and it EXISTS and throws on
 * ACCESS in a private-mode Safari window and under some enterprise policies, so the property read
 * is itself inside the `try`. `setItem` throws separately, on quota, long after everything else
 * worked.
 *
 * Degrading means a session that forgets on reload, which is
 * {@link memoryPersistenceDrawer}'s behaviour and not an error any write surfaces: a demo that
 * refuses to edit because the browser will not remember the edit is worse than one that edits and
 * forgets.
 *
 * `namespace` separates one session's document from another's under the same origin. A page
 * showing three tenants' studios needs three, or the first tenant's edits are the second's.
 *
 * @param namespace - The name of the drawer, which keys its document in the storage.
 */
export const localPersistenceDrawer = (namespace: string): StudioPersistenceDrawer => {
  const area = (): Storage | null => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      // Accessing the property itself throws under a blocked-cookies policy.
      return null;
    }
  };

  return {
    read: () => {
      try {
        const raw = area()?.getItem(keyFor(namespace));

        return raw ? recordsOf(JSON.parse(raw, reviveInstants)) : null;
      } catch {
        // A drawer we cannot read is an empty drawer, as far as anything above cares.
        return null;
      }
    },
    write: (records) => {
      try {
        area()?.setItem(
          keyFor(namespace),
          JSON.stringify({ records, version: DOCUMENT_VERSION }, tagInstants),
        );
      } catch {
        // Quota, or a policy. The session keeps going on whatever it is holding.
      }
    },
  };
};

/**
 * memoryPersistenceDrawer keeps the records for the lifetime of the object and no longer.
 *
 * The stated absence, and the same distinction {@link memoryStudioStorage} draws against
 * {@link localStudioStorage}: a kiosk, a shared terminal, a server render and a test all want an
 * editor whose verbs work and whose writes are gone when the object is.
 */
export const memoryPersistenceDrawer = (): StudioPersistenceDrawer => {
  let held: Record<string, ItineraryWithDetails> | null = null;

  return {
    read: () => held,
    write: (records) => {
      held = records;
    },
  };
};
