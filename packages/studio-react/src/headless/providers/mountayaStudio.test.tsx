// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import { createIconProvider } from "@mountaya/elements";
import {
  useMountayaControlIcons,
  useMountayaLanguage,
  useMountayaStrings,
} from "@mountaya/elements-react";
import { createUiStore } from "@mountaya/studio";

import { MountayaStudioProvider } from "./mountayaStudio.js";
import { useCapability, useStudioContext, useStudioStrings } from "./studio.js";

/**
 * One mount, both contexts.
 *
 * The claim this component makes is that a consumer stops having to know there are two. So the
 * probe reads one seam from each side under a single provider (a glyph table, which only
 * `MountayaElementsProvider` supplies, and a capability, which only `StudioProvider` does)
 * and fails if either half was forgotten.
 *
 * A component that composed the two in the wrong order, or dropped a prop on the way through,
 * type-checks perfectly: every prop is optional on both providers, so a forwarding mistake is
 * a seam that reads as "not configured" rather than as an error.
 */

const icons = createIconProvider({
  markup: { "zoom-in": "<path d='M0 0h1v1H0z'/>" },
  name: "probe",
  paint: "fill",
});

const Probe = () => {
  const { bus, capabilities, store } = useStudioContext();

  return (
    <ul>
      <li>icons: {useMountayaControlIcons().name}</li>
      <li>strings: {useMountayaStrings().controls.close}</li>
      <li>language: {useMountayaLanguage()}</li>
      <li>copy: {useStudioStrings().actions.cancel}</li>
      <li>editor: {String(useCapability("editor"))}</li>
      <li>embedding: {String(useCapability("embedding"))}</li>
      <li>capabilities: {capabilities.size}</li>
      <li>bus: {String(bus !== null)}</li>
      <li>store: {String(store !== null)}</li>
    </ul>
  );
};

test("supplies the element seams and the studio seams from a single mount", () => {
  const store = createUiStore();
  const bus = {
    dispatch: async () => ({ ok: true as const, summary: "" }),
    dispatchUnsafe: async () => ({ ok: true as const, summary: "" }),
  };

  render(
    <MountayaStudioProvider
      assets={{ controlIcons: icons }}
      data={{ bus: bus, capabilities: ["authenticated", "editor"], store: store }}
      i18n={{ strings: { controls: { close: "Fermer" } } }}
    >
      <Probe />
    </MountayaStudioProvider>,
  );

  // The elements half: a glyph table and a string override both landed.
  expect(screen.getByText("icons: probe")).toBeTruthy();
  expect(screen.getByText("strings: Fermer")).toBeTruthy();

  // The studio half: the capability set is exactly what was passed, the bus and store are
  // reachable. `embedding` is asserted false rather than omitted: a provider that widened the set
  // instead of forwarding it would pass every positive check.
  expect(screen.getByText("editor: true")).toBeTruthy();
  expect(screen.getByText("embedding: false")).toBeTruthy();
  expect(screen.getByText("capabilities: 2")).toBeTruthy();
  expect(screen.getByText("bus: true")).toBeTruthy();
  expect(screen.getByText("store: true")).toBeTruthy();
});

test("stays inert on the seams it was given none of", () => {
  // The same promise the two providers make separately: a surface rendered with no bus reports
  // "you may not do this" rather than throwing, so a component renders in a story or a print
  // view with nothing configured around it.
  render(
    <MountayaStudioProvider>
      <Probe />
    </MountayaStudioProvider>,
  );

  expect(screen.getByText("editor: false")).toBeTruthy();
  expect(screen.getByText("capabilities: 0")).toBeTruthy();
  expect(screen.getByText("bus: false")).toBeTruthy();
  expect(screen.getByText("store: false")).toBeTruthy();
  // And the elements half falls back to the bundled defaults rather than to nothing.
  expect(screen.getByText("icons: lucide-ui")).toBeTruthy();
});

test("selects the language and the copy it was asked for", () => {
  // The two seams a forwarding mistake drops in silence. Neither throws when it is lost and
  // neither shows up as a type error (a studio asking for French simply renders in English,
  // and a host's wording overrides simply do not appear), so the only thing that can catch it
  // is a probe that reads them.
  //
  // `de` is not a language the copy is translated into, on purpose: it exercises the fallback
  // path AND proves the language reached the provider, because `useMountayaLanguage` reports
  // what was asked for while the strings fall back to English.
  render(
    <MountayaStudioProvider
      i18n={{ language: "de", studioStrings: { actions: { cancel: "Abbrechen" } } }}
    >
      <Probe />
    </MountayaStudioProvider>,
  );

  expect(screen.getByText("language: de")).toBeTruthy();
  expect(screen.getByText("copy: Abbrechen")).toBeTruthy();
});

/**
 * Every prop of both halves reaches the provider it belongs to.
 *
 * Read out of the SOURCE rather than exercised, because a mounted tree cannot tell: every
 * downstream reader reports an unforwarded prop as an unconfigured seam, and no assertion
 * available to a mounted tree tells "you passed nothing" apart from "you passed something and
 * I lost it", so the check is made one level up, against the text.
 *
 * The expected list is DERIVED from the two prop interfaces. A hand-kept list here would be the
 * same failure this test exists to catch, one file over: a prop added to `StudioProviderProps`
 * would be absent from the component and absent from the list, and this would pass.
 */
test("forwards every prop of both halves to the provider that reads it", () => {
  const read = (path: string): string => readFileSync(join(import.meta.dirname, path), "utf8");

  /** The optional prop names an interface declares, in source order. */
  const propsOf = (source: string, name: string): string[] => {
    const body = new RegExp(`export interface ${name}[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1];

    if (body === undefined) {
      throw new Error(`no interface ${name} found: this test is reading the wrong file`);
    }

    return [...body.matchAll(/^\s{2}readonly (\w+)\??:/gm)]
      .flatMap(([, prop]) => (prop === undefined ? [] : [prop]))
      .filter((prop) => prop !== "children");
  };

  // The elements half is another PACKAGE's, and this reads its source rather than its
  // declarations for the same reason the rest of this test reads text: the claim is about what
  // the JSX below forwards, and a `.d.ts` has no JSX in it. Reaching across the workspace is
  // only possible because the two packages share a repository, which is also why the reach is
  // spelled out rather than resolved through the package name, since `@mountaya/source` would
  // hand back a module and this needs the file.
  const elementsProps = propsOf(
    read("../../../../elements-react/src/headless/providers/MountayaElementsProvider.tsx"),
    "MountayaElementsProviderProps",
  );
  const studioProps = propsOf(read("./studio.tsx"), "StudioProviderProps");
  const component = read("./mountayaStudio.tsx");

  /**
   * How the elements' own flat props are reached out of the grouped ones.
   *
   * The studio half takes config OBJECTS and the elements half is flat, so the forwarding is a
   * mapping rather than a pass-through, and this is that mapping, written where the assertion
   * can hold the component to it. A name absent from here and absent from the JSX is exactly the
   * failure this test exists for.
   *
   * `strings` is the one genuine rename: both halves publish one, from two packages on two
   * translation schedules, so the union cannot carry both under a name. The STUDIO's keeps
   * `studioStrings` in the group and the ELEMENTS' keeps `strings`, which is what
   * `MountayaI18n` already calls it.
   */
  const fromGroup: Readonly<Record<string, string>> = {
    client: "client",
    clock: "behavior?.seams?.clock",
    controlIcons: "assets?.controlIcons",
    language: "i18n?.language",
    locale: "i18n?.locale",
    map: "map",
    markerIcons: "assets?.markerIcons",
    paint: "appearance?.paint",
    strings: "i18n?.strings",
    tokens: "appearance?.tokens",
    translations: "i18n?.translations",
    uiIcons: "assets?.uiIcons",
  };

  // The extraction's control. Both lists below are "every name appears", so a regex that
  // stopped matching would assert nothing at all, which is exactly the shape of the bug.
  expect(elementsProps.length, "MountayaElementsProviderProps").toBeGreaterThan(5);
  expect(studioProps.length, "StudioProviderProps").toBeGreaterThan(4);

  // Split by the provider each belongs to, so a member forwarded to the WRONG one fails here
  // rather than downstream. The elements half is mounted first and the studio half nests inside
  // it, so the two attribute lists are the two halves of the file.
  // Each opening tag's own attribute run, read to its `>`. Two independent extractions rather
  // than one nested match, because the two tags are not written the same way (the elements
  // provider takes one attribute per line and the studio provider all of them on one), and a
  // pattern keyed on that layout fails when somebody reformats.
  const openingTag = (tag: string): string => {
    const start = component.indexOf(`<${tag}`);
    if (start === -1) {
      return "";
    }

    // Angle brackets are BALANCED rather than searched for, because one of these tags carries a
    // generic argument (`<StudioProvider<TCtx> …>`), and the first `>` in it closes `TCtx`
    // rather than the tag. A `>` preceded by `=` is an arrow and never a bracket.
    let depth = 0;
    for (let at = start; at < component.length; at += 1) {
      const char = component[at];
      if (char === "<") {
        depth += 1;
      } else if (char === ">" && component[at - 1] !== "=") {
        depth -= 1;
        if (depth === 0) {
          return component.slice(start, at);
        }
      }
    }

    return "";
  };

  const elementsJsx = openingTag("MountayaElementsProvider");
  const studioJsx = openingTag("StudioProvider");

  expect(elementsJsx, "the MountayaElementsProvider element").toContain("client={client}");
  expect(studioJsx, "the StudioProvider element").toContain("{...studio}");

  // Every prop of the ELEMENTS' provider is reached, from wherever the grouping put it.
  for (const prop of elementsProps) {
    const source = fromGroup[prop];

    expect(
      source,
      `${prop} has no entry in fromGroup: where does the grouping keep it?`,
    ).toBeDefined();
    expect(elementsJsx, `${prop} is not forwarded to MountayaElementsProvider`).toContain(
      `${prop}={${source}}`,
    );
  }

  /**
   * Every member of the studio's own props reaches `StudioProvider`, by one of two routes.
   *
   * Explicitly, for the groups this component has to unpack for the elements half anyway, or
   * through the REST SPREAD, which is what carries the ones it does not touch. Asserting both
   * routes rather than one is the point: a member destructured out and then not forwarded is the
   * failure this test exists for, and it looks exactly like a member that rides the spread.
   */
  const destructured = new Set(
    [
      ...(
        /MountayaStudioProvider = <[^>]*>\(\{([\s\S]*?)\}: MountayaStudioProviderProps/.exec(
          component,
        )?.[1] ?? ""
      ).matchAll(/^\s{2}(\w+),/gm),
    ].flatMap(([, name]) => (name === undefined ? [] : [name])),
  );

  expect(destructured.size, "the component's own destructure").toBeGreaterThan(3);

  for (const prop of studioProps) {
    const forwarded = studioJsx.includes(`${prop}={${prop}}`);
    const ridesTheSpread = !destructured.has(prop);

    expect(
      forwarded || ridesTheSpread,
      `${prop} is destructured out of the props and then never forwarded to StudioProvider`,
    ).toBe(true);
  }
});
