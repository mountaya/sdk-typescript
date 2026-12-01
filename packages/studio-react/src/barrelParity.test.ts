import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * What each entry point of this package publishes, and what it costs to reach it.
 *
 * The entries are different kinds of promise. `./headless` and `./map` are renderer-free and
 * MIRRORED on the root, so a consumer who wants the components and the hooks imports from one
 * place. `./video`, `./embed`, `./import` and `./copilot` are the opposite: each is a surface a
 * HOST mounts, each reaches something most sessions never use, and the root must not name any of
 * them.
 * `./testing` is fixtures.
 *
 * Every rule below is about a way that arrangement fails silently. A name that means one thing
 * through the root and another through a subpath is a trap a consumer walks into once and never
 * forgets. A mirror that drifts is a name a consumer can import from one entry this week and not
 * the next. And a root barrel that grows one re-export from `./video` puts a muxer in the graph
 * of everyone who mounts a segment list, with nothing about the source looking wrong.
 */

const SRC = join(import.meta.dirname, ".");
const ROOT = join(SRC, "..");

/** Every entry point's barrel, derived from `exports` so a new entry joins every rule below. */
const BARRELS = Object.keys(packageJson.exports)
  .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
  .map((subpath) => ({
    barrel: join(SRC, subpath === "." ? "index.ts" : `${subpath.slice(2)}/index.ts`),
    subpath,
  }));

/** The opt-in entries the root may not reach, and the reason each is opt-in. */
const optInSubpaths: Readonly<Record<string, string>> = {
  "./copilot": "the co-pilot reaches a markdown renderer and a syntax highlighter",
  "./embed": "the embed wizard reaches a syntax highlighter",
  "./import": "the import flow reaches a dropzone",
  "./video": "the video wizard reaches a recorder and a muxer",
};

/** The two entries the root republishes whole. */
const MIRRORED_SUBPATHS = ["./headless", "./map"];

/** parse reads a barrel into a SourceFile: syntax only, which is all an export list needs. */
const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);

interface Exported {
  /**
   * Whether the declaration that republishes the name is `export type { ... } from`, which
   * emits nothing. A `type` modifier on one name of a declaration that is not leaves the
   * declaration, and the module it names, in the emitted barrel.
   */
  readonly erased: boolean;
  readonly kind: "type" | "value";
  readonly specifier: string;
}

/** Every name a barrel re-exports, with its kind and the specifier it came through. */
const reExports = (source: ts.SourceFile): ReadonlyMap<string, Exported> => {
  const names = new Map<string, Exported>();

  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      continue;
    }

    for (const element of statement.exportClause.elements) {
      names.set(element.name.text, {
        erased: statement.isTypeOnly,
        kind: statement.isTypeOnly || element.isTypeOnly ? "type" : "value",
        specifier: statement.moduleSpecifier.text,
      });
    }
  }

  return names;
};

/**
 * The types a hook's signature names out of its own module: every interface or type alias the
 * module declares that the parameters or the return annotation of the function bound to `hook`
 * reference, at any depth of a type argument. Syntax only, so a type the checker would infer for
 * an unannotated return is not among them.
 */
const signatureTypes = (source: ts.SourceFile, hook: string): readonly string[] => {
  const declared = new Set<string>();
  let signature: ts.SignatureDeclaration | undefined;

  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      declared.add(statement.name.text);
    } else if (ts.isFunctionDeclaration(statement) && statement.name?.text === hook) {
      signature = statement;
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const bound = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === hook &&
          bound !== undefined &&
          (ts.isArrowFunction(bound) || ts.isFunctionExpression(bound))
        ) {
          signature = bound;
        }
      }
    }
  }

  const named = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isTypeReferenceNode(node) &&
      ts.isIdentifier(node.typeName) &&
      declared.has(node.typeName.text)
    ) {
      named.add(node.typeName.text);
    }

    ts.forEachChild(node, visit);
  };

  for (const annotation of [
    ...(signature?.parameters ?? []).map((parameter) => parameter.type),
    signature?.type,
  ]) {
    if (annotation !== undefined) {
      visit(annotation);
    }
  }

  return [...named];
};

/** modulePath answers the source module a relative specifier of `from` names, if one stands. */
const modulePath = (from: string, specifier: string): string | undefined => {
  const stem = join(dirname(from), specifier.replace(/\.js$/, ""));

  return [`${stem}.tsx`, `${stem}.ts`].find((candidate) => existsSync(candidate));
};

/**
 * declaringModule answers the module a name of `barrel` is declared in: the module its export
 * names, read through a barrel that export names in turn, as the root's mirror of `./headless`
 * and of `./map` does.
 */
const declaringModule = (barrel: string, name: string): string | undefined => {
  const exported = reExports(parse(barrel)).get(name);
  const target = exported === undefined ? undefined : modulePath(barrel, exported.specifier);

  return target?.endsWith(`${sep}index.ts`) === true ? declaringModule(target, name) : target;
};

/**
 * The types of this package a declaration names, at any depth: every interface or type alias a
 * member of `name` references, declared in `module` or imported into it through a relative
 * specifier, and every one those name in turn. Each is answered with the module that declares
 * it, relative to `src`.
 *
 * Syntax only, as every rule of this suite is. A type another package publishes is that
 * package's to name, and a name reached through a qualified name or an indexed access is the
 * name on its left.
 */
const packageTypesNamedBy = (module: string, name: string): ReadonlyMap<string, string> => {
  const named = new Map<string, string>();

  const walk = (file: string, declaredName: string): void => {
    const source = parse(file);
    const declared = new Map<string, ts.Node>();
    const imported = new Map<string, { name: string; specifier: string }>();

    for (const statement of source.statements) {
      if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
        declared.set(statement.name.text, statement);
      } else if (
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.importClause?.namedBindings !== undefined &&
        ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        for (const element of statement.importClause.namedBindings.elements) {
          imported.set(element.name.text, {
            name: (element.propertyName ?? element.name).text,
            specifier: statement.moduleSpecifier.text,
          });
        }
      }
    }

    const reach = (target: string, targetName: string): void => {
      if (named.has(targetName)) {
        return;
      }

      named.set(targetName, target.slice(SRC.length + 1));
      walk(target, targetName);
    };

    const visit = (node: ts.Node): void => {
      const reference = ts.isTypeReferenceNode(node)
        ? node.typeName
        : ts.isExpressionWithTypeArguments(node)
          ? node.expression
          : undefined;

      if (reference !== undefined && ts.isIdentifier(reference)) {
        const origin = imported.get(reference.text);
        if (declared.has(reference.text)) {
          reach(file, reference.text);
        } else if (origin?.specifier.startsWith(".")) {
          const target = modulePath(file, origin.specifier);
          if (target !== undefined) {
            reach(target, origin.name);
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    const declaration = declared.get(declaredName);
    if (declaration !== undefined) {
      visit(declaration);
    }
  };

  walk(module, name);
  named.delete(name);

  return named;
};

/**
 * Published components whose props no published type names yet, each with the change that
 * names them. The list only shrinks: an entry whose component names its props is refused.
 */
const awaitingNamedProps: Readonly<Record<string, string>> = {};

/**
 * componentProps reads what the first parameter of each component `name` declares in `module`
 * is typed by: a component, or each part of an object of components, as `[label, type]` where
 * `type` is the referenced name, `"inline"` for a literal, or nothing for a component that takes
 * no props. A compound is an object of components or a component with its parts assigned to it
 * (`Object.assign(Root, { Part })`), and a component typed on its binding (`const X: FC<P>`) is
 * typed by `P`.
 */
const componentProps = (
  module: string,
  name: string,
): ReadonlyArray<readonly [string, string | undefined]> => {
  const source = parse(module);
  const declarations = new Map<string, ts.Expression>();
  const annotations = new Map<string, ts.TypeNode>();

  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined) {
          declarations.set(declaration.name.text, declaration.initializer);
          if (declaration.type !== undefined) {
            annotations.set(declaration.name.text, declaration.type);
          }
        }
      }
    }
  }

  /** The function a component's initializer is, past a `memo(…)` or `forwardRef(…)` around it. */
  const functionOf = (expression: ts.Expression): ts.SignatureDeclaration | undefined => {
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
      return expression;
    }

    const [wrapped] = ts.isCallExpression(expression) ? expression.arguments : [];

    return wrapped === undefined ? undefined : functionOf(wrapped);
  };

  /** The name a type node references, `"inline"` for any other type. */
  const named = (type: ts.TypeNode): string =>
    ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) ? type.typeName.text : "inline";

  /** What the component bound to `binding` takes, read off its binding's annotation first. */
  const typeOf = (binding: string, expression: ts.Expression): string | undefined => {
    const annotated = annotations.get(binding);
    const [props] =
      annotated !== undefined && ts.isTypeReferenceNode(annotated)
        ? (annotated.typeArguments ?? [])
        : [];
    if (props !== undefined) {
      return named(props);
    }

    const parameter = functionOf(expression)?.parameters[0]?.type;

    return parameter === undefined ? undefined : named(parameter);
  };

  /** Each component of an object literal of parts, labelled under `name`. */
  const partsOf = (
    parts: ts.ObjectLiteralExpression,
  ): ReadonlyArray<readonly [string, string | undefined]> =>
    parts.properties.flatMap((property) => {
      const binding =
        ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)
          ? property.initializer.text
          : ts.isShorthandPropertyAssignment(property)
            ? property.name.text
            : undefined;
      const part = binding === undefined ? undefined : declarations.get(binding);

      return binding === undefined || part === undefined || functionOf(part) === undefined
        ? []
        : [[`${name}.${property.name?.getText(source)}`, typeOf(binding, part)] as const];
    });

  const initializer = declarations.get(name);
  if (initializer === undefined) {
    return [];
  }

  if (ts.isObjectLiteralExpression(initializer)) {
    return partsOf(initializer);
  }

  // `Object.assign(Root, { Part })`: the root is a component, and each part is one too.
  if (
    ts.isCallExpression(initializer) &&
    initializer.expression.getText(source) === "Object.assign"
  ) {
    const [root, parts] = initializer.arguments;
    const rootBinding = root !== undefined && ts.isIdentifier(root) ? root.text : undefined;
    const rootComponent = rootBinding === undefined ? undefined : declarations.get(rootBinding);

    return [
      ...(rootBinding === undefined ||
      rootComponent === undefined ||
      functionOf(rootComponent) === undefined
        ? []
        : [[name, typeOf(rootBinding, rootComponent)] as const]),
      ...(parts !== undefined && ts.isObjectLiteralExpression(parts) ? partsOf(parts) : []),
    ];
  }

  return functionOf(initializer) === undefined ? [] : [[name, typeOf(name, initializer)] as const];
};

describe("@mountaya/studio-react barrel parity", () => {
  for (const { barrel, subpath } of BARRELS) {
    it(`keeps the ${subpath} barrel a pure list of named re-exports`, () => {
      // Every rule below reads named re-export declarations and nothing else, so a local
      // declaration or an `export *` slipped into a barrel would be invisible to all of them.
      const source = parse(barrel);

      for (const statement of source.statements) {
        const named =
          ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier !== undefined &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.exportClause !== undefined &&
          ts.isNamedExports(statement.exportClause);

        expect(named, statement.getText(source)).toBe(true);
      }
    });
  }

  it("covers every entry point the package publishes", () => {
    // The derivation's own control. `BARRELS` drives every rule above and below, so a filter
    // that over-matched would empty the loop and turn the whole suite green in one line.
    expect(BARRELS.length).toBeGreaterThan(3);
    expect(BARRELS.map(({ subpath }) => subpath)).toContain(".");
    expect(
      BARRELS.filter(({ barrel }) => !existsSync(barrel)).map(({ subpath }) => subpath),
    ).toEqual([]);

    // And the two hand-written lists, held to the same standard: a subpath named in either that
    // is not a published entry asserts nothing at all.
    for (const subpath of [...Object.keys(optInSubpaths), ...MIRRORED_SUBPATHS]) {
      expect(
        BARRELS.map((entry) => entry.subpath),
        `${subpath} is classified but is not a published subpath`,
      ).toContain(subpath);
    }
  });

  it("keeps the root off every opt-in entry", () => {
    // The rule the opt-in entries ARE. `exports` is a bundling boundary and nothing else, so it
    // holds only while the root refuses to reach across it: one re-export here and the recorder,
    // the highlighter and the dropzone are all in the graph of a consumer who mounted a segment
    // list.
    //
    // Asserted on the SPECIFIER prefix rather than on the names, because the failure is a module
    // reached rather than a name republished: `export { X } from "./video/y.js"` is the same
    // mistake whether or not `X` is also on `./video`.
    //
    // A declaration that is `export type { ... } from` reaches no module: it emits nothing. It
    // is how the root names a type its own host's props take out of a module an opt-in entry
    // publishes too, which the rule on the host's props below asks of it.
    const root = parse(join(SRC, "index.ts"));
    const underOptIn = [...reExports(root).values()].filter((exported) =>
      Object.keys(optInSubpaths).some((subpath) => exported.specifier.startsWith(`${subpath}/`)),
    );
    const reached = underOptIn
      .filter((exported) => !exported.erased)
      .map((exported) => exported.specifier);

    expect(new Set(reached).size, Object.values(optInSubpaths).join("; ")).toBe(0);
    expect(underOptIn.filter((exported) => exported.kind === "value")).toEqual([]);

    // An opt-in entry may publish a surface whose module sits outside its own directory, as
    // `./copilot` publishes the co-pilot's panel from beside the rest of the agent's surfaces. A
    // prefix reads nothing there, so each opt-in barrel's modules are resolved, and the root
    // reaches none of them for a value.
    const resolvedFrom = (barrel: string, specifier: string): string =>
      join(dirname(barrel), specifier);
    const rootValues = new Set(
      [...reExports(root).values()]
        .filter((exported) => !exported.erased)
        .map((exported) => resolvedFrom(join(SRC, "index.ts"), exported.specifier)),
    );
    const shared = Object.keys(optInSubpaths).flatMap((subpath) => {
      const barrel = join(SRC, `${subpath.slice(2)}/index.ts`);

      return [...reExports(parse(barrel)).values()]
        .map((exported) => resolvedFrom(barrel, exported.specifier))
        .filter((module) => rootValues.has(module))
        .map((module) => `${subpath}: ${module.slice(SRC.length + 1)}`);
    });
    expect(shared, Object.values(optInSubpaths).join("; ")).toEqual([]);

    // The scan's control: the root DOES reach the mirrored entries, so a prefix test that
    // stopped matching would report both as empty rather than only the opt-in ones.
    const mirrored = [...reExports(root).values()].filter((exported) =>
      MIRRORED_SUBPATHS.some((subpath) => exported.specifier.startsWith(`${subpath}/`)),
    );
    expect(mirrored.length).toBeGreaterThan(20);
  });

  for (const subpath of MIRRORED_SUBPATHS) {
    it(`mirrors every name ${subpath} publishes onto the root`, () => {
      // A mirror that drifts is worse than no mirror: a consumer imports a name from the root,
      // it disappears there in the next release because somebody added it to the subpath only,
      // and nothing in either file looks wrong. Derived in both directions rather than listed.
      const root = reExports(parse(join(SRC, "index.ts")));
      const entry = reExports(parse(join(SRC, `${subpath.slice(2)}/index.ts`)));

      expect(entry.size).toBeGreaterThan(20);

      const missing = [...entry.keys()].filter((name) => !root.has(name)).sort();
      expect(
        missing,
        `${subpath} publishes these and the root does not. Mirror them, or take them off ${subpath}.`,
      ).toEqual([]);

      // And the kinds agree, so a value republished as a type fails here rather than at a
      // consumer's call site.
      const divergent = [...entry.entries()]
        .filter(([name, exported]) => root.get(name)?.kind !== exported.kind)
        .map(([name]) => name)
        .sort();
      expect(divergent).toEqual([]);
    });
  }

  it("publishes the cache binding from ./headless, where a host with no design system reads it", () => {
    // A headless host persists through the same cache seam as the assembled one. Published
    // from the root alone, the binding sits behind the entry that brings Mantine and the
    // renderer, so such a host writes the seam again by hand and keeps it in step with this
    // one for good.
    const entry = reExports(parse(join(SRC, "headless/index.ts")));

    for (const name of ["createStudioCache", "useStudioCache", "useStudioResourceKey"]) {
      expect(entry.get(name)?.kind, `${name} is not a value of ./headless`).toBe("value");
    }
  });

  it("gives every name one meaning, whichever entry point it is reached through", () => {
    // The failure this package is uniquely exposed to, since the hooks and the components share
    // it: one name meaning a component on the root and a hook's return model on `./headless`
    // (`SegmentList` and its model, say) is a trap a consumer walks into once. The models carry a
    // `Model` suffix for exactly this reason.
    //
    // Compared by the module the name resolves THROUGH, normalised across depths: the root
    // reaches `./headless/index.js` where `./headless` reaches its own modules, so the mirror is
    // read as agreement rather than as two declarations.
    const byName = new Map<string, { entry: string; specifier: string }[]>();

    for (const { barrel, subpath } of BARRELS) {
      for (const [name, exported] of reExports(parse(barrel))) {
        const specifier = MIRRORED_SUBPATHS.some((mirror) =>
          exported.specifier.startsWith(`${mirror}/`),
        )
          ? "mirror"
          : join(dirname(barrel), exported.specifier);
        byName.set(name, [...(byName.get(name) ?? []), { entry: subpath, specifier }]);
      }
    }

    const divergent = [...byName.entries()]
      .filter(([, places]) => {
        const resolved = places.filter((place) => place.specifier !== "mirror");

        return new Set(resolved.map((place) => place.specifier)).size > 1;
      })
      .map(([name, places]) => `${name}: ${places.map((place) => place.entry).join(" vs ")}`)
      .sort();

    expect(byName.size).toBeGreaterThan(100);
    expect(divergent, "Publish one declaration under both names, or rename one of them.").toEqual(
      [],
    );
  });

  it("publishes no hook of an opt-in entry's own provider without that provider", () => {
    // An opt-in entry is a surface a host mounts whole, and a hook that reads a context throws
    // outside it. Published from an entry whose surface takes no children and which keeps the
    // provider to itself, such a hook is one a consumer's call can only throw from: nothing
    // they can mount provides it. So a hook leaves a provider module of the entry's own with
    // the provider beside it, or it does not leave.
    //
    // Held on the opt-in entries alone. The root's hooks read contexts the studio's host
    // provides around a consumer's own tree, which is a provider a consumer mounts under
    // another name.
    const unprovided: string[] = [];
    let provided = 0;

    for (const subpath of Object.keys(optInSubpaths)) {
      const values = [...reExports(parse(join(SRC, `${subpath.slice(2)}/index.ts`))).entries()]
        .filter(([, exported]) => exported.kind === "value")
        .filter(([, exported]) => exported.specifier.startsWith("./providers/"));

      for (const [name, exported] of values) {
        if (!/^use[A-Z]/.test(name)) {
          continue;
        }

        const withProvider = values.some(
          ([other, beside]) =>
            beside.specifier === exported.specifier && other.endsWith("Provider"),
        );
        if (withProvider) {
          provided += 1;
        } else {
          unprovided.push(`${subpath}: ${name} (${exported.specifier})`);
        }
      }
    }

    expect(
      unprovided,
      "Publish the provider beside its hook, or take the hook off the entry.",
    ).toEqual([]);

    // The scan's control: an entry does publish a hook with its provider, so a filter that
    // matched no provider module at all would not read as agreement.
    expect(provided).toBeGreaterThan(0);
  });

  it("publishes the props type beside each component of an opt-in entry", () => {
    // A consumer who wraps one of these surfaces names its props: a field of their own state,
    // a wrapper's signature. `ComponentProps<typeof X>` reaches the type and names nothing, and
    // an entry that publishes some of its props types and not the rest leaves a reader to find
    // out which by trying. So a component that declares `<Name>Props` in its module is
    // published with it.
    //
    // Read off each module's own text: the type is declared there or it is not, and no export
    // of the barrel says which.
    const unnamed: string[] = [];
    let paired = 0;

    for (const subpath of Object.keys(optInSubpaths)) {
      const barrel = join(SRC, `${subpath.slice(2)}/index.ts`);
      const published = reExports(parse(barrel));

      for (const [name, exported] of published) {
        if (exported.kind !== "value" || !/^[A-Z][a-z]/.test(name)) {
          continue;
        }

        const stem = join(dirname(barrel), exported.specifier.replace(/\.js$/, ""));
        const module = [`${stem}.tsx`, `${stem}.ts`].find((candidate) => existsSync(candidate));
        if (module === undefined) {
          continue;
        }

        const declares = new RegExp(`^(?:export )?(?:interface|type) ${name}Props\\b`, "m").test(
          readFileSync(module, "utf8"),
        );
        if (!declares) {
          continue;
        }

        if (published.get(`${name}Props`)?.kind === "type") {
          paired += 1;
        } else {
          unnamed.push(`${subpath}: ${name}Props`);
        }
      }
    }

    expect(
      unnamed.sort(),
      "Publish each props type from the entry that publishes its component.",
    ).toEqual([]);

    // The scan's control: a walk that resolved no module would pair nothing and report nothing.
    expect(paired).toBeGreaterThan(3);
  });

  it("publishes each type a hook's signature names out of the hook's own module", () => {
    // A consumer who wraps a hook names what it takes and what it answers: an options object
    // built ahead of the call, a field that holds the answer. `Parameters<typeof useX>` reaches
    // the type and names nothing. So a type a published hook's parameters or return annotation
    // name, declared in the hook's module, is published from the entry that publishes the hook.
    //
    // Held on the subpath entries. The root mirrors two of them whole, and what else it
    // publishes is held by the mirror rule above.
    const unnamed: string[] = [];
    let named = 0;

    for (const { barrel, subpath } of BARRELS) {
      if (subpath === ".") {
        continue;
      }

      const published = reExports(parse(barrel));

      for (const [name, exported] of published) {
        if (exported.kind !== "value" || !/^use[A-Z]/.test(name)) {
          continue;
        }

        const stem = join(dirname(barrel), exported.specifier.replace(/\.js$/, ""));
        const module = [`${stem}.tsx`, `${stem}.ts`].find((candidate) => existsSync(candidate));
        if (module === undefined) {
          continue;
        }

        for (const type of signatureTypes(parse(module), name)) {
          if (published.get(type)?.kind === "type") {
            named += 1;
          } else {
            unnamed.push(`${subpath}: ${type} (${name})`);
          }
        }
      }
    }

    expect(
      unnamed.sort(),
      "Publish each type from the entry that publishes the hook whose signature names it.",
    ).toEqual([]);

    // The scan's control: a walk that found no hook's declaration would name nothing.
    expect(named).toBeGreaterThan(3);
  });

  it("publishes the companion type of each surface the root publishes", () => {
    // The two rules above, held on the root for everything it publishes: a component that
    // declares `<Name>Props` in its module is published with it, and so is each type a hook's
    // signature names out of the hook's own module. A host that wraps `SegmentList` or holds
    // what `useAgentThreads` answers names the type, and `ComponentProps<typeof X>` names
    // nothing. A name the root mirrors is read in the module its entry publishes it from. No
    // surface is exempt: a type its module keeps private is exported there and published here.
    const barrel = join(SRC, "index.ts");
    const published = reExports(parse(barrel));
    const unnamed: string[] = [];
    let named = 0;
    let agentSurfaces = 0;

    for (const [name, exported] of published) {
      if (exported.kind !== "value") {
        continue;
      }

      const module = declaringModule(barrel, name);
      if (module === undefined) {
        continue;
      }

      const companions = /^use[A-Z]/.test(name)
        ? signatureTypes(parse(module), name)
        : new RegExp(`^(?:export )?(?:interface|type) ${name}Props\\b`, "m").test(
              readFileSync(module, "utf8"),
            )
          ? [`${name}Props`]
          : [];

      for (const type of companions) {
        if (published.get(type)?.kind === "type") {
          named += 1;
          agentSurfaces += exported.specifier.startsWith("./agent/") ? 1 : 0;
        } else {
          unnamed.push(`${type} (${name})`);
        }
      }
    }

    expect(
      unnamed.sort(),
      "Publish each type from the root, beside the surface that names it.",
    ).toEqual([]);

    // The scan's controls: a walk that resolved no module would name nothing, and one that
    // stopped following a mirrored entry would name no hook of `./headless`.
    expect(named).toBeGreaterThan(40);
    expect(agentSurfaces).toBeGreaterThan(1);
    expect(declaringModule(barrel, "useStudioDispatch")).toBe(
      join(SRC, "headless", "hooks", "useStudioDispatch.ts"),
    );
  });

  it("names the props of every component an entry publishes by a type that entry publishes", () => {
    // A consumer who wraps a published component names its props, and a props type written as a
    // literal in the signature is one `ComponentProps<typeof X>` reaches and nothing names. A
    // compound holds each part to the same rule. A component of an entry other than the root is
    // labelled with its entry.
    const unnamed: string[] = [];
    let named = 0;

    for (const { barrel, subpath } of BARRELS) {
      const published = reExports(parse(barrel));

      for (const [name, exported] of published) {
        const module =
          exported.kind === "value" && /^[A-Z][a-z]/.test(name)
            ? declaringModule(barrel, name)
            : undefined;
        if (module === undefined) {
          continue;
        }

        for (const [label, type] of componentProps(module, name)) {
          if (type === undefined) {
            continue;
          }

          if (type !== "inline" && published.get(type)?.kind === "type") {
            named += 1;
          } else {
            unnamed.push(subpath === "." ? label : `${subpath} ${label}`);
          }
        }
      }
    }

    expect(
      unnamed.filter((label) => !(label in awaitingNamedProps)).sort(),
      "Declare `<Name>Props` beside the component and publish it from the root.",
    ).toEqual([]);
    expect(
      Object.keys(awaitingNamedProps).filter((label) => !unnamed.includes(label)),
      "Each of these names its props now: remove it from awaitingNamedProps.",
    ).toEqual([]);

    // The scan's control: a reader that resolved no component would name nothing.
    expect(named).toBeGreaterThan(40);
  });

  it("publishes each type of the package the host's props name, at any depth", () => {
    // A host builds a group of the host's props ahead of the call: a constant at module scope,
    // so the object is one identity across renders, or a field of its own configuration. It
    // names the type to do it, and `MountayaStudioHostProps["assets"]` reaches the type with
    // `undefined` beside it and names nothing. So every type of this package a member of the
    // host's props names is published from the root, the type of a group's own member
    // included: the README's tables print each of them by name.
    const barrel = join(SRC, "index.ts");
    const published = reExports(parse(barrel));
    const host = published.get("MountayaStudioHostProps");
    const module = host === undefined ? undefined : modulePath(barrel, host.specifier);

    expect(module, "the root publishes MountayaStudioHostProps from a module").toBeDefined();

    const named = packageTypesNamedBy(module ?? "", "MountayaStudioHostProps");
    const unnamed = [...named]
      .filter(([type]) => !published.has(type))
      .map(([type, declaredIn]) => `${type} (${declaredIn})`)
      .sort();

    expect(
      unnamed,
      "Publish each type from the root, beside the host whose props name it.",
    ).toEqual([]);

    // The walk's control: it reaches a group, a member of a group, and a type two modules away.
    expect(named.get("StudioAssetsConfig")).toBe(join("rules", "studioConfig.ts"));
    expect(named.has("ImportRoutingGuidePictures")).toBe(true);
    expect(named.size).toBeGreaterThan(10);
  });

  describe("the built artifact", () => {
    beforeAll(() => {
      if (!existsSync(join(ROOT, "dist", "index.js"))) {
        execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
      }
    }, 180_000);

    /**
     * What the root's EAGER graph must never reach.
     *
     * Each of these is heavy and each serves one surface: a dropzone for the import flow, a
     * markdown renderer and a syntax highlighter for the co-pilot's transcript, a recorder and a
     * muxer for the video wizard, a PDF renderer for the printed directions. Some are reached only through entry points of their own and the
     * others sit behind `lazy()`, and the difference between those two arrangements is invisible
     * in the source: a static import added anywhere in the chain undoes either one, and nothing
     * fails. A name is matched with its subpaths, and a scope with every package in it.
     *
     * `@mantine/dates` is not on this list because `lazyPeers.test.ts` holds it, with the `dayjs`
     * it brings. `DateTimeInput` is the date field of a zone's window and of a waypoint, which the
     * assembled studio mounts, so its calendar cannot leave for an entry of its own: the control
     * keeps its type and loads the calendar in a chunk of its own when the field mounts. That gate
     * reads every entry's eager graph and the one source module allowed to import the library,
     * which a walk from the root alone cannot do.
     *
     * Followed through relative specifiers only, and only the STATIC half: what is behind an
     * `import()` is a second request, which is the whole point of putting it there.
     */
    const HEAVY = [
      "@mantine/code-highlight",
      "@mantine/dropzone",
      "@mountaya/elements/video",
      "@react-pdf",
      "@shikijs",
      "mediabunny",
      "react-markdown",
      "remark-gfm",
      "shiki",
    ];

    /** isHeavy reports whether `specifier` names a heavy package, itself or one of its subpaths. */
    const isHeavy = (specifier: string): boolean =>
      HEAVY.some((name) => specifier === name || specifier.startsWith(`${name}/`));

    it("reads a heavy package through any of its subpaths", () => {
      // The matcher's control: a subpath of a heavy package, or a package of a heavy scope, is
      // the same library reached another way.
      expect(
        ["shiki/core", "@shikijs/langs", "remark-gfm", "@mantine/code-highlight"].filter(
          (specifier) => !isHeavy(specifier),
        ),
      ).toEqual([]);
      expect(isHeavy("shikijs-lite")).toBe(false);
    });

    it("keeps the root's eager graph off every heavy library", () => {
      const graph = new Set<string>();

      const walk = (file: string): void => {
        if (graph.has(file) || !existsSync(file)) {
          return;
        }
        graph.add(file);

        const source = readFileSync(file, "utf8");
        // With its names or without: a chunk loaded for what it loads is `import "./chunk.js"`.
        for (const match of source.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g)) {
          const specifier = match[1] ?? "";

          expect(isHeavy(specifier), `${file} reaches ${specifier} eagerly`).toBe(false);
          if (specifier.startsWith(".")) {
            walk(join(dirname(file), specifier));
          }
        }
      };

      walk(join(ROOT, "dist", "index.js"));

      // A positive control: an entry resolving to nothing satisfies every assertion above.
      expect(graph.size).toBeGreaterThan(1);
    });
  });
});
