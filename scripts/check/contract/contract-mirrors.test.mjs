import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import { entryPoints, packageDirs, resolveSpecifier } from "../../lib/publicSurface.mjs";

/**
 * Where `@mountaya/studio` restates the contract, the restatement is tied to what it restates.
 *
 * The studio validates what a model or a person sends before a request is built from it, so its
 * tool contracts carry copies of the contract's facts: the members of an enum, the length of a
 * name, the pattern of a token. The generated layer in `@mountaya/client` holds the facts it can
 * express as types, and every copy of one is a place the two can disagree. They do not disagree
 * loudly. A list short of a member refuses a value the server accepts, and the refusal reads as
 * the caller's mistake; a bound restated in two places moves in one of them.
 *
 * ## A zod enum over a generated vocabulary is tied to it both ways
 *
 * A generated vocabulary is a union of string literals a `*.gen.ts` module of `@mountaya/client`
 * declares. A studio `z.enum` mirrors one when its members and the vocabulary's share at least two
 * and one set holds the other: equal, a subset (a list short of members the contract declares),
 * or a superset (a vocabulary the studio widens with codes of its own). The members are read
 * wherever they are declared: in place, in a record or a tuple beside the schema, or behind an
 * import.
 *
 * A mirror is tied both ways when its members come from an object literal whose declared type
 * (an annotation or a `satisfies`) keys every member by a type named from `@mountaya/client`, T:
 * `{ [K in T]: K }` when the enum reads the literal's values, and that, another mapped type over T
 * or a `Record<T, …>` when it reads the keys. The key type refuses a missing member, the literal's
 * own freshness refuses an extra one, and a value typed by its own key refuses one that repeats
 * another member, so `tsc` fails at the declaration in every direction. T is the client's type,
 * string literals of the studio's own, or a union of them, and nothing wider: `T | string`, a
 * template literal or a generic's answer admits keys the vocabulary does not declare, and an
 * extra member compiles. The one generic read is `Exclude<T, L>` with L string literals alone:
 * a mirror that is a stated subset is tied to every member but the ones its declaration names.
 * Read for its values, a `Record<T, T>` accepts `PEAK: "PASS"` and the
 * enum loses PEAK; an optional key (`?:`) refuses no missing member; and a remapped one (`as`)
 * can filter the keys it maps. None of them ties.
 * The one-way forms this replaces are `satisfies z.ZodType<T>` on the schema and
 * `satisfies readonly T[]` on a tuple: each proves its members are values of the vocabulary, and
 * says nothing about the values it lacks. A cast (`as Record<…>`) switches the freshness off, so
 * it ties nothing.
 *
 * ## A bound in a tool contract is read from a declaration
 *
 * In a `contracts/` module, a `.min`, `.max`, `.length`, `.gt`, `.gte`, `.lt`, `.lte`,
 * `.multipleOf` or `.regex` takes a named constant or a schema declared once, never a number or
 * a pattern written in place. Zero and one are exempt: they state emptiness or a sign (a
 * non-empty list, a non-negative number, a fraction), which no contract moves. Everything else is
 * a fact some contract states, and a fact written in place is a fact that can be written twice.
 *
 * Beside it, an anchored pattern (one that starts with `^` and ends with `$`, the shape a value
 * is validated against) is written in one studio module: an anchored pattern written in two
 * modules is two facts nothing holds together.
 *
 * A named bound is then followed to its declaration, and a field bounded to one number is
 * bounded through one declaration. `samples` capped at fifty through one constant in one contract
 * and through a second constant in another is one bound held twice, and it moves in one of them. The field is the signal, because the number alone is none: a name of thirty
 * characters and a list of thirty amenities are two facts that agree by coincidence, and a rule
 * on the value would report every such pair. So the pass reads every studio module, keys each
 * bound by the schema field it sits in, the method and the number, and fails a key two
 * declarations answer. An alias is its target's declaration, and a bound the walk cannot read as
 * a number (a computed one) is counted and left alone.
 *
 * Two constants holding one bound under two field names stay out of reach, as does a constant
 * that disagrees with the contract's own value: that one is `contract-checkout.test.mjs`'s
 * question, which reads the sibling checkout this gate does not.
 *
 * ## The agent-visible registry leaves room under the manifest's bound
 *
 * A run's `client_tools` and its `server_tools` are each at most 256 items
 * (`AgentRunCreateParams`, and `AgentManifestUpdateInput` for a mid-run update), and the contract
 * places that bound above the whole agent-visible client registry. The studio does not refuse a
 * longer list locally: SPEC §1's rule that the local check is the prefix and never the length
 * applies here word for word, so a bound the server widens is never refused by an SDK that has
 * not caught up. This gate is the guard instead. The default registry's full manifest (every
 * capability granted, every `agentHidden` tool withheld) keeps {@link HOST_TOOL_RESERVE} of the
 * bound free for a host's own tools and the plugins it installs, and the widest routed name set
 * (every surface selected) fits under it. Every tool the studio registers is named as the contract
 * names a client tool, dot-separated letters, digits and hyphens within its length, because a run
 * carrying one name it refuses is refused whole.
 *
 * ## A code the studio reads off an error entry is one the contract declares
 *
 * The studio classifies a thrown API failure by the code on an entry of its envelope before its
 * status (a ceiling's `LIMIT_REACHED` on a 429 naming no wait), and it writes that code as a string of
 * its own, because it imports nothing from `@mountaya/client`. A code the contract does not
 * declare is a refusal the classifier waits for and the API never sends, and nothing else fails
 * on it. So every code handed to {@link ENTRY_CODE_READER} is read, written in place or followed
 * to the declaration that binds it, and held to the error codes the generated vocabularies
 * declare ({@link ERROR_CODE_VOCABULARIES}), whose union is `ErrorCode` in `@mountaya/client`. A
 * code the walk cannot read fails too: an unread code is an unchecked one.
 *
 * ## The lists
 *
 * `NOT_A_MIRROR` and `NOT_ONE_BOUND` are permanent: a studio vocabulary whose overlap with a
 * generated one is a coincidence of words, and a field name two facts share, each keyed by its
 * path and valued by the sentence saying why. A violation missing from them fails, and an entry
 * with nothing left to exempt fails as stale.
 *
 * The list of the one-bound pass values an entry by the declarations it excuses beside its
 * sentence, and the pass holds them equal to the tree: another declaration bounding an excused
 * field to the same number fails as a new copy, and a listed one that left fails as stale.
 *
 * ## What it walks
 *
 * Every `.ts` under `packages/studio/src`, except a `*.test.ts` and a `*.gen.ts`:
 * `@mountaya/studio` is the one package that validates with zod. The vocabularies are every
 * `*.gen.ts` under `packages/client/src`. A name imported from another module, relative or
 * `@mountaya/*`, is followed to its declaration through the `@mountaya/source` condition. Syntax
 * only, parsed with `ts.createSourceFile`, for the reason `lint-naming.mjs` gives; the third rule
 * runs the registry.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const STUDIO_SRC = join(ROOT, "packages", "studio", "src");
const CLIENT_SRC = join(ROOT, "packages", "client", "src");

/**
 * CLIENT_TOOLS_MAX is the item ceiling the contract puts on a run's `client_tools` and on its
 * `server_tools` (`AgentRunCreateParams`, `AgentManifestUpdateInput`).
 */
const CLIENT_TOOLS_MAX = 256;

/**
 * HOST_TOOL_RESERVE is how much of {@link CLIENT_TOOLS_MAX} the studio's own agent-visible tools
 * leave free: an eighth of the bound, for the tools a host registers beside the studio's and the
 * plugins it installs, which join the same manifest.
 */
const HOST_TOOL_RESERVE = 32;

/**
 * clientToolNameShape is the shape the contract gives a client tool's name
 * (`AgentClientToolManifest.name`): dot-separated segments of letters, digits and hyphens.
 */
const clientToolNameShape = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*$/;

/** CLIENT_TOOL_NAME_MAX is the longest client tool name the contract accepts. */
const CLIENT_TOOL_NAME_MAX = 64;

/**
 * The studio vocabularies whose overlap with a generated one is a coincidence of words, keyed
 * `"path binding"` and valued by what each one is.
 */
const NOT_A_MIRROR = {
  "packages/studio/src/collab/stores/collab.ts collabResourceKindSchema":
    "The two resources a collaboration session follows, which collabWireTwins.test.ts ties to " +
    "the hand-written CollabStreamResource. That tiles are billed by the same two names is a " +
    "fact about usage, not about this set.",
  "packages/studio/src/collections/stores/collections.ts collectionsTargetSchema/entity":
    "The two families a collection holds. They share two words with the change feed's entity " +
    "kinds, which name everything a change can touch, and a collection holds neither segments " +
    "nor waypoints.",
  "packages/studio/src/share/rules/link.ts shareLinkTargetSchema/kind":
    "The two resources a share link can name. They share two words with the change feed's entity " +
    "kinds and with the tile usage types, and neither of those is a share link.",
};

/**
 * The fields of one name that two declarations bound to one number as two facts, keyed
 * `<field> .<method>(<number>)` and valued by the declarations that bound it, as `declared`,
 * beside the sentence saying what each bound is. Permanent, as {@link NOT_A_MIRROR} is, and held
 * by the same staleness check: an entry excuses the declarations it lists and no other.
 */
const NOT_ONE_BOUND = {
  "label .max(60)": {
    declared: [
      "QUESTION_OPTION_LABEL_MAX (packages/studio/src/chrome/rules/question.ts)",
      "waypointDetailLimits.linkLabel (packages/studio/src/waypoints/rules/details.ts)",
      "waypointDetailLimits.propertyLabel (packages/studio/src/waypoints/rules/details.ts)",
    ],
    reason:
      "The label of a question's option, of a waypoint's link and of a waypoint's custom " +
      "property are three fields of three shapes that share a word. Each is as long as its own " +
      "surface shows whole, and the three agree by coincidence.",
  },
};

/** The lists, by the name a failure reports them under. */
const LISTS = {
  NOT_A_MIRROR,
  NOT_ONE_BOUND,
};

/** The zod methods whose argument is a bound. */
const boundMethods = new Set(["gt", "gte", "length", "lt", "lte", "max", "min", "multipleOf"]);

/** A repository-relative, slash-separated path: the shape every key in the lists takes. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Parses one module. */
const parseText = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);

/** Strips the wrappers an expression can wear without changing the value it denotes. */
const unwrapValue = (expression) => {
  let node = expression;
  while (
    node !== undefined &&
    (ts.isParenthesizedExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAsExpression(node))
  ) {
    node = node.expression;
  }

  return node;
};

/** The string a string-literal element or value carries, or null for anything else. */
const stringOf = (node) =>
  node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null;

/** A property's name as written, for an identifier or a string-literal key; null otherwise. */
const propertyNameOf = (name) =>
  name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null;

/** The top-level variable declaration a module makes under a name, or null. */
const localDeclaration = (source, name) => {
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
          return declaration;
        }
      }
    }
  }

  return null;
};

/**
 * The members an expression denotes, with the declaration they were read from and the half of it
 * they were read as.
 *
 * `bindingOf` answers where a module's binding of a name comes from, which is how a name is
 * followed to the list or the record it holds. `pick` is which half of an object literal is meant:
 * `values` for `z.enum(record)`, `keys` for `Object.keys(record)`. Null members mean the walk
 * could not read them.
 */
const vocabularyOf = (bindingOf, expression, file, pick = "values", seen = new Set()) => {
  const node = unwrapValue(expression);
  if (node === undefined) {
    return { declaration: null, members: null };
  }

  if (ts.isArrayLiteralExpression(node)) {
    const members = node.elements.map((element) => stringOf(element));

    return { declaration: null, members: members.every((m) => m !== null) ? members : null };
  }

  if (ts.isObjectLiteralExpression(node)) {
    const members = node.properties.map((property) => {
      if (!ts.isPropertyAssignment(property)) {
        return null;
      }

      return pick === "keys" ? propertyNameOf(property.name) : stringOf(property.initializer);
    });

    return { declaration: null, members: members.every((m) => m !== null) ? members : null };
  }

  if (ts.isIdentifier(node)) {
    const binding = bindingOf(file, node.text);
    const key = binding === null ? null : `${binding.file}\u0000${node.text}\u0000${pick}`;
    if (binding === null || binding.declaration.initializer === undefined || seen.has(key)) {
      return { declaration: null, members: null };
    }
    seen.add(key);
    const read = vocabularyOf(bindingOf, binding.declaration.initializer, binding.file, pick, seen);

    return {
      declaration: read.declaration ?? { file: binding.file, node: binding.declaration, pick },
      members: read.members,
    };
  }

  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "Object" &&
    ["keys", "values"].includes(node.expression.name.text) &&
    node.arguments.length === 1
  ) {
    return vocabularyOf(bindingOf, node.arguments[0], file, node.expression.name.text, seen);
  }

  return { declaration: null, members: null };
};

/**
 * The reader: which vocabulary an expression denotes, and where it is declared.
 *
 * `read` answers a module's text by path (null when there is none) and `resolve` answers the file
 * a specifier names from a module (null for a package the walk does not follow), so a synthetic
 * tree and the real one go through the same code.
 */
const createReader = ({ read, resolve }) => {
  const parsed = new Map();

  const sourceOf = (file) => {
    if (!parsed.has(file)) {
      const text = read(file);
      parsed.set(file, text === null ? null : parseText(file, text));
    }

    return parsed.get(file);
  };

  /** Where a module's own binding of a name comes from: a declaration here, or an import. */
  const bindingOf = (file, name, seen = new Set()) => {
    const key = `${file}\u0000${name}`;
    const source = sourceOf(file);
    if (source === null || seen.has(key)) {
      return null;
    }
    seen.add(key);

    const declaration = localDeclaration(source, name);
    if (declaration !== null) {
      return { declaration, file, source };
    }

    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
        continue;
      }
      const bindings = statement.importClause?.namedBindings;
      if (bindings === undefined || !ts.isNamedImports(bindings)) {
        continue;
      }
      for (const element of bindings.elements) {
        if (element.name.text === name) {
          const target = resolve(file, statement.moduleSpecifier.text);

          return target === null
            ? null
            : exportedBinding(target, element.propertyName?.text ?? name, seen);
        }
      }
    }

    return null;
  };

  /** Where a module's EXPORT of a name comes from, following re-exports. */
  const exportedBinding = (file, name, seen) => {
    const source = sourceOf(file);
    if (source === null) {
      return null;
    }

    const declaration = localDeclaration(source, name);
    if (declaration !== null) {
      return { declaration, file, source };
    }

    const stars = [];
    for (const statement of source.statements) {
      if (!ts.isExportDeclaration(statement)) {
        continue;
      }
      const specifier =
        statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : null;
      const clause = statement.exportClause;
      if (clause === undefined) {
        if (specifier !== null) {
          stars.push(specifier);
        }
        continue;
      }
      if (!ts.isNamedExports(clause)) {
        continue;
      }
      for (const element of clause.elements) {
        if (element.name.text !== name) {
          continue;
        }
        const original = element.propertyName?.text ?? name;
        if (specifier === null) {
          return bindingOf(file, original, seen);
        }
        const target = resolve(file, specifier);

        return target === null ? null : exportedBinding(target, original, seen);
      }
    }

    for (const specifier of stars) {
      const target = resolve(file, specifier);
      const found = target === null ? null : exportedBinding(target, name, seen);
      if (found !== null) {
        return found;
      }
    }

    return null;
  };

  /** The members an expression denotes, read by {@link vocabularyOf} over this reader's bindings. */
  const membersOf = (expression, file, pick, seen) =>
    vocabularyOf(bindingOf, expression, file, pick, seen);

  return { bindingOf, membersOf, sourceOf };
};

/** Every name a module imports from `@mountaya/client`, root or subpath, as it is bound here. */
const clientNamesIn = (source) => {
  const names = new Set();

  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !/^@mountaya\/client(?:\/|$)/.test(statement.moduleSpecifier.text)
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.add(element.name.text);
      }
    }
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
      names.add(bindings.name.text);
    }
  }

  return names;
};

/**
 * Whether a key type admits the members of a `@mountaya/client` vocabulary and nothing wider: a
 * type the module names from the client, a string literal, or a union of them, with at least one
 * client name among them, followed through the module's own aliases.
 *
 * `Exclude<T, L>` is such a key type where T is one and L is string literals alone, written in
 * place or under the module's own alias: a vocabulary less the members a declaration names is
 * still keyed member by member, so a member the contract adds or drops beside them fails the
 * compiler. It is how a mirror that is a stated subset is tied.
 *
 * Any other member admits keys no vocabulary declares. `T | string` and `T | (string & {})` take
 * every string, a template literal takes a whole family of them, and any other generic, an
 * `Exclude` of anything but string literals among them, can drop the very member the tie is
 * there to demand, so a record keyed by any of them compiles with an extra member, or with a
 * member where a dropped one belongs.
 */
const keysOnlyClientMembers = (typeNode, source) => {
  const client = clientNamesIn(source);
  const aliases = new Map(
    source.statements
      .filter((statement) => ts.isTypeAliasDeclaration(statement))
      .map((statement) => [statement.name.text, statement]),
  );
  const verdicts = new Map();
  let named = false;

  const headOf = (name) => (ts.isQualifiedName(name) ? headOf(name.left) : name);

  /** Whether a type is string literals alone, through the module's own aliases. */
  const literalsOnly = (node, seen = new Set()) => {
    if (ts.isParenthesizedTypeNode(node)) {
      return literalsOnly(node.type, seen);
    }
    if (ts.isUnionTypeNode(node)) {
      return node.types.every((member) => literalsOnly(member, seen));
    }
    if (ts.isLiteralTypeNode(node)) {
      return ts.isStringLiteral(node.literal);
    }
    if (
      !ts.isTypeReferenceNode(node) ||
      node.typeArguments !== undefined ||
      !ts.isIdentifier(node.typeName)
    ) {
      return false;
    }
    const alias = aliases.get(node.typeName.text);
    // A cycle back to an alias still being read names no literal.
    if (alias === undefined || alias.typeParameters !== undefined || seen.has(alias)) {
      return false;
    }

    return literalsOnly(alias.type, new Set([...seen, alias]));
  };

  const visit = (node) => {
    if (ts.isParenthesizedTypeNode(node)) {
      return visit(node.type);
    }
    if (ts.isUnionTypeNode(node)) {
      return node.types.every(visit);
    }
    if (ts.isLiteralTypeNode(node)) {
      return ts.isStringLiteral(node.literal);
    }
    if (
      ts.isTypeReferenceNode(node) &&
      ts.isIdentifier(node.typeName) &&
      node.typeName.text === "Exclude" &&
      // The library's own, and no alias a module declares under its name.
      !aliases.has("Exclude") &&
      node.typeArguments?.length === 2
    ) {
      const [kept, dropped] = node.typeArguments;

      return visit(kept) && literalsOnly(dropped);
    }
    if (!ts.isTypeReferenceNode(node) || node.typeArguments !== undefined) {
      return false;
    }
    if (client.has(headOf(node.typeName).text)) {
      named = true;

      return true;
    }
    const alias = ts.isIdentifier(node.typeName) ? aliases.get(node.typeName.text) : undefined;
    if (alias === undefined || alias.typeParameters !== undefined) {
      return false;
    }
    if (!verdicts.has(alias)) {
      // A cycle back to an alias still being read admits nothing.
      verdicts.set(alias, false);
      verdicts.set(alias, visit(alias.type));
    }

    return verdicts.get(alias);
  };

  return visit(typeNode) && named;
};

/**
 * Whether a declaration ties the members it holds to `@mountaya/client` in both directions: an
 * object literal whose annotation or `satisfies` keys every member by a type the module names
 * from the client, T, and by nothing wider (see {@link keysOnlyClientMembers}).
 *
 * `pick` is the half of the literal the enum reads. Read for its keys, a `Record<T, …>` or a
 * mapped type over T ties it. Read for its values, only `{ [K in T]: K }` does, because a value
 * typed by anything wider than its own key can repeat one member where another belongs. A mapped
 * key made optional (`?`, `+?`) refuses no missing member and a remapped one (`as`) can filter
 * the keys it maps, so neither ties, and a cast anywhere on the way to the literal ties nothing.
 */
const tiesBothWays = (declaration, source, pick) => {
  const ties = declaration.type === undefined ? [] : [declaration.type];
  let node = declaration.initializer;

  while (node !== undefined) {
    if (ts.isSatisfiesExpression(node)) {
      ties.push(node.type);
      node = node.expression;
    } else if (ts.isAsExpression(node)) {
      const isConst =
        ts.isTypeReferenceNode(node.type) &&
        ts.isIdentifier(node.type.typeName) &&
        node.type.typeName.text === "const";
      if (!isConst) {
        return false;
      }
      node = node.expression;
    } else if (ts.isParenthesizedExpression(node)) {
      node = node.expression;
    } else {
      break;
    }
  }

  if (node === undefined || !ts.isObjectLiteralExpression(node)) {
    return false;
  }

  return ties.some((tie) => {
    if (ts.isMappedTypeNode(tie)) {
      const required =
        tie.questionToken === undefined || tie.questionToken.kind === ts.SyntaxKind.MinusToken;
      const keyedToItself =
        tie.type !== undefined &&
        ts.isTypeReferenceNode(tie.type) &&
        ts.isIdentifier(tie.type.typeName) &&
        tie.type.typeName.text === tie.typeParameter.name.text &&
        tie.type.typeArguments === undefined;

      return (
        required &&
        tie.nameType === undefined &&
        (pick === "keys" || keyedToItself) &&
        tie.typeParameter.constraint !== undefined &&
        keysOnlyClientMembers(tie.typeParameter.constraint, source)
      );
    }

    return (
      pick === "keys" &&
      ts.isTypeReferenceNode(tie) &&
      ts.isIdentifier(tie.typeName) &&
      tie.typeName.text === "Record" &&
      tie.typeArguments?.length === 2 &&
      keysOnlyClientMembers(tie.typeArguments[0], source)
    );
  });
};

/**
 * The name a finding is keyed on: the variable the node is declared under, then the property path
 * from that variable down to it, so an enum inline in a tool's input is still named.
 */
const bindingKeyOf = (node) => {
  const path = [];
  let current = node;

  while (current !== undefined) {
    if (ts.isPropertyAssignment(current)) {
      const name = propertyNameOf(current.name);
      if (name !== null) {
        path.unshift(name);
      }
    }
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) {
      return [current.name.text, ...path].join("/");
    }
    current = current.parent;
  }

  return path.join("/") || "(module)";
};

/** Every `z.enum(…)` call in a module, with the argument it is built from. */
const enumSitesIn = (source) => {
  const sites = [];

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "enum" &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "z" &&
      node.arguments.length >= 1
    ) {
      sites.push({ argument: node.arguments[0], binding: bindingKeyOf(node) });
    }
    ts.forEachChild(node, visit);
  };

  visit(source);

  return sites;
};

/** Every union of two or more string literals a module declares, labelled by where it sits. */
const vocabulariesIn = (source, surface) => {
  const found = [];

  const visit = (node, label) => {
    let here = label;
    if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      here = node.name.text;
    } else if (ts.isPropertySignature(node)) {
      const name = propertyNameOf(node.name);
      here = name === null ? label : label === "" ? name : `${label}.${name}`;
    }

    if (ts.isUnionTypeNode(node)) {
      const members = node.types.map((type) =>
        ts.isLiteralTypeNode(type) ? stringOf(type.literal) : null,
      );
      if (members.length >= 2 && members.every((member) => member !== null)) {
        found.push({ label: `${surface} ${here.replace(/^components\.schemas\./, "")}`, members });
      }
    }

    ts.forEachChild(node, (child) => visit(child, here));
  };

  visit(source, "");

  return found;
};

/**
 * The generated vocabularies a studio enum's members mirror: at least two shared, and one set
 * holding the other.
 */
const mirroredBy = (members, vocabularies) => {
  const own = new Set(members);

  return vocabularies.filter(({ members: theirs }) => {
    const other = new Set(theirs);
    const shared = [...own].filter((member) => other.has(member)).length;

    return (
      shared >= 2 &&
      ([...own].every((member) => other.has(member)) ||
        [...other].every((member) => own.has(member)))
    );
  });
};

/**
 * Judges every enum a studio module builds. `vocabularies` is the generated set, `reader` the
 * member reader; the answer is one finding per site.
 */
const judgeEnums = (path, file, reader, vocabularies) => {
  const source = reader.sourceOf(file);

  return enumSitesIn(source).map(({ argument, binding }) => {
    const { declaration, members } = reader.membersOf(argument, file);
    const key = `${path} ${binding}`;
    if (members === null) {
      return { key, mirrors: [], read: false, twoWay: false };
    }

    const mirrors = mirroredBy(members, vocabularies).map(({ label }) => label);
    const twoWay =
      declaration !== null &&
      ts.isVariableDeclaration(declaration.node) &&
      tiesBothWays(declaration.node, reader.sourceOf(declaration.file), declaration.pick);

    return { key, mirrors, read: true, twoWay };
  });
};

/** The bounds a module writes in place, as the reasons a reader would give. */
const boundsWrittenIn = (source) => {
  const found = [];

  const numberOf = (node) => {
    if (ts.isNumericLiteral(node)) {
      return Number(node.text.replaceAll("_", ""));
    }
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(node.operand)
    ) {
      return -Number(node.operand.text.replaceAll("_", ""));
    }

    return null;
  };

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      !(ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Math")
    ) {
      const method = node.expression.name.text;
      const [argument] = node.arguments;

      if (argument !== undefined && boundMethods.has(method)) {
        const value = numberOf(argument);
        if (value !== null && value !== 0 && Math.abs(value) !== 1) {
          found.push(`.${method}(${argument.getText()})`);
        }
      }

      if (
        argument !== undefined &&
        method === "regex" &&
        argument.kind === ts.SyntaxKind.RegularExpressionLiteral
      ) {
        found.push(`.regex(${argument.getText()})`);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** The zod methods that state one half of a range under two names, by the name the pass keys. */
const boundSynonyms = { gte: "min", lte: "max" };

/**
 * The bounds a module reads from a declaration, each with the schema field it sits in.
 *
 * A bound is found where it is used, as {@link boundsWrittenIn} finds one, and then followed
 * through `reader`: a constant to its declaration, an alias to the constant it names, a member of
 * an object of limits to its value. `field` is the key of the nearest property the call sits in,
 * with one `[]` for each call it is an argument of on the way, so the length of a list and the
 * length of its items are two fields. `declared` is `<name> (<path>)`, the path as `pathOf`
 * states it. A bound written in place is {@link boundsWrittenIn}'s and is not answered here; one
 * the walk cannot read as a number is answered with `value: null`.
 */
const namedBoundsIn = (file, reader, pathOf) => {
  const source = reader.sourceOf(file);
  const found = [];

  const numberBehind = (expression, from, seen = new Set()) => {
    const node = unwrapValue(expression);
    if (node === undefined) {
      return null;
    }

    if (ts.isNumericLiteral(node)) {
      return { declared: null, value: Number(node.text.replaceAll("_", "")) };
    }

    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
      const read = numberBehind(node.operand, from, seen);

      return read === null ? null : { declared: read.declared, value: -read.value };
    }

    const name = ts.isIdentifier(node)
      ? node
      : ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)
        ? node.expression
        : null;
    const binding = name === null ? null : reader.bindingOf(from, name.text);
    const key = binding === null ? null : `${binding.file}\u0000${node.getText()}`;
    if (binding === null || seen.has(key)) {
      return null;
    }
    seen.add(key);

    let value = binding.declaration.initializer;
    if (ts.isPropertyAccessExpression(node)) {
      const limits = unwrapValue(value);
      value =
        limits !== undefined && ts.isObjectLiteralExpression(limits)
          ? limits.properties.find(
              (property) =>
                ts.isPropertyAssignment(property) &&
                propertyNameOf(property.name) === node.name.text,
            )?.initializer
          : undefined;
    }

    const read = value === undefined ? null : numberBehind(value, binding.file, seen);

    return read === null
      ? null
      : {
          declared: read.declared ?? `${node.getText()} (${pathOf(binding.file)})`,
          value: read.value,
        };
  };

  const fieldOf = (call) => {
    let depth = 0;

    for (let node = call; node.parent !== undefined; node = node.parent) {
      const { parent } = node;

      if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
        const name = propertyNameOf(parent.name);

        return name === null ? null : `${name}${"[]".repeat(depth)}`;
      }

      if (ts.isCallExpression(parent) && parent.expression !== node) {
        depth += 1;
      }
    }

    return null;
  };

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      boundMethods.has(node.expression.name.text) &&
      !(ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Math")
    ) {
      const [argument] = node.arguments;
      const written = argument === undefined ? undefined : unwrapValue(argument);
      const inPlace =
        written === undefined ||
        ts.isNumericLiteral(written) ||
        (ts.isPrefixUnaryExpression(written) && ts.isNumericLiteral(written.operand));

      if (!inPlace) {
        const method = node.expression.name.text;
        const read = numberBehind(argument, file);

        found.push({
          declared: read?.declared ?? null,
          field: fieldOf(node),
          method: boundSynonyms[method] ?? method,
          value: read?.value ?? null,
          written: argument.getText(),
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/**
 * The fields two declarations bound to one number, keyed `<field> .<method>(<number>)` and
 * valued by the declarations, sorted. A bound with no field or no number it can read is no
 * evidence either way and is left out.
 */
const boundsHeldTwice = (bounds) => {
  const holders = new Map();

  for (const { declared, field, method, value } of bounds) {
    if (declared !== null && field !== null && value !== null) {
      const key = `${field} .${method}(${value})`;
      holders.set(key, (holders.get(key) ?? new Set()).add(declared));
    }
  }

  return new Map(
    [...holders]
      .filter(([, declared]) => declared.size > 1)
      .map(([key, declared]) => [key, [...declared].sort()])
      .sort(([left], [right]) => left.localeCompare(right)),
  );
};

/**
 * What the one-bound pass reports over its lists, as two lists of sentences.
 *
 * `twice` is what {@link boundsHeldTwice} answers and `lists` the lists by name, each entry with
 * the declarations it excuses as `declared`. `unlisted` holds each field no entry names, by its
 * declarations, and each declaration that bounds a listed field while the entry leaves it out.
 * `stale` holds what an entry excuses and the tree does not hold: a field one declaration
 * bounds, and a listed declaration that does not bound it.
 */
const judgeOneBound = (twice, lists) => {
  const listed = new Map(
    Object.entries(lists).flatMap(([list, entries]) =>
      Object.entries(entries).map(([key, { declared }]) => [key, { declared, list }]),
    ),
  );
  const unlisted = [];
  const stale = [];

  for (const [key, declared] of twice) {
    const entry = listed.get(key);

    if (entry === undefined) {
      unlisted.push(`${key}: ${declared.join(" and ")}`);
      continue;
    }

    unlisted.push(
      ...declared
        .filter((declaration) => !entry.declared.includes(declaration))
        .map((declaration) => `${key}: ${declaration} is no declaration its entry lists`),
    );
    stale.push(
      ...entry.declared
        .filter((declaration) => !declared.includes(declaration))
        .map((declaration) => `${entry.list} ${key}: ${declaration} does not bound the field`),
    );
  }

  for (const [key, { list }] of listed) {
    if (!twice.has(key)) {
      stale.push(`${list} ${key}: one declaration bounds the field`);
    }
  }

  return { stale, unlisted };
};

/** Every anchored pattern a module writes, as its literal text. */
const anchoredPatternsIn = (source) => {
  const found = [];

  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = node.getText();
      const body = text.slice(1, text.lastIndexOf("/"));
      if (body.startsWith("^") && body.endsWith("$")) {
        found.push(text);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/**
 * ENTRY_CODE_READER is the studio function that asks whether a thrown API failure carries a code
 * on an entry of its envelope (`packages/studio/src/bus/rules/errors.ts`). Its second argument is
 * a code of the contract's error vocabulary, written in the studio.
 */
const ENTRY_CODE_READER = "carriesEntryCode";

/**
 * ERROR_CODE_VOCABULARIES are the generated vocabularies an entry's code is drawn from, labelled
 * as {@link vocabulariesIn} labels them: the code on the error entry of each REST bundle (the
 * schema each publishes as `HTTPError`), and the Data API's `ErrorCode`.
 */
const ERROR_CODE_VOCABULARIES = [
  "data ErrorCode",
  "rest Error.extensions.code",
  "tiles Error.extensions.code",
];

/**
 * The string an argument denotes: one written in place, or the string a name is bound to where
 * the reader follows it to its declaration, here or behind an import. Null for anything else.
 */
const entryCodeOf = (file, argument, reader) => {
  const node = unwrapValue(argument);
  const written = stringOf(node);
  if (written !== null || node === undefined || !ts.isIdentifier(node)) {
    return written;
  }

  const binding = reader.bindingOf(file, node.text);

  return binding === null ? null : stringOf(unwrapValue(binding.declaration.initializer));
};

/**
 * Every code a module reads off an error entry: the second argument of each call to
 * {@link ENTRY_CODE_READER}, as the string it denotes (null where the walk cannot read one), with
 * the line of the call.
 */
const entryCodesReadIn = (file, reader) => {
  const source = reader.sourceOf(file);
  const found = [];

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === ENTRY_CODE_READER
    ) {
      found.push({
        code: entryCodeOf(file, node.arguments[1], reader),
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      });
    }
    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** Every `.ts` under a directory, except a suite and a generated module. */
const sourcesIn = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourcesIn(path);
    }

    return /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".gen.ts")
      ? [path]
      : [];
  });

/** Every generated module of `@mountaya/client`. */
const generatedModules = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    return entry.isDirectory()
      ? generatedModules(path)
      : entry.name.endsWith(".gen.ts")
        ? [path]
        : [];
  });

/**
 * The file a `@mountaya/*` specifier names, through the `@mountaya/source` condition every package
 * declares, or null for anything outside the family.
 */
const workspaceEntries = () => {
  const entries = new Map();
  for (const directory of packageDirs(ROOT)) {
    const { name } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    for (const { barrel, subpath } of entryPoints(directory)) {
      entries.set(subpath === "." ? name : `${name}/${subpath.slice(2)}`, barrel);
    }
  }

  return entries;
};

/** The reader over the real tree. */
const treeReader = () => {
  const entries = workspaceEntries();

  return createReader({
    read: (file) => (existsSync(file) ? readFileSync(file, "utf8") : null),
    resolve: (from, specifier) =>
      specifier.startsWith(".")
        ? resolveSpecifier(from, specifier)
        : (entries.get(specifier) ?? null),
  });
};

/** Every rule over the real tree, computed once. */
let scanned = null;
const scan = () => {
  if (scanned !== null) {
    return scanned;
  }

  const vocabularies = generatedModules(CLIENT_SRC).flatMap((file) => {
    const surface = relative(CLIENT_SRC, file).split(sep)[0];

    return vocabulariesIn(parseText(file, readFileSync(file, "utf8")), surface);
  });
  const reader = treeReader();
  const files = sourcesIn(STUDIO_SRC);
  const enums = files.flatMap((file) => judgeEnums(keyOf(file), file, reader, vocabularies));
  const contracts = files.filter((file) => file.split(sep).at(-2) === "contracts");
  const bounds = contracts
    .map((file) => ({ found: boundsWrittenIn(reader.sourceOf(file)), path: keyOf(file) }))
    .filter(({ found }) => found.length > 0);
  const named = files.flatMap((file) => namedBoundsIn(file, reader, keyOf));
  const patterns = new Map();
  for (const file of files) {
    for (const pattern of anchoredPatternsIn(reader.sourceOf(file))) {
      patterns.set(pattern, [...(patterns.get(pattern) ?? []), keyOf(file)]);
    }
  }
  const entryCodes = files.flatMap((file) =>
    entryCodesReadIn(file, reader).map(({ code, line }) => ({
      code,
      site: `${keyOf(file)}:${line}`,
    })),
  );

  scanned = { bounds, contracts, entryCodes, enums, files, named, patterns, vocabularies };

  return scanned;
};

/** The entries of a list that describe no current violation, each with what is true instead. */
const staleEntries = (list, live) => {
  const current = new Set(live);

  return Object.keys(list)
    .filter((key) => !current.has(key))
    .map((key) => {
      const [path] = key.split(" ");
      // A pattern key names no file; a binding key names the file it sits in.
      const present = key.startsWith("/") || existsSync(join(ROOT, path));

      return `${key} (${present ? "holds the rule" : "no such file"})`;
    })
    .sort();
};

/**
 * How long a walk over the tree may take. It parses the studio source and every generated module,
 * the REST schema among them, and `mountaya/platform`'s `make test` runs these suites
 * concurrently with its own; the ceiling catches a walk that never terminates.
 */
const SCAN_TIMEOUT_MS = 60_000;

/** A reader over an in-memory tree, for the synthetic cases. */
const memoryReader = (modules) =>
  createReader({
    read: (file) => modules[file] ?? null,
    resolve: (from, specifier) => {
      if (!specifier.startsWith(".")) {
        return modules[specifier] === undefined ? null : specifier;
      }
      const base = from.split("/").slice(0, -1);
      for (const part of specifier.replace(/\.js$/, ".ts").split("/")) {
        if (part === "..") {
          base.pop();
        } else if (part !== ".") {
          base.push(part);
        }
      }

      return base.join("/");
    },
  });

/** A synthetic module's text from its lines, ending the way a file on disk does. */
const lines = (...rows) => `${rows.join("\n")}\n`;

describe("the enum reader", () => {
  /** The generated vocabulary the synthetic cases mirror. */
  const PLACES = [{ label: "data PlaceKind", members: ["HUT", "PEAK", "PASS"] }];

  /** Judges one synthetic module, with any modules it imports beside it. */
  const judge = (text, others = {}) =>
    judgeEnums("probe.ts", "probe.ts", memoryReader({ "probe.ts": text, ...others }), PLACES)[0];

  /** The imports every synthetic module that names the client opens with. */
  const CLIENT = [
    'import type { DataSchema } from "@mountaya/client";',
    'import { z } from "zod";',
  ];

  /** The record the synthetic declarations key by the place kinds. */
  const RECORD = '{ HUT: "HUT", PASS: "PASS", PEAK: "PEAK" }';

  it("ties a record keyed by the client's type, both through satisfies and an annotation", () => {
    for (const text of [
      lines(
        ...CLIENT,
        `const kinds = ${RECORD} as const satisfies { [K in DataSchema.PlaceKind]: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        "type Kind = DataSchema.PlaceKind;",
        `const kinds = ${RECORD} satisfies { [K in Kind]-?: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      // Read for its keys, a record's values say nothing about its members.
      lines(
        ...CLIENT,
        "const kinds: Record<DataSchema.PlaceKind, true> = { HUT: true, PASS: true, PEAK: true };",
        "export const kindSchema = z.enum(Object.keys(kinds) as [DataSchema.PlaceKind]);",
      ),
      lines(
        ...CLIENT,
        "const kinds = { HUT: 1, PASS: 2, PEAK: 3 } satisfies { [K in DataSchema.PlaceKind]: number };",
        "export const kindSchema = z.enum(Object.keys(kinds) as [DataSchema.PlaceKind]);",
      ),
      // A vocabulary the studio widens with literals of its own is still keyed member by member.
      lines(
        ...CLIENT,
        'type Own = "CAMP";',
        'const kinds = { CAMP: "CAMP", HUT: "HUT", PASS: "PASS", PEAK: "PEAK" } as const satisfies { [K in DataSchema.PlaceKind | Own]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      // And so is one less the members a declaration names, in place or under an alias of its
      // own: a stated subset, tied to every other member.
      lines(
        ...CLIENT,
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in Exclude<DataSchema.PlaceKind, "PEAK">]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'type Summit = "PEAK";',
        "type Shelter = Exclude<DataSchema.PlaceKind, Summit>;",
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in Shelter]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'const kinds: Record<Exclude<DataSchema.PlaceKind, "PEAK">, true> = { HUT: true, PASS: true };',
        'export const kindSchema = z.enum(Object.keys(kinds) as ["HUT"]);',
      ),
    ]) {
      expect(judge(text), text).toMatchObject({
        key: "probe.ts kindSchema",
        mirrors: ["data PlaceKind"],
        read: true,
        twoWay: true,
      });
    }
  });

  it("reports the one-way forms, a tie that lets a member go, and a record keyed by nothing the client declares", () => {
    for (const text of [
      lines(
        ...CLIENT,
        "type Kind = DataSchema.PlaceKind;",
        'export const kindSchema = z.enum(["HUT", "PEAK"]) satisfies z.ZodType<Kind>;',
      ),
      lines(
        ...CLIENT,
        'const KINDS = ["HUT", "PASS", "PEAK"] as const satisfies readonly DataSchema.PlaceKind[];',
        "export const kindSchema = z.enum(KINDS);",
      ),
      lines(
        ...CLIENT,
        `const kinds = ${RECORD} as Record<DataSchema.PlaceKind, string>;`,
        "export const kindSchema = z.enum(kinds);",
      ),
      // Read for its values, a record whose values are not typed by their own keys can name one
      // member twice and lose another: tsc accepts `PEAK: "PASS"`, and the enum has no PEAK.
      lines(
        ...CLIENT,
        "type Kind = DataSchema.PlaceKind;",
        `const kinds = ${RECORD} satisfies Record<Kind, Kind>;`,
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'const kinds = { HUT: "HUT", PASS: "PASS", PEAK: "PASS" } satisfies Record<DataSchema.PlaceKind, DataSchema.PlaceKind>;',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        `const kinds = ${RECORD} satisfies { [K in DataSchema.PlaceKind]: string };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      // An optional key refuses no missing member, and a remapped one can filter the keys it maps.
      lines(
        ...CLIENT,
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in DataSchema.PlaceKind]?: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in DataSchema.PlaceKind]+?: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'const kinds = { HUT: "HUT", PASS: "PASS" } satisfies { [K in DataSchema.PlaceKind as Exclude<K, "PEAK">]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'type Local = "HUT" | "PASS" | "PEAK";',
        `const kinds = ${RECORD} satisfies { [K in Local]: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      // A key type wider than the client's admits a member the vocabulary does not declare, so
      // an extra member, or the one a dropped member's place took, compiles.
      lines(
        ...CLIENT,
        `const kinds = ${RECORD} as const satisfies { [K in DataSchema.PlaceKind | string]: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        `const kinds = ${RECORD} as const satisfies { [K in DataSchema.PlaceKind | (string & {})]: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        `type Kind = DataSchema.PlaceKind | \`CAMP-\${string}\`;`,
        `const kinds = ${RECORD} as const satisfies { [K in Kind]: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        "const kinds: Record<DataSchema.PlaceKind | string, true> = { HUT: true, PASS: true, PEAK: true };",
        "export const kindSchema = z.enum(Object.keys(kinds) as [DataSchema.PlaceKind]);",
      ),
      // An Exclude that drops anything but string literals it names, and any other generic, can
      // drop a member nobody wrote down.
      lines(
        ...CLIENT,
        `const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in Exclude<DataSchema.PlaceKind, \`PE\${string}\`>]: K };`,
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'type Summit = Extract<DataSchema.PlaceKind, "PEAK">;',
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in Exclude<DataSchema.PlaceKind, Summit>]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      lines(
        ...CLIENT,
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in Extract<DataSchema.PlaceKind, "HUT" | "PASS">]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
      // An Exclude of the module's own is whatever the module wrote under that name.
      lines(
        ...CLIENT,
        "type Exclude<T, U> = T | U;",
        'const kinds = { HUT: "HUT", PASS: "PASS" } as const satisfies { [K in Exclude<DataSchema.PlaceKind, "PEAK">]: K };',
        "export const kindSchema = z.enum(kinds);",
      ),
    ]) {
      expect(judge(text), text).toMatchObject({ read: true, twoWay: false });
      expect(judge(text).mirrors, text).toEqual(["data PlaceKind"]);
    }
  });

  it("follows a name to the module that declares it, through a barrel's re-export", () => {
    const finding = judge(
      lines(
        'import { z } from "zod";',
        'import { KINDS } from "./lists/index.js";',
        "export const kindSchema = z.enum(KINDS);",
      ),
      {
        "lists/index.ts": lines('export { KINDS } from "./rules/kinds.js";'),
        "lists/rules/kinds.ts": lines(
          ...CLIENT,
          `export const KINDS = ${RECORD} as const satisfies { [K in DataSchema.PlaceKind]: K };`,
        ),
      },
    );

    expect(finding).toMatchObject({ read: true, twoWay: true });
  });

  it("names an enum inline in an object by the path down to it", () => {
    const finding = judge(
      lines(
        ...CLIENT,
        "export const CONTRACTS = {",
        '  "studio.probe": { input: z.object({ kind: z.enum(["HUT", "PASS", "PEAK"]) }) },',
        "} as const;",
      ),
    );

    expect(finding.key).toBe("probe.ts CONTRACTS/studio.probe/input/kind");
  });

  it("matches a mirror by set, in every direction the drift can take", () => {
    expect(mirroredBy(["HUT", "PEAK"], PLACES)).toHaveLength(1);
    expect(mirroredBy(["HUT", "PASS", "PEAK", "CAMP"], PLACES)).toHaveLength(1);
    expect(mirroredBy(["HUT", "PASS", "PEAK"], PLACES)).toHaveLength(1);
    // One shared word is a coincidence, and two lists that each hold a word the other lacks are
    // two vocabularies.
    expect(mirroredBy(["HUT", "CAMP"], PLACES)).toHaveLength(0);
    expect(mirroredBy(["HUT", "PEAK", "CAMP", "BIVOUAC"], [...PLACES])).toHaveLength(0);
  });

  it("reads nothing it cannot resolve rather than guessing", () => {
    expect(
      judge(lines('import { z } from "zod";', "export const kindSchema = z.enum(build());")),
    ).toMatchObject({ read: false });
  });
});

describe("the bound reader", () => {
  const bounds = (text) => boundsWrittenIn(parseText("probe.ts", text));

  it("reports a number or a pattern written in place", () => {
    expect(
      bounds(
        lines(
          "z.string().max(30);",
          "z.number().min(-90).max(90);",
          "z.number().min(0.1);",
          "z.string().regex(/^[0-9]+$/);",
          "z.array(z.string()).length(4);",
        ),
      ),
    ).toEqual([
      ".max(30)",
      ".max(90)",
      ".min(-90)",
      ".min(0.1)",
      ".regex(/^[0-9]+$/)",
      ".length(4)",
    ]);
  });

  it("passes a named bound, emptiness and sign, and a Math call", () => {
    expect(
      bounds(
        lines(
          "z.string().max(NAME_MAX);",
          "z.array(z.string()).min(1);",
          "z.number().min(0).max(1);",
          "z.number().gt(-1);",
          "Math.max(2, 30);",
          "z.string().regex(SHAPE);",
        ),
      ),
    ).toEqual([]);
  });

  it("reads a pattern as a validation shape only when it is anchored at both ends", () => {
    expect(
      anchoredPatternsIn(
        parseText("probe.ts", "const a = /^[0-9]+$/;\nconst b = /[.*+?]/g;\nconst c = /^x/;\n"),
      ),
    ).toEqual(["/^[0-9]+$/"]);
  });
});

describe("the one-bound pass", () => {
  /** Every named bound of a synthetic tree, each path as written. */
  const read = (modules) => {
    const reader = memoryReader(modules);

    return Object.keys(modules).flatMap((file) => namedBoundsIn(file, reader, (path) => path));
  };

  it("reports a field two constants bound to one number, beside the schema, imported or by a synonym", () => {
    const modules = {
      "studio/layers/contracts/overlay.ts": lines(
        'import { SAMPLE_COUNT_MAX } from "../rules/limits.js";',
        "const SAMPLE_COUNT_MIN = 2;",
        "export const input = z.object({",
        "  samples: z.number().int().gte(SAMPLE_COUNT_MIN).lte(SAMPLE_COUNT_MAX),",
        "});",
      ),
      "studio/layers/rules/limits.ts": lines("export const SAMPLE_COUNT_MAX = 50;"),
      "studio/map/contracts/terrain.ts": lines(
        "const SAMPLES_MIN = 2;",
        "const SAMPLES_MAX = 5_0;",
        "export const input = z.object({",
        "  samples: z.number().int().min(SAMPLES_MIN).max(SAMPLES_MAX).optional(),",
        "});",
      ),
    };

    // What the gate read before this pass: a bound written in place, of which the tree holds none.
    expect(
      Object.entries(modules).flatMap(([file, text]) => boundsWrittenIn(parseText(file, text))),
    ).toEqual([]);

    expect([...boundsHeldTwice(read(modules))]).toEqual([
      [
        "samples .max(50)",
        [
          "SAMPLES_MAX (studio/map/contracts/terrain.ts)",
          "SAMPLE_COUNT_MAX (studio/layers/rules/limits.ts)",
        ],
      ],
      [
        "samples .min(2)",
        [
          "SAMPLES_MIN (studio/map/contracts/terrain.ts)",
          "SAMPLE_COUNT_MIN (studio/layers/contracts/overlay.ts)",
        ],
      ],
    ]);
  });

  it("reports two members of an object of limits that bound one field to one number", () => {
    const modules = {
      "studio/waypoints/contracts/link.ts": lines(
        'import { limits } from "../rules/details.js";',
        "export const link = z.object({ label: z.string().max(limits.linkLabel) });",
        "export const property = z.object({ label: z.string().max(limits.propertyLabel) });",
      ),
      "studio/waypoints/rules/details.ts": lines(
        "export const limits = { linkLabel: 60, propertyLabel: 60, url: 2048 } as const;",
      ),
    };

    expect([...boundsHeldTwice(read(modules))]).toEqual([
      [
        "label .max(60)",
        [
          "limits.linkLabel (studio/waypoints/rules/details.ts)",
          "limits.propertyLabel (studio/waypoints/rules/details.ts)",
        ],
      ],
    ]);
  });

  it("passes one declaration read twice, an alias, two numbers, two fields and a list beside its items", () => {
    const modules = {
      "studio/a/contracts/a.ts": lines(
        'import { NAME_MAX, VIA_MIN } from "../rules/limits.js";',
        "const AMENITIES_MAX = 30;",
        "const TITLE_MAX = 200;",
        "const ID_MAX = 64;",
        "const IDS_MAX = 64;",
        "export const input = z.object({",
        "  amenities: z.array(z.string()).max(AMENITIES_MAX),",
        "  ids: z.array(z.string().max(ID_MAX)).max(IDS_MAX),",
        "  name: z.string().max(NAME_MAX),",
        "  title: z.string().max(TITLE_MAX),",
        "  vias: z.array(z.string()).min(VIA_MIN),",
        "});",
      ),
      "studio/a/rules/limits.ts": lines(
        "export const NAME_MAX = 30;",
        "export const SEGMENT_MIN_VIAS = 2;",
        "export const VIA_MIN = SEGMENT_MIN_VIAS;",
      ),
      "studio/b/contracts/b.ts": lines(
        'import { NAME_MAX, SEGMENT_MIN_VIAS } from "../../a/rules/limits.js";',
        "const TITLE_MAX_LENGTH = 100;",
        "export const input = z.object({",
        "  name: z.string().max(NAME_MAX),",
        "  title: z.string().max(TITLE_MAX_LENGTH),",
        "  vias: z.array(z.string()).min(SEGMENT_MIN_VIAS),",
        "});",
      ),
    };
    const bounds = read(modules);

    expect([...boundsHeldTwice(bounds)]).toEqual([]);
    // The reading behind that answer, so an empty one is not a pass that read nothing.
    expect(
      bounds.map(({ declared, field, method, value }) => [field, method, value, declared]),
    ).toEqual([
      ["amenities", "max", 30, "AMENITIES_MAX (studio/a/contracts/a.ts)"],
      ["ids", "max", 64, "IDS_MAX (studio/a/contracts/a.ts)"],
      ["ids[]", "max", 64, "ID_MAX (studio/a/contracts/a.ts)"],
      ["name", "max", 30, "NAME_MAX (studio/a/rules/limits.ts)"],
      ["title", "max", 200, "TITLE_MAX (studio/a/contracts/a.ts)"],
      ["vias", "min", 2, "SEGMENT_MIN_VIAS (studio/a/rules/limits.ts)"],
      ["name", "max", 30, "NAME_MAX (studio/a/rules/limits.ts)"],
      ["title", "max", 100, "TITLE_MAX_LENGTH (studio/b/contracts/b.ts)"],
      ["vias", "min", 2, "SEGMENT_MIN_VIAS (studio/a/rules/limits.ts)"],
    ]);
  });

  it("excuses the declarations an entry lists, and no other", () => {
    const terrain = "SAMPLES_MAX (studio/map/contracts/terrain.ts)";
    const overlay = "SAMPLE_COUNT_MAX (studio/layers/contracts/overlay.ts)";
    const planted = "PLANTED_SAMPLES_MAX (studio/planted/contracts/planted.ts)";
    const modules = {
      "studio/layers/contracts/overlay.ts": lines(
        "const SAMPLE_COUNT_MAX = 50;",
        "export const input = z.object({ samples: z.number().max(SAMPLE_COUNT_MAX) });",
      ),
      "studio/map/contracts/terrain.ts": lines(
        "const SAMPLES_MAX = 50;",
        "export const input = z.object({ samples: z.number().max(SAMPLES_MAX) });",
      ),
    };
    const third = {
      "studio/planted/contracts/planted.ts": lines(
        "const PLANTED_SAMPLES_MAX = 50;",
        "export const input = z.object({ samples: z.number().max(PLANTED_SAMPLES_MAX) });",
      ),
    };
    const lists = {
      NOT_ONE_BOUND: {
        "samples .max(50)": {
          declared: [terrain, overlay],
          reason: "The contracts each cap the points a sample reads.",
        },
      },
    };
    const judged = (tree) => judgeOneBound(boundsHeldTwice(read(tree)), lists);

    expect(judged(modules)).toEqual({ stale: [], unlisted: [] });

    // The positive control: a third declaration bounding a listed field is a new copy, by name.
    expect(judged({ ...modules, ...third })).toEqual({
      stale: [],
      unlisted: [`samples .max(50): ${planted} is no declaration its entry lists`],
    });

    // A listed declaration that left is stale by name, beside the copy that took its place, and
    // an entry whose field one declaration bounds is stale whole.
    expect(
      judged({
        "studio/map/contracts/terrain.ts": modules["studio/map/contracts/terrain.ts"],
        ...third,
      }),
    ).toEqual({
      stale: [`NOT_ONE_BOUND samples .max(50): ${overlay} does not bound the field`],
      unlisted: [`samples .max(50): ${planted} is no declaration its entry lists`],
    });
    expect(
      judged({ "studio/map/contracts/terrain.ts": modules["studio/map/contracts/terrain.ts"] }),
    ).toEqual({
      stale: ["NOT_ONE_BOUND samples .max(50): one declaration bounds the field"],
      unlisted: [],
    });

    // And a field no entry names is reported by its declarations, as the tree test prints it.
    expect(judgeOneBound(boundsHeldTwice(read(modules)), {})).toEqual({
      stale: [],
      unlisted: [`samples .max(50): ${terrain} and ${overlay}`],
    });
  });

  it("leaves alone a bound it cannot read as a number, a bound in no field and one written in place", () => {
    const bounds = read({
      "studio/a/contracts/a.ts": lines(
        'import { TURN } from "@mountaya/elements/units";',
        "const BEARING_MIN = -TURN / 2;",
        "const NAME_MAX = 30;",
        "const nameSchema = z.string().max(NAME_MAX);",
        "export const input = z.object({",
        "  bearing: z.number().min(BEARING_MIN),",
        "  pitch: z.number().max(Math.max(60, 85)).max(85),",
        "});",
      ),
    });

    expect(
      bounds.map(({ declared, field, value, written }) => [written, field, value, declared]),
    ).toEqual([
      ["NAME_MAX", null, 30, "NAME_MAX (studio/a/contracts/a.ts)"],
      ["BEARING_MIN", "bearing", null, null],
      ["Math.max(60, 85)", "pitch", null, null],
    ]);
    expect([...boundsHeldTwice(bounds)]).toEqual([]);
  });
});

describe("the entry-code reader", () => {
  it("reads a code written in place, behind a declaration and behind an import, and nothing it cannot follow", () => {
    const reader = memoryReader({
      "src/codes.ts": lines('export const IMPORTED_CODE = "FORBIDDEN";'),
      "src/errors.ts": lines(
        'import { IMPORTED_CODE } from "./codes.js";',
        'const LOCAL_CODE = "LIMIT_REACHED" as const;',
        "const carriesEntryCode = (error: unknown, code: string): boolean => error === code;",
        "export const refused = (error: unknown, code: string): boolean =>",
        '  carriesEntryCode(error, "CONFLICT") ||',
        "  carriesEntryCode(error, LOCAL_CODE) ||",
        "  carriesEntryCode(error, IMPORTED_CODE) ||",
        "  carriesEntryCode(error, code) ||",
        "  carriesEntryCode(error, codeOf(error)) ||",
        '  hasCode(error, "NOT_A_CALL_IT_READS");',
      ),
    });

    // A parameter and the answer of a call are codes nobody can read off the source, and a call
    // of another function is no read of an entry's code.
    expect(entryCodesReadIn("src/errors.ts", reader)).toEqual([
      { code: "CONFLICT", line: 5 },
      { code: "LIMIT_REACHED", line: 6 },
      { code: "FORBIDDEN", line: 7 },
      { code: null, line: 8 },
      { code: null, line: 9 },
    ]);
  });
});

describe("the studio's copies of the contract", () => {
  it(
    "walks the trees it judges",
    () => {
      const { contracts, enums, files, vocabularies } = scan();

      // Positive controls. Every rule here is the kind that passes forever once its input goes
      // empty, and a walk that found nothing reports a clean tree in a clean tree's words.
      expect(files.length, "the walk found almost no studio modules").toBeGreaterThan(200);
      expect(contracts.length, "the walk found almost no tool contracts").toBeGreaterThan(20);
      expect(
        vocabularies.length,
        "the walk found almost no generated vocabularies",
      ).toBeGreaterThan(50);
      expect(enums.length, "the walk found almost no zod enums").toBeGreaterThan(50);
      expect(
        enums.filter(({ mirrors }) => mirrors.length > 0).length,
        "the walk matched almost no enum to a generated vocabulary",
      ).toBeGreaterThan(10);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "reads the members of every zod enum",
    () => {
      const unread = scan()
        .enums.filter(({ read }) => !read)
        .map(({ key }) => key);

      expect(
        unread,
        "these z.enum calls are built from something the walk cannot read: a call, a spread or " +
          "a name it cannot follow. Build each from a literal, a record or a tuple declared in " +
          "this tree",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "ties every zod enum over a generated vocabulary to it both ways, or lists it as no mirror",
    () => {
      const { enums } = scan();
      const mirrors = enums.filter(({ mirrors }) => mirrors.length > 0);
      const oneWay = mirrors
        .filter(({ twoWay }) => !twoWay)
        .map(({ key }) => key)
        .sort();
      const listed = (key) => key in NOT_A_MIRROR;

      console.log(
        `contract-mirrors (enums): ${mirrors.length} checked, ` +
          `${oneWay.filter(listed).length} exempt (NOT_A_MIRROR), of ${enums.length} enum(s) read`,
      );

      expect(
        mirrors
          .filter(({ key, twoWay }) => !twoWay && !listed(key))
          .map(({ key, mirrors: of }) => `${key} (mirrors ${of.join(", ")})`),
        "these zod enums copy a generated vocabulary with no tie that fails in both directions. " +
          "Build each from a record declared `as const satisfies { [K in T]: K }`, T the " +
          "generated type, so a member the contract adds or drops fails tsc at the declaration",
      ).toEqual([]);

      expect(
        staleEntries(NOT_A_MIRROR, oneWay),
        "these NOT_A_MIRROR entries overlap no generated vocabulary any more, or are gone. " +
          "Delete each",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "reads every bound in a tool contract from a declaration",
    () => {
      const { bounds, contracts } = scan();

      console.log(
        `contract-mirrors (bounds): ${contracts.length} contract module(s) checked, 0 exempt`,
      );

      expect(
        bounds.map(({ found, path }) => `${path}: ${found.join(", ")}`),
        "these tool contracts write a bound in place. Read each from a named constant or a " +
          "schema declared once, beside the other facts its field carries",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "bounds a field to one number through one declaration, or lists the field",
    () => {
      const { named } = scan();
      const twice = boundsHeldTwice(named);
      const unread = named.filter(({ value }) => value === null);
      const { stale, unlisted } = judgeOneBound(twice, { NOT_ONE_BOUND });

      console.log(
        `contract-mirrors (one bound): ${named.length} named bound(s) checked, ` +
          `${[...twice.keys()].filter((key) => key in NOT_ONE_BOUND).length} exempt ` +
          `(NOT_ONE_BOUND), ${unread.length} computed and left alone`,
      );

      // Positive controls: a pass that followed no name, or keyed no bound by a field, reports a
      // clean tree.
      expect(named.length, "the pass found almost no named bound").toBeGreaterThan(40);
      expect(
        named.filter(({ field, value }) => field !== null && value !== null).length,
        "the pass read almost no named bound to its field and its number",
      ).toBeGreaterThan(30);

      expect(
        unlisted,
        "these fields are bounded to one number through two declarations. Keep one constant and " +
          "read it in both schemas, or list the field under NOT_ONE_BOUND with what each bound " +
          "is, where the two are separate facts. An entry excuses the declarations it lists and " +
          "no other",
      ).toEqual([]);

      expect(
        stale,
        "these entries excuse a declaration that does not bound the field. Delete the entry of " +
          "a field one declaration bounds, and the declaration that left an entry",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "writes every anchored pattern in one studio module",
    () => {
      const { patterns } = scan();
      const repeated = [...patterns]
        .filter(([, paths]) => paths.length > 1)
        .map(([pattern]) => pattern)
        .sort();

      console.log(`contract-mirrors (patterns): ${patterns.size} pattern(s) checked, 0 exempt`);

      // A positive control: a reader that found no pattern would report none repeated.
      expect(patterns.size, "the walk found almost no anchored pattern").toBeGreaterThan(5);

      expect(
        repeated.map((pattern) => `${pattern} in ${patterns.get(pattern).join(", ")}`),
        "these patterns are written more than once. Declare each once and read it everywhere",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "reads off an error entry only a code the contract declares",
    () => {
      const { entryCodes, vocabularies } = scan();
      const declared = new Set(
        ERROR_CODE_VOCABULARIES.flatMap((label) => {
          const vocabulary = vocabularies.find((found) => found.label === label);

          // A control on the labels: a vocabulary the generator moved would leave the declared
          // set short, and every code read against it would fail for a reason it does not name.
          expect(vocabulary, `the generated vocabulary ${label}`).toBeDefined();

          return vocabulary.members;
        }),
      );

      console.log(`contract-mirrors (entry codes): ${entryCodes.length} checked, 0 exempt`);

      // A positive control: a walk that found no call reports every code it read as declared.
      expect(
        entryCodes.length,
        `the walk found no code the studio reads off an error entry: is ${ENTRY_CODE_READER} renamed?`,
      ).toBeGreaterThan(0);

      expect(
        entryCodes.filter(({ code }) => code === null).map(({ site }) => site),
        `these calls of ${ENTRY_CODE_READER} name a code the walk cannot read. Write the code in ` +
          "place, or bind it to a string in a declaration of its own",
      ).toEqual([]);

      expect(
        entryCodes
          .filter(({ code }) => code !== null && !declared.has(code))
          .map(({ code, site }) => `${site} ${code}`),
        "these codes are read off an error entry and no surface of the contract declares them, " +
          "so the API never sends them. Read a code the contract declares, or add the code to " +
          "the contract first",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "leaves room under the client_tools bound, and names every tool as the contract does",
    async () => {
      const [{ studioToolContracts }, { SURFACES }, { ToolBus }, handlers, registry] =
        await Promise.all([
          import("../../../packages/studio/src/bus/contracts/studioTools.ts"),
          import("../../../packages/studio/src/agent/rules/surfaces.gen.ts"),
          import("../../../packages/studio/src/bus/rules/bus.ts"),
          import("../../../packages/studio/src/bus/rules/handlerRegistry.ts"),
          import("../../../packages/studio/src/bus/rules/studioRegistry.ts"),
        ]);
      const bus = new ToolBus();
      registry.registerStudioTools(bus, handlers.createStudioHandlers());

      const registered = Object.keys(studioToolContracts).length;
      const capabilities = new Set(
        Object.values(studioToolContracts).map(({ capability }) => capability),
      );
      const visible = bus.manifest(capabilities).length;
      const routed = new Set(SURFACES.flatMap(({ members }) => members)).size;

      console.log(
        `contract-mirrors (tools): ${visible} agent-visible of ${registered} registered, ` +
          `${routed} routed at widest, bound ${CLIENT_TOOLS_MAX}, reserve ${HOST_TOOL_RESERVE}`,
      );

      // Controls: a manifest built from an empty bus, or from a capability set that grants
      // nothing, is a small number that passes.
      expect(capabilities, "the contracts declare almost no capability").toEqual(
        new Set(["authenticated", "editor", "embedding"]),
      );
      expect(visible, "the full manifest lists almost nothing").toBeGreaterThan(100);
      expect(
        visible,
        "every registered tool reached the manifest; is agentHidden read?",
      ).toBeLessThan(registered);

      expect(
        visible + HOST_TOOL_RESERVE,
        `the studio's agent-visible tools leave fewer than ${HOST_TOOL_RESERVE} of the ` +
          `${CLIENT_TOOLS_MAX} client_tools a run may carry for a host's own tools and its ` +
          "plugins. Mark a tool agentHidden when the model has no use for it, or route it",
      ).toBeLessThanOrEqual(CLIENT_TOOLS_MAX);
      expect(
        routed,
        `every surface selected at once routes more than the ${CLIENT_TOOLS_MAX} names ` +
          "server_tools may carry",
      ).toBeLessThanOrEqual(CLIENT_TOOLS_MAX);
      // Controls on the name shape: an underscore is the contract's own counter-example.
      expect(clientToolNameShape.test("studio.itinerary_publish")).toBe(false);
      expect(clientToolNameShape.test("studio.itinerary.publish")).toBe(true);
      expect(
        Object.keys(studioToolContracts).filter(
          (name) => !clientToolNameShape.test(name) || name.length > CLIENT_TOOL_NAME_MAX,
        ),
        `these tool names are not client tool names the contract accepts: dot-separated ` +
          `letters, digits and hyphens, at most ${CLIENT_TOOL_NAME_MAX} characters. A run ` +
          "carrying one is refused whole",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );
});

describe("the lists", () => {
  it("value every entry by a sentence of its own", () => {
    for (const [name, list] of Object.entries(LISTS)) {
      for (const [key, entry] of Object.entries(list)) {
        // A list of the one-bound pass values an entry by its declarations beside the sentence.
        const reason = typeof entry === "string" ? entry : entry.reason;

        expect(typeof reason, `${name} ${key}`).toBe("string");
        expect(
          reason.length,
          `${name} ${key} needs a reason, not a label: say what it is and what removes it`,
        ).toBeGreaterThanOrEqual(30);
        expect(reason, `${name} ${key} is not a sentence`).toMatch(/\.$/);
      }
    }
  });
});
