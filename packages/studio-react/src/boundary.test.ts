import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { UI_GLYPHS } from "@mountaya/elements/icons";

import packageJson from "../package.json" with { type: "json" };
import { type ModuleRead, moduleAt, sheetRules } from "../test/moduleReader.js";

/**
 * The never-rules for @mountaya/studio-react.
 *
 * This package is the one place in the family that brings a design system, so the rules it
 * keeps are not the ones its neighbours keep. What it must NOT do is fetch, name the data
 * family, carry licensed glyph data, or ship an i18n runtime. `@mountaya/elements-react` refuses
 * the first three as well; the design system it brings is the whole reason this package exists
 * separately.
 */

const ROOT = join(import.meta.dirname, "..");
const SRC = join(import.meta.dirname, ".");

/**
 * A JSX host element: a lowercase tag name whose `<` opens an expression rather than a
 * generic's argument list. See the render-free rule below for why the lookbehind is the whole
 * difference.
 */
const hostElement = /(?<![\w.])<[a-z][a-z0-9-]*[\s/>]/;

/**
 * The directories whose contents are the two renderer-free entry points, `./headless` and
 * `./map`.
 *
 * `map/` is named one level down because only part of it is that entry: the popups beside the
 * hooks are Mantine chrome published from the root, and they are as much this package as the
 * rows are. What the entry promises is that its own kinds (the hooks and the rules) reach none
 * of it.
 *
 * `cache/` is here because `./headless` publishes the cache binding: its modules are on that
 * entry's graph, whichever directory holds them.
 */
const RENDER_FREE_DIRECTORIES = [
  `${sep}cache${sep}`,
  `${sep}headless${sep}`,
  `${sep}map${sep}hooks${sep}`,
  `${sep}map${sep}rules${sep}`,
];

const everyModule = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return everyModule(full);
    }

    return /\.tsx?$/.test(entry) ? [full] : [];
  });

const sourceFiles = (dir: string): string[] =>
  everyModule(dir).filter((file) => !/\.test\.tsx?$/.test(file));

const files = sourceFiles(SRC);

/**
 * The suites, which is exactly what `files` leaves out: the positive control for the rules
 * that assert nothing SHIPPED reaches something. An absence is only a fact when the same scan
 * finds the thing somewhere.
 */
const testFiles = everyModule(SRC).filter((file) => /\.test\.tsx?$/.test(file));

/** A module's text with its comments taken out. What a string holds stays. */
const code = (path: string): string => moduleAt(path).code;

/** Every module a file names through an `import` or an `export ... from`. */
const specifiersOf = (path: string): string[] =>
  moduleAt(path).statements.map(({ specifier }) => specifier);

/** Whether a module constructs an `Intl` formatter itself: a `new Intl.Something(...)`. */
const constructsIntl = ({ source }: ModuleRead): boolean => {
  let found = false;

  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      /(?:^|\.)Intl$/.test(node.expression.expression.getText(source))
    ) {
      found = true;
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

describe("@mountaya/studio-react never-rules", () => {
  // Every module is read through the parser here, once, and inside no case: the read of the
  // whole tree is the suite's cost, and on a loaded machine it outlasts the time one case has.
  beforeAll(() => {
    for (const file of [...files, ...testFiles]) {
      moduleAt(file);
    }
  }, 120_000);

  it("keeps src/testing a leaf", () => {
    // The same rule `@mountaya/elements` holds over its own fixtures entry, for the same
    // reason and with one extra edge to lose. `./testing` publishes a seeded viewer, a host
    // registry double and itinerary fixtures so a consumer's suite can mount a studio surface
    // without rebuilding the context by hand, and every one of them is only free because a
    // consumer who writes no such test resolves none of it.
    //
    // The arrow points one way or it buys nothing. A shipped module importing `viewer.js` puts
    // a fixture viewer on the studio's own runtime path, where it reads as a panel that renders
    // entitlements nobody holds. Fixtures reach for the store and the registry by nature (they
    // exist to stand them up), so the edge is cheap to create and invisible afterwards.
    //
    // Scanned rather than trusted, and the suites are the control.
    const importsFixtures = (file: string): boolean =>
      specifiersOf(file).some((specifier) => /\btesting\//.test(specifier));

    const offenders = files
      .filter((file) => !relative(SRC, file).startsWith(`testing${sep}`))
      .filter(importsFixtures)
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);

    const importers = testFiles.filter(importsFixtures);

    expect(
      importers.length,
      "no suite imports the fixtures: is the rule above reading anything?",
    ).toBeGreaterThan(0);
  });

  it("renders nothing at all under ./headless or ./map", () => {
    // The promise those two entry points ARE. A consumer reaches for them because they have
    // their own lists, their own menus and their own spacing scale; a hook that returned even
    // one `<div>` would decide a layout for them, and a `className` would decide a stylesheet.
    //
    // The providers are the files here that return an element, and what they return is a
    // CONTEXT provider: no host element, nothing painted. That is the line: React composition
    // is allowed, DOM is not. Scanned on the source rather than the built graph because JSX
    // compiles to `jsx(...)` calls where a host tag and a component are both just an argument,
    // and the distinction this rule is about disappears in the output.
    //
    // It is the sharpest rule in this package and the only one aimed INWARD: everything else
    // here may render, and does. These two entries are what a consumer takes instead of the
    // design system, so a single element in them is the difference between a seam and a
    // second opinion about layout.
    const renderFree = files.filter((file) =>
      RENDER_FREE_DIRECTORIES.some((directory) => file.includes(directory)),
    );

    for (const file of renderFree) {
      const source = code(file);
      // A lowercase JSX tag is a DOM element; an uppercase one is a component.
      //
      // The lookbehind is what separates a tag from a TYPE ARGUMENT, and it is load-bearing
      // rather than defensive: `ReadonlySet<string>` opens with a lowercase name and closes
      // with an angle bracket exactly like a `<div>` does, and a .tsx file is free to contain
      // one. What it cannot contain is a type argument whose `<` is preceded by anything but an
      // identifier (a generic always follows the name it parameterizes), while a JSX tag's `<`
      // never is, since it opens an expression.
      if (file.endsWith(".tsx")) {
        expect(source, `${relative(SRC, file)}: renders a DOM element`).not.toMatch(hostElement);
      }

      expect(source, `${relative(SRC, file)}: styles something`).not.toMatch(/\bclassName[=:]/);
      expect(source, `${relative(SRC, file)}: styles something`).not.toMatch(/\bstyle=\{/);
    }

    // Two positive controls. The first: with no render-free files the loop above asserts
    // nothing, and a `sep` that stopped matching is exactly what that looks like.
    expect(renderFree.length).toBeGreaterThan(3);
    // The second, for the pattern itself. A regex tightened until it matches nothing passes
    // this rule for every file at once, and the tightening above is exactly the edit that
    // invites it, so the pattern is shown a host element and a type argument and has to tell
    // them apart.
    expect("return <div className={x} />;").toMatch(hostElement);
    expect("const seen: ReadonlySet<string> = new Set<string>();").not.toMatch(hostElement);
  });

  it("names no design system and no renderer on the source graph of ./headless", () => {
    // The built-graph rules further down hold the same two promises on what a consumer
    // downloads, after a build. This one reads the source, so a re-export added to the entry
    // fails here before anything is built: the statements a build keeps, followed through this
    // package's own modules, and every other module they name.
    //
    // A statement that is `import type` or `export type` erases whole and is not followed. One
    // that names a type inline stays in the output and is.
    const graph = new Set<string>();
    const reached = new Set<string>();

    const walk = (file: string): void => {
      if (graph.has(file)) {
        return;
      }
      graph.add(file);

      for (const { specifier, typeOnly } of moduleAt(file).statements) {
        if (typeOnly) {
          continue;
        }

        if (!specifier.startsWith(".")) {
          reached.add(specifier);
          continue;
        }

        const base = join(dirname(file), specifier).replace(/\.js$/, "");
        const target = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(candidate));
        expect(
          target,
          `${relative(SRC, file)} names ${specifier}, which is no module`,
        ).toBeDefined();
        if (target !== undefined) {
          walk(target);
        }
      }
    };

    walk(join(SRC, "headless", "index.ts"));

    const rendererBearing = new Set([
      "maplibre-gl",
      "@mountaya/elements",
      "@mountaya/elements-react",
      "@mountaya/elements/editor",
      "@mountaya/elements/video",
      "@mountaya/elements/view",
      "@mountaya/elements-react/editor",
    ]);

    expect([...reached].filter((specifier) => specifier.startsWith("@mantine/"))).toEqual([]);
    expect([...reached].filter((specifier) => rendererBearing.has(specifier))).toEqual([]);

    // The controls: the walk leaves the barrel, reaches the cache binding the entry publishes
    // and the query library that binding is written over, and the same walk from the root finds
    // the design system it must not find here.
    expect(graph.size).toBeGreaterThan(20);
    expect(graph).toContain(join(SRC, "cache", "rules", "studioCache.ts"));
    expect(reached).toContain("@tanstack/react-query");

    graph.clear();
    reached.clear();
    walk(join(SRC, "index.ts"));
    expect([...reached].some((specifier) => specifier.startsWith("@mantine/"))).toBe(true);
  });

  it("scans a non-trivial number of files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("never reaches its own barrel from inside a module", () => {
    // The rule `@mountaya/elements` and `@mountaya/studio` both keep, held here too: this is
    // the package with the most entry points to drag into each other.
    //
    // A module importing `../index.js` makes the barrel a cycle participant. TypeScript is
    // silent, because the graph is legal, and a TYPE import genuinely is fine since it erases.
    // A VALUE import is not, and it does not fail where it was written: it fails as
    // `Cannot read properties of undefined` on whatever was being constructed at import time,
    // in a consumer's suite, pointing at a line that is not the bug. The other half of the cost
    // is the bundle: a `./headless` chunk that suddenly carries Mantine because one module
    // took a convenient re-export, which is precisely what the renderer-free entries exist to
    // prevent.
    //
    // Asserted on the SPECIFIER rather than on the resolved graph, because that is what an
    // author writes and a reviewer reads. Writing the direct module import costs nothing and
    // removes the question. The self-reference through the package NAME is banned for the same
    // reason and is the spelling that is easy to miss, since it reads like any other import.
    let scanned = 0;

    for (const file of files) {
      if (file.endsWith(`${sep}index.ts`)) {
        continue;
      }
      scanned += 1;

      for (const specifier of specifiersOf(file)) {
        expect(specifier, file).not.toMatch(/^(?:\.\.\/)+index\.js$/);
        expect(specifier, file).not.toMatch(/^@mountaya\/studio-react(?:\/|$)/);
      }
    }

    // The control: a walk that skipped everything would report a clean tree.
    expect(scanned).toBeGreaterThan(50);
  });

  it("ships no source that names a test runner or reaches into test/", () => {
    // Two spellings of one mistake: a module inside the tarball that only makes sense inside
    // the suite. Both are silent. A shipped `vite-plus/test` import is a specifier the manifest cannot
    // declare, so it fails at a CONSUMER's resolver rather than here; a shipped import of
    // `../test/…` points outside `files` entirely, so the tarball carries the importer and not
    // the imported, and npm reports neither.
    //
    // The control is the file-count assertion above: both patterns here are absence rules, and
    // a walk that found nothing would pass them by having nothing to check.
    for (const file of files) {
      for (const specifier of specifiersOf(file)) {
        expect(specifier, `${file} imports a test runner`).not.toMatch(
          /^(?:vitest|vite-plus)(?:\/|$)/,
        );
        expect(specifier, `${file} reaches into test/`).not.toMatch(/\.\.\/test\//);
      }
    }
  });

  it("asks the environment where it is in exactly one place", () => {
    // `resolvedOptions()` is the probe that asks the RUNTIME a question (which timezone, which
    // locale, which calendar), as opposed to `new Intl.DateTimeFormat(language, …)`, which is
    // handed its answer and only formats. The two spell `Intl` the same way and are not the same
    // thing: a formatter is a pure function of what you give it, a probe is ambient state.
    //
    // Ambient state is what a host has to be able to override. A studio embedded in a page that
    // already knows its user's region should not have that decided by the browser's clock, and a
    // test should not have to pretend to be in one. A `timezoneCentroid` that read the zone inside
    // the lookup would cause exactly that trouble: neither half could be exercised without the
    // other.
    //
    // So there is ONE site, the studio's initial viewport. The `Clock` seam reads the time and
    // nothing about where the reader is, so the zone stays an environment read there, and holding
    // the list at one is what stops a second site appearing: there is no cost to adding the first
    // one, and every cost to finding the next.
    //
    // The formatter sites are covered by the rule below rather than here. They go through
    // `StudioFormatters`, so that rule is one a change can actually satisfy; a written exemption
    // for each site, each holding its own cache, would be a rule someone turns off rather than one
    // someone satisfies.
    const probing = files.filter((file) => /\bresolvedOptions\s*\(/.test(code(file)));

    expect(
      probing.map((file) => relative(SRC, file)),
      "an environment probe outside the one site",
    ).toEqual([join("studio", "components", "MountayaStudio.tsx")]);
  });

  it("formats nothing for a reader without going through the host's seam", () => {
    // `seams.formatters` is the host's say over every date, every relative moment and every number
    // this package shows, and a `locale` distinct from `language` reaches a reader only through
    // it. A module that goes straight to the elements' `Intl` cache with the raw `language` shows a
    // consumer who passed formatters of their own none of them. So does a surface that builds by
    // hand what a formatter would produce: a `m:ss` built with `padStart`, or a date field spelled
    // `"MMM D, YYYY h:mm A"` as a literal and rendered to French readers unchanged.
    //
    // So the rule covers both spellings: constructing a formatter, and hand-building the string
    // a formatter would have produced. Catching only the first would leave the literal pattern
    // and the concatenated clock where they stand.
    //
    // The one exception is not a readout. `copyableCoordinates` is what the clipboard button
    // hands to another program: a GPS, a spreadsheet, another map. A locale decimal mark there
    // is ambiguous in precisely the tool it is going to (`45,12345, 6,54321` is four numbers),
    // so it stays ASCII, and the READOUT beside it goes through the seam. One pair, two
    // spellings, and the split is the point rather than an oversight.
    const formattingPattern =
      /new Intl\.|\btoFixed\s*\(|toLocale(?:String|DateString|TimeString)\s*\(|\b(?:dateTimeFormat|numberFormat|relativeTimeFormat)\s*\(/;
    const allowed = new Set([join("map", "components", "ContextMenuPopup.tsx")]);

    const formatting = files
      .map((file) => relative(SRC, file))
      .filter((file) => !allowed.has(file))
      .filter((file) => formattingPattern.test(code(join(SRC, file))));

    expect(
      formatting,
      "format through useStudioFormatters(): a host's locale and its own formatters reach " +
        "nothing that calls Intl directly",
    ).toEqual([]);

    // A control for the pattern, which is the half a tightened regex would quietly disable.
    expect("value.toFixed(2)").toMatch(formattingPattern);
    expect("new Intl.NumberFormat(locale)").toMatch(formattingPattern);
    expect("dateTimeFormat(language, {})").toMatch(formattingPattern);
    expect("const fixed = FIXED_LAYOUT;").not.toMatch(formattingPattern);
  });

  it("never calls fetch", () => {
    // Data reaches a studio surface as props, or through a tool the host dispatched. A
    // component that fetched would bypass the credential, the retry policy and the error
    // taxonomy in one line, and would do it from inside a row, where nobody would look.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\bfetch\s*\(/);
      expect(code(file), file).not.toMatch(/XMLHttpRequest/);
    }
  });

  it("constructs no request of its own", () => {
    // This package READS. A studio that could not fetch an itinerary would not be a studio, so
    // it names the data family, but what it may never do is decide HOW a request is made.
    //
    // Three constructors are the whole rule, and each is a decision that belongs to the host:
    // `new Mountaya` picks a credential, a base URL and a retry policy; `new QueryClient` picks
    // a cache's staleness and its retry behaviour; a bare `fetch` bypasses all of it. Every one
    // of them compiles, works in a demo, and silently ignores whatever the consumer configured.
    // A second QueryClient in particular is invisible: their provider is simply not the one
    // these hooks read, and their overrides stop applying with nothing thrown.
    //
    // The wire vocabulary still arrives through `@mountaya/studio` wherever a TYPE is
    // all that is wanted; naming `@mountaya/client` for a type nobody publishes twice is not
    // the thing this rule is about.
    // One file may construct a QueryClient, and the condition is what makes it safe. The host
    // PROBES `QueryClientContext` first and creates one only where there is nothing to shadow,
    // which is the branch that makes `<MountayaStudioHost client={…}>` a working studio on its
    // own: a consumer who has a provider passes through it untouched. `new Mountaya` has no
    // such branch and stays banned outright: a credential cannot be invented, so a host with
    // none is told so at mount instead.
    const MAY_CREATE_A_QUERY_CLIENT = "/host/components/MountayaStudioHost.tsx";
    // And one fixture may construct both, because it is the host: `WithMountayaClient`, which a
    // consumer's suite mounts in place of their own provider, answers every request from a
    // table and sends none. It is published from `./testing` alone, which no shipped module
    // imports (the fixtures rule above holds that).
    const STANDS_IN_FOR_THE_HOST = "/testing/mountayaClient.tsx";

    for (const file of files) {
      if (file.endsWith(STANDS_IN_FOR_THE_HOST)) {
        continue;
      }

      expect(code(file), file).not.toMatch(/new\s+Mountaya\s*\(/);

      if (!file.endsWith(MAY_CREATE_A_QUERY_CLIENT)) {
        expect(code(file), file).not.toMatch(/new\s+QueryClient\s*\(/);
      }
    }

    // The exception's own control: a path that stopped resolving would silently exempt nothing,
    // and the rule would go on passing while the host it was written for had moved.
    expect(files.some((file) => file.endsWith(MAY_CREATE_A_QUERY_CLIENT))).toBe(true);
    expect(files.some((file) => file.endsWith(STANDS_IN_FOR_THE_HOST))).toBe(true);
  });

  it("ships no i18n runtime and no licensed glyph data", () => {
    // The two bans that stay whole-family. A second translation engine costs a tree that
    // already has one, and `useMountayaStrings` costs nothing to use instead. The Nucleo
    // licence forbids redistribution outright ("You can't sublicense, resell, share, or
    // redistribute the icons or modified versions"), so no package here may carry that path
    // data, and a licensee passes their own table through `useMountayaUiIcons`.
    //
    // Mantine is deliberately absent from this list. It is a DEPENDENCY of this package, which
    // is the arrangement chosen over an optional peer: `npm install @mantine/core` is
    // not a step a consumer of a studio takes.
    //
    // The glyph ban names the SCOPE rather than the two families a menu happens to draw from.
    // Nucleo publishes one package per family, so a rule spelling `nucleo-ui` and `nucleo-core`
    // waves through `nucleo-social-media` and every family after it, and the licence draws no
    // such distinction: it is the path data that may not travel, whichever set it came from.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/["']i18next|react-i18next/);
      expect(code(file), file).not.toMatch(/nucleo-|MARKER_ICON_MARKUP/);
    }
  });

  it("draws every glyph from the ui seam, not the control seam", () => {
    // Two glyph sets meet in this family and they are painted differently: the control set is
    // a FILLED family, because a control sits on a map and has to read as a solid shape over
    // terrain, and the studio set is an OUTLINE one, because a menu item sits beside text and
    // has to weigh what the words weigh.
    //
    // Reaching for `@mountaya/elements-react`'s control `<Glyph>` from here is therefore not a
    // style question. It compiles, it renders, and it draws a hairline silhouette where a menu
    // icon belongs. A filled glyph stroked, or an outline glyph filled, is exactly the failure
    // the provider's `paint` field exists to prevent, and neither throws.
    //
    // `internal/` is where a seam gets bound, and each binding is exactly one file: `Glyph.tsx`
    // for the chrome's outline roles, `MarkerGlyph.tsx` for the open vocabulary of THINGS an
    // itinerary carries. Everything else in this package reaches one of those, which is what
    // stops the next component from picking a seam by accident.
    const offenders = files
      .filter((file) => !file.includes(`${join("src", "internal")}${sep}`))
      .filter((file) =>
        moduleAt(file).statements.some(
          ({ names, specifier }) =>
            specifier === "@mountaya/elements-react" && names.includes("Glyph"),
        ),
      );

    expect(offenders).toEqual([]);

    // The positive control. The rule above passes on a tree with no glyphs in it at all, and
    // this package losing its last icon is a plausible refactor rather than an absurd one.
    const viaSeam = files.filter((file) =>
      specifiersOf(file).some((specifier) =>
        /internal\/components\/(?:Marker)?Glyph\.js$/.test(specifier),
      ),
    );

    expect(viaSeam.length).toBeGreaterThan(0);

    // And that BOTH bindings are live. A package drawing every glyph from one seam would
    // satisfy the rule above while the other binding sat unused and rotted.
    expect(
      files.some((file) =>
        specifiersOf(file).some((specifier) =>
          /internal\/components\/MarkerGlyph\.js$/.test(specifier),
        ),
      ),
    ).toBe(true);
  });

  it("names only glyph roles the shared vocabulary declares", () => {
    // `UI_GLYPHS` is the closed list of roles a provider answers. A role invented here resolves
    // to nothing and renders as a gap (not an error, a gap) in the middle of a menu.
    const roles = new Set<string>(UI_GLYPHS);
    const named = files.flatMap((file) =>
      [...code(file).matchAll(/\bname="([a-z][a-z0-9-]*)"/g)].map(([, name]) => ({
        file,
        name: name ?? "",
      })),
    );

    // The honesty half, as everywhere here: a pattern that stopped matching would report a
    // package with no glyphs as compliant.
    expect(named.length).toBeGreaterThan(10);

    expect(
      named.filter((site) => !roles.has(site.name)).map((site) => `${site.name} (${site.file})`),
    ).toEqual([]);
  });

  it("brings its design system as a dependency, not as a peer", () => {
    // The arithmetic, asserted. Mantine as an optional peer
    // puts an install decision in front of a consumer who asked for a studio: `exports` draws a
    // bundling boundary and only a package draws an install one.
    // `@mantine/dates` and its `dayjs` are here for the one field that needs a calendar, and
    // they are DEPENDENCIES for the same reason the rest of Mantine is: a consumer who mounts
    // a studio should not be asked to install the packages one of its date fields happens
    // to be built on. Their own stylesheet is not imported from any module here: the
    // consumer imports it, which is the contract Mantine states for each of its extras and
    // what stops a studio with no date field downloading a calendar's rules. `@mantine/dropzone`
    // is here on exactly the same terms, for the import surface's file drop, and its stylesheet
    // is the consumer's import too, for the same reason.
    //
    // `react-markdown` and `remark-gfm` are here on the same reasoning and for one surface: the
    // co-pilot renders the model's replies, which arrive as markdown. They are RANGED, unlike
    // the pinned type package, because they are ordinary rendering libraries a consumer may
    // already have, and unlike Mantine they are reached only from the transcript's own chunk,
    // so a studio whose consumer never mounts the co-pilot never downloads a parser.
    //
    // `@mantine/code-highlight` and the shiki packages are the embed wizard's snippet, on
    // the same terms again: the extra's stylesheet is the consumer's import, and the
    // highlighter sits behind a dynamic import so a studio that never opens the wizard
    // downloads nothing for it.
    //
    // Several packages rather than one, and that is the point of them. `shiki` alone is the full
    // bundle, whose registry references every grammar it ships, so asking it for `["html"]`
    // registers one language and bundles a hundred. `shiki/core` plus `@shikijs/langs/html`
    // plus the JavaScript engine is the same highlighter with only the grammar this wizard can
    // produce, and it needs no WASM fetch.
    //
    // `@react-pdf/renderer` is the printed directions sheet, on the same terms once more: a
    // consumer of an assembled studio does not install the library its directions dialog prints
    // with, and the one module that imports it sits behind a dynamic import, so a studio whose
    // reader never prints downloads none of it. It is PINNED rather than ranged: it renders
    // through a reconciler of its own and reads no context of the consumer's, so a second copy
    // beside theirs costs bytes and breaks nothing.
    //
    // `@googlemaps/js-api-loader` is a DEPENDENCY here where `@mountaya/elements-react` has it
    // as an optional peer, and it stays one although no module in this package names it. That
    // reads backwards until you ask who INSTALLS it.
    //
    // The loader and the coverage probe live in `@mountaya/elements-react`, beside the control
    // that dynamically imports the same SDK: one module, one process-global `setOptions` guard,
    // and one package owning the `google.maps` ambient types. Over there the peer is optional and
    // its absence is defined: `checkStreetViewCoverage` answers `false`, so an application that
    // never holds a Maps key builds and runs.
    //
    // An assembled studio is not that application. Its map context menu offers "Open in Street
    // View" at an arbitrary right-click, and a studio where that silently never appears is a
    // studio with a feature missing rather than a studio with a smaller bundle. So this package
    // declares the loader for the same reason it declares the map and media engines below:
    // optional where a consumer might want the map without the feature, required here because an
    // ASSEMBLED studio has the feature. The dependency is what turns the optional peer one layer
    // down into a satisfied one.
    //
    // The map and media engines below take that same shape, and they are here because a BUILD
    // needs them rather than because a surface happens to mention them. Each is an OPTIONAL peer
    // of `@mountaya/elements`, where each serves one entry and a consumer who imports none of
    // those entries installs none of them: a real promise, and one about the install and the
    // declarations only. This package imports `@mountaya/elements/editor` and `./video`, whose
    // BUNDLES reach them all: the build emits one file per entry over the whole reachable graph and
    // hoists every bare import to the top of it, so `dist/video/index.js` carries
    // `import … from "mediabunny"` whether or not the encoder is on that barrel. Undeclared, a
    // consumer's Vite build of `<MountayaStudio>` fails outright with
    // `[MISSING_EXPORT] … "__vite-optional-peer-dep:mediabunny"`.
    //
    // So the rule is the one `@googlemaps/js-api-loader` already states, read from the other end:
    // optional where a consumer might want the map without the feature, required here because an
    // ASSEMBLED studio draws (terra-draw and its adapter), snaps a drawn line to a road network
    // (the routing plugin) and records (mediabunny). Each is RANGED, for a registry it keeps per
    // module instance: `scripts/check/packaging/packaging.test.mjs` holds the reason per package,
    // and `elements/src/optionalPeers.test.ts` holds which entries make each one required so this
    // list cannot drift from the graph underneath it.

    expect(Object.keys(packageJson.dependencies).sort()).toEqual([
      "@googlemaps/js-api-loader",
      "@mantine/code-highlight",
      "@mantine/core",
      "@mantine/dates",
      "@mantine/dropzone",
      "@mantine/hooks",
      "@maplibre/maplibre-gl-directions",
      "@react-pdf/renderer",
      "@shikijs/engine-javascript",
      "@shikijs/langs",
      "@types/geojson",
      "dayjs",
      "mediabunny",
      "react-markdown",
      "remark-gfm",
      "shiki",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
    ]);

    // And the pin this package does not need, said as an absence.
    //
    // Two zustand modules are two stores and neither failure throws, so a package that declared
    // zod or zustand would have to pin them to `@mountaya/studio`'s copies. This package holds no
    // store and no schema (the conversation stores, the director's snapshot contract and the
    // external id parser live in the package that owns contracts), so it declares neither, which
    // is a stronger guarantee than a matching pin: there is one copy because only one package asks
    // for one.
    for (const name of ["zod", "zustand"] as const) {
      expect(
        Object.hasOwn(packageJson.dependencies, name),
        `${name} is back in this package's manifest: a store or a schema came with it`,
      ).toBe(false);
    }

    expect(Object.keys(packageJson.peerDependencies).sort()).toEqual([
      "@mountaya/client",
      "@mountaya/client-react",
      "@mountaya/elements",
      "@mountaya/elements-react",
      "@mountaya/studio",
      "@tanstack/react-query",
      "maplibre-gl",
      "react",
    ]);

    // maplibre-gl is declared HERE rather than inherited, and that is a direction rather than a
    // duplicate. Arriving transitively, as a required peer of `@mountaya/elements`, would mean
    // every consumer of that package installs a renderer, including `@mountaya/studio`, whose own
    // README opens by saying it renders nothing. It is optional there, so the packages that
    // actually mount a canvas say so themselves. This is one of them: the root entry assembles a
    // studio around a map.
    //
    // At the same range as the neighbours', which is what keeps it one copy. Peer resolution
    // does the work (npm must satisfy every constraint with a single version or fail with
    // ERESOLVE), and peers at differing ranges are how that guarantee is lost.
    const elements = JSON.parse(
      readFileSync(join(ROOT, "..", "elements", "package.json"), "utf8"),
    ) as { peerDependencies: Record<string, string> };

    expect(packageJson.peerDependencies["maplibre-gl"]).toBe(
      elements.peerDependencies["maplibre-gl"],
    );

    // `@tanstack/react-query` is a RANGED peer rather than a dependency, and that is the same
    // answer this family reached for maplibre-gl. npm installs a required peer unasked, so a
    // consumer never types it, which is the one-install promise this package is built on. A
    // dependency would keep that promise and break the other half: a consumer who installs
    // their own to configure a cache gets a SECOND copy nested under this one, their
    // `QueryClientProvider` is not the provider these hooks read, and every override they
    // wrote silently stops applying. A range forces npm to reconcile to one copy or fail
    // loudly with ERESOLVE.
    expect(packageJson.peerDependencies["@tanstack/react-query"]).toMatch(/^\^/);
    expect(packageJson.dependencies).not.toHaveProperty("@tanstack/react-query");

    // And no `peerDependenciesMeta` at all: every peer here is required. A studio with no
    // renderer, no element bindings and no client is not a degraded studio, it is nothing,
    // and an OPTIONAL peer is one npm does not install, which would put exactly the install
    // step in front of a consumer that this package exists to remove.
    expect("peerDependenciesMeta" in packageJson).toBe(false);
  });

  it("declares a runtime home for every bare specifier the shipped source imports", () => {
    // The rule the lists above exist for, held here as the neighbours hold it. A specifier with no
    // home resolves in THIS checkout, where the workspace has everything installed and npm has
    // hoisted a sibling's copy to the root, and fails in a consumer's, as a module not found at the
    // moment they import the entry that reaches it.
    //
    // It fails quietly in the build as well: the bundler, seeing no declaration and therefore no reason to
    // externalize, inlines an undeclared package into `dist/index.js`, a second copy beside the
    // consumer's own. The list-equality assertions above would not catch it, because their failure
    // mode is the other direction: they hold a DECLARED set to what a reader signed off on, and a
    // specifier nobody declared is in neither list.
    //
    // `geojson` resolves through `@types/geojson` and through nothing else, which is the one
    // place an import and its runtime home are spelled differently. `react-dom` is React's own
    // renderer, installed by the `react` peer and never declared separately for the same reason
    // `@mountaya/elements-react` does not declare it.
    const typesProviders: Record<string, string> = { geojson: "@types/geojson" };
    const providedByPeer: Record<string, string> = { "react-dom": "react" };

    const homes = new Set([
      ...Object.keys(packageJson.dependencies),
      ...Object.keys(packageJson.peerDependencies),
    ]);
    const orphans = new Set<string>();
    let scanned = 0;

    for (const file of files) {
      // Read off the parsed statements, so a module declaring `export const X = [...]` whose
      // entries quote prose names no specifier by it.
      for (const specifier of specifiersOf(file)) {
        if (specifier.startsWith(".") || specifier.startsWith("node:")) {
          continue;
        }

        scanned += 1;
        const named = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : (specifier.split("/")[0] ?? "");
        const bare = providedByPeer[named] ?? typesProviders[named] ?? named;

        if (!homes.has(bare)) {
          orphans.add(`${relative(SRC, file)} → ${specifier}`);
        }
      }
    }

    expect([...orphans].sort()).toEqual([]);

    // The positive control. A read that named nothing would report an empty orphan list and
    // read as every specifier being declared.
    expect(scanned, "nothing matched: is the scan reading anything?").toBeGreaterThan(100);
  });

  it("declares every spacing step it names that Mantine's own scale does not carry", () => {
    // Mantine builds `var(--mantine-spacing-<key>)` from the key alone (`getSize` never
    // consults the scale), so `gap="xxs"` compiles, renders, and references a custom property
    // nobody declared. An undefined property makes the declaration invalid and the browser
    // drops it, which turns a four-pixel gap into no gap at all, silently, and only in a
    // consumer's application: a theme that declares `xxs` hides it, so a studio looks right under
    // that theme while the published one is a step tighter everywhere.
    const sheet = sheetRules(readFileSync(join(SRC, "styles.css"), "utf8"));

    // Mantine's five. Everything else is this package's to declare.
    const stock = new Set(["xs", "sm", "md", "lg", "xl"]);

    // Read from BOTH surfaces a key can be named on. The stylesheet spells the variable; a
    // component spells the key on a spacing prop, which is the form no CSS scan would see.
    const fromSheet = [...sheet.matchAll(/var\(--mantine-spacing-([a-z0-9]+)/g)].map(
      ([, key]) => key ?? "",
    );
    const fromProps = files.flatMap((file) =>
      [
        ...code(file).matchAll(
          /\b(?:gap|rowGap|columnGap|[mp](?:[tblrxy]|[se])?)=\{?\s*"([a-z0-9]+)"/g,
        ),
      ].map(([, key]) => key ?? ""),
    );

    const named = new Set([...fromSheet, ...fromProps]);
    const declared = new Set(
      [...sheet.matchAll(/--mantine-spacing-([a-z0-9]+)\s*:/g)].map(([, key]) => key ?? ""),
    );

    // A positive control on each half, because a pattern that stopped matching would leave an
    // empty set to compare and report green having checked nothing. `xxs` is named in both.
    expect(fromSheet).toContain("xxs");
    expect(fromProps).toContain("xxs");

    expect([...named].filter((key) => !stock.has(key) && !declared.has(key)).sort()).toEqual([]);
  });

  it("names a font-size step outside Mantine's scale only where the theme and the sheet state it", () => {
    // A font size takes a statement in the theme and one in the sheet, where a spacing step
    // takes the sheet's alone. Mantine builds `var(--mantine-font-size-<key>)` only for a key
    // the theme's `fontSizes` carries, and writes any other key as it stands: `fz="xxs"` under
    // a theme with no `xxs` is `font-size: xxs`, which is no font size, so the browser drops
    // the declaration and the text is drawn at its parent's size. And the reference names
    // something only where the variable is declared. A host that inherits its own
    // `MantineProvider` takes this package's theme through a nested theme provider, which
    // writes no variable, so the sheet declares the step as well.
    const sheet = sheetRules(readFileSync(join(SRC, "styles.css"), "utf8"));

    // Mantine's own scale, and its heading sizes, which `fz` resolves through variables of
    // their own.
    const stock = new Set(["xs", "sm", "md", "lg", "xl", "h1", "h2", "h3", "h4", "h5", "h6"]);

    // Each key a component passes as a literal, with the modules that pass it. A size computed
    // at run time is no key this scan can read.
    const passedBy = new Map<string, string[]>();
    for (const file of files) {
      for (const [, key = ""] of code(file).matchAll(/\bfz=\{?\s*"([a-z0-9]+)"/g)) {
        const where = file.slice(SRC.length);
        const modules = passedBy.get(key) ?? [];
        if (!modules.includes(where)) {
          passedBy.set(key, [...modules, where].sort());
        }
      }
    }

    // The steps the published theme states under one scale, read off the parsed module.
    const theme = moduleAt(join(SRC, "theme", "rules", "mountayaStudioTheme.ts")).source;
    const themeSteps = (scale: string): string[] => {
      const steps: string[] = [];
      const visit = (node: ts.Node): void => {
        if (
          ts.isPropertyAssignment(node) &&
          node.name.getText(theme) === scale &&
          ts.isObjectLiteralExpression(node.initializer)
        ) {
          for (const property of node.initializer.properties) {
            if (property.name !== undefined) {
              steps.push(property.name.getText(theme));
            }
          }
        }

        ts.forEachChild(node, visit);
      };

      visit(theme);

      return steps;
    };
    const inTheme = new Set(themeSteps("fontSizes"));
    const inSheet = new Set(
      [...sheet.matchAll(/--mantine-font-size-([a-z0-9]+)\s*:/g)].map(([, key]) => key ?? ""),
    );

    // The controls: the scan reads a key Mantine carries and the one it does not, the theme's
    // reader finds the step the theme does state, and the sheet declares its own.
    expect([...passedBy.keys()]).toContain("xs");
    expect([...passedBy.keys()]).toContain("xxs");
    expect(themeSteps("spacing")).toContain("xxs");
    expect(inTheme).toContain("xxs");
    expect(inSheet).toContain("xxs");

    const unstated = [...passedBy.entries()]
      .filter(([key]) => !stock.has(key) && !(inTheme.has(key) && inSheet.has(key)))
      .map(([key, modules]) => `fz="${key}" in ${modules.join(", ")}`);

    expect(
      unstated,
      "State the step in `fontSizes` of theme/rules/mountayaStudioTheme.ts and declare " +
        "`--mantine-font-size-<key>` in styles.css.",
    ).toEqual([]);
  });

  it("renders no tool result's own narration", () => {
    // `ToolResult.summary` and `ToolResult.error` are MACHINE narration. They are written for a
    // model and for an event log, in the one language `@mountaya/studio` has (that package
    // ships no strings and takes no locale), so a surface putting one on screen shows a French
    // reader an English sentence in a voice written for something that is not a person.
    //
    // What a surface renders instead is `detail`, which the SERVER already localized, and
    // otherwise its own copy for the refusal's `code`. `failureAlertFor`, on
    // `@mountaya/studio/strings`, is where that decision lives; this rule is what keeps a
    // second, worse one from appearing beside it.
    //
    // Matched on the read rather than on the render, because there is no reliable way to tell a
    // value that reaches the DOM from one that does not, and a `result.error` held in a
    // variable is one edit away from being rendered either way. No module here is exempt. The
    // one read that is a throw and no render, the search transport's, is `createSearchFetch` in
    // `@mountaya/studio`, where the reader of the message is a stack trace.
    const narration = /\b(?:result|outcome|failure)\.(?:summary|error)\b/;

    const narrating = files.flatMap((file) => {
      const where = file.slice(SRC.length);

      return narration.test(code(file)) ? [where] : [];
    });

    // The planted controls: with no exempt reader left, an empty list is only a fact while the
    // pattern still matches a read and passes over the two members a surface may render.
    expect(narration.test("notify.error(result.error);")).toBe(true);
    expect(narration.test("return outcome.summary;")).toBe(true);
    expect(narration.test("notify.error(result.detail ?? copy[result.code]);")).toBe(false);

    expect(files.length).toBeGreaterThan(100);
    expect(
      narrating,
      "A tool result's `summary` and `error` are written for a model and a log. Render `detail`, or this package's own copy for the `code`.",
    ).toEqual([]);
  });

  it("reads one colour scheme, from its own attribute, and never out-specifies", () => {
    // Comments stripped first. Both rules below are about what the browser is TOLD, and this
    // sheet documents its decisions, including selectors it does not use and how a rule wins
    // without `!important`. A scanner that read those as violations would make the file unable
    // to say why it is the shape it is.
    const sheet = sheetRules(readFileSync(join(SRC, "styles.css"), "utf8"));

    // ONE scheme source. Mantine writes `data-mantine-color-scheme` on the html root; this
    // package writes `data-mtya-color-scheme` on the studio root, which is what
    // `@mountaya/elements-react`'s sheet already read. Two attributes on two elements is how an
    // embed ended up with light map controls under dark panels: the studio was dark because its
    // own provider said so, and the map chrome was reading the page's html.
    expect(sheet).not.toMatch(/\[data-mantine-color-scheme/);

    // And no `!important`. The whole restyling story rests on a consumer's own CSS being able to
    // win: the package's rules are unlayered and single-class, so plain author CSS on a
    // `.mtya-*` class beats them at equal specificity and later source order. One `!important`
    // here and the only way past it is another one, which is not an API.
    expect(sheet).not.toMatch(/!\s*important/);
  });

  it("writes the colour-scheme attribute in exactly one place", () => {
    // The attribute is only one source if only one component sets it. A second write site is a
    // second answer, and the two disagree the first time a surface is mounted without the host.
    const writers = files.filter((file) => /data-mtya-color-scheme/.test(code(file)));

    expect(writers.map((file) => file.slice(SRC.length))).toEqual([
      "/host/components/MountayaStudioHost.tsx",
    ]);
  });

  it("paints every class it renders", () => {
    // A class name with no rule behind it renders (as an unstyled element in the middle of a
    // styled one), so nothing fails and nothing in review looks wrong.
    //
    // Read against this package's own stylesheet, which is the boundary version of the rule
    // `@mountaya/elements-react` keeps over its own: an application mounting a zoom button
    // loads that sheet and not this one, so a studio rule that drifted across would be
    // downloaded by everyone and a control rule that drifted here would leave the control
    // unpainted for everyone who never installed a studio.
    //
    // The SIBLING's sheet counts as painted too, and that is not a loosening. Some surfaces here
    // render INTO a published element (the waypoint marks the elevation profile draws, above
    // all), so they wear that element's classes on purpose, and a consumer who mounts them has
    // already loaded the sheet those rules are in. Requiring this package to restate them would
    // be two rules for one mark, which is the drift the rule exists to prevent, spelled the other
    // way round.
    //
    // Each sheet without its comments: a sheet names in prose classes it does not paint, and a
    // class named there alone has no rule behind it.
    const sheet = [
      readFileSync(join(SRC, "styles.css"), "utf8"),
      readFileSync(join(SRC, "..", "..", "elements-react", "src", "styles.css"), "utf8"),
    ]
      .map(sheetRules)
      .join("\n");

    // The forms a class list is written in. Every surface merges the caller's `className` onto
    // its own through `cx`, so its base list sits in a call argument rather than an attribute,
    // and EVERY string argument counts, because a conditional class is the second one by
    // construction.
    //
    // The last is Mantine's `classNames={{ slot: "…" }}`, which paints an inner element the
    // component never renders itself. It is the form this rule is LEAST able to do without: a
    // class attached to a slot has no JSX to read it back from, so a stylesheet rename leaves
    // nothing anywhere to notice.
    const classesIn = (file: string): string[] => {
      const source = code(file);
      const stringsIn = (fragment: string): string[] =>
        [...fragment.matchAll(/"([^"]*)"/g)].map(([, list]) => list ?? "");
      const fromCx = [...source.matchAll(/\bcx\(([^)]*)\)/gs)].flatMap(([, args]) =>
        stringsIn(args ?? ""),
      );
      const fromSlots = [...source.matchAll(/\bclassNames=\{\{([^}]*)\}\}/gs)].flatMap(
        ([, slots]) => stringsIn(slots ?? ""),
      );

      return [
        ...[...source.matchAll(/className="([^"{}]+)"/g)].map(([, list]) => list ?? ""),
        ...fromCx,
        ...fromSlots,
      ]
        .flatMap((list) => list.split(/\s+/))
        .filter((name) => name.startsWith("mtya-"));
    };

    // Matched as a WHOLE selector token. `.foo` is not painted by a rule for `.foo-bar`, and a
    // substring test says it is, which turns a rename in the stylesheet into a silent pass for
    // every class whose name is a prefix of the new one.
    const paints = (name: string): boolean =>
      new RegExp(`\\.${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(sheet);

    const rendered = new Set(files.flatMap(classesIn));

    expect(rendered.size).toBeGreaterThan(5);

    // The slot form's own control. It is the only form that reaches a class no JSX attribute
    // in this package declares, so a pattern that stopped matching would quietly shrink the
    // scanned set instead of failing, and every class it had been covering would go unchecked.
    expect(rendered.has("mtya-toggle-row-body")).toBe(true);

    expect([...rendered].filter((name) => !paints(name)).sort()).toEqual([]);
  });

  describe("the built artifact", () => {
    beforeAll(() => {
      // The task graph has `build` run before `test`, so this is here for a developer running the
      // suite on its own. It is CONDITIONAL for a reason that only shows up under concurrency:
      // the build cleans before it writes, so an unconditional rebuild empties this package's
      // `dist` for the length of the build, and every task scheduled against that
      // directory reads the empty version.
      if (!existsSync(join(ROOT, "dist", "index.js"))) {
        execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
      }
    }, 180_000);

    /**
     * The entries whose built graph must not reach a design system.
     *
     * Scoping the source ban is the easy half; this is the half that matters. The bundler hoists what
     * entries share into chunks, so one import reaching sideways into a helper both entries
     * read is enough to pull Mantine, and everything behind it, into the chunk the
     * renderer-free entry loads, with nothing about the source looking wrong.
     *
     * The root is deliberately absent and always will be: bringing the design system is what
     * this package is FOR.
     */
    const MANTINE_FREE_ENTRIES = ["headless/index", "map/index"];

    for (const entry of MANTINE_FREE_ENTRIES) {
      it(`ships a ./${entry.replace("/index", "")} entry whose graph never reaches Mantine`, () => {
        const graph = new Set<string>();

        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const specifier of specifiersOf(file)) {
            expect(specifier, file).not.toMatch(/@mantine\//);
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            }
          }
        };

        walk(join(ROOT, "dist", `${entry}.js`));

        // A positive control: an entry resolving to nothing would satisfy every assertion.
        expect(graph.size).toBeGreaterThan(0);
      });
    }

    it("ships a ./headless entry whose graph never reaches the renderer", () => {
      // The other half of what `./headless` promises. The Mantine rule above scans for a design
      // system; the renderer arrives by a different route entirely: through a BARREL. The roots of
      // `@mountaya/elements-react` and `@mountaya/elements` both construct a map, so one provider
      // or colour constant read from either root pulls ~5 MB of WebGL into an entry whose docblock
      // says it exists so that "a studio panel beside somebody else's canvas" pays for no renderer,
      // and every other gate passes.
      //
      // Asserted on the SPECIFIER a built chunk names rather than on a resolved graph, because
      // the leak is a bare import of a neighbour's barrel: nothing relative to follow, and
      // nothing in this package's own source that reads as wrong. The renderer-free entries
      // those names live on, `@mountaya/elements/{style,seams}` and
      // `@mountaya/elements-react/headless`, are what makes the ban statable as "the root,
      // never".
      const graph = new Set<string>();
      const reached = new Set<string>();

      const walk = (file: string): void => {
        if (graph.has(file) || !existsSync(file)) {
          return;
        }
        graph.add(file);

        for (const specifier of specifiersOf(file)) {
          if (specifier.startsWith(".")) {
            walk(join(dirname(file), specifier));
            continue;
          }
          reached.add(specifier);
        }
      };

      walk(join(ROOT, "dist", "headless", "index.js"));

      const rendererBearing = new Set([
        "maplibre-gl",
        "@mountaya/elements",
        "@mountaya/elements-react",
        "@mountaya/elements/editor",
        "@mountaya/elements/video",
        "@mountaya/elements/view",
        "@mountaya/elements-react/editor",
      ]);

      expect([...reached].filter((specifier) => rendererBearing.has(specifier))).toEqual([]);

      // Two positive controls. The walk found something, and the set it is filtering against
      // is a set the build can actually produce: the root entry reaches every one of the
      // barrels `./headless` may not.
      expect(graph.size).toBeGreaterThan(1);
      expect(reached.size).toBeGreaterThan(3);
    });

    it("classifies every entry point it publishes", () => {
      // The loop above is half a PARTITION and nothing so far says so. An entry added to
      // `exports` and to neither half ships with no built-graph rule at all, while the loop
      // goes on passing over the entries it still names.
      const published = Object.keys(packageJson.exports)
        .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
        .map((subpath) => (subpath === "." ? "index" : `${subpath.slice(2)}/index`));

      // The other half, stated rather than derived: these entries bring the design system,
      // which is what this package is for. `./testing` is here because a fixture mounting a
      // provider is mounting Mantine's too.
      const MANTINE_BEARING_ENTRIES = [
        "copilot/index",
        "embed/index",
        "import/index",
        "index",
        "testing/index",
        "video/index",
      ];

      expect([...MANTINE_FREE_ENTRIES, ...MANTINE_BEARING_ENTRIES].sort()).toEqual(
        published.sort(),
      );
      expect(published.length).toBeGreaterThan(2);
    });
  });

  it("throws only the elements error family", () => {
    // The rule `@mountaya/elements` and `@mountaya/elements-react` keep, held here too. A bare
    // `throw new Error` beside a throw that uses the family leaves an application's
    // `catch (e) { if (e instanceof MountayaError) }` covering some of this package's misuse and
    // not the rest, and which half is which is a decision nobody made.
    //
    // The family is the ELEMENTS' rather than a studio one of its own: a consumer narrows on ONE
    // family across the whole stack, and a second class hierarchy would mean two. The classes this
    // package's own rules raise (`RevisionConflictError`, `SegmentDeleteNotEdgeError`) extend it,
    // which is what keeps that true while still letting a caller name the specific failure.
    //
    // A bare `throw err` rethrow carries someone else's error through unchanged and is
    // deliberately not matched: it is the correct thing to do with a caught error.
    //
    // The one class of another family is the client's `MountayaConfigurationError`, raised by
    // the host for a publishable key its client carries with no session token, and for a session
    // token minted for another surface than `studio-embedded`
    // (`host/hooks/useStudioSessionHeld.ts`): a refusal of the client's own
    // credential is the class the client raises for every credential that cannot work, so a
    // caller narrows on one class for a credential wherever it is refused. A host rendering Map
    // Embedding raises it too, for a member grant beside a session it does not read
    // (`host/components/MountayaStudioHost.tsx`): the same configuration of credential and grant,
    // refused under the same class.
    const family = new Set([
      "MountayaConfigurationError",
      "MountayaElementsError",
      "MountayaElementsNotFoundError",
      "RevisionConflictError",
      "SegmentDeleteNotEdgeError",
    ]);
    const thrown: string[] = [];

    for (const file of files) {
      for (const match of code(file).matchAll(/\bthrow\s+new\s+([A-Za-z_$][\w$]*)/g)) {
        const name = match[1] ?? "";
        thrown.push(name);
        expect(family.has(name), `${file}: throw new ${name}`).toBe(true);
      }
    }

    // A positive control: a walk that found no throw at all would pass vacuously.
    expect(thrown.length).toBeGreaterThan(0);
  });

  it("reaches no browser storage, no geolocation and no third-party origin", () => {
    // None at all on this side, unlike `@mountaya/studio`, which owns the seams. A component
    // that read `localStorage` directly would be one a consumer could not redirect, could not
    // namespace, and could not mount in a private-mode browser without a throw.
    //
    // `navigator.permissions` is in the pattern alongside `navigator.geolocation`: the seam's
    // `permission()` member answers exactly that question, and a pre-prompt such as
    // `LocationPermissionModal` that asked the browser instead would be a consumer's override not
    // applying to the one surface built to front it. Optional chaining is matched too:
    // `globalThis.navigator?.permissions` is the spelling that slips past a rule that matches only
    // the dotted read.
    const seamed =
      /\blocalStorage\b|\bsessionStorage\b|\bnavigator\s*\??\.\s*(?:geolocation|permissions)\b|google\.com/;
    const reaching = files
      .filter((file) => seamed.test(code(file)))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(50);
    expect(
      reaching,
      "Read it through useStudioStorage / useStudioGeolocation / useStudioLinks instead.",
    ).toEqual([]);

    expect("globalThis.navigator?.permissions").toMatch(seamed);
    expect('localStorage.setItem("k", "v")').toMatch(seamed);
    expect("const navigation = useNavigate();").not.toMatch(seamed);
  });

  it("reads from the elements' root only what no narrower entry publishes", () => {
    // `@mountaya/elements` publishes its renderer-free rules twice: from the entry that holds
    // them (`./style`, `./layers`, `./profile`, `./i18n`) and from the root, which constructs a
    // map. A colour rule or a layer name taken from the root reads the same value and names the
    // renderer for it, and where the importing module sits on `./headless` that is megabytes of
    // WebGL behind a palette. The built-graph rule below catches that one entry after a build.
    // This one holds every module at its source, types included: a type taken from the root is
    // a path from this package's declarations into the renderer's.
    //
    // Derived from the elements' own `exports`, so an entry that package adds joins the rule,
    // and read off each barrel's named re-exports.
    const elementsRoot = join(ROOT, "..", "elements");
    const manifest = JSON.parse(readFileSync(join(elementsRoot, "package.json"), "utf8")) as {
      readonly exports: Readonly<Record<string, unknown>>;
    };
    const publishedBy = (subpath: string): readonly string[] => {
      const target = manifest.exports[subpath];
      const source =
        typeof target === "object" && target !== null && "@mountaya/source" in target
          ? target["@mountaya/source"]
          : undefined;

      return typeof source === "string"
        ? moduleAt(join(elementsRoot, source)).statements.flatMap(({ names }) => names)
        : [];
    };

    // Each name a narrower entry publishes, with the entries that publish it.
    const narrower = new Map<string, string[]>();
    for (const subpath of Object.keys(manifest.exports)) {
      if (subpath === ".") {
        continue;
      }

      for (const name of publishedBy(subpath)) {
        narrower.set(name, [
          ...(narrower.get(name) ?? []),
          `@mountaya/elements/${subpath.slice(2)}`,
        ]);
      }
    }

    const offending = new Map<string, string[]>();
    let fromRoot = 0;
    for (const file of files) {
      for (const { names, specifier } of moduleAt(file).statements) {
        if (specifier !== "@mountaya/elements") {
          continue;
        }

        fromRoot += names.length;
        const where = file.slice(SRC.length);
        const misread = names.filter((name) => narrower.has(name));
        if (misread.length > 0) {
          offending.set(where, [...(offending.get(where) ?? []), ...misread].sort());
        }
      }
    }

    // The controls: the root's barrel is read, a narrower entry publishes a name the root
    // publishes too, and this package does take names from the root that only the root holds.
    expect(publishedBy(".").length).toBeGreaterThan(100);
    expect(narrower.get("LIVELY_PALETTE")).toEqual(["@mountaya/elements/style"]);
    expect(publishedBy(".")).toContain("LIVELY_PALETTE");
    expect(fromRoot).toBeGreaterThan(5);

    const hint = (names: readonly string[]): string =>
      names.map((name) => `${name} (${(narrower.get(name) ?? []).join(" or ")})`).join(", ");

    // Every module of the package, with no list of exceptions.
    expect(
      [...offending.entries()].map(([where, names]) => `${where}: ${hint(names)}`),
      "Import each name from the entry beside it. The elements' root brings the renderer.",
    ).toEqual([]);
  });

  it("constructs every Intl formatter through the elements' bounded cache", () => {
    // The rule `@mountaya/elements` keeps over its own tree, from this side of the boundary.
    // A surface that grows its own memo keys it on the language alone, unbounded, in a session
    // that formats in one language and several time zones.
    const constructing = files
      .filter((file) => constructsIntl(moduleAt(file)))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(100);
    expect(
      constructing,
      "Reach for numberFormat / dateTimeFormat / relativeTimeFormat / displayNames in @mountaya/elements/profile.",
    ).toEqual([]);
  });

  it("takes every product-meaningful moment and delay from the clock seam", () => {
    // Four seconds of banner, a double-click window, a minute between age readings: each is a
    // duration somebody CHOSE, and a host embedding the studio in a driving app, a kiosk or a
    // server-side frame render may choose differently, or need a clock that does not wait at
    // all. Those go through `useStudioClock`.
    //
    // What is listed below is the other kind, and the distinction is not "how long". A debounce,
    // a throttle and a focus deferral are all about the RATE the machine can keep up with, which
    // belongs to the platform and not to the product, and an elapsed-time read inside a throttle
    // is measuring the machine rather than telling the time. Routing those through a seam a host
    // can freeze would hang a debounce forever. The embed's cover deadline is not one of them: it
    // is a duration the product chose, so `EmbedReadyEngine` waits it out on the clock seam.
    const renderingTimers: Readonly<Record<string, string>> = {
      "/controls/components/PoiOverlayMenu.tsx":
        "a transient hint's dwell, at the rate a reader can notice it",
      "/embed/hooks/useEmbedPreviewCamera.ts":
        "waits out MapLibre's own camera easing, which is animation",
      "/itinerary/components/ItineraryProfilePanel.tsx":
        "spaces a scrub's marker writes at the rate a map redraws",
      "/primitives/components/RenameInput.tsx":
        "defers a focus to the next frame, which is the browser's rate",
      "/video/hooks/usePreviewPlanRefresh.ts":
        "debounces plan edits to the preview's own redraw rate",
    };

    // A wait on the machine's timer, or a read of the machine's clock. A `Date` built from a
    // value is not one: it tells no time, it holds an instant somebody handed over.
    const machineClock =
      /\b(?:window\.)?(?:setTimeout|setInterval)\b|\bDate\.now\(\)|\bnew\s+Date\b(?:\s*\(\s*\)|(?!\s*\())/;

    const reaching = files
      .filter((file) => machineClock.test(code(file)))
      .map((file) => file.slice(SRC.length))
      .filter((where) => !(where in renderingTimers));

    // The pattern's own controls. A read of the clock has three spellings and the rule holds
    // only while it matches each, and passes over a `Date` that holds a given instant.
    expect("const started = Date.now();").toMatch(machineClock);
    expect("const today = new Date();").toMatch(machineClock);
    expect("const today = new Date;").toMatch(machineClock);
    expect("window.setTimeout(close, 4_000);").toMatch(machineClock);
    expect("const at = new Date(itinerary.published_at);").not.toMatch(machineClock);
    expect("const at = new Date(clock.now());").not.toMatch(machineClock);

    expect(files.length).toBeGreaterThan(100);
    expect(
      reaching,
      "Reach for useStudioClock, or list it in renderingTimers with the rate it is keeping.",
    ).toEqual([]);

    // The list's own control. An entry that outlived its file would excuse nothing and hide the
    // next one that arrives under the same name.
    const present = new Set(files.map((file) => file.slice(SRC.length)));
    for (const where of Object.keys(renderingTimers)) {
      expect(present, `${where} is listed and no longer exists`).toContain(where);
    }
  });

  /**
   * The OTHER direction of the thin line.
   *
   * `@mountaya/elements-react`'s own boundary test refuses a studio concern filed DOWN: it
   * publishes no hook whose name claims a studio. That gate is one-way. This one refuses a concern
   * that is not about a studio at all filed UP into this package, which is the direction the cost
   * lands in: a consumer who wants presence indicators or a fly-through over their OWN itineraries
   * then has to install `@mountaya/studio` and take Mantine with it. The rule for `elements` is
   * that it renders and never fetches; a feature that renders and needs neither a studio nor a
   * design system has no business being reachable only from here.
   *
   * The question is asked of the REACT kinds only (`components`, `hooks`, `providers`). A `rules`
   * module in this package is the studio's own vocabulary (its token names, its sizing scale, its
   * control insets) and is a different question: it decides something about a studio, whatever it
   * imports. A React surface is the thing a second binding (a Vue one, a Svelte one) would have
   * to rewrite, so it is the thing whose home is a contract.
   *
   * These answers qualify a React module to be here, and each is mechanical:
   *
   *  1. It names `@mountaya/studio`: a contract, a store slice, a string table.
   *  2. It names `@mantine/…`. The design system IS the line between the two packages, so a
   *     surface drawn with Mantine cannot move down without taking Mantine with it. This is the
   *     one that matters most in practice and the one most easily assumed away: every component
   *     in the video wizard that looks studio-free imports Mantine on its first line.
   *  3. It names both families: the transport's (`@mountaya/client`, `@mountaya/client-react`)
   *     and the renderer's (`@mountaya/elements`, `@mountaya/elements-react`). Each package
   *     under this one holds one family and refuses the other, `@mountaya/elements-react`'s own
   *     boundary test among them, so a module that composes the two has no home below.
   *  4. It reaches a module in this package that qualifies, transitively.
   *
   * A module answering none of them is either the studio's own seam (a context this package
   * DECLARES, which imports nothing because it is the thing) or it is mis-filed. Those two are
   * not mechanically distinguishable, so each is written down once, in the record that says which.
   * Where it is mis-filed, the family it names says where to: a module that names the transport's
   * family alone goes to `@mountaya/client-react`, and any other to `@mountaya/elements-react`.
   */
  const reactKinds = (file: string): boolean =>
    /\/(components|hooks|providers)\//.test(file.slice(SRC.length));

  /**
   * A React module that is the studio's OWN, while naming neither the studio nor Mantine.
   *
   * Every entry is a seam or an accessor this package declares: the store reader itself, the host
   * contexts, the glyph-seam bindings. They import nothing that qualifies because there is nothing
   * above them to import: they are what the rest of the package imports.
   *
   * The map glue the studio's own surfaces mount is recorded here too. It names the renderer's
   * family alone and would qualify for `@mountaya/elements-react`, which publishes no such hook by
   * decision: each answers a surface of the studio (its tile overlays, a viewer's tint, its docked
   * profile), and a published name for it would be a support obligation no element needs.
   */
  const studioOwnSeams: Readonly<Record<string, string>> = {
    "/agent/hooks/useAgentChatTransport.ts":
      "the co-pilot's own transport, built over @mountaya/client-react for this package's agent",
    "/collections/hooks/useEveryPage.ts":
      "how the studio's collection pickers read a listing to its last page, since a picker offers every collection a reader may file into",
    "/headless/hooks/useStableMembers.ts":
      "how the host and the headless provider read a prop their consumer writes inline, by the studio's own rule of which members count",
    "/headless/hooks/useStoreSlice.ts": "the slice reader over the studio store accessor below it",
    "/headless/hooks/useStudioStore.ts":
      "the studio store accessor itself: the hook every store read in this package goes through",
    "/headless/providers/copilot.tsx": "the co-pilot availability seam a host answers",
    "/host/hooks/useEmbeddedStudio.ts":
      "whether a mounted studio is an Embedded Studio, read off its client: the studio's own rule that only Mountaya's web application offers the embed wizard",
    "/host/hooks/useMemberGrants.ts":
      "the grants a mounted studio holds under its client's session: the studio's own rule that a session minted without user_id is read-only",
    "/headless/providers/navigationBlocker.tsx": "the navigation-hold seam a host's router answers",
    "/headless/providers/notify.tsx": "the notification seam a host answers",
    "/internal/components/Glyph.tsx":
      "binds the studio's `uiIcons` seam, and the ui/control/marker split is the studio's decision",
    "/internal/components/MarkerGlyph.tsx": "the marker half of that same three-way split",
    "/internal/providers/studioEditorRoot.tsx":
      "the editor root a mounted studio states to its own map hooks, a context this package declares",
    "/itinerary/hooks/useProfileVisibility.ts":
      "which tier of the studio's docked profile fits beside its open panel, measured on the studio's root",
    "/map/hooks/useAccessRestrictions.ts":
      "whether a studio viewer's configuration draws the restricted stretches of its routes",
    "/map/hooks/useHeldTileSources.ts":
      "the hold the studio's tile-layer hooks share, so two of its overlays may name one source",
    "/map/hooks/useSegmentColor.ts": "the one-colour tint a studio viewer's configuration states",
    "/map/hooks/useSpecificationLayers.ts":
      "the itinerary or collection specification a studio viewer is configured to draw",
    "/map/hooks/useTileLayers.ts": "the viewer's itineraries and zones the in-app studio overlays",
    "/video/hooks/useVideoTileTransform.ts":
      "the transform the studio's video preview rides: its map's own credential, asking for the published snapshot a recording draws",
    "/internal/components/MountayaMark.tsx":
      "the Mountaya brand artwork the default studio header draws: this package's own identity, which is why it is not a Glyph role a host's icon table could replace",
  };

  /**
   * React modules the rule says belong in `@mountaya/elements-react`, and what each is waiting on.
   *
   * A DEFERRAL rather than a decision, labelled as one, and a ratchet: the assertion below is that
   * the list does not grow. Every entry is genuinely prop-driven, brings no design system and
   * reads no studio (the definition stated above), so each is a published symbol a consumer of
   * the elements cannot reach and has no reason not to.
   *
   * They are recorded rather than moved in the same change because moving a published symbol
   * between two packages is a contract edit in both: a re-export to keep this package's surface,
   * an entry in the other's barrel-parity list, a bundle budget that shifts. Recorded, the
   * migration is a checklist that cannot go stale; unrecorded, it is a paragraph in a plan.
   */
  const awaitingElementsReact: Readonly<Record<string, string>> = {
    "/headless/hooks/useEscapeKey.ts":
      "a DOM keyboard hook with no studio in it; published, and a Vue binding would want it",
    "/headless/hooks/useShallowSelector.ts":
      "a generic memoizing selector over any store: it is named for zustand, not for a studio",
    "/internal/hooks/useTextOverflow.ts":
      "measures whether a line is clipped; MarqueeText's dependency, so the two move together",
    "/primitives/components/ErrorBoundary.tsx":
      "React's own error-boundary shape, with nothing of this package in it",
    "/primitives/components/MarqueeText.tsx":
      "owns WHEN a clipped line scrolls and nothing about the type it scrolls; `apiShape.test.tsx` already records it as taking `className` for exactly that reason",
  };

  /** The transport's family: the client, and its React binding. */
  const transportFamily = /^@mountaya\/client(?:-react)?(?:\/|$)/;

  /** The renderer's family: the elements, and their React binding. */
  const rendererFamily = /^@mountaya\/elements(?:-react)?(?:\/|$)/;

  /**
   * Whether the modules a React module names qualify it to be here by themselves: the answers
   * that read a specifier and follow nothing.
   */
  const qualifiesByName = (specifiers: readonly string[]): boolean => {
    const names = (family: RegExp): boolean =>
      specifiers.some((specifier) => family.test(specifier));

    return (
      names(/^@mountaya\/studio(?:\/|$)/) ||
      names(/^@mantine\//) ||
      (names(transportFamily) && names(rendererFamily))
    );
  };

  it("qualifies a React module by the modules it names", () => {
    // The controls of the rule below, on the specifiers alone, so each answer is shown a module
    // it admits and one it sends away.
    expect(qualifiesByName(["react", "@mountaya/studio"])).toBe(true);
    expect(qualifiesByName(["react", "@mountaya/studio/strings"])).toBe(true);
    expect(qualifiesByName(["react", "@mantine/core"])).toBe(true);
    // The transport's family beside the renderer's: no package under this one holds both.
    expect(qualifiesByName(["@mountaya/client-react", "@mountaya/elements/data"])).toBe(true);
    expect(qualifiesByName(["@mountaya/client/events", "@mountaya/elements-react"])).toBe(true);
    // One family alone has a home below.
    expect(qualifiesByName(["react", "@mountaya/client-react"])).toBe(false);
    expect(qualifiesByName(["react", "@mountaya/elements-react/headless"])).toBe(false);
    expect(qualifiesByName(["react"])).toBe(false);
  });

  it("keeps a React module here only when it is about a studio or brings the design system", () => {
    const qualifies = new Map<string, boolean>();
    const reached = new Map<string, string[]>();

    for (const file of files) {
      const specifiers = specifiersOf(file);

      qualifies.set(file, qualifiesByName(specifiers));

      reached.set(
        file,
        specifiers
          .filter((specifier) => specifier.startsWith("."))
          .flatMap((specifier) => {
            const base = join(dirname(file), specifier).replace(/\.js$/, "");

            return [`${base}.ts`, `${base}.tsx`].filter((candidate) => files.includes(candidate));
          }),
      );
    }

    // To a fixed point, so a chain of any depth is followed whatever order the walk read it in.
    for (let pass = 0; pass < files.length; pass += 1) {
      let changed = false;
      for (const file of files) {
        if (qualifies.get(file) === true) {
          continue;
        }
        if ((reached.get(file) ?? []).some((target) => qualifies.get(target) === true)) {
          qualifies.set(file, true);
          changed = true;
        }
      }

      if (!changed) {
        break;
      }
    }

    const unqualified = files
      .filter(reactKinds)
      .filter((file) => qualifies.get(file) !== true)
      .map((file) => file.slice(SRC.length))
      .sort();

    // Two controls, and the first is the one that makes the closure meaningful: a walk that marked
    // everything would report a clean package, and a walk that marked nothing would report the
    // whole tree. The React kinds are most of this package, so the qualified set has to be large.
    expect(files.filter(reactKinds).length).toBeGreaterThan(150);
    expect(
      files.filter(reactKinds).filter((file) => qualifies.get(file) === true).length,
    ).toBeGreaterThan(100);

    // Each mis-filed module with the package the rule sends it to. `@mountaya/elements-react`
    // refuses the transport's family, so a module that names it goes to the client's binding.
    const misfiled = unqualified
      .filter((where) => !(where in studioOwnSeams) && !(where in awaitingElementsReact))
      .map((where) => {
        const transport = specifiersOf(join(SRC, where)).some((specifier) =>
          transportFamily.test(specifier),
        );

        return `${where} -> ${transport ? "@mountaya/client-react" : "@mountaya/elements-react"}`;
      });

    expect(
      misfiled,
      "A React module that reads no studio, brings no design system and does not compose the " +
        "two families belongs in the package named beside it. Move it, or record it in " +
        "studioOwnSeams with what it is.",
    ).toEqual([]);
  });

  it("keeps the migration list shrinking, and both records describing real files", () => {
    // The ratchet. awaitingElementsReact is the only list in this file that is allowed to be a
    // deferral, and the thing that keeps a deferral from becoming a convention is that it may not
    // grow: a module added to it is a NEW published symbol a consumer of the elements cannot
    // reach, which is the cost the whole rule exists to stop.
    expect(Object.keys(awaitingElementsReact).length).toBeLessThanOrEqual(5);

    // And the freshness half for both, so an entry cannot outlive its file and quietly excuse the
    // next module to land under that path.
    const present = new Set(files.map((file) => file.slice(SRC.length)));
    for (const where of [...Object.keys(studioOwnSeams), ...Object.keys(awaitingElementsReact)]) {
      expect(present, `${where} is listed and no longer exists`).toContain(where);
    }

    // Every entry in both carries a reason somebody has to have written.
    for (const reason of [
      ...Object.values(studioOwnSeams),
      ...Object.values(awaitingElementsReact),
    ]) {
      expect(reason.length).toBeGreaterThan(30);
    }
  });

  it("states a font size on every Menu.Item", () => {
    // Mantine's `Menu` carries no `size`, and `Menu.Item` pins `--mantine-font-size-sm` in its
    // own stylesheet. So an item is `sm` unless it says otherwise, and the studio is `xs`,
    // which means every item in this package restates it, and the one that forgets renders a
    // step larger than the items above and below it in the same dropdown. Nothing throws,
    // nothing warns, and it is only visible next to a sibling that remembered.
    //
    // A hand-kept convention held by a scan rather than by review. Two items had drifted off
    // it: the engine picker's guide row, and the descriptive row the add-segment and
    // add-waypoint menus are both built from. A reader found both; no gate did.
    //
    // The opening tag is walked rather than matched, because an item's props span lines and
    // carry braces: a regex stopping at the first `>` would end inside `{<Glyph … />}` and
    // report an item that states `fz` two lines further down.
    const openingTag = (source: string, from: number): string => {
      let depth = 0;
      let index = from;
      for (; index < source.length; index += 1) {
        const char = source[index];
        if (char === "{") {
          depth += 1;
        } else if (char === "}") {
          depth -= 1;
        } else if (char === ">" && depth === 0) {
          break;
        }
      }

      return source.slice(from, index);
    };

    const offenders: string[] = [];
    let items = 0;

    for (const file of files) {
      const source = code(file);
      const pattern = /<Menu\.Item\b/g;
      let match = pattern.exec(source);

      while (match !== null) {
        items += 1;
        if (!/\bfz=/.test(openingTag(source, match.index))) {
          offenders.push(
            `${relative(SRC, file)}:${source.slice(0, match.index).split("\n").length}`,
          );
        }

        match = pattern.exec(source);
      }
    }

    expect(
      offenders,
      "A Menu.Item with no `fz` renders at Mantine's `sm`, a step above every item beside it. " +
        'State `fz="xs"`.',
    ).toEqual([]);

    // The positive control. A scan that matched nothing would pass this rule vacuously, and the
    // menus are the surface most likely to be moved wholesale into a shared row one day.
    expect(items, "no Menu.Item was scanned: is the rule above reading anything?").toBeGreaterThan(
      30,
    );
  });
});
