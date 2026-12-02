import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { parse } from "yaml";

import { defaultBaseUrls } from "@mountaya/client";

import { SCHEMA_VERSION } from "../../../packages/client/src/core/rules/version.gen.js";
import { schemasCheckout } from "../../lib/schemasCheckout.mjs";

/**
 * Every assertion this repository makes about the `mountaya/schemas` checkout beside it,
 * except the fixtures, which `conformance.test.mjs` owns: the tag, the hosts, what each generated
 * operation declares against the bundles and against the contract's model, and the bounds the
 * studio restates.
 *
 * **They live at the root, outside every package, because of the cache.** A package's suite runs
 * under `npm test`, whose cache key is built from the files the task graph says a task reads: the
 * package's own inputs and the root files named in `ROOT_INPUTS`. The sibling checkout is
 * neither, so a package suite that read it would replay a cache hit after `../schemas/VERSION`
 * changed and print a pass: a gate reporting on a neighbour it had not looked at, by the one route
 * `ROOT_INPUTS` does not cover. The root gates run as plain vitest at the root, outside
 * the task graph, so there is no cache to replay, and every check that reads the sibling checkout sits
 * in this directory beside `conformance.test.mjs`.
 *
 * `version.test.ts` and `baseUrls.test.ts` hold what is checkable from inside the repository:
 * that the constant is spelled as a tag, and that the two hosts with no bundle entry to read are
 * the ones this package ships.
 */

/**
 * This repository's root: the nearest ancestor whose manifest declares the workspaces.
 *
 * Walked for rather than counted to, for the reason `version.test.ts` gives at length: a hop
 * count one segment short resolves to a file that does not exist, which is
 * indistinguishable from an absent checkout, and the gate then tolerates its own breakage.
 */
const repositoryRoot = () => {
  let directory = import.meta.dirname;

  for (;;) {
    const manifest = join(directory, "package.json");

    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8"))) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      throw new Error(
        `contract-checkout.test.mjs found no workspace root above ${import.meta.dirname}, so it cannot locate the schemas checkout beside this repository.`,
      );
    }

    directory = parent;
  }
};

const REPOSITORY_ROOT = repositoryRoot();
/** The contract checkout: `../schemas`, or the one `MOUNTAYA_SCHEMAS_DIR` names. */
const SCHEMAS = schemasCheckout(REPOSITORY_ROOT).directory;

/**
 * Reports an absent checkout the one way that cannot pass silently.
 *
 * Absence is tolerated LOCALLY and is a failure in CI: this repository clones on its own as a
 * public one, and a contributor fixing a hook has no reason to have the contract beside it.
 * `npm run ci` sets `CI` and checks for the checkout before it starts, so under it an absence
 * means the gate is not running at all. Returning a boolean rather than calling `it.skipIf` is
 * deliberate: a skipped test is printed beside the passing ones and reads as coverage.
 */
const withoutCheckout = (subject) => {
  expect(
    process.env.CI,
    `no sibling schemas checkout, so ${subject} is unchecked: clone it beside this repository`,
  ).not.toBe("true");

  return true;
};

/** The tag that checkout is on, or null where there is no such checkout. */
const VERSION_FILE = join(SCHEMAS, "VERSION");
const declaredTag = existsSync(VERSION_FILE) ? readFileSync(VERSION_FILE, "utf8").trim() : null;

/**
 * The first `servers` entry of a bundle, or null where the bundle is not on disk.
 *
 * Read with a regex rather than a YAML parser because the root has one and the packages do not,
 * and a rule that reads differently here than it did in the package it moved from is a rule
 * that moved twice. The pattern is anchored on `servers:` at column zero followed by the first
 * `- url:` under it, which is the shape OpenAPI requires; anything else reads as absent and is
 * reported by the control beside each comparison rather than silently matching something else.
 */
const contractHost = (bundle) => {
  const path = join(SCHEMAS, "openapi", bundle);
  if (!existsSync(path)) return null;

  return /^servers:\n\s+- url:\s*(\S+)/m.exec(readFileSync(path, "utf8"))?.[1] ?? null;
};

describe("SCHEMA_VERSION", () => {
  it("resolves a repository root that holds this package", () => {
    // The control on the walk above. Every path below is built from REPOSITORY_ROOT, so a walk
    // that stopped at a consuming workspace's own manifest would look for the contract beside
    // somebody else's repository and report the miss as an absent checkout, the one failure
    // this file is shaped to make loud.
    expect(existsSync(join(REPOSITORY_ROOT, "packages", "client", "package.json"))).toBe(true);
  });

  it("names the tag the sibling schemas checkout is on", () => {
    if (declaredTag === null) return void withoutCheckout("the contract tag this client claims");

    // The package's own semver moves for its own reasons and says nothing about which contract
    // the generated surfaces came from. This is the check that the generation actually RAN
    // rather than the check that somebody remembered: a regeneration against a newer tag
    // changes every schema file, and nothing about leaving this one alone fails to compile.
    expect(SCHEMA_VERSION).toBe(declaredTag);
  });
});

describe("defaultBaseUrls", () => {
  // A default base URL is the only value in this package that a caller passing no options
  // depends on absolutely and can neither see nor check: it decides where a first call goes,
  // and a wrong one fails as DNS rather than as anything a reader could trace back to here.
  // Deriving each from its bundle is what makes the object a reading of the contract rather
  // than a copy of it.
  for (const [surface, bundle] of [
    ["rest", "api.yaml"],
    ["tiles", "tiles.yaml"],
  ]) {
    it(`names the ${surface} host the contract publishes`, () => {
      const host = contractHost(bundle);

      if (host === null) return void withoutCheckout(`the ${surface} default base URL`);

      // The extraction's control. A regex that stopped matching would read as an absent
      // neighbour and let the comparison below pass over nothing.
      expect(host).toMatch(/^https:\/\//);

      expect(
        defaultBaseUrls[surface],
        `the ${surface} default and the contract's servers entry have drifted apart`,
      ).toBe(host);
    });
  }

  it("says where the data host comes from, since no bundle publishes it", () => {
    // The Data API is reached through a per-environment URL and has no bundle of its own, so
    // this one is asserted rather than derived. It is here beside the two that ARE derived so
    // that the asymmetry is visible: a reader who finds only two comparisons would reasonably
    // assume the third was forgotten.
    expect(defaultBaseUrls.data).toBe("https://data.mountaya.com");
  });
});

/**
 * Whether a generated client may repeat a request is the contract's decision, never the HTTP
 * method's.
 *
 * `x-idempotent` is declared per operation on both published bundles and answers one question:
 * if an attempt fails with no answer (a dropped socket, a 502, a 503, a 504), may a client send
 * the identical request again without risking a second effect? Every Mountaya SDK repeats a 429
 * always, and repeats those failures only where the marker says `true`, so two generated clients
 * cannot disagree about when a request was sent twice.
 *
 * Derived from the method instead (GET, HEAD and OPTIONS safe, everything else not), it reads
 * like a reasonable default and is wrong in a way nothing reports: `PUT`, `PATCH` and `DELETE`
 * are all idempotent WRITES, so every operation the contract marks repeatable would be emitted
 * unretryable, and a dropped socket on a `deleteCollection` would surface to the caller as a
 * failure the SDK is entitled to absorb. The reverse mistake is the dangerous one, and the same
 * edit can make it.
 *
 * Neither direction is visible from the generated file alone: `idempotent: false` on a DELETE
 * looks deliberate. Only comparing it against the contract says otherwise, which is what this
 * does. It reads the PUBLIC bundles rather than the descriptions they are filtered from,
 * because the public bundle is what these packages are generated from and what a licensee
 * reads.
 */
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

/** `x-idempotent` for every operation a published bundle declares, keyed on its operation id. */
const declaredIdempotency = (bundle) => {
  const document = parse(readFileSync(join(SCHEMAS, "openapi", bundle), "utf8"));
  const declared = new Map();

  for (const item of Object.values(document.paths ?? {})) {
    for (const [method, operation] of Object.entries(item)) {
      if (!HTTP_METHODS.has(method) || operation?.operationId === undefined) {
        continue;
      }

      declared.set(operation.operationId, {
        declared: operation["x-idempotent"],
        method: method.toUpperCase(),
      });
    }
  }

  return declared;
};

/**
 * The flag read back off the emitted client.
 *
 * Parsed out of the source rather than imported, because calling the operation would need a
 * transport and the flag is baked into the call site rather than exposed as data. Each emitted
 * call is one object literal, so the pair is adjacent.
 */
const generatedIdempotency = (surface) => {
  const source = readFileSync(
    join(REPOSITORY_ROOT, "packages", "client", "src", surface, "operations.gen.ts"),
    "utf8",
  );
  const generated = new Map();

  for (const match of source.matchAll(
    /idempotent:\s*(true|false),[\s\S]{0,300}?operationId:\s*"(\w+)"/g,
  )) {
    const [, flag, operationId] = match;

    // Both groups are non-optional in the pattern, so a match without them cannot occur, but
    // the type says it can, and asserting it away would hide a pattern that stopped capturing.
    // Skipping is the honest branch: the floor below then reports the corpus as too small
    // rather than letting an empty map agree with the contract.
    if (flag === undefined || operationId === undefined) {
      continue;
    }

    generated.set(operationId, flag === "true");
  }

  return generated;
};

describe("x-idempotent", () => {
  for (const [surface, bundle] of [
    ["rest", "api.yaml"],
    ["tiles", "tiles.yaml"],
  ]) {
    it(`emits every ${surface} operation with the repeatability the contract declares`, () => {
      if (!existsSync(join(SCHEMAS, "openapi", bundle))) {
        expect(withoutCheckout(`the ${surface} idempotency markers`)).toBe(true);
        return;
      }

      const declared = declaredIdempotency(bundle);
      const generated = generatedIdempotency(surface);

      // A floor rather than an exact count: the bundle may declare operations this client does
      // not wrap, and it does. What must not happen is the regex quietly matching nothing and
      // an empty comparison reporting agreement, which is the way this gate fails silently.
      expect(
        generated.size,
        `no ${surface} operations matched: the emitted shape moved`,
      ).toBeGreaterThan(0);

      const disagreements = [];

      for (const [operationId, emitted] of generated) {
        const spec = declared.get(operationId);

        if (spec === undefined) {
          disagreements.push(
            `${operationId} is emitted but the contract declares no such operation`,
          );
          continue;
        }

        if (spec.declared !== emitted) {
          disagreements.push(
            `${spec.method} ${operationId}: contract says ${String(spec.declared)}, client emits ${String(emitted)}`,
          );
        }
      }

      expect(disagreements.sort()).toEqual([]);
    });
  }
});

/**
 * Which credentials an operation takes is its `security`, and the generated descriptor states it.
 *
 * The flags are read off the requirements the operation declares (its own list, which replaces
 * the document's, or the document's where it states none):
 *
 * - `acceptsShareToken` where one requirement is a share token on its own. Absent, the transport
 *   refuses a share token.
 * - `requiresSession` where every requirement names a session token. Present, the transport
 *   refuses a credential with no session token.
 * - `requiresSecretKey` where `x-pkey-scope: none` stands beside a requirement. Present, the
 *   transport refuses every credential but a secret key; absent, it refuses a secret key unless
 *   the operation takes no credential.
 * - `takesNoCredential` where there is no requirement at all. Present, the transport sends
 *   nothing the credential holds and refuses nothing.
 *
 * Three more are read off the operation's own extensions and parameters rather than its
 * `security`:
 *
 * - `actsAsMember` where its `x-acting-user` is `required`. Present, the transport refuses the
 *   call under a session source that reports a token minted without `user_id`.
 * - `serverBudgetMs`, its `x-timeout-ms`, which widens each attempt's own budget.
 * - `takesIdempotencyKey` where it declares the `Idempotency-Key` header, which every write but
 *   four does (`postSession`, `postOrganizationLookup` and the two collaboration signals), and
 *   `ifMatch` passed on where it declares `If-Match`.
 *
 * So a flag the generator got wrong is a call refused that the server would have answered, one
 * sent that it will refuse with a 401 or a 400, a write sent twice without a key, or an attempt
 * abandoned while the API is still running it.
 *
 * A transport that answered both questions from the METHOD would refuse a share token on every
 * write and on nothing else: a share token would reach every read, the ones no share link
 * reaches included, and nothing would be asked of the `management` reads that need a session
 * token. Neither is visible from the generated file alone; comparing it with the bundle is.
 */
const SHARE_TOKEN_SCHEMES = new Set(["ShareToken", "ShareTokenQuery"]);

/** The request headers a caller fills, compared without regard to case. */
const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
const IF_MATCH_HEADER = "if-match";

/**
 * The credential flags of each operation a published bundle declares, as its `security`, its
 * extensions and its header parameters say.
 */
const declaredCredentials = (bundle) => {
  const document = parse(readFileSync(join(SCHEMAS, "openapi", bundle), "utf8"));
  const declared = new Map();
  // A parameter is declared in place or by reference, on the operation or on its path.
  const parameterOf = (node) =>
    typeof node.$ref === "string"
      ? document.components.parameters[node.$ref.split("/").at(-1)]
      : node;

  for (const item of Object.values(document.paths ?? {})) {
    for (const [method, operation] of Object.entries(item)) {
      if (!HTTP_METHODS.has(method) || operation?.operationId === undefined) {
        continue;
      }

      const requirements = (operation.security ?? document.security ?? []).map((requirement) =>
        Object.keys(requirement),
      );
      const headers = new Set(
        [...(item.parameters ?? []), ...(operation.parameters ?? [])]
          .map(parameterOf)
          .filter(({ in: place }) => place === "header")
          .map(({ name }) => name.toLowerCase()),
      );

      declared.set(operation.operationId, {
        acceptsShareToken: requirements.some(
          (schemes) => schemes.length === 1 && SHARE_TOKEN_SCHEMES.has(schemes[0]),
        ),
        actsAsMember: operation["x-acting-user"] === "required",
        ifMatch: headers.has(IF_MATCH_HEADER),
        requiresSecretKey: operation["x-pkey-scope"] === "none" && requirements.length > 0,
        requiresSession:
          requirements.length > 0 &&
          requirements.every((schemes) => schemes.includes("SessionToken")),
        serverBudgetMs: operation["x-timeout-ms"],
        takesIdempotencyKey: headers.has(IDEMPOTENCY_KEY_HEADER),
        takesNoCredential: requirements.length === 0,
      });
    }
  }

  return declared;
};

/**
 * The credential flags read back off the emitted client, one descriptor per exported operation.
 *
 * Each operation is one `export const` whose body is one object literal, so the source is split on
 * the declarations and each piece answers for the operation id it names. A flag is emitted only
 * where it is true, so its absence is `false`, and a budget only where one is declared, so its
 * absence is none.
 */
const generatedCredentials = (surface) => {
  const source = readFileSync(
    join(REPOSITORY_ROOT, "packages", "client", "src", surface, "operations.gen.ts"),
    "utf8",
  );
  const generated = new Map();

  for (const piece of source.split(/^export const /m).slice(1)) {
    const operationId = /operationId:\s*"(\w+)"/.exec(piece)?.[1];

    if (operationId === undefined) {
      continue;
    }

    const budget = /serverBudgetMs:\s*(\d+)/.exec(piece)?.[1];

    generated.set(operationId, {
      acceptsShareToken: /acceptsShareToken:\s*true/.test(piece),
      actsAsMember: /actsAsMember:\s*true/.test(piece),
      ifMatch: /ifMatch:\s*args\.ifMatch/.test(piece),
      requiresSecretKey: /requiresSecretKey:\s*true/.test(piece),
      requiresSession: /requiresSession:\s*true/.test(piece),
      serverBudgetMs: budget === undefined ? undefined : Number(budget),
      takesIdempotencyKey:
        /takesIdempotencyKey:\s*true/.test(piece) &&
        /idempotencyKey:\s*args\.idempotencyKey/.test(piece),
      takesNoCredential: /takesNoCredential:\s*true/.test(piece),
    });
  }

  return generated;
};

describe("security", () => {
  for (const [surface, bundle] of [
    ["rest", "api.yaml"],
    ["tiles", "tiles.yaml"],
  ]) {
    it(`emits every ${surface} operation with the credentials its security declares`, () => {
      if (!existsSync(join(SCHEMAS, "openapi", bundle))) {
        expect(withoutCheckout(`the ${surface} security declarations`)).toBe(true);
        return;
      }

      const declared = declaredCredentials(bundle);
      const generated = generatedCredentials(surface);

      // The split's control: a floor, for the reason the idempotency comparison gives.
      expect(
        generated.size,
        `no ${surface} operations parsed: the emitted shape moved`,
      ).toBeGreaterThan(0);
      // And the flags' own: a surface where no operation accepts a share token would pass the
      // comparison below with a parser that never saw one.
      expect(
        [...generated.values()].some(({ acceptsShareToken }) => acceptsShareToken),
        `no ${surface} operation emits acceptsShareToken: the emitted shape moved`,
      ).toBe(true);
      // And each flag's that the bundle holds somewhere: a parser that never saw one reads every
      // operation as stating nothing, which agrees with a bundle that declares it nowhere and
      // with nothing else. A flag is asked of the client only where the bundle holds it, so the
      // Tile API, which acts as nobody and takes no key, is not refused for emitting neither.
      for (const flag of ["actsAsMember", "ifMatch", "takesIdempotencyKey"]) {
        if ([...declared.values()].some((spec) => spec[flag] === true)) {
          expect(
            [...generated.values()].some((emitted) => emitted[flag] === true),
            `no ${surface} operation emits ${flag}, so the emitted shape moved`,
          ).toBe(true);
        }
      }
      if ([...declared.values()].some(({ serverBudgetMs }) => serverBudgetMs !== undefined)) {
        expect(
          [...generated.values()].some(({ serverBudgetMs }) => serverBudgetMs !== undefined),
          `no ${surface} operation emits serverBudgetMs, so the emitted shape moved`,
        ).toBe(true);
      }

      const disagreements = [];

      for (const [operationId, emitted] of generated) {
        const spec = declared.get(operationId);

        if (spec === undefined) {
          disagreements.push(
            `${operationId} is emitted but the contract declares no such operation`,
          );
          continue;
        }

        for (const flag of [
          "acceptsShareToken",
          "actsAsMember",
          "ifMatch",
          "requiresSecretKey",
          "requiresSession",
          "serverBudgetMs",
          "takesIdempotencyKey",
          "takesNoCredential",
        ]) {
          if (spec[flag] !== emitted[flag]) {
            disagreements.push(
              `${operationId}.${flag}: contract says ${String(spec[flag])}, client emits ${String(emitted[flag])}`,
            );
          }
        }
      }

      expect(disagreements.sort()).toEqual([]);
    });
  }
});

/**
 * The doc comment the generator writes for an operation only Mountaya's web application reaches,
 * one that is `x-internal: true` or whose every requirement is the console session alone. Such an
 * operation refuses every publishable key, so the generator names the console session in place
 * of the scope and session-token sentences its extensions would otherwise produce.
 */
const CONSOLE_SESSION_SENTENCE =
  "Requires the session of a person signed in to Mountaya's web application, and acts as that person; a publishable key is refused.";

describe("console-only operations", () => {
  for (const [surface, bundle] of [
    ["rest", "api.yaml"],
    ["tiles", "tiles.yaml"],
  ]) {
    it(`publishes no ${surface} operation only the console reaches, and describes none as one`, () => {
      if (!existsSync(join(SCHEMAS, "openapi", bundle))) {
        expect(withoutCheckout(`the ${surface} console-only operations`)).toBe(true);
        return;
      }

      const document = parse(readFileSync(join(SCHEMAS, "openapi", bundle), "utf8"));
      const consoleOnly = [];

      for (const item of Object.values(document.paths ?? {})) {
        for (const [method, operation] of Object.entries(item)) {
          if (!HTTP_METHODS.has(method) || operation?.operationId === undefined) {
            continue;
          }

          const requirements = (operation.security ?? document.security ?? []).map((requirement) =>
            Object.keys(requirement),
          );
          // The generator's own reading, so a published operation it would describe as the
          // console's is named here rather than shipped with a sentence no integrator can meet.
          if (
            operation["x-internal"] === true ||
            (requirements.length > 0 &&
              requirements.every(
                (schemes) => schemes.length === 1 && schemes[0] === "ConsoleSession",
              ))
          ) {
            consoleOnly.push(operation.operationId);
          }
        }
      }

      expect(consoleOnly.sort()).toEqual([]);

      const source = readFileSync(
        join(REPOSITORY_ROOT, "packages", "client", "src", surface, "operations.gen.ts"),
        "utf8",
      );

      expect(source.includes(CONSOLE_SESSION_SENTENCE)).toBe(false);
    });
  }
});

/**
 * The generated client says what the contract's model says: sdk/model.json, in the schemas
 * checkout beside this repository.
 *
 * The model is the one shape document every SDK's generator is meant to read: the bundles and the
 * SDL restated with the questions a generator would otherwise answer for itself already settled,
 * the credential facts of each operation among them. The Swift and Kotlin clients are
 * printed from it. This one is printed from the bundles and from the Data API's operation
 * catalog, so nothing but this gate says the two readings of one contract agree, and an SDK
 * that inferred a fact its neighbours read is how two clients come to differ about which calls
 * leave the process.
 *
 * What is compared is what a generator decides: each REST and Tile operation's method, path,
 * namespace, idempotence, credential facts, server budget, the key and the tag it takes, and the
 * instants its success declares; each Data API
 * operation's input type, document, selection tree and instants; and each schema's instants. The
 * types themselves are the bundle's, printed by a tool that reads the bundle, and are not
 * restated here.
 *
 * The generated half is read as data rather than as text: a bound method is called over a
 * transport that records the descriptor it is handed, which is the one a real call sends.
 */
const MODEL_PATH = join(SCHEMAS, "sdk", "model.json");

/** The format of the model this gate was written against. */
const MODEL_VERSION = 2;

/**
 * The model, or null where there is no sibling checkout.
 *
 * A format this gate was not written for is refused rather than read: a member that moved would
 * compare as absent on both sides, and the gate would report agreement about nothing.
 */
const readModel = () => {
  if (!existsSync(MODEL_PATH)) {
    return null;
  }

  const model = JSON.parse(readFileSync(MODEL_PATH, "utf8"));

  if (model.modelVersion !== MODEL_VERSION) {
    throw new Error(
      `../schemas/sdk/model.json is format ${String(model.modelVersion)}, and scripts/check/contract/contract-checkout.test.mjs reads format ${MODEL_VERSION}. Read what the format changed in ../schemas/scripts/generate/build-sdk-model.mjs, bring the comparisons under "the model" up to it, and raise MODEL_VERSION.`,
    );
  }

  return model;
};

/** The object mask `fields` makes, or undefined where it names no instant. */
const maskOver = (fields) => {
  const named = fields.filter(([, mask]) => mask !== undefined);

  return named.length === 0 ? undefined : Object.fromEntries(named);
};

/** The masks two branches of a union give one value, merged: a field either one marks is marked. */
const mergedMask = (a, b) => {
  if (a === undefined || b === undefined || a === true || b === true) {
    return a ?? b;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    return [mergedMask(a[0], b[0])];
  }

  return Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])].map((field) => [
      field,
      mergedMask(a[field], b[field]),
    ]),
  );
};

/**
 * The kinds of type that hold no instant of their own: the scalars, `null` (the `data` of a write
 * that answers nothing), a value the contract leaves open, and a map, whose values the generator
 * refuses an instant in.
 */
const INSTANT_FREE_KINDS = ["any", "boolean", "integer", "map", "null", "number", "string"];

/**
 * The instants a surface's schemas hold, as the date mask the generator states for each: `true`
 * for an instant, an object naming the fields that hold one, a one-element array for a list.
 *
 * It answers two questions, by a schema's name and by a type a property or an operation states.
 * A schema that reaches itself contributes nothing on the second visit, as in the generator.
 */
const instantsOf = (schemas) => {
  const byName = new Map(schemas.map((schema) => [schema.name, schema]));
  const known = new Map();
  const walking = new Set();

  const ofType = (type) => {
    if (type.format === "date-time") {
      return true;
    }

    if (type.kind === "ref") {
      return ofSchema(type.name);
    }

    if (type.kind === "array") {
      const items = ofType(type.items);

      return items === undefined ? undefined : [items];
    }

    if (type.kind === "object") {
      return maskOver(type.properties.map((property) => [property.name, ofType(property.type)]));
    }

    if (type.kind === "union") {
      return type.members.map(ofType).reduce(mergedMask, undefined);
    }

    // A kind the model gained since this gate was written would otherwise read as one that
    // holds no instant, and agree with a client that decodes none there.
    expect(INSTANT_FREE_KINDS, `the model states a type of kind ${type.kind}`).toContain(type.kind);

    return undefined;
  };

  const ofSchema = (name) => {
    if (known.has(name)) {
      return known.get(name);
    }

    if (walking.has(name)) {
      return undefined;
    }

    const schema = byName.get(name);

    expect(schema, `the model names the schema ${name} and declares none`).toBeDefined();
    walking.add(name);

    const read = {
      alias: () => ofType(schema.type),
      enum: () => (schema.format === "date-time" ? true : undefined),
      geojson: () => undefined,
      object: () =>
        maskOver(schema.properties.map((property) => [property.name, ofType(property.type)])),
      union: () => schema.members.map(({ type }) => ofSchema(type)).reduce(mergedMask, undefined),
    }[schema.kind];

    expect(read, `the model states ${name} as a schema of kind ${schema.kind}`).toBeTypeOf(
      "function",
    );

    const mask = read();

    walking.delete(name);
    known.set(name, mask);

    return mask;
  };

  return { ofSchema, ofType };
};

/** The generated operations of each REST surface, imported where the gate reads them. */
const generatedSurfaces = {
  rest: () => import("../../../packages/client/src/rest/operations.gen.ts"),
  tiles: () => import("../../../packages/client/src/tiles/operations.gen.ts"),
};

/**
 * Every descriptor a generated surface hands its transport, keyed on operation id, with the
 * namespace the surface binds the operation under, and beside them every operation the surface
 * binds a second time.
 *
 * Each bound method is called once over a transport that records what it is handed and sends
 * nothing. The arguments are a bag that answers every member with its own name in braces, so a
 * path built from it reads as the contract's template once decoded.
 *
 * A record keyed on operation id holds one binding of each, so a second binding of one operation
 * is named in `repeated`, with both methods, and the first is kept: the comparison would
 * otherwise read whichever binding was called last and say nothing of the other.
 */
const emittedDescriptors = async (surface) => {
  const { bind } = await generatedSurfaces[surface]();
  const emitted = new Map();
  const boundAs = new Map();
  const repeated = [];
  let namespace = "";
  let method = "";
  const record = (descriptor) => {
    const { operationId } = descriptor;

    if (emitted.has(operationId)) {
      repeated.push(`${operationId} is bound as ${boundAs.get(operationId)} and as ${method}`);
    } else {
      emitted.set(operationId, { ...descriptor, namespace });
      boundAs.set(operationId, method);
    }

    return Promise.resolve(undefined);
  };
  const named = new Proxy(
    {},
    { get: (_target, member) => (typeof member === "string" ? `{${member}}` : undefined) },
  );
  const call = (bound, path) => {
    for (const [name, member] of Object.entries(bound)) {
      if (typeof member === "function") {
        namespace = path.join(".");
        method = [...path, name].join(".");
        member(named);
      } else {
        call(member, [...path, name]);
      }
    }
  };

  call(bind({ request: record, requestBinary: record }), []);

  return { emitted, repeated };
};

/** What a model operation says a generated descriptor states, in the descriptor's own terms. */
const statedByModel = (operation, instants) => {
  const { data, kind, metadata } = operation.success;
  // An envelope's payload is at `data` and what it documents beside it at `extensions.metadata`.
  const dates =
    kind === "envelope"
      ? maskOver([
          ["data", data === undefined ? undefined : instants.ofType(data.type)],
          [
            "extensions",
            maskOver([
              ["metadata", metadata === undefined ? undefined : instants.ofType(metadata.type)],
            ]),
          ],
        ])
      : undefined;

  return {
    acceptsShareToken: operation.credentials.acceptsShareToken,
    actsAsMember: operation.credentials.actingUser === "required",
    conditional: operation.conditional,
    dates,
    idempotencyKey: operation.idempotencyKey,
    idempotent: operation.idempotent,
    method: operation.method,
    namespace: operation.namespace ?? "",
    path: operation.path,
    requiresSecretKey: operation.credentials.requiresSecretKey,
    requiresSession: operation.credentials.requiresSession,
    serverBudgetMs: operation.timeoutMs,
    takesNoCredential: operation.credentials.takesNoCredential,
  };
};

/**
 * The same facts as a descriptor states them: a flag it leaves out is one it states as false.
 * The arguments it was called with answer each member with its own name in braces, so a
 * descriptor that passes the caller's key or tag on holds `{idempotencyKey}` or `{ifMatch}`.
 */
const statedByDescriptor = (descriptor) => ({
  acceptsShareToken: descriptor.acceptsShareToken === true,
  actsAsMember: descriptor.actsAsMember === true,
  conditional: descriptor.ifMatch === "{ifMatch}",
  dates: descriptor.dates,
  idempotencyKey:
    descriptor.takesIdempotencyKey === true && descriptor.idempotencyKey === "{idempotencyKey}",
  idempotent: descriptor.idempotent,
  method: descriptor.method,
  namespace: descriptor.namespace,
  path: decodeURIComponent(descriptor.path),
  requiresSecretKey: descriptor.requiresSecretKey === true,
  requiresSession: descriptor.requiresSession === true,
  serverBudgetMs: descriptor.serverBudgetMs,
  takesNoCredential: descriptor.takesNoCredential === true,
});

/**
 * A value written so that two readings of it compare as text: an object's members in name order,
 * since neither a mask nor a descriptor means anything by the order of its members, and a list's
 * in the order it holds them, since a selection does.
 */
const written = (value) =>
  JSON.stringify(value, (_key, member) =>
    member !== null && typeof member === "object" && !Array.isArray(member)
      ? Object.fromEntries(Object.entries(member).sort(([a], [b]) => (a < b ? -1 : 1)))
      : member,
  ) ?? "nothing";

/** Every fact two readings of one thing disagree about, each named and with both values. */
const disagreementsBetween = (subject, model, client) =>
  Object.keys(model)
    .filter((fact) => written(model[fact]) !== written(client[fact]))
    .map(
      (fact) =>
        `${subject}.${fact}: the model says ${written(model[fact])}, the client emits ${written(client[fact])}`,
    );

/** A generated module of the client, parsed. */
const generatedSource = (...segments) => {
  const path = join(REPOSITORY_ROOT, "packages", "client", "src", ...segments);

  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
};

/** The value a date mask written as a literal holds: objects, one-element arrays and `true`. */
const literalMask = (node) => {
  if (node.kind === ts.SyntaxKind.TrueKeyword) {
    return true;
  }

  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.map(literalMask);
  }

  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(
      node.properties.map((property) => [property.name.text, literalMask(property.initializer)]),
    );
  }

  throw new Error(
    `a date mask written as ${ts.SyntaxKind[node.kind]}, which this gate does not read`,
  );
};

/**
 * What each generated Data API operation hands `runOperation`, keyed on its name: the input type
 * and the full document it prints, the name of its selection tree, and the instants it decodes.
 *
 * Read off the source, because the method prints its document inside the call it makes and a
 * recorded request would carry a digest in the document's place.
 *
 * A name the source runs a second time is named in `repeated` and the first call is kept, for
 * the reason {@link emittedDescriptors} gives.
 */
const emittedDataOperations = () => {
  const emitted = new Map();
  const repeated = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "runOperation"
    ) {
      const [, name, printed, , , dates] = node.arguments;
      const [, inputType, tree, document] = printed.arguments;

      if (emitted.has(name.text)) {
        repeated.push(name.text);
      } else {
        emitted.set(name.text, {
          dates: dates === undefined ? undefined : literalMask(dates),
          document: document.text,
          inputType: inputType.text,
          tree: tree.text,
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(generatedSource("data", "operations.gen.ts"));

  return { emitted, repeated };
};

/**
 * A generated selection tree in the model's form: a list of names in the tree's own order, each
 * with the fields beneath it.
 */
const selectionOf = (tree) =>
  Object.entries(tree).map(([name, fields]) =>
    fields === true ? { name } : { fields: selectionOf(fields), name },
  );

/**
 * The instants a Data API result holds under a selection, as the mask the generator states: the
 * selected fields the SDL types as a scalar the model puts on the wire as a date-time.
 */
const dataInstantsOf = (data) => {
  const objects = new Map(data.objects.map((object) => [object.name, object]));
  const instants = new Set(
    data.scalars.filter(({ wire }) => wire?.format === "date-time").map(({ name }) => name),
  );
  const under = (typeName, selection) =>
    maskOver(
      selection.map((node) => {
        const field = objects.get(typeName)?.fields.find(({ name }) => name === node.name);

        expect(
          field,
          `the model selects ${typeName}.${node.name} and declares no such field`,
        ).toBeDefined();

        let type = field.type;
        let lists = 0;
        for (; type.kind === "array"; type = type.items) {
          lists += 1;
        }

        let mask = instants.has(type.name)
          ? true
          : node.fields === undefined
            ? undefined
            : under(type.name, node.fields);
        for (; mask !== undefined && lists > 0; lists -= 1) {
          mask = [mask];
        }

        return [node.name, mask];
      }),
    );

  return under;
};

describe("the model", () => {
  it("is in the format this gate reads, at the tag this client records", () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the model's format");

    // Derived from the bundles at one tag, so a model that names another was built from another
    // checkout than the one the comparisons below read.
    expect(model.contract).toBe(SCHEMA_VERSION);
  });

  it("states every description as a string", () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the model's descriptions");

    // A generator in another language prints a description as text. One the bundle carried as a
    // mapping (a YAML list item holding ": " is a one-key map) fails its decoding, or prints the
    // map's key and value glued into a sentence nobody wrote.
    const misshapen = [];
    const walk = (value, path) => {
      if (Array.isArray(value)) {
        value.forEach((member, index) => {
          walk(member, `${path}[${index}]`);
        });
        return;
      }
      if (value === null || typeof value !== "object") return;
      for (const [key, member] of Object.entries(value)) {
        if (key === "description" && member !== undefined && typeof member !== "string") {
          misshapen.push(`${path}.${key}`);
        }
        walk(member, `${path}.${key}`);
      }
    };
    walk(model, "");

    expect(misshapen).toStrictEqual([]);
  });

  for (const surface of ["rest", "tiles"]) {
    it(`states every ${surface} operation as the generated client emits it`, async () => {
      const model = readModel();
      if (model === null) return void withoutCheckout(`the model's ${surface} operations`);

      const instants = instantsOf(model[surface].schemas);
      const { emitted, repeated } = await emittedDescriptors(surface);
      const stated = new Map(
        model[surface].operations.map((operation) => [operation.operationId, operation]),
      );

      // The recording's control: a surface whose `bind` handed back nothing would agree with a
      // model that states nothing.
      expect(emitted.size, `no ${surface} operation was recorded`).toBeGreaterThan(0);
      // One method per operation the model states: an operation bound twice is one the model
      // states once, under one namespace.
      expect(repeated.sort(), `a ${surface} operation bound more than once`).toStrictEqual([]);
      // And no method for an operation it does not state: a tile route is a URL template, which
      // the model states apart and the client binds no method for.
      expect([...emitted.keys()].sort()).toStrictEqual([...stated.keys()].sort());

      const disagreements = [...stated].flatMap(([operationId, operation]) =>
        disagreementsBetween(
          operationId,
          statedByModel(operation, instants),
          statedByDescriptor(emitted.get(operationId)),
        ),
      );

      expect(disagreements.sort()).toStrictEqual([]);
    });
  }

  it("states every Data API operation's document, selection tree and instants as emitted", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the model's Data API operations");

    const trees = await import("../../../packages/client/src/data/selection.gen.ts");
    const { emitted, repeated } = emittedDataOperations();
    const instantsUnder = dataInstantsOf(model.data);

    expect(emitted.size, "no Data API operation was read").toBeGreaterThan(0);
    // One call per operation the model states: a name run twice is one the model states once.
    expect(repeated.sort(), "a Data API operation run more than once").toStrictEqual([]);
    expect([...emitted.keys()].sort()).toStrictEqual(
      model.data.operations.map(({ name }) => name).sort(),
    );

    const disagreements = model.data.operations.flatMap((operation) => {
      const { dates, document, inputType, tree } = emitted.get(operation.name);

      return disagreementsBetween(
        operation.name,
        {
          dates: instantsUnder(operation.resultType, operation.selection),
          document: operation.document,
          inputType: operation.inputType,
          // In the SDL's own order, which is the order the document prints and a digest hashes.
          selection: operation.selection,
        },
        { dates, document, inputType, selection: selectionOf(trees[tree]) },
      );
    });

    expect(disagreements.sort()).toStrictEqual([]);
  });

  it("states the Data API's one time budget as every Data API operation's", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the Data API's time budget");

    // The SDL states one budget for every operation and the model carries it on each, while
    // the client states it once for the surface: a budget the contract moved, or one operation
    // given its own, would leave an attempt waiting for the wrong answer.
    const { DATA_API_BUDGET_MS } =
      await import("../../../packages/client/src/core/rules/graphql.ts");
    const budgets = new Set(model.data.operations.map(({ timeoutMs }) => timeoutMs));

    expect(model.data.operations.length, "no Data API operation was read").toBeGreaterThan(0);
    expect([...budgets]).toStrictEqual([DATA_API_BUDGET_MS]);
  });

  it("spells every Data API input and result one way", () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the Data API's type names");

    // One operation, one stem: its field capitalized names its input, its result and its
    // selection, in the contract and in every generated client. A name a generator folds
    // differently from the selection's (`POIsInput` printed as PoIsInput beside
    // `PoisSelection`) ships one operation under two spellings.
    const operations = generatedSource("data", "operations.gen.ts").getFullText();
    const selections = generatedSource("data", "selection.gen.ts").getFullText();
    const misspelt = model.data.operations.flatMap(({ input, name, resultType }) => {
      const stem = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
      const named = (text, word) => new RegExp(`\\b${word}\\b`).test(text);

      return [
        input === `${stem}Input` ? [] : [`the model's ${name} input is ${input}`],
        resultType === `${stem}Result` ? [] : [`the model's ${name} result is ${resultType}`],
        named(operations, `${stem}Input`) ? [] : [`operations.gen.ts names no ${stem}Input`],
        named(operations, `${stem}Result`) ? [] : [`operations.gen.ts names no ${stem}Result`],
        named(selections, `${stem}Selection`) ? [] : [`selection.gen.ts names no ${stem}Selection`],
      ].flat();
    });

    expect(misspelt).toStrictEqual([]);
  });

  it("states every instant the generated date masks name, schema by schema", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the model's date-time properties");

    const { restSchemaDates } = await import("../../../packages/client/src/rest/dates.gen.ts");
    const instants = instantsOf(model.rest.schemas);
    const stated = Object.fromEntries(
      model.rest.schemas
        .map(({ name }) => [name, instants.ofSchema(name)])
        .filter(([, mask]) => mask !== undefined),
    );

    // The derivation's control: a walk that found no `date-time` at all would agree with an
    // empty record.
    expect(Object.keys(stated).length, "the model declares no instant").toBeGreaterThan(0);
    // A schema with no entry declares no instant, in both, and one with an entry declares the
    // same ones.
    expect(Object.keys(restSchemaDates).sort()).toStrictEqual(Object.keys(stated).sort());
    expect(
      Object.keys(stated)
        .flatMap((name) =>
          disagreementsBetween(
            name,
            { instants: stated[name] },
            { instants: restSchemaDates[name] },
          ),
        )
        .sort(),
    ).toStrictEqual([]);

    // The Tile API's schemas hold none, which is why that surface generates no mask file. One
    // that gained an instant would be typed `Date` and decoded by nothing.
    const tileInstants = instantsOf(model.tiles.schemas);

    expect(
      model.tiles.schemas.filter(({ name }) => tileInstants.ofSchema(name) !== undefined),
    ).toStrictEqual([]);
  });
});

/**
 * The run id a start answers with is read from where the CONTRACT puts it.
 *
 * `createAgentTransport().startRun` reads it out of the 202's `data`, the `AgentRun` it started,
 * and the path is the contract's to declare. A reader of a path the contract does not have fails
 * every start against the real API, while a unit test encoding the same wrong shape passes.
 * Feeding the reader the bundle's own example is what a unit test cannot do, because the example
 * lives in the contract and the unit test's fixture lives here.
 */
describe("the agent run a start names", () => {
  it("reads the run id out of the contract's own example of the 202", async () => {
    const path = join(SCHEMAS, "openapi", "api.yaml");
    if (!existsSync(path)) return void withoutCheckout("where a started run's id is read from");

    const document = parse(readFileSync(path, "utf8"));
    const run = document.components?.schemas?.AgentRun?.example;
    const accepted =
      document.paths?.["/v1/agent/runs"]?.post?.responses?.["202"]?.content?.["application/json"]
        ?.schema;

    // The extraction's controls: an example that moved would read as nothing to compare, and a
    // 202 that stopped answering the run at `data` would be read from the wrong place.
    expect(run, "AgentRun carries no example").toBeTypeOf("object");
    expect(JSON.stringify(accepted)).toContain('"data":{"$ref":"#/components/schemas/AgentRun"}');

    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { createAgentTransport } =
      await import("../../../packages/client/src/events/rules/agent.ts");

    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: async () => new Response(JSON.stringify({ data: run }), { status: 202 }),
      }),
    );

    const { runId } = await agent.startRun({ message: "hello", organization_id: "org-1" });

    expect(runId).toBe(run.id);
  });
});

/**
 * The bounds the studio restates are the contract's, counted as the contract counts them.
 *
 * A form refuses a value before a person presses Save, and a tool contract refuses an agent's
 * input before a request is built, so each carries a copy of a bound the contract declares. A
 * copy drifts: a bus that accepts a phone number the form refuses, or a list one id past the
 * contract's ceiling, which the server refuses with a 400. Each is driven here at the bundle's
 * own boundary (the bound read off the bundle, the value built from it) rather than compared
 * number to number, so a schema that restates the right number and counts it wrong fails too.
 *
 * The values are built from a character outside the Basic Multilingual Plane. The contract's
 * `maxLength` counts code points, as JSON Schema does and as the server does, while a
 * JavaScript string's `length` counts UTF-16 units: two for one mountain.
 */
const ASTRAL = "🏔";

describe("the bounds the studio restates", () => {
  const bundlePath = join(SCHEMAS, "openapi", "api.yaml");
  const schemas = existsSync(bundlePath)
    ? parse(readFileSync(bundlePath, "utf8")).components.schemas
    : null;

  it("holds the import file ceiling at or under the contract's x-max-bytes", async () => {
    if (schemas === null) return void withoutCheckout("the import upload ceiling");

    const bundle = parse(readFileSync(bundlePath, "utf8"));
    const file =
      bundle.paths["/v1/itineraries/preview"].post.requestBody.content["multipart/form-data"].schema
        .properties.file;
    const { IMPORT_FILE_MAX_SIZE } =
      await import("../../../packages/studio/src/itinerary/rules/importFiles.ts");

    // The ceiling is data the bundle states, and the sentence beside it names the same figure,
    // so a reader of either one reads the bytes a file is held to.
    expect(Number.isInteger(file["x-max-bytes"]), "the file part's x-max-bytes").toBe(true);
    expect(file.description).toContain(`at most ${file["x-max-bytes"] / 1024 / 1024} MiB`);
    // A file the studio admits is never refused for its size once sent.
    expect(IMPORT_FILE_MAX_SIZE).toBeGreaterThan(0);
    expect(IMPORT_FILE_MAX_SIZE).toBeLessThanOrEqual(file["x-max-bytes"]);
  });

  it("holds the duplicate's and a group's identifier lists to the contract's maxItems", async () => {
    if (schemas === null) return void withoutCheckout("the identifier-list ceilings");

    const { itineraryToolContracts } =
      await import("../../../packages/studio/src/itinerary/contracts/itinerary.ts");
    const { itinerarySegmentsToolContracts } =
      await import("../../../packages/studio/src/segments/contracts/itinerary.ts");
    const ids = (count) => Array.from({ length: count }, (_, index) => `id-${index}`);
    const duplicate = itineraryToolContracts["studio.itinerary.duplicate"].input;
    const group = itinerarySegmentsToolContracts["studio.itinerary.group.create"].input;
    const base = { itineraryId: "itin-1", name: "Tour copy", segmentIds: ["id-0"] };
    const members = schemas.SegmentGroupCreateParams.properties.segment_ids;

    for (const [field, bound] of [
      ["segmentIds", schemas.ItineraryDuplicateParams.properties.segment_ids.maxItems],
      ["waypointIds", schemas.ItineraryDuplicateParams.properties.waypoint_ids.maxItems],
    ]) {
      expect(bound, field).toBeTypeOf("number");
      expect(duplicate.safeParse({ ...base, [field]: ids(bound) }).success, field).toBe(true);
      expect(duplicate.safeParse({ ...base, [field]: ids(bound + 1) }).success, field).toBe(false);
    }

    const groupBase = { color: "#ff8800", itineraryId: "itin-1", name: "Day 1" };
    expect(group.safeParse({ ...groupBase, segmentIds: ids(members.maxItems) }).success).toBe(true);
    expect(group.safeParse({ ...groupBase, segmentIds: ids(members.maxItems + 1) }).success).toBe(
      false,
    );
    expect(group.safeParse({ ...groupBase, segmentIds: ids(members.minItems) }).success).toBe(true);
    expect(group.safeParse({ ...groupBase, segmentIds: ids(members.minItems - 1) }).success).toBe(
      false,
    );
  });

  it("holds the waypoint contact the bus accepts to the contract's phone rule", async () => {
    if (schemas === null) return void withoutCheckout("the phone rule");

    const { waypointContactSchema } =
      await import("../../../packages/studio/src/waypoints/contracts/itinerary.ts");
    const { waypointPhoneShape } =
      await import("../../../packages/studio/src/waypoints/rules/details.ts");
    const phone = schemas.WaypointContact.properties.phone;
    const contact = (value) => ({
      address: null,
      booking_url: null,
      email: null,
      opening_hours: null,
      phone: value,
      website: null,
    });

    // The shape is the contract's own pattern, character for character.
    expect(waypointPhoneShape.source).toBe(phone.pattern);
    expect(waypointContactSchema.safeParse(contact("1".repeat(phone.maxLength))).success).toBe(
      true,
    );
    expect(waypointContactSchema.safeParse(contact("1".repeat(phone.maxLength + 1))).success).toBe(
      false,
    );
    expect(waypointContactSchema.safeParse(contact("1".repeat(phone.minLength))).success).toBe(
      true,
    );
    expect(waypointContactSchema.safeParse(contact("1".repeat(phone.minLength - 1))).success).toBe(
      false,
    );
  });

  it("holds a waypoint's web address and its field key to the contract's own patterns", async () => {
    if (schemas === null) return void withoutCheckout("the web address and the field key");

    const { waypointPropertyKeyShape } =
      await import("../../../packages/studio/src/waypoints/rules/details.ts");
    const { webAddressShape } =
      await import("../../../packages/elements/src/profile/rules/webAddress.ts");
    const opening = (pattern) => new RegExp(pattern).source;

    // Every web address a waypoint carries states one pattern, and the shape the studio reads from
    // the elements is that one.
    for (const pattern of [
      schemas.WaypointContact.properties.website.pattern,
      schemas.WaypointContact.properties.booking_url.pattern,
      schemas.WaypointLink.properties.url.pattern,
      schemas.WaypointPhoto.properties.url.pattern,
    ]) {
      expect(webAddressShape.source).toBe(opening(pattern));
    }
    expect(waypointPropertyKeyShape.source).toBe(schemas.WaypointProperty.properties.key.pattern);
  });

  it("counts every text ceiling in code points, at the contract's own maxLength", async () => {
    if (schemas === null) return void withoutCheckout("the text ceilings");

    const waypoints = await import("../../../packages/studio/src/waypoints/contracts/itinerary.ts");
    const draft = await import("../../../packages/studio/src/edit/rules/draftMetadata.ts");
    const collections =
      await import("../../../packages/studio/src/collections/rules/collections.ts");
    const contact = schemas.WaypointContact.properties;
    const link = schemas.WaypointLink.properties;
    const property = schemas.WaypointProperty.properties;
    const cleared = {
      address: null,
      booking_url: null,
      email: null,
      opening_hours: null,
      phone: null,
      website: null,
    };

    const cases = [
      [
        "a display name",
        schemas.ItineraryCreateParams.properties.name.maxLength,
        (text) => draft.displayNameSchema.safeParse(text).success,
      ],
      [
        "a description",
        schemas.ItineraryCreateParams.properties.description.maxLength,
        (text) => draft.descriptionSchema.safeParse(text).success,
      ],
      [
        "a collection's name",
        schemas.CollectionCreateParams.properties.name.maxLength,
        (text) =>
          collections.collectionFormSchema.safeParse({
            description: "",
            isPrivate: false,
            name: text,
          }).success,
      ],
      [
        "an address",
        contact.address.maxLength,
        (text) => waypoints.waypointContactSchema.safeParse({ ...cleared, address: text }).success,
      ],
      [
        "opening hours",
        contact.opening_hours.maxLength,
        (text) =>
          waypoints.waypointContactSchema.safeParse({ ...cleared, opening_hours: text }).success,
      ],
      [
        "a link label",
        link.label.maxLength,
        (text) =>
          waypoints.waypointMediaSchema.safeParse({
            links: [{ label: text, url: "https://example.com" }],
            photos: null,
          }).success,
      ],
      [
        "a field's value",
        property.value.maxLength,
        (text) =>
          waypoints.waypointPropertySchema.safeParse({
            format: null,
            key: "k",
            label: "Label",
            value: text,
          }).success,
      ],
    ];

    for (const [subject, bound, accepts] of cases) {
      expect(bound, subject).toBeTypeOf("number");
      expect(accepts(ASTRAL.repeat(bound)), `${subject} at the contract's ${bound}`).toBe(true);
      expect(accepts(ASTRAL.repeat(bound + 1)), `${subject} past the contract's ${bound}`).toBe(
        false,
      );
    }
  });

  it("holds the itinerary tiles' revision token to the contract's parameter", async () => {
    const tilesPath = join(SCHEMAS, "openapi", "tiles.yaml");
    if (!existsSync(tilesPath)) return void withoutCheckout("the tiles' revision token");

    const { tileRevisionSchema } =
      await import("../../../packages/studio/src/layers/contracts/itinerary.ts");
    // A parameter sits on its path or on one of the path's operations.
    const revisions = Object.values(parse(readFileSync(tilesPath, "utf8")).paths)
      .flatMap((item) => [
        ...(item.parameters ?? []),
        ...Object.values(item).flatMap((operation) => operation?.parameters ?? []),
      ])
      .filter((parameter) => parameter.name === "revision" && parameter.in === "query");

    // The extraction's control: a parameter that moved would read as nothing to compare.
    expect(revisions, "the tiles bundle declares one revision parameter").toHaveLength(1);

    const [{ example, schema }] = revisions;
    const pattern = new RegExp(schema.pattern);
    const accepts = (value) => tileRevisionSchema.safeParse(value).success;

    expect(accepts("1".repeat(schema.maxLength))).toBe(true);
    expect(accepts("1".repeat(schema.maxLength + 1))).toBe(false);
    for (const value of [example, "0", "1720512345678-0", "1-2-3", "-1", "1-", "a1", "1 2", ""]) {
      expect(accepts(value), `the token ${JSON.stringify(value)}`).toBe(pattern.test(value));
    }
  });
});

/**
 * The agent registry's bounds as `contract-mirrors.test.mjs` states them, read off its source.
 *
 * That gate holds every tool the studio registers to them, and this one holds them to the
 * contract. They are read rather than imported, because importing a suite registers its tests
 * here. A constant renamed, or rewritten as anything but a literal, reads as null.
 */
const statedRegistryBounds = () => {
  const text = readFileSync(join(import.meta.dirname, "contract-mirrors.test.mjs"), "utf8");
  const source = ts.createSourceFile("contract-mirrors.test.mjs", text, ts.ScriptTarget.Latest);
  const initializers = new Map(
    source.statements
      .filter((statement) => ts.isVariableStatement(statement))
      .flatMap((statement) => statement.declarationList.declarations)
      .filter(({ initializer, name }) => ts.isIdentifier(name) && initializer !== undefined)
      .map(({ initializer, name }) => [name.text, initializer]),
  );
  const numberOf = (name) => {
    const node = initializers.get(name);

    return node !== undefined && ts.isNumericLiteral(node) ? Number(node.text) : null;
  };
  const shape = initializers.get("clientToolNameShape");

  return {
    CLIENT_TOOL_NAME_MAX: numberOf("CLIENT_TOOL_NAME_MAX"),
    CLIENT_TOOLS_MAX: numberOf("CLIENT_TOOLS_MAX"),
    clientToolNameShape:
      shape !== undefined && ts.isRegularExpressionLiteral(shape)
        ? shape.text.slice(1, shape.text.lastIndexOf("/"))
        : null,
  };
};

describe("the agent registry's bounds", () => {
  it("are the contract's own: the tool lists' maxItems, and a client tool name's rule", () => {
    const bundlePath = join(SCHEMAS, "openapi", "api.yaml");
    if (!existsSync(bundlePath)) return void withoutCheckout("the agent registry's bounds");

    const schemas = parse(readFileSync(bundlePath, "utf8")).components.schemas;
    const stated = statedRegistryBounds();

    expect(stated).toEqual({
      CLIENT_TOOL_NAME_MAX: expect.any(Number),
      CLIENT_TOOLS_MAX: expect.any(Number),
      clientToolNameShape: expect.any(String),
    });
    for (const [schema, field] of [
      ["AgentRunCreateParams", "client_tools"],
      ["AgentRunCreateParams", "server_tools"],
      ["AgentManifestUpdateInput", "client_tools"],
      ["AgentManifestUpdateInput", "server_tools"],
    ]) {
      expect(schemas[schema].properties[field].maxItems, `${schema}.${field}`).toBe(
        stated.CLIENT_TOOLS_MAX,
      );
    }

    const name = schemas.AgentClientToolManifest.properties.name;
    expect(stated.clientToolNameShape).toBe(name.pattern);
    expect(stated.CLIENT_TOOL_NAME_MAX).toBe(name.maxLength);
  });
});

/**
 * The webhook events are the contract's own, and so is the signature that vouches for them.
 *
 * `webhookEvents.gen.ts` is printed here, from the model, by
 * `scripts/generate/generate-webhook-events.mjs` rather than by the platform's generator, so
 * nothing else regenerates it when the contract adds an event type: rendering it from the checkout
 * and comparing it with the file is what holds the two together. The signature vectors are the
 * cases the platform signs and the docs show, published beside the bundle rather than as a registry
 * fixture, and the verification is driven through each of them, at the tolerance the file states,
 * so a receiver built on this client agrees with them whatever the fixture restates.
 */
describe("the webhook events", () => {
  it("are the module the model prints", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the webhook event types");

    const { renderWebhookEvents, TARGET_PATH } =
      await import("../../generate/generate-webhook-events.mjs");

    expect(
      readFileSync(TARGET_PATH, "utf8"),
      "webhookEvents.gen.ts has drifted from the model: run `npm run generate:webhooks`",
    ).toBe(renderWebhookEvents(model));
  });

  it("verify as each of the contract's signature vectors says", async () => {
    const path = join(SCHEMAS, "openapi", "api", "webhooks", "signature-vectors.json");
    if (!existsSync(path)) return void withoutCheckout("the webhook signature vectors");

    const vectors = JSON.parse(readFileSync(path, "utf8"));
    const { constructWebhookEvent } =
      await import("../../../packages/client/src/webhooks/rules/constructWebhookEvent.ts");

    // The extraction's controls: an empty list agrees with any verifier, and a tolerance other
    // than the client's default would hold the vectors to a rule the default does not apply.
    expect(vectors.cases.length).toBeGreaterThan(0);
    expect(vectors.algorithm).toBe("hmac-sha256");

    const outcomes = await Promise.all(
      vectors.cases.map(({ body, header, name, now, secret }) =>
        constructWebhookEvent(body, header, secret, { now: new Date(now * 1000) }).then(
          () => ({ name, valid: true }),
          (error) => ({ name, reason: error.reason, valid: false }),
        ),
      ),
    );

    expect(outcomes).toStrictEqual(
      vectors.cases.map(({ expect: expected, name }) => ({ name, ...expected })),
    );

    const [first] = vectors.cases;
    const signedAt = Number(/t=(\d+)/.exec(first.header)[1]);
    const at = (seconds) => new Date((signedAt + seconds) * 1000);

    // The default the vectors state, at its edge: the distance it names is accepted, one second
    // past it refused.
    await expect(
      constructWebhookEvent(first.signed_body ?? first.body, first.header, first.secret, {
        now: at(vectors.tolerance_seconds),
      }),
    ).resolves.toBeTypeOf("object");
    await expect(
      constructWebhookEvent(first.signed_body ?? first.body, first.header, first.secret, {
        now: at(vectors.tolerance_seconds + 1),
      }),
    ).rejects.toMatchObject({ reason: "timestamp" });
  });
});

/**
 * The web addresses a caller builds are the contract's to name: every member of a request body the
 * model types `format: uri`, which the client holds to a scheme before any request leaves.
 *
 * `webAddresses.gen.ts` is printed here, from the model, by
 * `scripts/generate/generate-web-addresses.mjs`, for the reason the webhook events are: nothing
 * else regenerates it when the contract types a new member a web address, so rendering it from the
 * checkout and comparing it with the file is what holds the two together.
 */
describe("the web addresses a caller builds", () => {
  it("are the module the model prints", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the web addresses of the request bodies");

    const { renderWebAddresses, TARGET_PATH } =
      await import("../../generate/generate-web-addresses.mjs");

    expect(
      readFileSync(TARGET_PATH, "utf8"),
      "webAddresses.gen.ts has drifted from the model: run `npm run generate:web-addresses`",
    ).toBe(renderWebAddresses(model));
  });
});

/**
 * The members an answer reads null where it leaves them out are the contract's to name: every
 * member a REST schema types required whose value may be null, which the client writes null at
 * where an answer, a value decoded by its schema's name or a collaboration frame leaves it out.
 *
 * `nullMasks.gen.ts` and `collabNulls.gen.ts` are printed here, from the model, by
 * `scripts/generate/generate-null-masks.mjs`, for the reason the web addresses are: nothing else
 * regenerates them when the contract types a new member required and nullable, so rendering them
 * from the checkout and comparing each with its file is what holds them together.
 */
describe("the members an answer reads null where it leaves them out", () => {
  it("are the modules the model prints", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the members an answer reads null");

    const { COLLAB_TARGET_PATH, renderCollabNulls, renderNullMasks, TARGET_PATH } =
      await import("../../generate/generate-null-masks.mjs");

    expect(
      readFileSync(TARGET_PATH, "utf8"),
      "nullMasks.gen.ts has drifted from the model: run `npm run generate:null-masks`",
    ).toBe(renderNullMasks(model));
    expect(
      readFileSync(COLLAB_TARGET_PATH, "utf8"),
      "collabNulls.gen.ts has drifted from the model: run `npm run generate:null-masks`",
    ).toBe(renderCollabNulls(model));
  });
});

/**
 * Which unit each operation and each schema of the Map Studio surface belongs to is the contract's
 * to say: the model states it as `unit`, and the entry points publish each unit by the lists
 * `scripts/generate/generate-units.mjs` prints from it, the core's at the package root and the
 * admin unit's at `@mountaya/client/admin`.
 *
 * Nothing else regenerates them when the contract moves a name between the units or adds one, so
 * rendering them from the checkout and comparing each with its file is what holds them together,
 * for the reason the web addresses are.
 */
describe("the units the client is divided into", () => {
  it("are the lists the model prints", async () => {
    const model = readModel();
    if (model === null) return void withoutCheckout("the units of the Map Studio surface");

    const { OPERATIONS_PATH, renderUnits, SCHEMA_PATH, TARGET_PATHS } =
      await import("../../generate/generate-units.mjs");
    const modules = renderUnits(model, {
      operations: readFileSync(OPERATIONS_PATH, "utf8"),
      schema: readFileSync(SCHEMA_PATH, "utf8"),
    });

    for (const [key, path] of Object.entries(TARGET_PATHS)) {
      expect(
        readFileSync(path, "utf8"),
        `${key}.gen.ts has drifted from the model: run \`npm run generate:units\``,
      ).toBe(modules[key]);
    }
  });
});

/**
 * The elements' words and tokens are the contract's own, printed from `sdk/elements/` by
 * `scripts/generate/generate-elements-data.mjs`.
 *
 * Nothing else regenerates them when a word or a colour moves in the contract, and every Mountaya
 * SDK prints the same tables: rendering the modules from the checkout and comparing them with the
 * files is what holds this one to them. The glyph sets are printed beside them by the elements
 * package's own generator, whose check `elements-scripts.test.mjs` runs under several locales.
 */
describe("the elements' words and tokens", () => {
  it("draw the compass rose, the profile marker and the watermark with the contract's artwork", () => {
    // Mountaya's own drawings are no glyph set: the compass control and the profile's marker draw
    // them by hand, and the watermark from the module the glyph generator prints, so each path the
    // contract's glyph table holds for one has to stand in the source that draws it, where a
    // redrawn rose would otherwise differ from the natives' in silence.
    const table = join(SCHEMAS, "sdk", "elements", "glyphs.json");
    if (!existsSync(table)) {
      return void withoutCheckout("the elements' artwork");
    }

    const drawers = {
      "compass-rose": "packages/elements-react/src/controls/components/CompassRose.tsx",
      "profile-marker": "packages/elements/src/editor/rules/markerElements.ts",
      watermark: "packages/elements/src/icons/rules/artwork.gen.ts",
    };
    const { artwork } = JSON.parse(readFileSync(table, "utf8"));

    expect(artwork.map(({ name }) => name).sort()).toEqual(Object.keys(drawers).sort());
    for (const { name, shapes } of artwork) {
      const source = readFileSync(join(REPOSITORY_ROOT, drawers[name]), "utf8");
      const paths = shapes.flatMap(({ markup }) =>
        [...markup.matchAll(/\sd="([^"]+)"/g)].map(([, d]) => d),
      );

      expect(paths.length, name).toBeGreaterThan(0);
      for (const path of paths) {
        expect(
          source.includes(path),
          `${drawers[name]} draws no path ${path.slice(0, 24)}… of ${name}`,
        ).toBe(true);
      }
    }
  });

  it("are the modules the contract's tables print", async () => {
    if (!existsSync(join(SCHEMAS, "sdk", "elements", "words.json"))) {
      return void withoutCheckout("the elements' words and tokens");
    }

    const { readElementsData, renderElementsData } =
      await import("../../generate/generate-elements-data.mjs");
    const files = renderElementsData(...readElementsData());

    // The walk's control: a renderer that printed nothing would agree with any tree.
    expect(files.size).toBe(5);
    for (const [path, content] of files) {
      expect(
        readFileSync(path, "utf8"),
        `${path} has drifted from the contract's tables: run \`npm run generate:elements\``,
      ).toBe(content);
    }
  });
});
