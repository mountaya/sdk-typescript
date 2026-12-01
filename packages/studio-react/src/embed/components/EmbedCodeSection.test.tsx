// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  EMBED_TABLE_INSTALL_COMMAND,
  type EmbedElement,
  type PublishableKeySeam,
} from "@mountaya/studio";

import { asWritten, studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import type { EmbedCode } from "../hooks/useEmbedCode.js";
import { EmbedCodeSection } from "./EmbedCodeSection.js";

/**
 * EmbedCodeSection is the wizard's last section: what it takes to put the element on a site, as
 * the steps a developer follows in order. These tests pin the steps each element has, that
 * every one starts on the key and ends on the allowed domains, what stands in the code's place
 * while there is none to hand over, and what the allowed domains mean for each element: an
 * empty list frames an embedded map on no site and lets no site use the publishable key, so each
 * element is warned, in its own words.
 */

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

// The code block is `React.lazy`, and its module pulls `@mantine/code-highlight`. Importing it
// here, while the file is collected, keeps that cold import out of the first test that waits
// for code: the section's own import then resolves from the module cache.
await import("./EmbedSnippetCode.js");

/** The host's key and its own destinations, as this application's binding supplies them. */
const hostKeys: PublishableKeySeam = {
  allowedDomainsHref: "/organizations/org-1/security?tab=access",
  createKeyHref: "/organizations/org-1/api-keys",
  keys: [{ key: "pk_live_embed_abcd", name: "Website key" }],
  sessionTokenHref: "/organizations/org-1/security",
};

const iframeCode: EmbedCode = {
  code: '<iframe src="https://app.test/studio/embed?publishable_key=pk_live_embed_abcd"></iframe>',
  language: "html",
};

const moduleCode: EmbedCode = {
  code: 'export const SegmentTable = () => <ItinerarySegmentTable itineraryId="itin-1" />;',
  language: "tsx",
};

interface SectionOptions {
  readonly code?: EmbedCode | null;
  /**
   * The organization's allowed domains, or "unstated" under a host that says nothing of them.
   * Spelled out because leaving the list out of a case means "one site", not "no answer".
   */
  readonly domains?: readonly string[] | "unstated";
  readonly element?: EmbedElement;
  readonly keys?: PublishableKeySeam;
  readonly language?: "en" | "fr";
  readonly publishableKey?: string | null;
  readonly requireSessionToken?: boolean;
  readonly withheld?: string | null;
}

const renderSection = ({
  code,
  domains = ["example.com"],
  element = "map",
  keys = hostKeys,
  language = "en",
  publishableKey = "pk_live_embed_abcd",
  requireSessionToken = false,
  withheld = null,
}: SectionOptions = {}) =>
  render(
    <StudioProvider i18n={{ language, studioTranslations }}>
      <MantineProvider env="test">
        <EmbedCodeSection
          code={code === undefined ? (element === "map" ? iframeCode : moduleCode) : code}
          domains={domains === "unstated" ? undefined : domains}
          element={element}
          keys={keys}
          onPublishableKeyChange={() => {}}
          publishableKey={publishableKey}
          requireSessionToken={requireSessionToken}
          withheld={withheld}
        />
      </MantineProvider>
    </StudioProvider>,
  );

const words = studioCopy.en.embed;

/** The steps the section draws, as a reader moving by headings meets them, in order. */
const steps = (): string[] =>
  screen.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent ?? "");

/** The card of a step, by its title. */
const stepCard = (title: string): HTMLElement => {
  const card = screen
    .getAllByRole("heading", { level: 4 })
    .find((heading) => heading.textContent?.endsWith(title))
    ?.closest<HTMLElement>(".mantine-Card-root");
  if (card === null || card === undefined) {
    throw new Error(`no step is titled ${title}`);
  }

  return card;
};

/** The text of every code block the section has drawn so far. */
const blocks = (): string[] =>
  [...document.querySelectorAll("pre")].map((block) => block.textContent ?? "");

test("the hosted map takes three steps: a key, the iframe, the sites", () => {
  renderSection({ element: "map" });

  expect(steps()).toEqual([
    `${words.code.step(1)} ${words.code.keyTitle}`,
    `${words.code.step(2)} ${words.code.iframe.title}`,
    `${words.code.step(3)} ${words.code.domainsTitle}`,
  ]);
  // A pasted iframe needs nothing installed.
  expect(screen.queryByText(words.code.install.title)).toBeNull();
});

test.each(["segment-table", "waypoint-table"] as const)(
  "the %s takes a step more: the packages to install, before the component",
  (element) => {
    renderSection({ element });

    expect(steps()).toEqual([
      `${words.code.step(1)} ${words.code.keyTitle}`,
      `${words.code.step(2)} ${words.code.install.title}`,
      `${words.code.step(3)} ${words.code.component.title}`,
      `${words.code.step(4)} ${words.code.domainsTitle}`,
    ]);
  },
);

test("every element starts on the key and ends on the allowed domains", () => {
  // The two things that stop a pasted snippet from showing anything.
  for (const element of ["map", "segment-table", "waypoint-table"] as const) {
    renderSection({ element });

    expect(steps().at(0)).toContain(words.code.keyTitle);
    expect(steps().at(-1)).toContain(words.code.domainsTitle);
    cleanup();
  }
});

test("a step's place is drawn as a figure and read as its number", () => {
  const { container } = renderSection({ element: "segment-table" });

  // The figure in its disc is decoration: the number is said in the heading, once.
  const marks = [...container.querySelectorAll(".mtya-embed-step-mark")];

  expect(marks.map((mark) => mark.textContent)).toEqual(["1", "2", "3", "4"]);
  expect(marks.every((mark) => mark.getAttribute("aria-hidden") === "true")).toBe(true);
  expect(
    screen.getByRole("heading", { level: 4, name: "Step 2: Install the packages" }),
  ).toBeTruthy();
});

test("the section opens on what each element needs of a site", () => {
  renderSection({ element: "map" });
  expect(screen.getByRole("heading", { level: 3, name: words.sections.code })).toBeTruthy();
  expect(screen.getByText(words.sectionHelp.code)).toBeTruthy();
  cleanup();

  renderSection({ element: "waypoint-table" });
  expect(screen.getByText(words.sectionHelp.codeTable)).toBeTruthy();
  expect(screen.queryByText(words.sectionHelp.code)).toBeNull();
});

test("the hosted map's step shows the iframe to paste, and how", async () => {
  renderSection({ element: "map" });

  await waitFor(() => expect(blocks()).toEqual([iframeCode.code]));
  expect(screen.getByText(words.code.iframe.description)).toBeTruthy();
  expect(screen.getByRole("button", { name: words.code.copy })).toBeTruthy();
});

test("a table's steps show the command that installs it, then its module", async () => {
  renderSection({ element: "segment-table" });

  await waitFor(() => expect(blocks()).toEqual([EMBED_TABLE_INSTALL_COMMAND, moduleCode.code]));

  // Each block is copied on its own, and named for what it copies.
  const install = stepCard(words.code.install.title);
  const component = stepCard(words.code.component.title);

  expect(within(install).getByRole("button", { name: words.code.copyCommand })).toBeTruthy();
  expect(within(component).getByRole("button", { name: words.code.copy })).toBeTruthy();
  expect(within(install).getByText(words.code.install.description)).toBeTruthy();
  expect(within(component).getByText(words.code.component.description)).toBeTruthy();
});

test("a table's module step says where the same rows are found without React", () => {
  renderSection({ element: "waypoint-table" });

  expect(
    within(stepCard(words.code.component.title)).getByText(words.code.otherFrameworks),
  ).toBeTruthy();
  cleanup();

  // The hosted map is an iframe: it has no framework to be without.
  renderSection({ element: "map" });
  expect(screen.queryByText(words.code.otherFrameworks)).toBeNull();
});

test.each(["map", "segment-table"] as const)(
  "with no key selected, the %s's code step says what is missing where the code would stand",
  async (element) => {
    renderSection({
      code: null,
      element,
      keys: { ...hostKeys, keys: [] },
      publishableKey: null,
      withheld: words.gated.noKey.description,
    });

    const title = element === "map" ? words.code.iframe.title : words.code.component.title;
    const step = stepCard(title);

    expect(within(step).getByText(words.gated.noKey.title)).toBeTruthy();
    expect(within(step).getByText(words.gated.noKey.description)).toBeTruthy();
    // Nothing honest to copy: no block stands in the step, and no copy control beside it.
    expect(step.querySelector("pre")).toBeNull();
    expect(within(step).queryByRole("button", { name: words.code.copy })).toBeNull();
    // The install command needs no key, so a table's still reads.
    if (element === "segment-table") {
      await waitFor(() => expect(blocks()).toEqual([EMBED_TABLE_INSTALL_COMMAND]));
    }
  },
);

test("a table of a collection that holds no itinerary says so in the code's place", () => {
  renderSection({
    code: null,
    element: "segment-table",
    withheld: words.itinerary.pickerEmpty,
  });

  const step = stepCard(words.code.component.title);

  // A key IS selected: what is missing is an itinerary for the table to list.
  expect(within(step).getByText(words.itinerary.pickerEmpty)).toBeTruthy();
  expect(within(step).queryByText(words.gated.noKey.title)).toBeNull();
  expect(step.querySelector("pre")).toBeNull();
});

test.each(["map", "waypoint-table"] as const)(
  "with nothing published, the %s's code step says to publish, and names no missing key",
  (element) => {
    // The code is withheld with the preview: there would be nothing to show, and no usable
    // snippet. A key is selected, so the step must not send its reader to pick one.
    renderSection({ code: null, element, withheld: words.status.unpublished });

    const title = element === "map" ? words.code.iframe.title : words.code.component.title;
    const step = stepCard(title);

    expect(within(step).getByText(words.status.unpublished)).toBeTruthy();
    expect(within(step).queryByText(words.gated.noKey.title)).toBeNull();
    expect(within(step).queryByText(words.itinerary.pickerEmpty)).toBeNull();
    expect(step.querySelector("pre")).toBeNull();
  },
);

test("the key step is the shared key panel, with the key the wizard holds selected", async () => {
  renderSection({ element: "map" });

  const step = stepCard(words.code.keyTitle);

  expect(await within(step).findByPlaceholderText(words.key.placeholder)).toHaveProperty(
    "value",
    "Website key",
  );
});

test("the session-token note in the key step follows the element", () => {
  renderSection({ element: "map", requireSessionToken: true });
  expect(screen.getByText(words.key.sessionToken)).toBeTruthy();
  cleanup();

  renderSection({ element: "waypoint-table", requireSessionToken: true });
  expect(screen.getByText(words.key.sessionTokenTable)).toBeTruthy();
  expect(screen.queryByText(words.key.sessionToken)).toBeNull();
});

test("with no allowed domain, an embedded map is warned that no site can show it", () => {
  renderSection({ domains: [], element: "map" });

  const step = stepCard(words.code.domainsTitle);
  const alert = within(step).getByRole("alert");

  // The hosted embed is framed by a listed site alone, so an empty list frames it nowhere: this
  // is what stops the element from working.
  expect(within(alert).getByText(words.domains.embedNone.title)).toBeTruthy();
  expect(within(alert).getByText(words.domains.embedNone.body)).toBeTruthy();
  // Never the table's sentence: a map calls no API from the page, it is framed.
  expect(within(step).queryByText(words.domains.tableNone.title)).toBeNull();
});

test.each(["segment-table", "waypoint-table"] as const)(
  "with no allowed domain, the %s is warned that no site can use the publishable key",
  (element) => {
    renderSection({ domains: [], element });

    const step = stepCard(words.code.domainsTitle);
    const alert = within(step).getByRole("alert");

    // A table calls the API from the page, which accepts the key from a listed site alone: with
    // none listed, the table's calls are refused on every site of the publisher's.
    expect(within(alert).getByText(words.domains.tableNone.title)).toBeTruthy();
    expect(within(alert).getByText(words.domains.tableNone.body)).toBeTruthy();
    // Never the map's sentence: a table is no embedded map, and a site can show it.
    expect(within(step).queryByText(words.domains.embedNone.title)).toBeNull();
  },
);

test("the two empty-list warnings are worded for their element, in the security page's own vocabulary", () => {
  for (const language of ["en", "fr"] as const) {
    const copy = studioCopy[language].embed.domains;

    // One rule, two elements held to it in their own ways, so no sentence is shared.
    expect(copy.embedNone.title).not.toBe(copy.tableNone.title);
    expect(copy.embedNone.body).not.toBe(copy.tableNone.body);
  }

  // One term set on every surface that speaks of the list, the contract and the documentation
  // included: allowed domains, embedded maps, the publishable key, a listed site.
  const { embedNone, tableNone } = studioCopy.en.embed.domains;
  expect(embedNone.title).toBe("This embedded map loads on none of your sites yet");
  expect(tableNone.title).toBe("No site can use your publishable key yet");
  expect(embedNone.body).toMatch(/loads only on a listed site/);
  expect(embedNone.body).toMatch(/With no domain listed it loads on no site but Mountaya's own\./);
  expect(tableNone.body).toMatch(
    /The API accepts your publishable key only from a listed site, so with no domain listed the table works on none of your sites\./,
  );
  // The thing is an "embedded map" wherever it is named; "embed" stays the verb.
  expect(`${embedNone.title} ${embedNone.body}`).not.toMatch(/\b(?:this|the|an|your) embed\b/);

  const french = studioCopy.fr.embed.domains;
  expect(french.embedNone.title).toBe(
    "Cette carte intégrée ne se charge encore sur aucun de vos sites",
  );
  expect(french.tableNone.title).toBe("Aucun site ne peut encore utiliser votre clé publiable");
  expect(french.embedNone.body).toMatch(/ne se charge que sur un site listé/);
  expect(french.embedNone.body).toMatch(/aucun site hormis celui de Mountaya\./);
  expect(french.tableNone.body).toMatch(
    /L'API n'accepte votre clé publiable que depuis un site listé/,
  );
});

test("no empty-list sentence says the API accepts the key from every page", () => {
  // An empty list admits no page but Mountaya's own, on the API as for framing, so neither
  // element is told the key is open, in either language.
  for (const language of ["en", "fr"] as const) {
    const copy = studioCopy[language].embed.domains;

    for (const sentence of [copy.embedNone.body, copy.tableNone.body, copy.tableUnknown]) {
      expect(sentence).not.toMatch(/every page|any site|n'importe quel/);
    }
  }
});

test("every sentence that says what to do says who lists what: Mountaya the sites, the reader localhost", () => {
  // An embed is published under an agreement, which keeps the sites Mountaya's to list: the
  // reader tells us each one, and adds the local address they develop on themself, which the
  // limit does not count. The listed sentences name the list, so they are read with a list.
  const { domains } = words;
  const french = studioCopy.fr.embed.domains;
  const sentences = {
    en: [
      domains.embedNone.body,
      domains.embedUnknown,
      domains.tableNone.body,
      domains.tableUnknown,
      domains.embedListed("example.com"),
      domains.tableListed("example.com"),
    ],
    fr: [
      french.embedNone.body,
      french.embedUnknown,
      french.tableNone.body,
      french.tableUnknown,
      french.embedListed("example.com"),
      french.tableListed("example.com"),
    ],
  };

  for (const sentence of sentences.en) {
    expect(sentence).toMatch(
      /Mountaya keeps your sites under your agreement: tell us (?:each|any other) site/,
    );
    expect(sentence).toMatch(
      /While you develop, add localhost with its port to your allowed domains yourself(?:, such as localhost:5173)?: it does not count toward your limit\.$/,
    );
    // Never the instruction an agreement's customer cannot follow.
    expect(sentence).not.toMatch(/\bAdd (?:each|any other) site\b/);
  }
  for (const sentence of sentences.fr) {
    expect(sentence).toMatch(
      /Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous (?:chaque|tout autre) site/,
    );
    expect(sentence).toMatch(
      /Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés(?:, par exemple localhost:5173)?\u00a0: il ne compte pas dans votre limite\.$/,
    );
    expect(sentence).not.toMatch(/Ajoutez (?:chaque|tout autre) site|convention/);
  }
});

test("each empty-list warning names the local address a developer adds while building", () => {
  // The element runs on the publisher's own pages, which a developer serves from their machine
  // first: such a page is refused too until it is listed, and the limit does not count it.
  for (const body of [words.domains.embedNone.body, words.domains.tableNone.body]) {
    expect(body).toContain("such as localhost:5173");
  }
});

test.each([
  ["map", words.domains.embedLocalOnly, (listed: string) => words.domains.embedListed(listed)],
  [
    "segment-table",
    words.domains.tableLocalOnly,
    (listed: string) => words.domains.tableListed(listed),
  ],
] as const)(
  "with local addresses alone, the %s is warned that no live site works yet, naming them",
  (element, localOnly, listedSentence) => {
    renderSection({ domains: ["localhost:5173", "127.0.0.1:4173"], element });

    const step = stepCard(words.code.domainsTitle);
    const alert = within(step).getByRole("alert");
    const listed = "localhost:5173, 127.0.0.1:4173";

    // They work on the developer's machine and on no live site: a warning, which names them.
    expect(within(alert).getByText(localOnly.title)).toBeTruthy();
    expect(within(alert).getByText(localOnly.body(listed))).toBeTruthy();
    expect(within(step).queryByText(listedSentence(listed))).toBeNull();
    // The way to the page that lists a site stays offered.
    expect(within(step).getByRole("link", { name: words.domains.manage })).toBeTruthy();
  },
);

test("a list of local addresses alone is said to work for development and on no live site", () => {
  const { embedLocalOnly, tableLocalOnly } = words.domains;
  const french = studioCopy.fr.embed.domains;

  expect(embedLocalOnly.title).toBe("This embedded map loads on no live site yet");
  expect(tableLocalOnly.title).toBe("No live site can use your publishable key yet");
  expect(embedLocalOnly.body("localhost:5173")).toBe(
    "Only local addresses are listed: localhost:5173. This embedded map loads there while you develop, but on no live site yet. Mountaya keeps your sites under your agreement: tell us each site you embed it on.",
  );
  expect(tableLocalOnly.body("localhost:5173")).toMatch(
    /^Only local addresses are listed: localhost:5173\. The table works there while you develop, but on no live site yet/,
  );
  expect(tableLocalOnly.body("localhost:5173")).toMatch(
    /Mountaya keeps your sites under your agreement: tell us each site that shows the table\.$/,
  );

  expect(french.embedLocalOnly.title).toBe(
    "Cette carte intégrée ne se charge encore sur aucun site en ligne",
  );
  expect(french.tableLocalOnly.title).toBe(
    "Aucun site en ligne ne peut encore utiliser votre clé publiable",
  );
  for (const body of [
    french.embedLocalOnly.body("localhost:5173"),
    french.tableLocalOnly.body("localhost:5173"),
  ]) {
    expect(body).toMatch(/^Seules des adresses locales sont listées\u00a0: localhost:5173\./);
    expect(body).toMatch(
      /Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site/,
    );
    expect(body).not.toMatch(/convention/);
  }
  expect(studioCopy.fr.embed.status.noLiveSite).toMatch(/\u00a0: voir Code\.$/);
  expect(studioCopy.fr.embed.status.tableNoLiveSite).toMatch(/\u00a0: voir Code\.$/);
});

test.each([
  ["map", (listed: string) => words.domains.embedListed(listed)],
  ["waypoint-table", (listed: string) => words.domains.tableListed(listed)],
] as const)(
  "with allowed domains, the %s's sentence names them, so a publisher sees whether theirs is listed",
  (element, sentence) => {
    renderSection({ domains: ["example.com", "docs.example.com"], element });

    const step = stepCard(words.code.domainsTitle);

    // The wizard cannot know which site the code is pasted into, so it names the list. A
    // list that holds sites restricts both elements the same way: a listed site alone.
    expect(within(step).getByText(sentence("example.com, docs.example.com"))).toBeTruthy();
    expect(sentence("example.com")).toMatch(/only (?:on|from) a listed site: example\.com\./);
    expect(within(step).queryByRole("alert")).toBeNull();
  },
);

test.each([
  ["map", words.domains.embedUnknown],
  ["segment-table", words.domains.tableUnknown],
] as const)(
  "under a host that says nothing of the list, the %s gets the rule itself",
  (element, sentence) => {
    // An undefined list is no answer, where an empty one is: the wizard states the rule in
    // place of a state it cannot read, and warns of nothing it does not know.
    renderSection({ domains: "unstated", element });

    const step = stepCard(words.code.domainsTitle);

    expect(within(step).getByText(sentence)).toBeTruthy();
    expect(within(step).queryByRole("alert")).toBeNull();
  },
);

test("the rule each element is told holds whatever the list holds", () => {
  // With no state to read, the sentence has to be true whichever it is, and it is one rule: a
  // site listed in the organization's allowed domains, and no other.
  expect(words.domains.tableUnknown).toMatch(
    /accepts your publishable key only from a site listed in your organization's allowed domains/,
  );
  expect(words.domains.embedUnknown).toMatch(
    /only on a site listed in your organization's allowed domains/,
  );
});

test.each([
  ["map", [] as readonly string[]],
  ["segment-table", [] as readonly string[]],
  ["map", ["example.com"] as readonly string[]],
  ["waypoint-table", ["example.com"] as readonly string[]],
] as const)(
  "the allowed domains are changed on the host's own page, in a new tab: %s over %j",
  (element, domains) => {
    renderSection({ domains, element });

    // Offered in every state: a warning's fix and a listed site's neighbour are the same page.
    const link = screen.getByRole("link", { name: words.domains.manage });

    expect(link.getAttribute("href")).toBe("/organizations/org-1/security?tab=access");
    // The wizard holds unsaved configuration: leaving in place would lose it.
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
  },
);

test("a host with no such page still gets the sentence, and no link to nowhere", () => {
  const { allowedDomainsHref: _none, ...keys } = hostKeys;

  for (const element of ["map", "segment-table"] as const) {
    renderSection({ domains: [], element, keys });

    expect(screen.queryByRole("link", { name: words.domains.manage })).toBeNull();
    expect(
      screen.getByText(
        element === "map" ? words.domains.embedNone.body : words.domains.tableNone.body,
      ),
    ).toBeTruthy();
    cleanup();
  }
});

test("the section reads at a page's width: a line of code is longer than a field", () => {
  const { container } = renderSection();

  expect(container.querySelector(".mtya-wizard-page")).not.toBeNull();
});

test("in French, the steps are numbered and worded in French", () => {
  renderSection({ domains: [], element: "segment-table", language: "fr" });
  const french = studioCopy.fr.embed;

  // The mark that parts a step's place from its title is the language's to write: French sets
  // a space before its colon.
  expect(steps()).toEqual([
    `Étape 1\u00a0: ${french.code.keyTitle}`,
    `Étape 2\u00a0: ${french.code.install.title}`,
    `Étape 3\u00a0: ${french.code.component.title}`,
    `Étape 4\u00a0: ${french.code.domainsTitle}`,
  ]);
  expect(screen.getByText(french.domains.tableNone.title)).toBeTruthy();
  expect(screen.getByText(french.domains.tableNone.body, asWritten)).toBeTruthy();
  expect(screen.getByText(french.code.otherFrameworks, asWritten)).toBeTruthy();
  // The publishable key is "publiable", as the console and the website word it.
  expect(french.code.keyTitle).toBe("Choisir une clé publiable");
  expect(french.key.label).toBe("Clé publiable");
});
