// Generates a README props table from the interfaces a package is configured through.
//
//   node scripts/generate/generate-readme-props.mjs
//   node scripts/generate/generate-readme-props.mjs --check    # non-zero on drift
//
// The twin of `generate-readme-exports.mjs`, one level finer. That one answers "what does this
// package publish"; this one answers "what does this surface take", for the few interfaces
// that ARE a package's configuration surface (`SUBJECTS`). `MountayaStudioHost` is the one
// that matters: a consumer mounts exactly one component and everything they can decide about
// the studio is a prop on it, so a table of those props is the studio's configuration reference
// and there is nowhere else to read it.
//
// Generated for the reason the exports table is: a hand-written table is right on the day it is
// written. A prop added to the host and not to the README is a capability a consumer concludes
// does not exist, and unlike a missing export, there is no import they could try that would
// tell them otherwise.
//
// The DOC COMMENT is the description. Writing the table by hand would mean a second description
// of each prop, drifting from the one the editor shows on hover, and the two disagreeing is
// worse than one of them being terse. So the rule this encodes is that a published prop carries
// a doc comment: a prop without one fails the generator by name rather than producing a row with
// an empty cell.
//
// Parsed with the TypeScript compiler, like the exports table, because a props interface is
// exactly where the shapes a regular expression misreads live: a union spanning lines, a
// generic with a nested object, an indexed access into another package's type.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "@typescript/typescript6";

import { generatedSpan, parseModule } from "../lib/proseSources.mjs";
import { entryPoints, exportsOf, resolveSpecifier } from "../lib/publicSurface.mjs";

// The package whose README is being generated, which is the directory npm ran this from.
const ROOT = process.cwd();
const CHECK = process.argv.includes("--check");

const README = path.join(ROOT, "README.md");

const START = "<!-- props:start -->";
const END = "<!-- props:end -->";

/**
 * The interfaces documented, per package, each by the name its package publishes it under.
 *
 * A table rather than a convention, because "which of these is the configuration surface" is a
 * judgement and not something a directory layout can answer. What IS mechanical is that the
 * judgement was made: the record is CLOSED over every package, and an empty list is how a
 * package says it has no configuration surface to document. A package absent from it fails the
 * script rather than being quietly skipped: a package skipped in silence is one whose props a
 * consumer actually configures, `transformRequest` among them, under a run that reports "nothing
 * to document in this package" over the top of them.
 *
 * The test for an entry is the consumer's question, not the author's: is this the interface
 * somebody reads to find out what they may decide? `MountayaStudioHostProps` and
 * `MountayaStudioProps` are the two a studio is configured through, and `MountayaMapOptions` is
 * the one a map is. Everything else in the tree is a component placed by something else, and its
 * props belong in its own doc comments rather than in a table nobody arrives at.
 *
 * An entry is a name and no path. A subject is an interface a consumer can import, so
 * `declarationOf` finds its module through the package's entry points, and a module that moves
 * takes its table with it.
 */
const SUBJECTS = {
  // Transport and its React binding configure through a constructor and a provider, both of
  // which the exports table and the README's prose already walk a reader through.
  "@mountaya/client": [],
  "@mountaya/client-react": [],
  "@mountaya/elements": ["MountayaMapOptions"],
  // Every element here is placed by a host in its own page, so there is no ONE of them a reader
  // configures the package through: the entry-point table is how that README is navigated.
  "@mountaya/elements-react": [],
  // No component, so no props: the studio's rules are configured by what a host passes to the
  // surfaces in `studio-react`, and those are the subjects listed below.
  "@mountaya/studio": [],
  "@mountaya/studio-react": ["MountayaStudioHostProps", "MountayaStudioProps"],
};

/**
 * The module that declares an interface this package publishes, and the name it is declared
 * under there, or `undefined` when no entry point publishes one of that name.
 *
 * It starts where a consumer starts, at each entry point of `package.json#exports`, and follows
 * the named re-exports to the declaration, through a rename on the way (`export { A as B }`).
 * So the record above holds no path, and nothing here states where a package keeps a module.
 */
const declarationOf = (name) => {
  for (const { barrel } of entryPoints(ROOT)) {
    const declared = exportedFrom(barrel, name);
    if (declared !== undefined) {
      return declared;
    }
  }

  return undefined;
};

/**
 * The module that declares an interface one module exports under a name, and the name it is
 * declared under there, or `undefined` when the name leads to no interface of this package.
 */
const exportedFrom = (file, name) => {
  const seen = new Set();
  let current = { file, name };

  while (current !== null && !seen.has(`${current.file} ${current.name}`)) {
    seen.add(`${current.file} ${current.name}`);

    const { local, reexported } = exportsOf(current.file);
    const declared = local.get(current.name);
    if (declared !== undefined && ts.isInterfaceDeclaration(declared.node)) {
      return current;
    }

    const hop = reexported.get(current.name);
    const target =
      hop === undefined || hop.specifier === null ? null : moduleOf(current.file, hop.specifier);
    current = target === null ? null : { file: target, name: hop.original };
  }

  return undefined;
};

/** Resolves a manifest as the package this script runs in would: from its own directory. */
const requireFromPackage = createRequire(path.join(ROOT, "package.json"));

/**
 * The module an entry point of another package names under the source condition, or `null`.
 *
 * A sibling of the family states where each entry's source is, and that is the file read: its
 * `dist` may not be built when a README is generated, and a declaration file holds no doc
 * comment a row could be written from. The package is found the way an import of it is, by
 * resolving its manifest from this package, wherever npm linked it.
 *
 * `null` is every way there is no source to read: a package that is not installed, one whose
 * manifest is not published, an entry the manifest does not hold, and an entry with no source
 * condition, which is how a package outside the family reads. Somebody else's interface is
 * somebody else's contract, and a row is never written from one.
 */
const sourceEntry = (specifier) => {
  const parts = specifier.split("/");
  const named = parts.slice(0, specifier.startsWith("@") ? 2 : 1);
  const subpath = [".", ...parts.slice(named.length)].join("/");

  let manifest;
  try {
    manifest = requireFromPackage.resolve(`${named.join("/")}/package.json`);
  } catch {
    return null;
  }

  const target = JSON.parse(fs.readFileSync(manifest, "utf8")).exports?.[subpath];
  const source =
    typeof target === "object" && target !== null ? target["@mountaya/source"] : undefined;
  if (typeof source !== "string") {
    return null;
  }

  const barrel = path.join(fs.realpathSync(path.dirname(manifest)), source);

  return fs.existsSync(barrel) ? barrel : null;
};

/**
 * The module a specifier written in one module names, or `null` when none can be read: a
 * module of this package by its relative path, and a sibling's entry point by its source.
 */
const moduleOf = (fromFile, specifier) =>
  specifier.startsWith(".") ? resolveSpecifier(fromFile, specifier) : sourceEntry(specifier);

/** parse reads a module into a SourceFile: syntax only, which is all a props table needs. */
const parse = (file) => parseModule(file, fs.readFileSync(file, "utf8"));

/**
 * The first sentence of a doc comment, which is what a table cell holds.
 *
 * A props docblock in this repository is a paragraph and often several: the reason the prop is
 * shaped the way it is, what its absence means, which mistake it prevents. All of that belongs
 * where it is; none of it belongs in a table row. The first sentence is the summary the author
 * already wrote, so taking it needs no second description and cannot disagree with the first.
 *
 * `{@link X}` collapses to `X`: a table cell has nowhere for the link to go, and the braces read
 * as noise beside the type column.
 *
 * A sentence ends at a full stop that a space or the end of the text follows, outside a code
 * span. The stop in `map.raw`, in a file name, in a decimal and after an abbreviation ends
 * nothing, and a cell cut at one would close on an open code span.
 */
const summary = (text) => {
  const flat = text
    .replace(/\{@link\s+([^}]+)\}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  return firstSentence(flat).replace(/\|/g, "\\|");
};

/** The abbreviations a sentence carries a full stop after and goes on from. */
const ABBREVIATIONS = ["e.g.", "i.e.", "cf.", "vs."];

/** The text up to its first sentence end, or all of it when it holds none. */
const firstSentence = (text) => {
  let inCode = false;

  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "`") {
      inCode = !inCode;
    }

    const ends =
      text[at] === "." &&
      !inCode &&
      (at + 1 === text.length || text[at + 1] === " ") &&
      !ABBREVIATIONS.some((abbreviation) => text.slice(0, at + 1).endsWith(abbreviation));
    if (ends) {
      return text.slice(0, at + 1);
    }
  }

  return text;
};

/**
 * Every doc comment the parser attached to a member, oldest first.
 *
 * `jsDoc` is not on the public TypeScript node type: it is attached by the parser and read by
 * every tool that needs it, which is why this reads it off a widened node rather than through a
 * typed accessor that does not exist.
 *
 * It is an ARRAY because consecutive blocks all attach to the one declaration that follows them.
 * That is the whole mechanism behind the defect `orphansOf` below exists to catch, and it is why
 * `docOf` takes the last rather than the first.
 */
const docsOf = (member) => /** @type {{ jsDoc?: { comment?: unknown }[] }} */ (member).jsDoc ?? [];

/**
 * The doc comment that actually sits above a member, or nothing.
 *
 * The LAST block, not the first: with two blocks in front of one property the second is the one
 * written for it, and the first belongs to a property renamed or removed out from under it.
 * Taking the first would describe the property with another one's sentence.
 */
const docOf = (member) => {
  const doc = docsOf(member).at(-1);
  const comment = doc?.comment;

  if (typeof comment === "string") {
    return comment;
  }

  // A comment containing a `{@link}` arrives as an array of parts rather than a string.
  return Array.isArray(comment)
    ? comment.map((part) => (typeof part === "string" ? part : (part.text ?? ""))).join("")
    : undefined;
};

/**
 * The type a member states, as source text, without the `| undefined` an optional member ends on.
 *
 * Every optional member is written `?: T | undefined`, so a consumer compiling with
 * `exactOptionalPropertyTypes` can pass `undefined` explicitly; `optional-members.test.mjs` holds
 * the tree to it. In a table that already marks each prop as required or not, that suffix tells a
 * reader nothing they act on, and around a function type it brings a pair of parentheses with it.
 * So the last member of an optional prop's union is left out when it is `undefined`, and a type
 * left alone inside parentheses is printed without them.
 *
 * A required member is printed as written: `undefined` there is a value the caller must be ready
 * to pass. So is an `undefined` anywhere but last, and one inside a function's return type, which
 * is part of what the prop is.
 */
const statedType = (member) => {
  const type = member.type;
  if (type === undefined) {
    return "unknown";
  }

  const last = ts.isUnionTypeNode(type) ? type.types.at(-1) : undefined;
  if (member.questionToken === undefined || last?.kind !== ts.SyntaxKind.UndefinedKeyword) {
    return type.getText();
  }

  const stated = type.types.slice(0, -1);
  const [only] = stated;
  if (stated.length === 1 && only !== undefined) {
    return (ts.isParenthesizedTypeNode(only) ? only.type : only).getText();
  }

  // From the first stated member to the last, so a union the formatter broke over lines loses
  // the operator that leads it along with the one that led `undefined`.
  return type
    .getSourceFile()
    .text.slice(
      stated.at(0)?.getStart() ?? type.getStart(),
      stated.at(-1)?.getEnd() ?? type.getEnd(),
    );
};

/**
 * The declared type, printed from the source as it would be written on one line.
 *
 * A type the formatter wraps keeps, once its whitespace is folded, the space after its opening
 * bracket and the trailing comma before its closing one. Both are removed, so a wrapped
 * signature reads `(url: string, resourceType?: string) => …` and not `( url: string, … , )`.
 *
 * The pipes of a union are escaped even though the cell is a code span: a table row is split on
 * `|` before any inline syntax is parsed, so an unescaped union silently becomes extra columns
 * and the description ends up in one of them.
 */
const typeOf = (member) =>
  statedType(member)
    .replace(/\s+/g, " ")
    .replace(/([([<]) /g, "$1")
    .replace(/, ([)\]>])/g, "$1")
    .replace(/\|/g, "\\|");

/** The first line of a doc comment, which is how an orphan is named in a diagnostic. */
const firstLine = (comment) => {
  const text = typeof comment === "string" ? comment : summary(String(comment ?? ""));

  return text.split("\n")[0]?.trim().slice(0, 90) || "(empty)";
};

/**
 * Doc comments in an interface with no property after them.
 *
 * The inverse of the rule above, and the one nothing else observes. A prop with no doc fails
 * loudly; a doc with no prop fails SILENTLY and worse: the parser attaches every consecutive
 * block to the next declaration, so an orphan does not vanish, it steals the row of whichever
 * property happens to follow it. The row it writes is grammatical, plausible and wrong (a
 * `seams` described as the studio's sentences), which is exactly the failure a generated table
 * is supposed to be incapable of.
 *
 * Two shapes are reported. A block wedged between a property and the block below it shows up as
 * a member carrying more than one; a block after the last property shows up as `/**` in the text
 * between that property and the closing brace.
 */
const orphansOf = (statement, members) => {
  const found = members.flatMap((member) => {
    const docs = docsOf(member);

    // The last block is the property's own. Everything before it lost its property.
    return docs
      .slice(0, -1)
      .map((doc) => `${firstLine(doc.comment)} (above ${member.name.getText()})`);
  });

  const last = members.at(-1);
  if (last !== undefined) {
    const tail = statement.getSourceFile().text.slice(last.getEnd(), statement.getEnd());
    if (tail.includes("/**")) {
      found.push(
        `${firstLine(tail.split("/**")[1]?.split("*/")[0] ?? "")} (after the last property)`,
      );
    }
  }

  return found;
};

/**
 * Ends the run when an interface whose members become rows holds a doc comment with no property
 * after it, naming each. Asked of a subject, of an interface it inherits from and of a group it
 * unfolds: a block left behind is read by nobody in any of them.
 */
const refuseOrphans = (interfaceName, statement, members) => {
  const orphans = orphansOf(statement, members);

  if (orphans.length === 0) {
    return;
  }

  console.error(
    `generate-readme-props: ${interfaceName} has ${orphans.length} doc comment(s) with no property after them.`,
  );
  for (const orphan of orphans) {
    console.error(`  - ${orphan}`);
  }
  console.error(
    "  A block left behind by a renamed or removed prop is attached to the declaration that\n" +
      "  follows it, and no row of the table reads it. Delete it, or put its property back.",
  );
  process.exit(1);
};

/**
 * The doc comment of a member that becomes a row, a prop of a subject or a member of a group it
 * unfolds. A member with none ends the run by name: its row would hold an empty cell.
 */
const documented = (interfaceName, member) => {
  const doc = docOf(member);

  if (doc === undefined) {
    console.error(
      `generate-readme-props: ${interfaceName}.${member.name.getText()} has no doc comment.\n` +
        "  Every published prop carries one: it is what this table is built from, and it " +
        "is what a consumer's editor shows on hover.",
    );
    process.exit(1);
  }

  return doc;
};

/**
 * The rows an interface inherits, each name once, less the ones its own rows state again.
 *
 * A row is a prop a consumer may pass, and an interface holds one prop a name however many of
 * its parents declare it: its own declaration where it states the prop again, and the first
 * parent's otherwise. The compiler holds the declarations of one member by several parents to
 * one type, so the first read stands for every one of them. `inherited` is in the order the
 * parents are extended, and the answer keeps it.
 */
const inheritedOnce = (inherited, own) => {
  const stated = new Set(own.map((row) => row.name));

  return inherited.filter((row) => {
    const first = !stated.has(row.name);
    stated.add(row.name);

    return first;
  });
};

/**
 * The members of a grouped prop, when its type is one of this repository's own config objects.
 *
 * A grouped prop's row says `appearance` / `StudioAppearanceConfig`, which is accurate and
 * useless: a reader looking for "how do I change the colours" now has a type name to go and find
 * in a package they have not cloned. So the table unfolds one level.
 *
 * It unfolds a prop whose type is an interface this repository declares AND whose name ends in
 * `Config`, which is the suffix the grouped config objects carry. Both halves are load-bearing.
 * Without the first, a prop typed `MantineThemeOverride` would drag somebody else's contract in
 * here; without the second, `MountayaMapOptions` unfolds (every option of a map, under the one
 * prop that takes one), which is a different document.
 *
 * INHERITED members are included, which is the half that matters for a shared config type:
 * `StudioHostAppearanceConfig extends StudioAppearanceConfig`, and a reader of the host's table
 * does not care which half of that a prop came from. A parent is read as {@link readableParent}
 * reads a subject's: `StudioI18nConfig` extends an interface `@mountaya/elements/i18n`
 * publishes, and the members declared there are the ones a host sets most.
 */
const membersOfGroup = (type) => {
  const name = /^([A-Z]\w*Config)$/.exec(type.trim())?.[1];
  const declaredIn = name === undefined ? undefined : LOCAL_INTERFACES.get(name);
  if (name === undefined || declaredIn === undefined) {
    return undefined;
  }

  const seen = new Set();
  const collect = (file, interfaceName) => {
    // By module and name: modules of one package may each keep an interface of one name to
    // themselves.
    const key = `${file} ${interfaceName}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);

    for (const statement of parse(file).statements) {
      if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== interfaceName) {
        continue;
      }

      const inherited = (statement.heritageClauses ?? []).flatMap((clause) =>
        clause.types.flatMap((parent) => {
          const declared = readableParent(file, interfaceName, parent);

          return collect(declared.file, declared.name);
        }),
      );
      const members = statement.members.filter(ts.isPropertySignature);

      refuseOrphans(interfaceName, statement, members);

      const own = members.map((member) => ({
        name: member.name.getText(),
        required: member.questionToken === undefined,
        summary: summary(documented(interfaceName, member)),
        type: typeOf(member),
      }));

      return [...inheritedOnce(inherited, own), ...own];
    }

    return [];
  };

  const members = collect(declaredIn, name);

  return members.length === 0 ? undefined : members.sort((a, b) => (a.name < b.name ? -1 : 1));
};

/**
 * Every interface this package declares, by name.
 *
 * Built once from the package's own `src`, which is the boundary that makes the unfolding
 * safe: an interface from `node_modules` is somebody else's contract and stays a row.
 */
const LOCAL_INTERFACES = (() => {
  const found = new Map();

  const walk = (directory) => {
    if (!fs.existsSync(directory)) {
      return;
    }

    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        for (const match of fs.readFileSync(full, "utf8").matchAll(/^export interface (\w+)/gm)) {
          found.set(match[1], full);
        }
      }
    }
  };

  walk(path.join(ROOT, "src"));

  return found;
})();

/**
 * The interface a heritage clause of one module names, as the module that declares it and its
 * name there, or `undefined` where no module this script may read declares one.
 *
 * It is looked for where the compiler would find it: declared in the module itself, exported or
 * not, imported by name from a module of this package, through the re-exports on the way, or
 * imported by name from an entry point of a sibling, read as {@link sourceEntry} finds it.
 */
const inheritedFrom = (file, name) => {
  const source = parse(file);

  if (
    source.statements.some(
      (statement) => ts.isInterfaceDeclaration(statement) && statement.name.text === name,
    )
  ) {
    return { file, name };
  }

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }

    const bindings = statement.importClause?.namedBindings;
    const element =
      bindings !== undefined && ts.isNamedImports(bindings)
        ? bindings.elements.find((each) => each.name.text === name)
        : undefined;
    if (element === undefined) {
      continue;
    }

    const target = moduleOf(file, statement.moduleSpecifier.text);

    return target === null ? undefined : exportedFrom(target, element.propertyName?.text ?? name);
  }

  return undefined;
};

/**
 * The interface one heritage type of `child` names, as the module that declares it and its name
 * there. A parent this script cannot read ends the run by name.
 *
 * What an interface inherits is rows of the table, for a subject and for a group it unfolds
 * alike, and a table printed without them is short by rows nothing counted while the run exits
 * 0. The parents this script cannot read are an interface of a package outside the family, a
 * type a utility builds, and an interface named with type arguments.
 */
const readableParent = (file, child, parent) => {
  const declared =
    parent.typeArguments === undefined && ts.isIdentifier(parent.expression)
      ? inheritedFrom(file, parent.expression.text)
      : undefined;

  if (declared === undefined) {
    console.error(
      `generate-readme-props: ${child} extends ${parent.getText()}, which is no interface this package declares and none a sibling publishes.\n` +
        `  What ${child} inherits is rows of this table, and the table cannot list what it cannot\n` +
        "  read. Declare the members on the interface, or extend an interface of this package\n" +
        "  or of an entry point a sibling publishes its source for, named without type arguments.",
    );
    process.exit(1);
  }

  return declared;
};

/**
 * Every property of one interface, inherited ones first, each in the order it is declared.
 *
 * Declaration order rather than alphabetical, deliberately: the interface groups its props by
 * what they configure, and sorting the table would scatter the seams across it. the linter sorts
 * the interface itself, so the order is stable without this script imposing one.
 *
 * A prop an interface inherits is a prop a consumer may pass, so each interface the subject
 * extends is read the same way and its rows come first. A prop the subject states again keeps
 * the subject's row alone, and a prop it inherits by more than one path is listed once, as
 * {@link inheritedOnce} reads it. A parent this script cannot read ends the run by name, as
 * {@link readableParent} states it.
 */
const propsOf = (file, name) => {
  const source = parse(file);

  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== name) {
      continue;
    }

    const members = statement.members.filter(ts.isPropertySignature);

    refuseOrphans(name, statement, members);

    const inherited = (statement.heritageClauses ?? []).flatMap((clause) =>
      clause.types.flatMap((parent) => {
        const declared = readableParent(file, name, parent);

        return propsOf(declared.file, declared.name);
      }),
    );
    const own = members.map((member) => ({
      group: membersOfGroup(typeOf(member)),
      name: member.name.getText(),
      required: member.questionToken === undefined,
      summary: summary(documented(name, member)),
      type: typeOf(member),
    }));

    return [...inheritedOnce(inherited, own), ...own];
  }

  console.error(`generate-readme-props: ${file} declares no interface named ${name}.`);
  process.exit(1);
};

/** One row, spelled the same whether it is a prop or a member of a group. */
const row = ({ name: property, required, summary: text, type }) =>
  `| \`${property}\`${required ? " **(required)**" : ""} | \`${type}\` | ${text} |`;

const HEADER = ["| Prop | Type | |", "| --- | --- | --- |"];

/**
 * The table: one section per subject, and one SUB-TABLE per grouped prop.
 *
 * The recursion is one level deep and stops there, deliberately. `MountayaStudioHost` takes a
 * few config objects rather than dozens of flat props, and a reader wanting "how do I change the
 * colours" needs to see the members of `appearance`: a row saying `appearance` /
 * `StudioAppearanceConfig` sends them to a type they have to go and find. Going deeper would
 * start unfolding `StudioSeams`, a Mantine theme and a zod input shape into this README, which
 * is a different document.
 *
 * Required members are marked as anywhere else; a group itself is optional, so its members'
 * `required` marks read as "required IF you state the group", which is what they mean.
 */
const table = (sections) =>
  [
    START,
    "",
    "<!-- Generated by scripts/generate/generate-readme-props.mjs. Run `npm run generate:readme`. -->",
    ...sections.flatMap(({ name, props }) => [
      "",
      `#### \`${name.replace(/Props$/, "")}\``,
      "",
      ...HEADER,
      ...props.map(row),
      ...props.flatMap(({ group, name: property }) =>
        group === undefined ? [] : ["", `##### \`${property}\``, "", ...HEADER, ...group.map(row)],
      ),
    ]),
    "",
    END,
  ].join("\n");

const name = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).name;
const subjects = SUBJECTS[name];

if (subjects === undefined) {
  console.error(`generate-readme-props: ${name} is not in SUBJECTS.`);
  console.error(
    "  Name the interface a consumer configures this package through, or add an empty list to\n" +
      "  record that it has none. Silence is the one answer this script will not take: a package\n" +
      "  skipped for having no entry looks exactly like a package whose entry was forgotten.",
  );
  process.exit(1);
}

if (subjects.length === 0) {
  console.log("generate-readme-props: nothing to document in this package.");
  process.exit(0);
}

const readme = fs.readFileSync(README, "utf8");
// Read as the prose gates read it: a marker alone on its line, outside a block of code. The first
// place a marker's text sits may be a quote of it.
const region = generatedSpan(readme, "props");

if (region === null) {
  console.error(`generate-readme-props: README.md has no ${START} / ${END} region.`);
  console.error("Add the two markers where the table belongs, then re-run.");
  process.exit(1);
}

const sections = subjects.map((subject) => {
  const declared = declarationOf(subject);

  if (declared === undefined) {
    console.error(`generate-readme-props: ${name} publishes no interface named ${subject}.`);
    console.error(
      "  A subject is an interface a consumer can import: publish it from an entry point, or\n" +
        "  name in SUBJECTS the one this package is configured through.",
    );
    process.exit(1);
  }

  // The table is headed by the name a consumer imports, whatever its module calls it.
  return { name: subject, props: propsOf(declared.file, declared.name) };
});
const generated = `${readme.slice(0, region.from)}${table(sections)}${readme.slice(region.to)}`;
const counted = sections.reduce((total, section) => total + section.props.length, 0);

/** The rows that differ, so `--check` says what changed rather than only that something did. */
const drift = (before, after) => {
  const rows = (text) => {
    const span = generatedSpan(text, "props");

    return span === null
      ? []
      : text
          .slice(span.from, span.to)
          .split("\n")
          .filter((line) => line.startsWith("| `"));
  };

  const [was, is] = [new Set(rows(before)), new Set(rows(after))];

  return [
    ...[...was].filter((row) => !is.has(row)).map((row) => `  - ${row}`),
    ...[...is].filter((row) => !was.has(row)).map((row) => `  + ${row}`),
  ];
};

if (CHECK) {
  if (generated !== readme) {
    console.error("generate-readme-props: README.md props table has drifted.");

    const rows = drift(readme, generated);
    for (const row of rows.slice(0, 20)) {
      console.error(row);
    }

    if (rows.length > 20) {
      console.error(`  … and ${rows.length - 20} more row(s)`);
    }

    console.error("Regenerate with: npm run generate:readme");
    process.exit(1);
  }

  console.log(
    `generate-readme-props: ${counted} props across ${sections.length} component(s) match`,
  );
  process.exit(0);
}

fs.writeFileSync(README, generated);
console.log(`generate-readme-props: ${counted} props across ${sections.length} component(s)`);
