import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { MountayaAdmin } from "../../admin/index.js";
import { Mountaya as BrowserMountaya } from "../../browser.js";
import { Mountaya } from "../../index.js";
import type * as restOperations from "../../rest/operations.gen.js";
import type { operations } from "../../rest/schema.gen.js";
import { MountayaApiError, MountayaConfigurationError } from "./errors.js";
import { type PagedResponse, type PaginateOptions, paginate } from "./paginate.js";
import type { RequestOptions } from "./transport.js";

/**
 * `paginate` walks a listing the API serves a page at a time, by an opaque cursor. Each case below
 * is a way a walk can be wrong while every request it sends succeeds: a cursor sent beside other
 * filters than its own, a walk that stops at a short or an empty page, one that follows a cursor
 * it has already sent and reads the listing again without end.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** What a member listing takes: a path parameter, and a query holding the page and a filter. */
interface ListingArgs {
  readonly organization_id: string;
  readonly query?:
    | {
        readonly cursor?: string | undefined;
        readonly limit?: number | undefined;
        readonly role?: string | undefined;
        readonly sort?: string | undefined;
      }
    | undefined;
}

/** One call a stub listing received. */
interface ListingCall {
  readonly args: ListingArgs;
  readonly options: RequestOptions | undefined;
}

/** How a stub listing departs from serving the page it is asked for. */
interface ListingBehaviour {
  /** The most rows a page holds, whatever `limit` asks for. */
  readonly servedLimit?: number | undefined;
  /** The cursor a page names after the rows it served, in place of the one it would. */
  readonly nextCursor?: ((start: number, served: number) => string | null) | undefined;
}

/** The opaque cursor the stub names the page starting at `row` by. */
const cursorAt = (row: number): string => `c${row}`;

/**
 * listingOf stands in for a paged operation over `rows`: it serves the page its `query` names,
 * from the row its cursor names, names the cursor of the page after it as the API does, and
 * records every call.
 */
const listingOf = <T>(rows: readonly T[], behaviour: ListingBehaviour = {}) => {
  const calls: ListingCall[] = [];
  const operation = async (
    args: ListingArgs,
    options?: RequestOptions,
  ): Promise<PagedResponse<T>> => {
    calls.push({ args, options });

    const cursor = args.query?.cursor;
    const start = cursor === undefined ? 0 : Number(cursor.slice(1));
    const limit = Math.min(args.query?.limit ?? 50, behaviour.servedLimit ?? rows.length);
    const data = rows.slice(start, start + limit);
    const next =
      behaviour.nextCursor?.(start, data.length) ??
      (start + data.length < rows.length ? cursorAt(start + data.length) : null);

    return { data, extensions: { metadata: { pagination: { limit, next_cursor: next } } } };
  };

  return { calls, operation };
};

/** rowsOf numbers `count` rows from zero. */
const rowsOf = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

/** collect reads an iteration to its end. */
const collect = async <T>(rows: AsyncIterable<T>): Promise<T[]> => {
  const collected: T[] = [];
  for await (const row of rows) {
    collected.push(row);
  }

  return collected;
};

/** isAsyncIterable narrows what a call made outside the type system answered. */
const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> =>
  typeof value === "object" && value !== null && Symbol.asyncIterator in value;

/**
 * walkUntyped calls `paginate` as a caller outside the type system does, with whatever it is
 * given, and answers the walk.
 */
const walkUntyped = (...given: readonly unknown[]): AsyncIterable<unknown> => {
  const walk: unknown = Reflect.apply(paginate, undefined, given);

  if (!isAsyncIterable(walk)) {
    throw new TypeError("paginate answered no iterable");
  }

  return walk;
};

/** The page each call carried under `query`, in the order the calls were made. */
const pagesOf = (calls: readonly ListingCall[]) =>
  calls.map(({ args }) => ({ cursor: args.query?.cursor, limit: args.query?.limit }));

const organization = { organization_id: "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b" };

describe("walking a paged listing", () => {
  it("sends the page under query, following each next cursor to the last page", async () => {
    const { calls, operation } = listingOf(rowsOf(120));

    const rows = await collect(paginate(operation, organization));

    expect(pagesOf(calls)).toEqual([
      { cursor: undefined, limit: 50 },
      { cursor: "c50", limit: 50 },
      { cursor: "c100", limit: 50 },
    ]);
    expect(rows).toEqual(rowsOf(120));
  });

  it("keeps the caller's filters and sort on every request, and replaces a limit it named", async () => {
    // A cursor is bound to the filters and the order it was issued under, and the API refuses
    // one sent with others.
    const { calls, operation } = listingOf(rowsOf(60));

    await collect(
      paginate(operation, {
        ...organization,
        query: { limit: 3, role: "admin", sort: "-joined_at" },
      }),
    );

    expect(calls.map(({ args }) => args)).toEqual([
      { ...organization, query: { limit: 50, role: "admin", sort: "-joined_at" } },
      { ...organization, query: { cursor: "c50", limit: 50, role: "admin", sort: "-joined_at" } },
    ]);
  });

  it("resumes from the caller's own cursor, so a walk picks up where another stopped", async () => {
    const { calls, operation } = listingOf(rowsOf(10));

    expect(
      await collect(
        paginate(operation, { ...organization, query: { cursor: "c5", role: "admin" } }),
      ),
    ).toEqual([5, 6, 7, 8, 9]);
    expect(calls.map(({ args }) => args)).toEqual([
      { ...organization, query: { cursor: "c5", limit: 50, role: "admin" } },
    ]);
  });

  it.each([
    ["a string", "role=admin"],
    ["a number", 7],
    ["null", null],
  ])("sends the page alone where the query it is given is %s", async (_label, query) => {
    const { calls, operation } = listingOf(rowsOf(3));

    await collect(walkUntyped(operation, { ...organization, query }));

    // A query that is no object holds no member to send on. Spread beside the page, a string
    // would arrive as one member a character.
    expect(calls.map(({ args }) => args)).toStrictEqual([
      { ...organization, query: { limit: 50 } },
    ]);
  });

  it("makes one request for a listing its first page holds whole", async () => {
    const { calls, operation } = listingOf(rowsOf(7));

    expect(await collect(paginate(operation, organization))).toEqual(rowsOf(7));
    expect(pagesOf(calls)).toEqual([{ cursor: undefined, limit: 50 }]);
  });

  it("makes one request for a listing that holds nothing", async () => {
    const { calls, operation } = listingOf<number>([]);

    expect(await collect(paginate(operation, organization))).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("makes no request past a page whose next cursor is null, a full one included", async () => {
    const { calls, operation } = listingOf(rowsOf(100));

    expect(await collect(paginate(operation, organization))).toHaveLength(100);
    expect(pagesOf(calls).map(({ cursor }) => cursor)).toEqual([undefined, "c50"]);
  });

  it("follows the cursor an empty page names, and stops only at a page that names none", async () => {
    // The API cuts a page before it leaves out what the caller may not see, so a page can hold
    // no row and still name the page after it, whose rows a walk that stopped there would drop.
    const pages = new Map<string | undefined, { data: number[]; next: string | null }>([
      [undefined, { data: [0, 1], next: "c2" }],
      ["c2", { data: [], next: "c3" }],
      ["c3", { data: [], next: "c4" }],
      ["c4", { data: [4], next: null }],
    ]);
    const cursors: (string | undefined)[] = [];
    const operation = async (args: ListingArgs): Promise<PagedResponse<number>> => {
      const cursor = args.query?.cursor;
      cursors.push(cursor);
      const page = pages.get(cursor) ?? { data: [], next: null };

      return {
        data: page.data,
        extensions: { metadata: { pagination: { limit: 50, next_cursor: page.next } } },
      };
    };

    expect(await collect(paginate(operation, organization))).toEqual([0, 1, 4]);
    expect(cursors).toEqual([undefined, "c2", "c3", "c4"]);
  });

  it("stops after maxPages requests, with the rest of the listing unread", async () => {
    const { calls, operation } = listingOf(rowsOf(120));

    expect(await collect(paginate(operation, organization, { maxPages: 2 }))).toEqual(rowsOf(100));
    expect(calls).toHaveLength(2);
  });

  it("walks to the listing's last page where the caller names no ceiling", async () => {
    // A walk that ended at a page count of its own would read an organization of 2,500 members
    // as one of fewer, with nothing failing.
    const { calls, operation } = listingOf(rowsOf(2_500));

    expect(await collect(paginate(operation, organization))).toEqual(rowsOf(2_500));
    expect(calls).toHaveLength(50);
  });

  it("refuses a cursor it has already followed, rather than read the listing without end", async () => {
    // Stopping there would answer part of a listing as if it were the whole, so it rejects.
    for (const [repeat, requests, read] of [
      [(start: number) => (start === 2 ? "c2" : null), 2, 4],
      [(start: number) => (start === 4 ? "c2" : null), 3, 6],
    ] as const) {
      const { calls, operation } = listingOf(rowsOf(100), {
        nextCursor: (start, served) => repeat(start) ?? cursorAt(start + served),
      });
      const rows: number[] = [];
      let refusal: unknown;

      try {
        for await (const row of paginate(operation, organization, { pageSize: 2 })) {
          rows.push(row);
        }
      } catch (error) {
        refusal = error;
      }

      expect(refusal).toBeInstanceOf(MountayaApiError);
      expect(refusal).not.toBeInstanceOf(MountayaConfigurationError);
      expect(refusal instanceof Error ? refusal.message : "").toMatch(
        /^paginate: the listing named the cursor "c2" again/,
      );
      expect(calls).toHaveLength(requests);
      expect(rows).toEqual(rowsOf(read));
    }
  });

  it("asks for pageSize rows a request", async () => {
    const { calls, operation } = listingOf(rowsOf(5));

    expect(await collect(paginate(operation, organization, { pageSize: 2 }))).toEqual(rowsOf(5));
    expect(pagesOf(calls)).toEqual([
      { cursor: undefined, limit: 2 },
      { cursor: "c2", limit: 2 },
      { cursor: "c4", limit: 2 },
    ]);
  });

  it("follows a short page's cursor, rather than reading it as the last", async () => {
    // A listing that serves fewer rows than were asked for still names the page after them.
    const { calls, operation } = listingOf(rowsOf(50), { servedLimit: 20 });

    expect(await collect(paginate(operation, organization))).toEqual(rowsOf(50));
    expect(pagesOf(calls).map(({ cursor }) => cursor)).toEqual([undefined, "c20", "c40"]);
  });

  it("requests a page only once the rows before it are read", async () => {
    const { calls, operation } = listingOf(rowsOf(120));
    const read: number[] = [];

    for await (const row of paginate(operation, organization)) {
      read.push(row);
      // Row 49 is the last of the first page: the second is not asked for until it is passed.
      expect(calls).toHaveLength(Math.floor(row / 50) + 1);

      if (row === 60) {
        break;
      }
    }

    // A reader that stops is a walk that stops: the third page is never requested.
    expect(read).toHaveLength(61);
    expect(calls).toHaveLength(2);
  });

  it("walks from where the caller's cursor starts it each time it is iterated", async () => {
    const { calls, operation } = listingOf(rowsOf(60));
    const listing = paginate(operation, organization);

    expect(await collect(listing)).toEqual(rowsOf(60));
    expect(await collect(listing)).toEqual(rowsOf(60));
    expect(pagesOf(calls).map(({ cursor }) => cursor)).toEqual([
      undefined,
      "c50",
      undefined,
      "c50",
    ]);
  });

  it("makes no request until it is iterated", () => {
    const { calls, operation } = listingOf(rowsOf(60));

    paginate(operation, organization);

    expect(calls).toHaveLength(0);
  });
});

describe("the options of a walk", () => {
  it("hands each request the call's retry, signal and timeout, and none of its own options", async () => {
    const { calls, operation } = listingOf(rowsOf(60));
    const { signal } = new AbortController();
    const retry = { maxRetries: 0 };

    await collect(
      paginate(operation, organization, {
        maxPages: 5,
        pageSize: 50,
        retry,
        signal,
        timeoutMs: 1_000,
      }),
    );

    expect(calls.map(({ options }) => options)).toEqual([
      { retry, signal, timeoutMs: 1_000 },
      { retry, signal, timeoutMs: 1_000 },
    ]);
  });

  it.each([
    ["pageSize", 0],
    ["pageSize", 101],
    ["pageSize", -1],
    ["pageSize", 1.5],
    ["pageSize", Number.NaN],
    ["pageSize", Number.POSITIVE_INFINITY],
    ["maxPages", 0],
    ["maxPages", -1],
    ["maxPages", 1.5],
    ["maxPages", Number.NaN],
    ["maxPages", Number.POSITIVE_INFINITY],
  ] as const)("refuses %s of %s by name, before any request", (option, value) => {
    const { calls, operation } = listingOf(rowsOf(60));
    let refusal: unknown;

    try {
      paginate(operation, organization, { [option]: value });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(MountayaConfigurationError);
    expect(refusal instanceof Error ? refusal.message : "").toContain(`${option} is ${value}`);
    expect(calls).toHaveLength(0);
  });

  it("refuses an option of the wrong type as it refuses one out of range", () => {
    const { operation } = listingOf(rowsOf(60));
    const options: unknown = { pageSize: "10" };

    expect(() => Reflect.apply(paginate, undefined, [operation, organization, options])).toThrow(
      'paginate: pageSize is "10"; pass a whole number from 1 to 100, or leave it out for the default of 50.',
    );
  });

  it("words the range of a ceiling with no upper bound as it is, where a page size names both ends", () => {
    const { operation } = listingOf(rowsOf(60));

    expect(() => paginate(operation, organization, { maxPages: 0 })).toThrow(
      "paginate: maxPages is 0; pass a whole number of 1 or more, or leave it out to walk to the listing's last page.",
    );
    expect(() => paginate(operation, organization, { pageSize: 0 })).toThrow(
      "paginate: pageSize is 0; pass a whole number from 1 to 100, or leave it out for the default of 50.",
    );
  });

  it("refuses an operation that is no function, and arguments or options that are no object", () => {
    const { calls, operation } = listingOf(rowsOf(60));

    // A method name mistyped outside the type system reads `undefined`. It is refused by name
    // where it is passed, not by a TypeError at the first row.
    expect(() => Reflect.apply(paginate, undefined, [undefined, organization])).toThrow(
      /^paginate: operation is undefined; /,
    );
    expect(() =>
      Reflect.apply(paginate, undefined, ["getOrganizationMembers", organization]),
    ).toThrow(MountayaConfigurationError);

    expect(() => Reflect.apply(paginate, undefined, [operation, organization, 25])).toThrow(
      MountayaConfigurationError,
    );
    expect(() => Reflect.apply(paginate, undefined, [operation, organization, null])).toThrow(
      /^paginate: options is null; /,
    );

    // A caller outside the type system that leaves the arguments out is told so by name, where
    // reading them would raise a TypeError about a property it never wrote.
    expect(() => Reflect.apply(paginate, undefined, [operation])).toThrow(
      MountayaConfigurationError,
    );
    expect(() => Reflect.apply(paginate, undefined, [operation, null])).toThrow(
      "paginate: args is null; pass the operation's own arguments as an object, {} where it takes none.",
    );
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["the smallest page", { pageSize: 1 }, 3],
    ["the largest page", { pageSize: 100 }, 1],
    ["one page", { maxPages: 1 }, 1],
    ["a page count past any listing", { maxPages: Number.MAX_SAFE_INTEGER }, 1],
    ["members written as undefined", { maxPages: undefined, pageSize: undefined }, 1],
  ] as const)("accepts %s", async (_label, options, requests) => {
    const { calls, operation } = listingOf(rowsOf(3));

    expect(await collect(paginate(operation, organization, options))).toEqual(rowsOf(3));
    expect(calls).toHaveLength(requests);
  });

  it("ends the walk between pages once the signal aborts, with the signal's reason", async () => {
    const { calls, operation } = listingOf(rowsOf(120));
    const controller = new AbortController();
    const reason = new Error("the reader left");
    const read: number[] = [];

    const walk = (async () => {
      for await (const row of paginate(operation, organization, { signal: controller.signal })) {
        read.push(row);

        if (row === 10) {
          controller.abort(reason);
        }
      }
    })();

    // The stub ignores the signal, as an operation already answered does: the walk itself is
    // what stops, before it asks for the second page. The rows of the page it already holds are
    // still answered.
    await expect(walk).rejects.toBe(reason);
    expect(read).toEqual(rowsOf(50));
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["one that made maxPages requests", 120, { maxPages: 2 }, 100],
    ["one whose last page names no cursor", 60, {}, 60],
  ] as const)(
    "ends a walk the signal aborts with no page left to request as it would have: %s",
    async (_label, listed, options, answered) => {
      const { calls, operation } = listingOf(rowsOf(listed));
      const controller = new AbortController();
      const read: number[] = [];

      for await (const row of paginate(operation, organization, {
        ...options,
        signal: controller.signal,
      })) {
        read.push(row);

        // Row 55 is on the second page, the last either walk requests.
        if (row === 55) {
          controller.abort(new Error("the reader left"));
        }
      }

      // The signal is read where a page would be requested, and neither walk has one left, so
      // each ends with no error: the abort cut nothing short.
      expect(read).toEqual(rowsOf(answered));
      expect(calls).toHaveLength(2);
    },
  );

  it("makes no request under a signal that aborted before the walk began", async () => {
    const { calls, operation } = listingOf(rowsOf(120));
    const reason = new Error("never mind");

    await expect(
      collect(paginate(operation, organization, { signal: AbortSignal.abort(reason) })),
    ).rejects.toBe(reason);
    expect(calls).toHaveLength(0);
  });
});

describe("an answer that is not a page", () => {
  it.each([
    ["no data", { extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } } }],
    [
      "data that is no list",
      { data: null, extensions: { metadata: { pagination: { next_cursor: null } } } },
    ],
    ["no extensions, as a listing that takes no cursor answers", { data: [1, 2, 3] }],
    ["no cursor", { data: [1], extensions: { metadata: { pagination: { limit: 50 } } } }],
    [
      "a cursor that is no string",
      { data: [1], extensions: { metadata: { pagination: { next_cursor: 7 } } } },
    ],
    ["nothing at all", undefined],
  ])("refuses %s, naming what a paged listing answers with", async (_label, answer) => {
    let requests = 0;
    const operation = async (): Promise<unknown> => {
      requests += 1;

      return answer;
    };
    const read: unknown[] = [];
    let refusal: unknown;

    try {
      for await (const row of walkUntyped(operation, {})) {
        read.push(row);
      }
    } catch (error) {
      refusal = error;
    }

    // Refused whole: a listing that names no cursor would be walked by repeating its one page.
    expect(refusal).toBeInstanceOf(MountayaConfigurationError);
    expect(refusal instanceof Error ? refusal.message : "").toBe(
      "paginate: the operation answered no page: a paged listing answers a list at data and a cursor or null at extensions.metadata.pagination.next_cursor. Pass an operation that takes cursor and limit under query.",
    );
    expect(read).toEqual([]);
    expect(requests).toBe(1);
  });
});

describe("a walk over the client's own operations", () => {
  /** A page of an organization's members as the API serves one, and each URL it was asked at. */
  const serving = (total: number) => {
    const urls: URL[] = [];
    const answer = async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      const cursor = url.searchParams.get("cursor");
      const start = cursor === null ? 0 : Number(cursor.slice(1));
      const limit = Number(url.searchParams.get("limit"));
      const data = rowsOf(total)
        .slice(start, start + limit)
        .map((index) => ({ user_id: `member-${index}` }));
      urls.push(url);

      return new Response(
        JSON.stringify({
          data,
          extensions: {
            metadata: {
              pagination: {
                limit,
                next_cursor: start + data.length < total ? cursorAt(start + data.length) : null,
              },
            },
          },
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      );
    };

    return { answer, urls };
  };

  const credential = { publishableKey: "pk_test_paginate", sessionToken: "sess_paginate" };

  it.each([
    ["the default entry", Mountaya],
    ["the browser entry", BrowserMountaya],
  ])("puts the cursor and the limit on the URL of every page, from %s", async (_label, Client) => {
    const { answer, urls } = serving(120);
    const mountaya = new Client({
      baseUrls: { rest: "https://api.test" },
      credential,
      fetch: answer,
    });

    const members = await collect(
      paginate(new MountayaAdmin(mountaya).members.getOrganizationMembers, {
        ...organization,
        query: { role: "admin" },
      }),
    );

    expect(members.map((member) => member.user_id)).toEqual(
      rowsOf(120).map((index) => `member-${index}`),
    );
    expect(urls.map((url) => `${url.pathname}${url.search}`)).toEqual([
      `/v1/organizations/${organization.organization_id}/members?role=admin&limit=50`,
      `/v1/organizations/${organization.organization_id}/members?role=admin&cursor=c50&limit=50`,
      `/v1/organizations/${organization.organization_id}/members?role=admin&cursor=c100&limit=50`,
    ]);
  });

  it("types each row as the operation's own, and accepts every operation that takes a cursor", () => {
    const mountaya = new Mountaya({ credential });
    type Rows<Listing> = Listing extends AsyncIterable<infer Row> ? Row : never;

    const members = paginate(
      new MountayaAdmin(mountaya).members.getOrganizationMembers,
      organization,
    );
    const itineraries = paginate(mountaya.studio.itineraries.getItineraries, {});
    const keys = paginate(new MountayaAdmin(mountaya).keys.getOrganizationPublishableKeys, {
      ...organization,
      query: { limit: 10 },
    });

    held<Rows<typeof members> extends { readonly user_id: string } ? true : false>(true);
    held<Rows<typeof itineraries> extends { etag: string; id: string } ? true : false>(true);
    held<Rows<typeof keys> extends { created_at: Date } ? true : false>(true);
    refuted<unknown extends Rows<typeof members> ? true : false>(false);

    // Every operation whose query declares a cursor answers with the envelope a walk reads,
    // derived from the contract so an operation that joins it is held from the day it does. An
    // operation with no query is passed over first: the keys of `never` are every key there is.
    type QueryOf<Id extends keyof operations> = NonNullable<operations[Id]["parameters"]["query"]>;
    type Paged = {
      [Id in keyof operations]: [QueryOf<Id>] extends [never]
        ? never
        : "cursor" extends keyof QueryOf<Id>
          ? Id
          : never;
    }[keyof operations];
    type Answer<Id extends Paged> = Awaited<ReturnType<(typeof restOperations)[Id]>>;
    type Unwalkable = {
      [Id in Paged]: Answer<Id> extends PagedResponse<unknown> ? never : Id;
    }[Paged];

    held<[Unwalkable] extends [never] ? true : false>(true);
    held<"getOrganizationMembers" extends Paged ? true : false>(true);
    held<"getItineraries" extends Paged ? true : false>(true);
    held<"getZones" extends Paged ? true : false>(true);
    refuted<"getItinerary" extends Paged ? true : false>(false);

    // An operation that takes no cursor is refused where it is passed, and by its answer: each
    // operation is held to the walk of its own arguments, so nothing but the page it answers
    // decides the probe.
    type Operation = (args: never, options?: RequestOptions) => Promise<unknown>;
    type WalkOf<Args> = typeof paginate<Extract<Args, object | undefined>, unknown>;
    type Walkable<Op extends Operation> = Op extends Parameters<WalkOf<Parameters<Op>[0]>>[0]
      ? true
      : false;
    held<Walkable<typeof mountaya.studio.itineraries.getItineraries>>(true);
    const organizationHalf = new MountayaAdmin(mountaya);
    held<Walkable<typeof organizationHalf.members.getOrganizationMembers>>(true);
    refuted<Walkable<typeof mountaya.studio.itineraries.getItinerary>>(false);

    // The arguments are the operation's own, never `undefined`, where the operation's parameter
    // is optional.
    type ArgsOf<Op extends Operation> = Parameters<WalkOf<Parameters<Op>[0]>>[1];
    type ItinerariesArgs = Parameters<typeof mountaya.studio.itineraries.getItineraries>[0];
    held<undefined extends ItinerariesArgs ? true : false>(true);
    refuted<
      undefined extends ArgsOf<typeof mountaya.studio.itineraries.getItineraries> ? true : false
    >(false);
    held<
      NonNullable<ItinerariesArgs> extends ArgsOf<typeof mountaya.studio.itineraries.getItineraries>
        ? true
        : false
    >(true);

    // The options are a call's own, with the two a walk adds.
    held<RequestOptions extends PaginateOptions ? true : false>(true);
    held<{ maxPages: 3; pageSize: 10 } extends PaginateOptions ? true : false>(true);
  });
});

/** TS2353: an object literal names a member the type it is checked against does not declare. */
const SURPLUS_MEMBER = 2353;

/** The module each judged call is written in: beside this suite, importing what it imports. */
const PRELUDE = [
  'import { MountayaAdmin, rest } from "../../admin/index.js";',
  'import type { Mountaya, MountayaTransport } from "../../index.js";',
  'import { paginate } from "./paginate.js";',
  "declare const mountaya: Mountaya;",
  "declare const transport: MountayaTransport;",
  "declare const organization_id: string;",
];

/** What the compiler says of one call: a diagnostic's code, and the text it underlines. */
interface Judgement {
  readonly at: string;
  readonly code: number;
}

/**
 * judgementsOf type-checks `calls`, one a line, as a module beside this suite, under the options
 * the package's suites are checked with, and answers what the compiler says of each.
 *
 * A conditional-type probe cannot stand in for it. Excess-property checking applies to a fresh
 * object literal where it is written, and `extends` is structural, so a probe reads a surplus
 * member as assignable while the call that writes it is refused.
 *
 * @throws For a diagnostic outside the calls, which is a defect in {@link PRELUDE}, and for a
 *   configuration that cannot be read.
 */
const judgementsOf = (calls: readonly string[]): ReadonlyArray<readonly Judgement[]> => {
  const configPath = join(import.meta.dirname, "../../../tsconfig.test.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error !== undefined) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }

  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath));
  const path = join(import.meta.dirname, "paginate.judged.ts");
  const text = [...PRELUDE, ...calls].join("\n");

  // The module exists nowhere but here: the host answers for it, and reads every other file
  // from disk.
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile } = host;
  host.fileExists = (file) => file === path || fileExists(file);
  host.readFile = (file) => (file === path ? text : readFile(file));

  const program = ts.createProgram({ host, options, rootNames: [path] });
  const module = program.getSourceFile(path);
  if (module === undefined) {
    throw new Error("the judged module was not read");
  }

  const judgements: Judgement[][] = calls.map(() => []);
  for (const diagnostic of [
    ...program.getSyntacticDiagnostics(module),
    ...program.getSemanticDiagnostics(module),
  ]) {
    const start = diagnostic.start ?? 0;
    const call = judgements[module.getLineAndCharacterOfPosition(start).line - PRELUDE.length];
    if (call === undefined) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    }

    call.push({
      at: text.slice(start, start + (diagnostic.length ?? 0)),
      code: diagnostic.code,
    });
  }

  return judgements;
};

describe("the arguments of a walk, as the compiler reads them", () => {
  const members = "new MountayaAdmin(mountaya).members.getOrganizationMembers";
  const itineraries = "mountaya.studio.itineraries.getItineraries";
  const bound = "rest.getOrganizationPublishableKeys.bind(undefined, transport)";
  const wrapped =
    "(args, options) => rest.getOrganizationPublishableKeys(transport, args, options)";
  const annotated =
    "(args: Parameters<typeof rest.getOrganizationPublishableKeys>[1], options) => rest.getOrganizationPublishableKeys(transport, args, options)";

  /** A call a caller must not get past the compiler, and the member it is refused at. */
  const refused = [
    [
      "a window written beside a path parameter",
      `paginate(${members}, { organization_id, limit: 10 });`,
      "limit",
    ],
    [
      "a filter the operation does not take",
      `paginate(${members}, { organization_id, query: { limit: 10, scope: "admin" } });`,
      "scope",
    ],
    [
      "a filter written beside query",
      `paginate(${itineraries}, { organization_id, query: { limit: 10 } });`,
      "organization_id",
    ],
    [
      "a window beside a path parameter, through a bound free function",
      `paginate(${bound}, { organization_id, limit: 10 });`,
      "limit",
    ],
    [
      "a window beside a path parameter, through a wrapper that types its arguments",
      `paginate(${annotated}, { organization_id, limit: 10 });`,
      "limit",
    ],
  ] as const;

  /** A call that compiles. */
  const accepted = [
    [
      "the operation's own arguments, a page among them",
      `paginate(${members}, { organization_id, query: { cursor: "c5", limit: 10, role: "admin" } });`,
    ],
    ["no argument where the operation requires none", `paginate(${itineraries}, {});`],
    ["a filter under query", `paginate(${itineraries}, { query: { organization_id } });`],
    ["a bound free function", `paginate(${bound}, { organization_id });`],
    ["a wrapper that types its arguments", `paginate(${annotated}, { organization_id });`],
    ["a wrapper that types nothing", `paginate(${wrapped}, { organization_id });`],
    // Such a wrapper declares nothing for the arguments to be checked against: they type it.
    [
      "a surplus member through a wrapper that types nothing",
      `paginate(${wrapped}, { organization_id, limit: 10 });`,
    ],
  ] as const;

  let judgements: ReadonlyArray<readonly Judgement[]> = [];

  beforeAll(() => {
    judgements = judgementsOf([...refused, ...accepted].map(([, call]) => call));
  }, 60_000);

  it.each(refused.map(([label, , member], index) => [label, member, index] as const))(
    "refuses %s",
    (_label, member, index) => {
      expect(judgements[index]).toEqual([{ at: member, code: SURPLUS_MEMBER }]);
    },
  );

  it.each(accepted.map(([label], index) => [label, refused.length + index] as const))(
    "accepts %s",
    (_label, index) => {
      expect(judgements[index]).toEqual([]);
    },
  );
});
