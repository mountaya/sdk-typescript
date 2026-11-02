/**
 * The client the REST adapter's own suites drive, and the one seam `src/testing/studio.ts`
 * cannot hold.
 *
 * Everything in `src/testing/studio.ts` is a double. This is not: it is a REAL `Mountaya`,
 * because the suites under `rest/` are about the WIRE (the URL a mutation builds, the method,
 * the headers, the JSON body, the credential mode), and a double would assert the double. They
 * stub the global `fetch` instead, which is the only layer below the thing under test.
 *
 * The handler suites take the same client for a different reason: they mock the sibling REST
 * modules, so nothing here is ever called, and what `ctx.api.client` needs is a value of the
 * right TYPE. One fixture serves both rather than two, since a client that never fetches and a
 * client whose fetch is stubbed are the same object.
 *
 * It lives under `test/` rather than `src/testing/` because it VALUE-imports `@mountaya/client`,
 * which the package's own never-rules forbid a shipped module to do: a value import is what
 * would put client code in this bundle and make "never calls fetch" a claim about intent rather
 * than about the artifact. `test/` is outside `src`, so it is outside `files`, outside every
 * entry point and outside the walk, which is why the rule needs no carve-out for it. That is a
 * stronger guarantee than an exclusion by file name: a name can be typed by accident, a
 * directory the tarball does not carry cannot.
 *
 * The base URL and the cookie credential mirror what a signed-in studio surface builds, so a
 * suite reading an asserted URL is reading the one production would have sent.
 *
 * ONE instance, handed back on every call, and that is load-bearing rather than a saving. A
 * suite asserts `toHaveBeenCalledWith(fakeStudioClient(), id)` to say which client an adapter
 * was handed, and a fresh instance per call makes that comparison structural over an object
 * holding closures, which reports "no visual difference" and fails. A real surface memoizes
 * its client for the same reason a test needs one: the client IS the session.
 */

import { Mountaya } from "@mountaya/client";

let client: Mountaya | undefined;

/** fakeStudioClient answers the client pointed at a base URL no test may actually reach. */
export const fakeStudioClient = (): Mountaya => {
  client ??= new Mountaya({ baseUrls: { rest: "https://api.test" }, credential: { cookie: true } });

  return client;
};
