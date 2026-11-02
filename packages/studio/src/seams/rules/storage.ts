/**
 * StudioStorage is where a preference that outlives a session is kept.
 *
 * Three methods over STRING values, and the narrowness is the contract: a seam that serialized
 * would own a format, and a host wiring their own store (a server-side profile, an app's own
 * preferences file, an encrypted bucket) would have to reproduce it. What the studio keeps here
 * is a handful of flags and choices, each of which serializes itself at the call site.
 *
 * The keys are a CLOSED vocabulary rather than free strings. A studio embedded in an application
 * shares a storage area with everything else that application keeps, so an open key space is a
 * collision waiting to happen and, worse, an invitation for a host to read a key the studio may
 * rename. `localStudioStorage` also namespaces what it writes, so the two halves are independent:
 * the type says which keys exist, the default implementation says where they land.
 *
 * **Every method is total.** Reading an absent key answers null, writing where nothing can be
 * written does nothing, and neither throws: a private-mode browser that refuses `localStorage`
 * must not take a panel down with it.
 */

/**
 * StudioStorageKey is every value the studio keeps between sessions.
 *
 * A list even with one member: the guide's "I have read this" flag is exactly the shape of the
 * next one, and a seam whose key type was `string` would have nowhere to record that the
 * vocabulary is the studio's rather than the host's.
 */
export type StudioStorageKey = "import.routingGuideSeen";

/** StudioStorage is the persistent-preference capability, as everything above it sees it. */
export interface StudioStorage {
  /** Forgets a key. A key that was never written is not an error. */
  readonly remove: (key: StudioStorageKey) => void;
  /** The stored value, or null when there is none. Never throws. */
  readonly read: (key: StudioStorageKey) => string | null;
  /** Stores a value. Does nothing where nothing can be stored. Never throws. */
  readonly write: (key: StudioStorageKey, value: string) => void;
}

/**
 * NAMESPACE is the prefix every key this seam writes carries.
 *
 * `mtya` is short for Mountaya, and it is the same prefix the stylesheet's custom properties and
 * the DOM's data attributes use: one word for "this is the SDK's", wherever it appears in a
 * host's own space. The persistence drawer writes its documents under it too.
 */
export const NAMESPACE = "mtya:";

/**
 * localStudioStorage keeps values in the browser's `localStorage`, namespaced, and degrades to
 * keeping nothing.
 *
 * The degradation is the reason this is not three inline calls. `localStorage` is absent in a
 * worker and in Node; it EXISTS and throws on ACCESS in a private-mode Safari window and under
 * some enterprise policies (the one a `typeof` guard cannot catch, because the guard is itself
 * the throwing expression); and it throws on WRITE when the origin's quota is full, long after
 * everything else worked. Each of those takes a panel down wherever the read sits in a
 * component body.
 *
 * All three are held by `storage.test.ts`, which models each environment, since none of them is
 * reachable in a normal test run.
 */
export const localStudioStorage = (): StudioStorage => {
  const area = (): Storage | null => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      // Accessing the property itself throws under a blocked-cookies policy.
      return null;
    }
  };

  return {
    remove: (key) => {
      try {
        area()?.removeItem(`${NAMESPACE}${key}`);
      } catch {
        // A quota or policy failure is not something a preference should surface.
      }
    },
    read: (key) => {
      try {
        return area()?.getItem(`${NAMESPACE}${key}`) ?? null;
      } catch {
        return null;
      }
    },
    write: (key, value) => {
      try {
        area()?.setItem(`${NAMESPACE}${key}`, value);
      } catch {
        // Same.
      }
    },
  };
};

/**
 * memoryStudioStorage keeps values for the lifetime of the object and no longer.
 *
 * The stated absence: a studio wired with this remembers nothing between sessions, which is what
 * a kiosk, a shared terminal or a preview render wants, and, unlike omitting the seam, it is a
 * decision a reader of the host's code can see.
 */
export const memoryStudioStorage = (): StudioStorage => {
  const values = new Map<string, string>();

  return {
    remove: (key) => {
      values.delete(key);
    },
    read: (key) => values.get(key) ?? null,
    write: (key, value) => {
      values.set(key, value);
    },
  };
};
