import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

/**
 * The scopes a reader's key carries before an example runs, held between the example's sources
 * and its README.
 *
 * A publishable key reaches what its scopes open and nothing else, and an example cannot ship a
 * key: the reader brings one. A README that says "replace `pk_…` with a publishable key" and
 * names no scope sends them to a page that answers a 403 on its first request, from a key that
 * is valid and an example that is right. Which scope to enable is in the doc comment of each
 * operation, which a reader of an example's README has not opened.
 *
 * So the rule is read off the sources: **an example's README names, in a sentence about scopes,
 * a scope that opens each request its sources make.**
 *
 * What a module asks for is read through the parser, each way below:
 *
 * - a call of an operation on a client (`mountaya.studio.itineraries.getItineraries(…)`), or on
 *   what the admin unit binds to one
 *   (`new MountayaAdmin(mountaya).keys.getOrganizationPublishableKeys(…)`),
 *   by the scope the generated client states in that operation's doc comment;
 * - a hook or a query-options builder named for an operation (`useItinerary`,
 *   `itineraryQueryOptions`), by the scope of the read it is named for;
 * - a surface that makes requests of its own, listed in `SURFACES` with what it reads;
 * - a call whose option makes the surface read more, listed in `OPTIONS`.
 *
 * The scopes themselves are never listed here. Each is the one an operation's doc comment
 * states, and where the comment says another scope includes it, naming either satisfies the
 * rule: a studio's README names `studio-embedded`, which opens the reads `publishing` does.
 *
 * The rule runs one way. A README also names what no call in `src` spells (the studio's writes
 * go through a tool bus), so a scope the README names and this reader derives no request for is
 * no fault.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const EXAMPLES = join(ROOT, "examples");

/** The generated modules that declare an operation each, with the scope it takes. */
const OPERATION_MODULES = ["rest", "tiles", "data"].map((family) =>
  join(ROOT, "packages", "client", "src", family, "operations.gen.ts"),
);

/**
 * The families a client groups its operations under, as a call reaches one: a member of the
 * client, or the organization's half, which `MountayaAdmin` of `@mountaya/client/admin` binds to
 * it.
 */
const FAMILIES = /\.(?:agent|data|studio|tiles)\b|\bMountayaAdmin\(/;

/** The scope an operation's doc comment states, written in backticks or in capitals. */
const STATED_SCOPE = /Requires a publishable key with the (?:`([a-z-]+)`|([A-Z]+)) scope/;

/** The scope a doc comment says includes the one it states. */
const INCLUDING_SCOPE = /or the `([a-z-]+)` scope that includes it/;

/**
 * Every operation a generated module declares that takes a scope, by name, valued by the scopes
 * that open it: the one its doc comment states, then the one the comment says includes it.
 */
const operationScopesIn = (text) => {
  const scopes = new Map();

  for (const [, comment = "", name = ""] of text.matchAll(
    /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export const (\w+) =/g,
  )) {
    const stated = STATED_SCOPE.exec(comment);

    if (stated !== null) {
      const including = INCLUDING_SCOPE.exec(comment)?.[1];

      scopes.set(name, [
        (stated[1] ?? stated[2] ?? "").toLowerCase(),
        ...(including === undefined ? [] : [including]),
      ]);
    }
  }

  return scopes;
};

/**
 * The surfaces that make requests no call of an example's sources spells, by the name a module
 * builds or mounts one under, each with the scopes it takes and the sentence saying why.
 */
const SURFACES = {
  MapView: {
    scopes: ["tiles"],
    why: "A mounted map draws its base map, its terrain and its overlays from the Tile API.",
  },
  MountayaMap: {
    scopes: ["tiles"],
    why: "A map draws its base map, its terrain and its overlays from the Tile API.",
  },
  MountayaStudioHost: {
    scopes: ["studio-embedded", "tiles", "data"],
    why:
      "The assembled studio writes as the acting user, draws a map, and asks the Data API " +
      "for its routes and its places.",
  },
};

/**
 * The calls one option of which makes a surface read more, by the method's name, each with the
 * option, the operation the surface then calls and the sentence saying why.
 */
const OPTIONS = {
  setItinerary: {
    operation: "getItinerary",
    option: "fit",
    why: "A map asked to frame an itinerary reads its geometry through the client.",
  },
};

/** The name a call or a constructor is made by, where it is written as one. */
const calleeName = (expression) =>
  ts.isIdentifier(expression)
    ? expression.text
    : ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : undefined;

/** The operation a hook or a query-options builder is named for, or undefined for any other name. */
const readNamedBy = (name) => {
  const subject = /^use([A-Z]\w*)$/.exec(name)?.[1] ?? /^([a-z]\w*)QueryOptions$/.exec(name)?.[1];

  return subject === undefined ? undefined : `get${subject[0]?.toUpperCase()}${subject.slice(1)}`;
};

/**
 * What one module asks a key for: each request it makes as `{ anyOf, line, what }`, `anyOf`
 * being the scopes that open it, any one of which a README may name.
 */
const requestsIn = (text, operations, fileName = "module.tsx") => {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ESNext, true);
  const found = [];
  const add = (node, what, anyOf) => {
    found.push({
      anyOf,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      what,
    });
  };
  const surface = (node, name) => {
    for (const scope of Object.hasOwn(SURFACES, name) ? SURFACES[name].scopes : []) {
      add(node, name, [scope]);
    }
  };

  const visit = (node) => {
    if (ts.isNewExpression(node)) {
      surface(node, calleeName(node.expression) ?? "");
    }

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      surface(node, node.tagName.getText(source));
    }

    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression) ?? "";
      const onClient =
        ts.isPropertyAccessExpression(node.expression) &&
        FAMILIES.test(node.expression.expression.getText(source));
      const named = ts.isIdentifier(node.expression) ? readNamedBy(name) : undefined;
      const widened = Object.hasOwn(OPTIONS, name) ? OPTIONS[name] : undefined;

      if (onClient && operations.has(name)) {
        add(node, name, operations.get(name));
      }

      if (named !== undefined && operations.has(named)) {
        add(node, name, operations.get(named));
      }

      if (
        widened !== undefined &&
        node.arguments.some(
          (argument) =>
            ts.isObjectLiteralExpression(argument) &&
            argument.properties.some(
              (property) => property.name?.getText(source) === widened.option,
            ),
        )
      ) {
        add(node, `${name} with ${widened.option}`, operations.get(widened.operation) ?? []);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** Whether a README names a scope: in backticks, in a paragraph that speaks of scopes. */
const namesScope = (readme, scope) =>
  readme
    .split(/\n\s*\n/)
    .some((paragraph) => /\bscopes?\b/i.test(paragraph) && paragraph.includes(`\`${scope}\``));

/** The requests of a set of modules that a README names no scope for, each as a sentence. */
const unnamedIn = (readme, sources) =>
  sources.flatMap(({ path, requests }) =>
    requests
      .filter(({ anyOf }) => !anyOf.some((scope) => namesScope(readme, scope)))
      .map(
        ({ anyOf, line, what }) =>
          `${path}:${line} ${what} takes ${anyOf.map((scope) => `\`${scope}\``).join(" or ")}`,
      ),
  );

/** The operations of the generated client, read once for every test below. */
const OPERATIONS = new Map(
  OPERATION_MODULES.flatMap((file) => [...operationScopesIn(readFileSync(file, "utf8"))]),
);

test("the reader finds the scope each operation of the generated client states", () => {
  // The control of everything below: a reader that found no scope would hold every README to
  // nothing, in a clean tree's words.
  expect(OPERATIONS.size).toBeGreaterThan(50);
  expect(OPERATIONS.get("getItinerary")).toEqual(["publishing", "studio-embedded"]);
  expect(OPERATIONS.get("directions")).toEqual(["data"]);
  // An operation a secret key alone authenticates takes no scope of a publishable key.
  expect(OPERATIONS.has("postSession")).toBe(false);

  const tiles = operationScopesIn(readFileSync(OPERATION_MODULES[1] ?? "", "utf8"));

  expect(tiles.size).toBeGreaterThan(1);
  expect([...new Set([...tiles.values()].flat())]).toEqual(["tiles"]);

  // The shapes the reading rests on, each planted.
  expect([
    ...operationScopesIn(
      [
        "/**",
        " * Reads one thing.",
        " * Requires a publishable key with the `publishing` scope, or the `studio-embedded` scope that includes it.",
        " */",
        "export const getThing = () => undefined;",
        "/** Requires a publishable key with the DATA scope, and a session token. */",
        "export const things = () => undefined;",
        "/** Requires a secret key, and takes no other credential. */",
        "export const postThing = () => undefined;",
        "/** Requires a publishable key with the `tiles` scope. */",
        "const unexported = () => undefined;",
      ].join("\n"),
    ),
  ]).toEqual([
    ["getThing", ["publishing", "studio-embedded"]],
    ["things", ["data"]],
  ]);
});

test("the reader finds each request a module makes, and no other", () => {
  const operations = new Map([
    ["getItineraries", ["publishing", "studio-embedded"]],
    ["getItinerary", ["publishing", "studio-embedded"]],
    ["getOrganizationPublishableKeys", ["management"]],
    ["directions", ["data"]],
  ]);
  const found = (text) =>
    requestsIn(text, operations).map(({ anyOf, what }) => `${what}: ${anyOf.join(" or ")}`);

  // An operation called on a client, a hook and a builder named for a read.
  expect(found("await mountaya.studio.itineraries.getItineraries({});\n")).toEqual([
    "getItineraries: publishing or studio-embedded",
  ]);
  expect(found("await mountaya.data.directions(input, selection);\n")).toEqual([
    "directions: data",
  ]);
  expect(
    found(
      "await new MountayaAdmin(mountaya).keys.getOrganizationPublishableKeys({ organization_id });\n",
    ),
  ).toEqual(["getOrganizationPublishableKeys: management"]);
  expect(found("const { data } = useItinerary(id);\n")).toEqual([
    "useItinerary: publishing or studio-embedded",
  ]);
  expect(found("await queryClient.prefetchQuery(itineraryQueryOptions(mountaya, id));\n")).toEqual([
    "itineraryQueryOptions: publishing or studio-embedded",
  ]);

  // A surface, built or mounted, and a call whose option makes it read more.
  expect(found("const map = new MountayaMap({ client, container });\n")).toEqual([
    "MountayaMap: tiles",
  ]);
  expect(found("const page = <MapView client={client} />;\n")).toEqual(["MapView: tiles"]);
  expect(
    found("const page = <MountayaStudioHost client={client}>{null}</MountayaStudioHost>;\n"),
  ).toEqual([
    "MountayaStudioHost: studio-embedded",
    "MountayaStudioHost: tiles",
    "MountayaStudioHost: data",
  ]);
  expect(found("await map.setItinerary(id, { fit: { padding: 48 } });\n")).toEqual([
    "setItinerary with fit: publishing or studio-embedded",
  ]);

  // What asks for nothing: a call that frames nothing, a function of the module's own that
  // shares an operation's name, a hook named for no operation, a secret key's own operation
  // and a comment that names a call.
  expect(
    found(
      [
        "await map.setItinerary(id, { signal });",
        "directions(here, there);",
        "const [open, setOpen] = useState(false);",
        "await new MountayaAdmin(server).sessions.postSession({ publishable_key: key });",
        "// await mountaya.data.directions(input, selection);",
      ].join("\n"),
    ),
  ).toEqual([]);
});

test("the rule names the request a README states no scope for, by the line that makes it", () => {
  const sources = [
    {
      path: "examples/planted/src/main.ts",
      requests: [
        { anyOf: ["publishing", "studio-embedded"], line: 4, what: "getItineraries" },
        { anyOf: ["data"], line: 9, what: "directions" },
      ],
    },
  ];
  const fault = (readme) => unnamedIn(readme, sources);

  expect(fault("# planted\n\nReplace `pk_…` with a publishable key.\n")).toEqual([
    "examples/planted/src/main.ts:4 getItineraries takes `publishing` or `studio-embedded`",
    "examples/planted/src/main.ts:9 directions takes `data`",
  ]);
  // A scope is named in a sentence about scopes. The word in a sentence about something else
  // names nothing: `data` is also a member of an answer.
  expect(
    fault("# planted\n\nThe key carries the `publishing` scope.\n\nIt prints `data` as JSON.\n"),
  ).toEqual(["examples/planted/src/main.ts:9 directions takes `data`"]);
  // A scope that includes another opens what the other does.
  expect(fault("# planted\n\nThe key carries the `studio-embedded` and `data` scopes.\n")).toEqual(
    [],
  );
});

/** Every hand-written TypeScript module under a directory, by absolute path. */
const modulesUnder = (dir) =>
  statSync(dir, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? modulesUnder(join(dir, entry.name))
          : /\.tsx?$/.test(entry.name)
            ? [join(dir, entry.name)]
            : [],
      )
    : [];

test("every example's README names a scope that opens each request its sources make", () => {
  const examples = readdirSync(EXAMPLES)
    .map((name) => join(EXAMPLES, name))
    .filter((dir) => statSync(dir).isDirectory())
    .sort();

  // The walk's control: an empty list of examples would satisfy the rule below.
  expect(examples.length).toBeGreaterThan(1);

  const faults = [];
  let checked = 0;

  for (const dir of examples) {
    const readme = readFileSync(join(dir, "README.md"), "utf8");
    const sources = modulesUnder(join(dir, "src")).map((file) => ({
      path: relative(ROOT, file),
      requests: requestsIn(readFileSync(file, "utf8"), OPERATIONS, file),
    }));

    checked += sources.reduce((total, { requests }) => total + requests.length, 0);
    faults.push(
      ...unnamedIn(readme, sources).map(
        (fault) => `${fault}, and ${relative(ROOT, join(dir, "README.md"))} names no such scope`,
      ),
    );
  }

  console.log(`example-scopes: ${checked} checked, 0 exempt`);

  // The reader's control: the examples make requests today, and a reader that found none would
  // hold every README to nothing.
  expect(checked, "the reader found almost no request the examples make").toBeGreaterThan(5);
  expect(
    faults,
    "a reader brings a key to run an example: name in its README, in a sentence about scopes, " +
      "a scope that opens each request",
  ).toEqual([]);

  for (const [name, { scopes, why }] of Object.entries(SURFACES)) {
    expect(scopes.length, name).toBeGreaterThan(0);
    expect(why.length, `${name} needs a sentence, not a label`).toBeGreaterThan(40);
  }

  for (const [name, { operation, why }] of Object.entries(OPTIONS)) {
    expect(OPERATIONS.has(operation), `${name} names ${operation}, which is no operation`).toBe(
      true,
    );
    expect(why.length, `${name} needs a sentence, not a label`).toBeGreaterThan(40);
  }
});
