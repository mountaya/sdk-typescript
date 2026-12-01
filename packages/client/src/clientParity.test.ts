import { describe, expect, test } from "vite-plus/test";

import {
  Mountaya as BrowserMountaya,
  MountayaTransport as BrowserMountayaTransport,
  decodeRestSchema as browserDecodeRestSchema,
  paginate as browserPaginate,
} from "./browser.js";
import { decodeRestSchema, Mountaya, MountayaTransport, paginate } from "./index.js";

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/**
 * The two `Mountaya` classes are one client with one difference, and this holds them there.
 *
 * `./browser` is the default entry with the secret-key credential taken away: a NARROWING,
 * and a narrowing is only trustworthy if every difference is deliberate. `barrelParity`
 * makes that argument about the entries' exported NAMES and proves it; the name `Mountaya`
 * is on both lists, so it passes while the two classes behind it could share nothing but a
 * spelling. The browser client is the one a React provider is handed, so a capability added
 * to the default entry and forgotten here is missing from the only client most consumers ever
 * hold.
 *
 * The comparison is over CONSTRUCTED instances rather than over source, because the question
 * is what a caller actually gets.
 */

const credential = { publishableKey: "pk_test_parity" } as const;

/** membersOf lists everything reachable on an instance: own fields and prototype methods. */
const membersOf = (instance: object): string[] =>
  [
    ...Object.getOwnPropertyNames(instance),
    ...Object.getOwnPropertyNames(Object.getPrototypeOf(instance)),
  ]
    .filter((name) => name !== "constructor")
    .sort();

describe("the browser client is the default client, narrowed", () => {
  test("both classes carry exactly the same members", () => {
    const members = membersOf(new Mountaya({ credential: credential }));

    // Equality rather than containment in either direction. A member on the browser client
    // and not the default one is the same defect read from the other side, and a subset
    // assertion would report only half of them.
    expect(membersOf(new BrowserMountaya({ credential: credential }))).toEqual(members);

    // Anti-vacuity: two objects with no members compare equal, and a constructor that threw
    // its bindings away would satisfy the line above having compared nothing.
    expect(members.length).toBeGreaterThan(4);
  });

  test("each surface binding is present on both", () => {
    const browser = new BrowserMountaya({ credential: credential });

    // Named rather than derived, because this is the claim the member-set comparison cannot
    // make: that the members are the SURFACES a client is for. A class that renamed all of them
    // in both places would pass the test above. The organization's half is the admin unit's,
    // which neither class holds (`namespaces.test.ts`).
    for (const surface of ["agent", "data", "studio", "tiles", "transport"] as const) {
      expect(browser[surface], `browser client is missing ${surface}`).toBeDefined();
    }
  });
});

describe("the browser transport is the default transport, narrowed", () => {
  test("takes browser-safe credentials only, where the default entry's takes a secret key", () => {
    // The browser entry withholds the secret-key credential, and its transport has to as well:
    // otherwise `new MountayaTransport({ credential: { secretKey } })` compiles in exactly the
    // bundle the entry exists to keep one out of, and only the runtime guard stands in the way.
    type BrowserTransportOptions = ConstructorParameters<typeof BrowserMountayaTransport>[0];
    type TransportOptions = ConstructorParameters<typeof MountayaTransport>[0];

    // The controls: the browser-safe credentials compile, and the default entry keeps the
    // secret key for a server.
    held<{ credential: { publishableKey: string } } extends BrowserTransportOptions ? true : false>(
      true,
    );
    held<{ credential: { cookie: true } } extends BrowserTransportOptions ? true : false>(true);
    held<{ credential: { shareToken: string } } extends BrowserTransportOptions ? true : false>(
      true,
    );
    held<{ credential: { secretKey: string } } extends TransportOptions ? true : false>(true);

    refuted<{ credential: { secretKey: string } } extends BrowserTransportOptions ? true : false>(
      false,
    );
  });

  test("builds the one transport class both entries publish", () => {
    // A narrowing of the type, not a second class: an `instanceof` written against either
    // entry's name answers the same for a transport built from either.
    const transport = new BrowserMountayaTransport({ credential: credential });

    expect(BrowserMountayaTransport).toBe(MountayaTransport);
    expect(transport).toBeInstanceOf(MountayaTransport);
    expect(new BrowserMountaya({ credential: credential }).transport).toBeInstanceOf(
      BrowserMountayaTransport,
    );
  });
});

describe("the helpers beside the client are one implementation", () => {
  test("publishes the same functions from both entries", () => {
    // `barrelParity` holds the NAMES equal. A helper is a rule, and a rule declared twice is two
    // rules the day one of them is edited: the browser entry narrows a credential and restates
    // nothing else, so what it publishes under these names is the default entry's own function.
    expect(browserPaginate).toBe(paginate);
    expect(browserDecodeRestSchema).toBe(decodeRestSchema);
  });
});
