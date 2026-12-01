import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, test } from "vite-plus/test";

import { studioStrings } from "@mountaya/studio/strings";

import * as studio from "./index.js";

/**
 * The one question a consumer asks of every one of these surfaces: what may I change about how
 * it looks?
 *
 * `@mountaya/elements-react` answers "everything" and holds itself to it: every element there
 * takes `className` and `style`, forwards both, and merges rather than replaces. That rule is
 * right there and wrong here. An element is a thing a host places in their own page; most of
 * what this package publishes is placed BY something else in this package, and a host reaching
 * past a list to restyle a row would be styling around the composition rather than with it.
 *
 * So the answer here is a short, closed list rather than a blanket rule, and the value of
 * writing it down is that each entry has to justify itself. Without this file the next
 * component's author copies whichever neighbour they opened first, and the package ends up with
 * two conventions and no way to tell which surface follows which.
 */

const SRC = import.meta.dirname;

/**
 * Every published surface that accepts a styling escape hatch, and exactly which one.
 *
 * An entry qualifies by one of a closed set of reasons, each stated beside it. A surface the HOST
 * places is one: the hosts themselves. A surface the host POSITIONS cannot know where the map's
 * box is, so it cannot position itself: that is the control stack, which documents it in the prop
 * itself. A surface the surface placing it sizes takes the narrower hatch, `className` and not
 * `style`: that is the segment select.
 *
 * Everything else in the barrel owns its own appearance completely, and takes neither.
 */
const styleEscapeHatches: Readonly<Record<string, readonly ("className" | "style")[]>> = {
  // The HOSTS, and they are the only entries here that qualify under this file's own stated
  // criterion rather than under the positioning one. "An element is a thing a host places in their
  // own page" is the line drawn above; these ARE what a host places: a consumer mounts
  // `MountayaStudioHost` and nothing in this package is above it, mounts `MountayaStudio` inside
  // their own layout, or mounts `MountayaStudioViewer` on a share page with no host at all. No
  // wrapper can stand in for the hatch, because the element is the one this package renders at the
  // top.
  //
  // Both hatches each, and the `style` half is the load-bearing one. Every root here assigns its
  // own layout and its own `--mtya-*` token block inline, which outranks any ancestor, so a
  // stylesheet a consumer writes cannot change a token on these elements and an inline `style` is
  // the only thing that can. It is merged AFTER, so the one property named wins and the rest hold.
  MountayaStudio: ["className", "style"],
  MountayaStudioHost: ["className", "style"],
  MountayaStudioViewer: ["className", "style"],
  // A control stack is POSITIONED by the host. The studio's own layout puts it top-right, an
  // embed pins it elsewhere, and a consumer wrapping the map in their own chrome has a box this
  // package cannot see. What it does not take is a way to restyle the buttons inside it; those
  // are the package's, and every control in the stack draws itself.
  StudioControls: ["className", "style"],
  // The field is SIZED by the surface that places it, and the studio's own profile header sizes
  // it from a container query rather than a responsive style prop: Mantine's `w={{ base, sm }}`
  // injects a per-instance `<style>` and measures the VIEWPORT, so a studio in a narrow pane of
  // a wide window would read the window and stay wide.
  SegmentSelect: ["className"],
};

/** sourceFiles lists the package's production modules; its tests are not published. */
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });

const files = sourceFiles(SRC);

/** Each module parsed once per run, by its path on disk. */
const parsedModules = new Map<string, ts.SourceFile>();
const parsed = (file: string): ts.SourceFile => {
  let source = parsedModules.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
    parsedModules.set(file, source);
  }

  return source;
};

/**
 * The text of a node with its comments taken out: a whole module unless a node is given.
 *
 * A comment sits in the white space in front of a token and nowhere else, so the walk reads the
 * parser's tokens. What a string, a template or the text of a JSX element holds is inside a
 * token and stays, whatever markers it spells. The deliberate twin of the reader in
 * `@mountaya/elements-react`'s own `apiShape.test.tsx`.
 */
const codeOf = (source: ts.SourceFile, node: ts.Node = source): string => {
  const { text } = source;
  let code = "";
  let tokenEnd = node === source ? 0 : node.getStart(source);

  const visit = (each: ts.Node): void => {
    const children = each.getChildren(source).filter((child) => !ts.isJSDoc(child));
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
      return;
    }

    const start = Math.max(
      tokenEnd,
      each.kind === ts.SyntaxKind.JsxText ? each.pos : each.getStart(source),
    );
    const end = Math.max(start, each.end);
    code += text.slice(tokenEnd, start).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    code += text.slice(start, end);
    tokenEnd = end;
  };

  visit(node);

  return code;
};

/** A source file's text with its comments removed, read once per run. */
const commentFree = new Map<string, string>();
const withoutComments = (file: string): string => {
  let code = commentFree.get(file);
  if (code === undefined) {
    code = codeOf(parsed(file));
    commentFree.set(file, code);
  }

  return code;
};

/**
 * The exported interface of each name the package declares, as its own text without comments.
 *
 * The parser's statements and no pattern over the text: a docblock inside a declaration names
 * props it does not declare, and a sentence above one can spell `export interface` itself.
 */
const exportedInterfaces = new Map<string, { readonly plain: boolean; readonly text: string }>(
  files.flatMap((file) => {
    const source = parsed(file);

    return source.statements.flatMap((statement) =>
      ts.isInterfaceDeclaration(statement) &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ===
        true
        ? [
            [
              statement.name.text,
              {
                // Whether the name is followed by its body at once: no type parameter, and no
                // `extends` clause.
                plain:
                  statement.typeParameters === undefined && statement.heritageClauses === undefined,
                text: codeOf(source, statement),
              },
            ] as const,
          ]
        : [],
    );
  }),
);

/**
 * Is this a thing React can render?
 *
 * A plain function component OR one of React's wrapper objects. `memo()` returns an OBJECT, so
 * a `typeof === "function"` test silently skips every memoized surface, the trap
 * `compound.test.tsx` records too.
 */
const isComponent = (value: unknown): boolean =>
  typeof value === "function" ||
  (typeof value === "object" && value !== null && "$$typeof" in value);

/**
 * publishedComponents reads the barrel rather than a list beside it, so a component exported
 * without a decision here fails on the day it ships.
 */
const publishedComponents = (): string[] =>
  Object.entries(studio as Record<string, unknown>)
    .filter(([name, value]) => /^[A-Z]/.test(name) && isComponent(value))
    .map(([name]) => name)
    .sort();

/**
 * propsDeclaration returns the declaration of `export interface <Name>Props {`, read as text
 * with its comments taken out. An interface that takes a type parameter or extends another is
 * not that declaration, and answers null.
 *
 * Text rather than types, because the question is what the DECLARATION says: a prop inherited
 * through an `extends` from somewhere else is a different answer to "does this component take a
 * className" than one written here, and only the second is a promise this package makes.
 */
const propsDeclaration = (name: string): string | null => {
  const declared = exportedInterfaces.get(`${name}Props`);

  return declared?.plain === true ? declared.text : null;
};

/**
 * hatchesIn reads which of the two props a component's own declaration carries.
 *
 * The `readonly` modifier is OPTIONAL in the pattern, and that is the whole point of writing it
 * out. A props declaration that leaves the modifier off is a style question and not a contract
 * one, and a pattern requiring it would read a component that took `style?: ElementStyle` as
 * taking no hatch at all. The closure below is only closed if it can see both spellings.
 */
const hatchesIn = (declaration: string): ("className" | "style")[] =>
  (["className", "style"] as const).filter((prop) =>
    new RegExp(`(?:readonly\\s+)?${prop}\\?:`).test(declaration),
  );

/**
 * Surfaces whose hatch is one level in, and the interface it is declared on.
 *
 * `MountayaStudioHost` takes grouped config objects rather than flat props, so `className` and
 * `style` are on `appearance`, which is a different SPELLING of the same promise rather than a
 * different promise, and this rule is about the promise. Reading only the component's own
 * declaration would report the host as taking no hatch at all: the rule quietly going green on a
 * regression it cannot see.
 *
 * The map is explicit rather than derived, because "look inside a prop" needs to know WHICH
 * prop: a rule that searched every nested type for a `className` would find the one on a row
 * inside a list and call it a host-placed surface.
 */
const groupedHatches: Readonly<Record<string, string>> = {
  MountayaStudioHost: "StudioAppearanceConfig",
};

const hatchesOf = (name: string): ("className" | "style")[] => {
  const grouped = groupedHatches[name];
  if (grouped !== undefined) {
    return hatchesIn(interfaceBody(grouped) ?? "");
  }

  return hatchesIn(propsDeclaration(name) ?? "");
};

/** The body of any exported interface, by name: what `propsDeclaration` assumes a suffix for. */
const interfaceBody = (name: string): string | null => exportedInterfaces.get(name)?.text ?? null;

describe("the styling escape hatch", () => {
  test("the barrel publishes the components this rule is about", () => {
    // The positive control. A barrel walk that found nothing, or a declaration reader that
    // matched nothing, would make every assertion below pass over an empty set, which is how a
    // convention gate goes quiet at exactly full strength.
    const published = publishedComponents();

    expect(published.length).toBeGreaterThan(8);

    // And the reader's own control, in both spellings. No published component happens to use
    // the bare one today, so without this the optional modifier in the pattern is untested and
    // could be tightened back by anyone who reads it as noise.
    expect(hatchesIn("  readonly style?: ElementStyle;")).toEqual(["style"]);
    expect(hatchesIn("  style?: ElementStyle;")).toEqual(["style"]);
    expect(hatchesIn("  onCopy?: () => void;")).toEqual([]);

    for (const name of Object.keys(styleEscapeHatches)) {
      expect(published, `${name} left the barrel`).toContain(name);

      const grouped = groupedHatches[name];
      if (grouped === undefined) {
        expect(propsDeclaration(name), `${name}Props`).not.toBeNull();
      } else {
        expect(interfaceBody(grouped), grouped).not.toBeNull();
      }
    }

    // The grouped reader's own control. Without it, a `groupedHatches` entry pointing at an
    // interface that no longer exists reads as "this surface takes no hatch": the failure the entry
    // exists to prevent, wearing the shape of a passing rule.
    expect(interfaceBody("StudioAppearanceConfig")).toMatch(/className\?:/);
  });

  test("each listed surface takes exactly the hatch it is listed with", () => {
    const actual = Object.fromEntries(
      Object.keys(styleEscapeHatches)
        .sort()
        .map((name) => [name, hatchesOf(name)]),
    );

    expect(actual).toEqual(styleEscapeHatches);
  });

  test("no other published component takes either", () => {
    // The closed half, and the reason the list above is a rule rather than an observation. A
    // component that grows a `className` because its author copied the neighbour above it has
    // widened this package's contract by one surface, in a direction the package does not go.
    const leaked = publishedComponents()
      .filter((name) => !(name in styleEscapeHatches))
      .filter((name) => hatchesOf(name).length > 0);

    expect(
      leaked,
      "Add it to styleEscapeHatches with the reason it needs one, or take the prop away.",
    ).toEqual([]);
  });

  test("a style prop is ElementStyle, never React's own CSSProperties", () => {
    // `ElementStyle` is `CSSProperties` widened to admit the `--mtya-*` custom properties that
    // ARE the theming seam. Typing a prop as `CSSProperties` looks equivalent and is strictly
    // narrower: it REFUSES the documented spelling `style={{ "--mtya-accent": "#e9501e" }}`, so
    // the one surface spelled that way is the one surface a consumer cannot theme without a
    // cast.
    const narrowed = files
      .filter((file) => /(?:readonly\s+)?style\?: CSSProperties;/.test(withoutComments(file)))
      .map((file) => file.slice(SRC.length + 1));

    expect(narrowed).toEqual([]);
  });
});

/**
 * The other question a consumer asks of these surfaces: what may I change about what it SAYS?
 *
 * The answer is the same shape as the styling one and drawn on the same line. A host who mounts
 * a surface writes props on it, so that surface takes `strings`; a surface this package's own
 * layout places and the store drives takes none, and its words come from the provider that owns
 * the store. What makes the line hold is that both halves are derived here rather than listed:
 * the set of surfaces nothing in this package mounts is computed, and a new one that ships
 * without the prop fails on the day it ships.
 *
 * Underneath both is one mechanical rule that nothing else can catch: EVERY module resolves its
 * words through `useStudioScopedStrings`. One module reading the provider's bundle straight would
 * render the application's words and silently ignore the override written above it, a bug no
 * type can see, because both are the same bundle.
 */

/** Every section name the studio's bundle carries, read off the bundle itself. */
const sectionNames = new Set(Object.keys(studioStrings.en));

/** The scope each module declares, by the tuple its components resolve through. */
const scopes = new Map<string, readonly string[]>(
  files.flatMap((file) => {
    const tuple = /^const SECTIONS = \[([^\]]*)\] as const;$/m.exec(withoutComments(file));

    return tuple === null
      ? []
      : [[file, [...(tuple[1] ?? "").matchAll(/"(\w+)"/g)].flatMap((match) => match[1] ?? [])]];
  }),
);

/** Where each component is declared, so a mount can be followed to the words it reaches. */
const declaredIn = new Map<string, string>(
  files.flatMap((file) =>
    [
      ...withoutComments(file).matchAll(
        /^(?:export )?const (\w+) = (?:\(|memo\(|Object\.assign\(|lazy\()/gm,
      ),
    ].flatMap((match) => (match[1] === undefined ? [] : [[match[1], file] as const])),
  ),
);

/**
 * Every component this package mounts ITSELF, through each of the ways it does so.
 *
 * JSX is the obvious one and the others are why this is a list rather than a pattern: a
 * wizard step reaches its parts through `memo(Step)`, a compound surface attaches them as
 * properties, and the studio's own modals are behind `lazy(() => import(…))`. A walk that saw
 * only JSX would report the memoised steps and every lazy modal as host-placed, and demand a
 * `strings` prop on each of them.
 */
const mountedByThePackage = (): ReadonlySet<string> => {
  const mounted = new Set<string>();

  for (const file of files) {
    const source = withoutComments(file);
    const names = [
      ...[...source.matchAll(/<([A-Z]\w*)[\s/>]/g)],
      ...[...source.matchAll(/\bmemo\(([A-Z]\w*)\)/g)],
      ...[...source.matchAll(/^\s+\w+: ([A-Z]\w*),$/gm)],
      ...[...source.matchAll(/module\.(\w+)/g)],
    ].flatMap((match) => match[1] ?? []);

    for (const name of names) {
      if (declaredIn.get(name) !== file) {
        mounted.add(name);
      }
    }
  }

  return mounted;
};

/**
 * The `hooks/` modules a module imports by relative path, so words a component resolves through a
 * hook of this package still count as the component's own.
 */
const hooksImportedBy = (file: string): string[] =>
  parsed(file)
    .statements.flatMap((statement) =>
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.startsWith(".")
        ? [statement.moduleSpecifier.text]
        : [],
    )
    .flatMap((specifier) => {
      const base = join(dirname(file), specifier).replace(/\.js$/, "");

      return [`${base}.ts`, `${base}.tsx`].filter(
        (candidate) => candidate.slice(SRC.length).includes("/hooks/") && files.includes(candidate),
      );
    });

/** The published components whose module renders words, directly or through a hook it calls. */
const speakingComponents = (): string[] =>
  publishedComponents().filter((name) => {
    const file = declaredIn.get(name);

    return (
      file !== undefined &&
      (scopes.has(file) || hooksImportedBy(file).some((hook) => scopes.has(hook)))
    );
  });

/**
 * Surfaces nothing in this package mounts that still take no `strings`, each with the reason.
 *
 * Both reasons are about where the words actually come from. A PROVIDER renders a context rather
 * than copy. And a surface whose words are produced by a hook it calls ITSELF cannot be reached
 * by a scope at all (a context a component provides is visible to its descendants, never to its
 * own hooks), so the override for those is the hook, which is published beside them.
 */
const withoutStringsProp: Readonly<Record<string, string>> = {
  // The ones below take NO props at all: every field, every list and every label they draw
  // comes out of the studio's store. A host does not configure them, they mount inside the
  // provider that drives them, and inventing a props object whose only member is `strings`
  // would be the one-prop surface this file's other rule exists to refuse.
  ItineraryHeaderIdentity: "takes no props: the store drives it, so the provider carries its words",
  ItineraryHeaderMeta: "takes no props: the store drives it, so the provider carries its words",
  ItinerarySegmentList: "takes no props: the store drives it, so the provider carries its words",
  ItinerarySubHeader: "takes no props: the store drives it, so the provider carries its words",
  ItineraryWaypointList: "takes no props: the store drives it, so the provider carries its words",
  LockedActionsButton: "its sentence comes from usePeerLockLabel, a hook it calls itself",
  // Both are mounted INSIDE `StudioProvider` by whoever mounts them, so the override seam is
  // already in the host's hands one level up. A prop here would be a second answer to the same
  // question, and the two would disagree the first time a host set both.
  MountayaStudio: "its override seam is the provider it is mounted inside",
  MountayaStudioViewer: "its override seam is the provider it is mounted inside",
  PeerLockTooltip: "its sentence comes from usePeerLockLabel, a hook it calls itself",
  SuggestForm: "takes no props: the store drives it, so the provider carries its words",
  ZoneForm: "takes no props: the store drives it, so the provider carries its words",
  ZoneSubHeader: "takes no props: the store drives it, so the provider carries its words",
};

/**
 * The props declaration a COMPONENT is annotated with, read as text.
 *
 * {@link propsDeclaration} guesses `<Name>Props` and is exported-only, which is right for the
 * styling rule: a hatch a consumer cannot name is a hatch this package did not promise. It is
 * wrong for the override rule: some surfaces take an interface under another name, and some take
 * one this package keeps to itself while still publishing the component.
 */
const annotatedProps = (name: string): string => {
  const file = declaredIn.get(name);
  if (file === undefined) {
    return "";
  }

  const source = withoutComments(file);
  const signature = new RegExp(
    String.raw`(?:export )?const ${name} = (?:memo\()?(?:function ${name}\()?\(?\s*\{[\s\S]*?\}: (\w+)\)`,
  ).exec(source);
  if (signature === null) {
    return "";
  }

  const opener = new RegExp(String.raw`^(?:export\s+)?interface\s+${signature[1]}[^{]*\{`, "m");
  const match = opener.exec(source);
  if (match === null) {
    return "";
  }

  const end = source.indexOf("\n}", match.index);

  return source.slice(match.index, end === -1 ? undefined : end);
};

const takesStrings = (name: string): boolean =>
  /(?:readonly\s+)?strings\?:/.test(annotatedProps(name));

describe("the design system stays an implementation choice", () => {
  /**
   * The one prop that may name a Mantine type, and why it is the only one.
   *
   * `theme` IS Mantine's: a consumer hands this package a `MantineThemeOverride` because the
   * studio is drawn with Mantine's components, and pretending otherwise would mean republishing
   * Mantine's whole theme type under another name. Everything else is a value a consumer already
   * knows how to spell: a size is `"sm"`, a spacing step is `"md"`, a tone is `"destructive"`.
   */
  const themeProps = new Set(["theme"]);

  test("no published component's props name a Mantine type", () => {
    // The design system is an implementation choice this package made (the package's own README
    // says why Mantine is a dependency rather than a peer). A published prop typed `MantineSize`
    // makes that choice part of the contract: a consumer's call site imports from `@mantine/core`
    // to pass a string, and the choice can never be revisited without a major.
    const offenders = publishedComponents().flatMap((name) => {
      const declaration = propsDeclaration(name) ?? "";
      const lines = declaration
        .split("\n")
        // Prose first. A declaration documents itself, and the one prop that legitimately takes
        // a Mantine type has to be able to say so, as do the paragraphs explaining which
        // Mantine types these props DO NOT take, which is most of what names one here.
        .filter((line) => !/^\s*(?:\/\*|\*|\/\/)/.test(line))
        .filter((line) => /\bMantine[A-Z]|\bStyleProp\b/.test(line))
        .filter((line) => !themeProps.has(/(\w+)\??:/.exec(line)?.[1] ?? ""));

      return lines.map((line) => `${name}: ${line.trim()}`);
    });

    expect(offenders).toEqual([]);
  });

  test("the reader that rule runs on finds real declarations", () => {
    // The control. A `propsDeclaration` that stopped matching would make the rule above pass
    // over empty strings, which is exactly how a convention gate goes quiet at full strength.
    const withDeclarations = publishedComponents().filter(
      (name) => (propsDeclaration(name) ?? "").length > 0,
    );

    expect(withDeclarations.length).toBeGreaterThan(8);
  });
});

describe("the per-surface strings override", () => {
  /** The components the package mounts itself, as the hook below reads them. */
  let mounted: ReadonlySet<string> = new Set();
  /** The published components whose module renders words, as the hook below reads them. */
  let speaking: readonly string[] = [];

  // Both walks read every module of the package, the first with several patterns over each.
  // They run here, once, and inside no case: the read of the whole tree is the suite's cost, and
  // on a loaded machine it outlasts the time one case has.
  beforeAll(() => {
    mounted = mountedByThePackage();
    speaking = speakingComponents();
  }, 120_000);

  test("every module resolves its words through the scoped fold", () => {
    const direct = files
      .filter((file) => withoutComments(file).includes("useStudioStrings()"))
      .map((file) => file.slice(SRC.length));

    // No caller. `headless/providers/studio.tsx` DECLARES the hook and the barrels republish it
    // for a host building their own surface; the fold reads the provider's words contexts itself.
    expect(direct).toEqual([]);
  });

  test("every declared scope names real sections", () => {
    // The positive control for every rule below: a tuple reader that matched nothing would make
    // all of them pass over an empty map.
    expect(scopes.size).toBeGreaterThan(100);

    const unknown = [...scopes].flatMap(([file, sections]) =>
      sections
        .filter((section) => !sectionNames.has(section))
        .map((section) => `${file}:${section}`),
    );

    expect(unknown).toEqual([]);
  });

  test.each([...scopes.keys()].map((file) => [file.slice(SRC.length), file] as const))(
    "%s scopes exactly the sections it and its parts render",
    (_name, file) => {
      const source = withoutComments(file);
      const own = [
        ...source.matchAll(/\bwords\.(\w+)\b/g),
        ...source.matchAll(/useStudioScopedStrings\(SECTIONS(?:, strings)?\)\.(\w+)\b/g),
      ]
        .flatMap((match) => match[1] ?? [])
        .filter((section) => sectionNames.has(section));

      const reached = [
        ...source.matchAll(/<([A-Z]\w*)[\s/>]/g),
        ...source.matchAll(/\bmemo\(([A-Z]\w*)\)/g),
      ]
        .flatMap((match) => match[1] ?? [])
        .flatMap((name) => {
          const target = declaredIn.get(name);

          return target === undefined || target === file ? [] : [...(scopes.get(target) ?? [])];
        });

      const expected = [...new Set([...own, ...reached])].sort();
      const declared = [...(scopes.get(file) ?? [])].sort();

      // Containment rather than equality in ONE direction: a module may reach further than this
      // walk can follow (through a lazy import, through a part mounted by a part), so a scope
      // wider than the walk proves is allowed. What is not allowed is a scope NARROWER than what
      // the module itself reads, which is an override a host writes that reaches nothing.
      for (const section of expected) {
        expect(
          declared,
          `${file.slice(SRC.length)} renders ${section} without scoping it`,
        ).toContain(section);
      }
    },
  );

  test("the surfaces a host mounts take a `strings` prop, and the rest do not", () => {
    expect(speaking.length).toBeGreaterThan(30);

    const hostPlaced = speaking.filter((name) => !mounted.has(name));
    const missing = hostPlaced.filter(
      (name) => !(name in withoutStringsProp) && !takesStrings(name),
    );
    const spurious = speaking.filter((name) => mounted.has(name) && takesStrings(name));

    expect(
      missing,
      "Nothing in this package mounts it, so a host does: give it `strings`, or list it in withoutStringsProp with the reason.",
    ).toEqual([]);
    expect(
      spurious,
      "This package places it, so its words come from the scope its parent provides rather than from a prop.",
    ).toEqual([]);
  });

  test("every listed exception is a surface a host really does mount", () => {
    // An entry naming a component that has since been renamed, deleted, or given a parent would
    // sit here forever excusing nothing.
    const hostPlaced = new Set(speaking.filter((name) => !mounted.has(name)));

    for (const name of Object.keys(withoutStringsProp)) {
      expect(hostPlaced, `${name} no longer needs an exception`).toContain(name);
    }
  });

  test("a surface that takes the prop carries it to what it mounts", () => {
    // The prop alone only reaches the surface's OWN words. Every one of these draws most of what
    // it says through parts that read their own copy, and a scope is the only thing those parts
    // can see. Passing the prop down would not type-check, because a surface's scope is the
    // union of its parts' and a union is not assignable to any one member of it.
    const taking = publishedComponents().filter(takesStrings);

    expect(taking.length).toBeGreaterThan(5);

    const unscoped = taking.filter((name) => {
      const file = declaredIn.get(name);

      // The host is the exception, and the only one: its `strings` is the PROVIDER's. It hands
      // the overrides to `StudioProvider`, which resolves them for the whole tree. A scope
      // beneath that would fold the same override a second time onto its own result.
      return (
        name !== "MountayaStudioHost" &&
        (file === undefined || !withoutComments(file).includes("<StudioStringsScope"))
      );
    });

    expect(unscoped).toEqual([]);
  });
});

describe("the grouped host props", () => {
  /**
   * Every member of every group, read off `rules/studioConfig.ts` rather than listed.
   *
   * A group is a CONSUMER-facing shape and `flatten()` is the one place it becomes the flat one
   * every component beneath the host takes. That mapping is total by claim (`MountayaStudioHost`
   * says so in the docblock over `flatten`, and says the claim is asserted here), and this test is
   * where it is asserted. A member added to a group with no line in `flatten` is a prop a consumer
   * can set that reaches nothing: it type-checks, it documents itself in the generated props table,
   * and it does absolutely nothing at runtime.
   */
  const GROUPS = [
    // The groups the host shares with `StudioProvider`, named because the host-only groups below
    // EXTEND them: a reader that only walked the host's own groups would miss every member a
    // headless consumer sets too, which is most of them.
    "StudioAppearanceConfig",
    "StudioBehaviorConfig",
    "StudioDataConfig",
    "StudioAssetsConfig",
    "StudioHostAppearanceConfig",
    "StudioHostBehaviorConfig",
    "StudioHostDataConfig",
    "StudioI18nConfig",
    "StudioPluginsConfig",
  ];

  /**
   * The member names an interface declares, read off a module's text with its comments taken
   * out. Nested types are skipped.
   */
  const membersOf = (source: string, name: string): string[] => {
    const opener = new RegExp(String.raw`^export interface ${name}[^{]*\{`, "m");
    const match = opener.exec(source);
    if (match === null) {
      return [];
    }

    const end = source.indexOf("\n}", match.index);
    const body = source.slice(match.index, end === -1 ? undefined : end);

    return [...body.matchAll(/^ {2}(?:readonly )?(\w+)\??:/gm)].flatMap(
      (member) => member[1] ?? [],
    );
  };

  const config = withoutComments(join(SRC, "rules", "studioConfig.ts"));
  const host = withoutComments(join(SRC, "host", "components", "MountayaStudioHost.tsx"));

  /** The body of `flatten`, which is where a grouped member becomes a flat one. */
  const flattenBody = (): string => {
    const opened = host.indexOf("const flatten = ({");

    return opened === -1 ? "" : host.slice(opened, host.indexOf("\n});", opened));
  };

  test("every group member is unpacked by flatten", () => {
    const body = flattenBody();

    // The control. A reader that stopped matching (`flatten` renamed, the interfaces moved)
    // would make the assertion below pass over nothing at all.
    expect(body.length).toBeGreaterThan(500);

    const declared = GROUPS.flatMap((group) =>
      membersOf(config, group).map((member) => [group, member] as const),
    );

    expect(declared.length).toBeGreaterThan(30);

    const orphans = declared
      // `children` is the one member every group type inherits nothing about: it is on the host's
      // own props, flat, and `flatten` passes it straight through.
      .filter(([, member]) => !new RegExp(String.raw`\b${member}[,:]`).test(body))
      .map(([group, member]) => `${group}.${member}`);

    expect(
      orphans,
      "A grouped member with no line in flatten() is a prop a consumer can set that reaches nothing.",
    ).toEqual([]);
  });

  test("the reader finds a member that is NOT in flatten", () => {
    // The positive control for the rule above, and the reason it is a separate test: a matcher
    // loose enough to accept everything would report zero orphans over a real defect. A name no
    // group declares must not be found in the body.
    expect(/\bnotAGroupMemberAtAll[,:]/.test(flattenBody())).toBe(false);
  });

  test("every group named here is a real interface", () => {
    // The freshness half. A group renamed or deleted would leave an entry asserting nothing,
    // which is how the whole rule goes quiet at full strength.
    for (const group of GROUPS) {
      expect(membersOf(config, group).length, `${group} declares no members`).toBeGreaterThan(0);
    }
  });
});
