import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

import { moduleAt, readModule } from "../test/moduleReader.js";

/**
 * The floor of a consumer's first hour: how much has to be written before a studio renders.
 *
 * Every other gate in this package protects the AUTHORS from a mistake (a boundary crossed, a
 * barrel out of step, an export nobody decided on). This one protects the consumer, and it is
 * the only number in the repository they feel directly. `MountayaStudio` takes no required prop
 * at all; the way that stops being true is not a decision anybody records, it is one prop added
 * to one interface by an author who had an answer in hand and no reason to think about the
 * consumer who does not.
 *
 * So the floor is written down rather than observed, and it is written down twice over, because
 * the two ways it rises are different:
 *
 *  - A prop becomes REQUIRED. The required set below grows, and so does the diff.
 *  - A prop stays optional and the getting-started snippet states it anyway. Nothing fails (the
 *    code compiles, the studio runs), and the documented path is simply more expensive than the
 *    real one: a `transformRequest` stated in an example that does not need it, in a form that
 *    also drops the language and hardcodes the public tile host, is the shape of it.
 *
 * `MountayaStudio.test.tsx` is this file's other half: it MOUNTS the floor, with nothing passed.
 */

const SRC = import.meta.dirname;
const ROOT = join(SRC, "..", "..", "..");

/** The README whose quoted example is the path a consumer copies first. */
const README = join(SRC, "..", "README.md");

/** Where each host surface's props are declared, relative to `src/`. */
const declaredIn: Readonly<Record<string, string>> = {
  MountayaStudioHostProps: "host/components/MountayaStudioHost.tsx",
  MountayaStudioProps: "studio/components/MountayaStudio.tsx",
  MountayaStudioViewerProps: "studio/components/MountayaStudioViewer.tsx",
};

/**
 * Every prop one of the mounted hosts REQUIRES, and the reason it has no default.
 *
 * A closed record rather than a count, for the reason `apiShape.test.tsx` keeps a closed list of
 * styling hatches: the value is that each entry has to justify itself to somebody. A required
 * prop is the most expensive thing this package can publish (it is a line every consumer writes
 * and none of them chose), so "what would a host have to look up to answer this?" is the
 * question an entry here answers, and `{}` is the best answer a surface can give.
 */
const requiredProps: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  MountayaStudioHostProps: {
    children: "it is a wrapper, and what it wraps is the one thing a wrapper cannot default",
  },
  // Empty, and that is the headline. Every seam on this surface is a host answer with a defined
  // absence behind it, and the two that look required (the map's client and the transform that
  // authorizes its tiles) are DERIVED from the client the host already holds.
  MountayaStudioProps: {},
  MountayaStudioViewerProps: {
    embedConfig:
      "what a published view shows is resolved by the host from a key, a URL or its own " +
      "defaults, and there is no studio store above a viewer holding the answer",
    mapClient:
      "a viewer is mounted OUTSIDE MountayaStudioHost (a share page, an iframe), so there is " +
      "no host client to inherit, and the one it draws with has to read as the same audience " +
      "the transform does",
    zoomRange:
      "how far into a published view a reader may zoom is the publisher's answer; `{}` is how " +
      "a host says there is no clamp, which is why it is required rather than defaulted",
  },
};

/**
 * The props `MountayaStudio` RESOLVES from the client the host was given, with what it resolves.
 *
 * These are the expensive ones, and the expense is not the prop: it is that stating either one
 * means stating the credential a second time, in a second place, in a form that cannot follow
 * the client. The getting-started example is held to naming neither.
 */
const derivedFromTheClient: Readonly<Record<string, string>> = {
  mapClient: "the host's own client",
  transformRequest:
    "the drawing client's credential, its tile-API origin as the only host allowed to " +
    "receive that credential, and its language",
};

/** One member a props interface states. */
interface StatedMember {
  /** The member's name. */
  readonly name: string;
  /** Whether the member carries the `readonly` modifier. */
  readonly readonly: boolean;
  /** Whether the member is stated without the `?`. */
  readonly required: boolean;
}

/** The `interface <name>` a parsed module declares at its top level, where it declares one. */
const interfaceIn = (source: ts.SourceFile, name: string): ts.InterfaceDeclaration | undefined =>
  source.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name,
  );

/**
 * The declaration of one host's props: the interface node, read through the parser, so a prop a
 * doc comment names is prose and a member is a property signature.
 */
const declarationOf = (name: string): ts.InterfaceDeclaration => {
  const file = declaredIn[name];
  if (file === undefined) {
    throw new Error(`minimalMount: ${name} is not in declaredIn`);
  }

  const declaration = interfaceIn(moduleAt(join(SRC, file)).source, name);
  if (declaration === undefined) {
    throw new Error(`minimalMount: ${name} is not declared in src/${file}`);
  }

  return declaration;
};

/**
 * The members one declaration states, each with whether it carries the `?` and the `readonly`.
 *
 * Read off the declaration and not the resolved type on purpose: `readonly` is erased from the
 * resolved type by assignment in most positions, and what is held here is what a consumer reads.
 */
const membersOf = (declaration: ts.InterfaceDeclaration): StatedMember[] =>
  declaration.members.flatMap((member) =>
    ts.isPropertySignature(member) && ts.isIdentifier(member.name)
      ? [
          {
            name: member.name.text,
            readonly:
              member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ReadonlyKeyword) === true,
            required: member.questionToken === undefined,
          },
        ]
      : [],
  );

/** The members of an interface written as text: the reader's own control. */
const membersWritten = (body: string): StatedMember[] => {
  const declaration = interfaceIn(
    readModule("written.ts", `interface Written {\n${body}\n}`).source,
    "Written",
  );

  return declaration === undefined ? [] : membersOf(declaration);
};

const requiredIn = (name: string): string[] =>
  membersOf(declarationOf(name))
    .filter(({ required }) => required)
    .map(({ name: property }) => property)
    .sort();

/** Every attribute a module's JSX states by name, on any element. */
const attributesStatedIn = (source: ts.SourceFile): Set<string> => {
  const stated = new Set<string>();

  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
      stated.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };

  visit(source);

  return stated;
};

describe("the minimal mount", () => {
  test("the reader this rule runs on finds real members, in both spellings", () => {
    // The positive control, and it is not optional here: every assertion below is an `toEqual`
    // against a list, so a reader that matched nothing would report each interface as requiring
    // nothing and pass at exactly the moment it stopped working.
    expect(membersWritten("  readonly children: ReactNode;")).toEqual([
      { name: "children", readonly: true, required: true },
    ]);
    expect(membersWritten("  zoomRange: EmbedZoomRange;")).toEqual([
      { name: "zoomRange", readonly: false, required: true },
    ]);
    expect(membersWritten("  readonly config?: StudioConfig;")).toEqual([
      { name: "config", readonly: true, required: false },
    ]);

    // And a doc comment that names a prop is prose, not a declaration.
    expect(
      membersWritten("  /**\n   * mapClient: the one above.\n   */\n  readonly client?: Mountaya;"),
    ).toEqual([{ name: "client", readonly: true, required: false }]);

    for (const name of Object.keys(requiredProps)) {
      expect(membersOf(declarationOf(name)).length, `${name} has members`).toBeGreaterThan(5);
    }
  });

  test.each(Object.keys(requiredProps))("%s requires exactly what it is listed with", (name) => {
    expect(
      requiredIn(name),
      "A required prop is a line every consumer writes and none of them chose. Default it, or " +
        "add it to requiredProps with what a host would have to look up to answer it.",
    ).toEqual(Object.keys(requiredProps[name] ?? {}).sort());
  });

  test("MountayaStudio itself requires nothing", () => {
    // Stated on its own, because it is the claim the README makes in the sentence a consumer
    // reads first, and an empty record two screens up is easy to widen by accident.
    expect(requiredIn("MountayaStudioProps")).toEqual([]);
  });

  test("every prop called derived really is an optional one on the studio", () => {
    // The freshness half. An entry naming a prop that has been renamed, removed, or made
    // required would sit in derivedFromTheClient forever, excusing an example of stating
    // something that no longer exists.
    const optional = new Set(
      membersOf(declarationOf("MountayaStudioProps"))
        .filter(({ required }) => !required)
        .map(({ name }) => name),
    );

    for (const prop of Object.keys(derivedFromTheClient)) {
      expect(optional, `MountayaStudioProps.${prop}?`).toContain(prop);
    }
  });

  test("every host states its props readonly, so a consumer cannot be handed a mutable contract", () => {
    // The hosts are the only interfaces in this package a consumer writes against directly, and
    // each carries `readonly` on every member. That is not a style question at the boundary: a
    // mutable member says a host may be handed the props object back and write to it, which is a
    // promise this package does not make and cannot keep: React owns the object, and a value
    // written after render reaches nothing.
    //
    // Read off the DECLARATION rather than through the type system on purpose. `readonly` is
    // erased from the resolved type by assignment in most positions, so a structural check would
    // agree with both spellings; what is being held here is what a consumer reads.
    const mutable = Object.keys(declaredIn).flatMap((name) =>
      membersOf(declarationOf(name))
        .filter((member) => !member.readonly)
        .map((member) => `${name}.${member.name}`),
    );

    expect(mutable, "Add `readonly`, as the other two host interfaces already do.").toEqual([]);

    // The reader's control, in the only form that proves it: it must report the spelling that
    // was wrong, or a green run says a parser ran.
    expect(membersWritten("  zoomRange: EmbedZoomRange;").map((member) => member.readonly)).toEqual(
      [false],
    );
    expect(
      membersWritten("  readonly zoomRange: EmbedZoomRange;").map((member) => member.readonly),
    ).toEqual([true]);
  });

  test("the README's quoted example states no prop the studio would derive", () => {
    // The second way the floor rises, and the only one with no type error behind it. The
    // getting-started snippet is held byte-identical to a runnable example by
    // `scripts/check/readme/readme-examples.test.mjs`, so whatever it teaches is what a consumer
    // copies, and a snippet that hands over a hand-built `transformRequest` teaches the consumer to
    // state their credential twice, drop the map's language, and hardcode a tile host their own
    // client may not be pointed at. Each of those vanishes by saying nothing.
    const readme = readFileSync(README, "utf8");
    const quoted = [...readme.matchAll(/<!--\s*example:\s*(\S+)\s*-->/g)].flatMap(
      (match) => match[1] ?? [],
    );

    // The control for the walk itself: a README whose declaration comment was reworded would
    // quote nothing and pass.
    expect(quoted.length).toBeGreaterThan(0);

    // An attribute of the example's JSX, read through the parser: a prop a comment of the
    // example names is prose.
    const stated = quoted.flatMap((file) => {
      const attributes = attributesStatedIn(moduleAt(join(ROOT, file)).source);

      return Object.keys(derivedFromTheClient)
        .filter((prop) => attributes.has(prop))
        .map((prop) => `${file} states ${prop}, which is ${derivedFromTheClient[prop]}`);
    });

    expect(stated).toEqual([]);
  });

  test("every client the README builds over a session waits for its first token", () => {
    // A client built over `getToken` sends the key alone until the first mint lands, so a
    // studio mounted at once reads the published itinerary and no Data API, and a README that
    // teaches it has to gate the whole studio on the token. Built over `session`, a request
    // waits for the first token and the studio mounts at once.
    const readme = readFileSync(README, "utf8");
    const snippets = [...readme.matchAll(/```tsx?\n([\s\S]*?)```/g)].map((match, index) => ({
      code: readModule("snippet.tsx", match[1] ?? "").code,
      where: `README.md, fenced block ${index + 1}`,
    }));
    const sessions = snippets.filter(({ code }) => /\buseSessionToken\(/.test(code));

    // The control for the walk itself: a README that minted nowhere would pass.
    expect(sessions.length).toBeGreaterThan(0);

    expect(
      sessions
        .filter(({ code }) => /sessionToken:\s*getToken\b|\btoken === undefined\b/.test(code))
        .map(({ where }) => where),
    ).toEqual([]);
  });

  test("every mint a consumer copies reads whether its endpoint answered a success", () => {
    // A session endpoint that answers 500 with a JSON body is read by a bare `response.json()`
    // as a session, and one with no token in it. The mint then resolves, the hook has nothing
    // to refresh and no error to report, and a host that mounts the studio once there is a
    // token waits for good. A mint that reads `response.ok` rejects, which the hook reports
    // and asks again after. What the README and the two studio examples teach is what a
    // consumer's own mint does.
    const examples = ["studio-vite", "studio-headless"].flatMap((example) => {
      const directory = join(ROOT, "examples", example, "src");

      return readdirSync(directory)
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => ({
          code: moduleAt(join(directory, file)).code,
          where: `examples/${example}/src/${file}`,
        }));
    });
    const readme = readFileSync(README, "utf8");
    const snippets = [...readme.matchAll(/```tsx?\n([\s\S]*?)```/g)].map((match, index) => ({
      code: readModule("snippet.tsx", match[1] ?? "").code,
      where: `README.md, fenced block ${index + 1}`,
    }));

    const minting = [...examples, ...snippets].filter(({ code }) => /\bfetch\(/.test(code));

    // The control for the walk itself: a pattern that matched nothing would pass.
    expect(minting.map(({ where }) => where)).toEqual(
      expect.arrayContaining([
        "examples/studio-vite/src/Studio.tsx",
        "examples/studio-headless/src/App.tsx",
      ]),
    );
    expect(minting.some(({ where }) => where.startsWith("README.md"))).toBe(true);

    expect(minting.filter(({ code }) => !/\.ok\b/.test(code)).map(({ where }) => where)).toEqual(
      [],
    );
  });
});
