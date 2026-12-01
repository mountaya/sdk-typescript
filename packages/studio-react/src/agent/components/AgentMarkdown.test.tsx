// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { AgentMarkdown } from "./AgentMarkdown.js";

// Every source the markdown parser is handed, in order. The parser still runs, so every case
// renders for real; what the record adds is how much of a reply each commit parsed.
const parsed = vi.hoisted(() => ({ sources: [] as string[] }));

vi.mock("react-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-markdown")>();
  const Markdown = actual.default;

  return {
    ...actual,
    default: (options: Parameters<typeof Markdown>[0]) => {
      parsed.sources.push(options.children ?? "");

      return <Markdown {...options} />;
    },
  };
});

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine 9 reads matchMedia + ResizeObserver on mount under happy-dom, which
// ships neither; the markdown primitives mount inside MantineProvider, so stub
// both before each render and unstub after.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

test("renders inline emphasis and list items as structured elements", () => {
  render(<AgentMarkdown content={"**bold**\n\n- one\n- two"} />, { wrapper });

  const strong = screen.getByText("bold");
  expect(strong.tagName).toBe("STRONG");
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

test("renders a link that opens in a new tab with a safe rel", () => {
  render(<AgentMarkdown content="[docs](https://example.com)" />, { wrapper });

  const link = screen.getByRole("link", { name: "docs" });
  expect(link.getAttribute("href")).toBe("https://example.com");
  expect(link.getAttribute("target")).toBe("_blank");
  const rel = link.getAttribute("rel") ?? "";
  expect(rel).toContain("noreferrer");
  expect(rel).toContain("noopener");
});

test("renders an image as its alt text without loading the remote url", () => {
  const { container } = render(
    <AgentMarkdown content="![peak photo](https://example.com/x.png)" />,
    { wrapper },
  );

  // The chat panel never hot-loads an arbitrary image url, so no img element is
  // emitted: the alt text stands in for the picture.
  expect(container.querySelector("img")).toBeNull();
  expect(screen.getByText("peak photo")).toBeTruthy();
});

test("drops raw html while keeping the surrounding text", () => {
  const { container } = render(
    <AgentMarkdown content="before <script>window.x=1</script> <b>bb</b> after" />,
    { wrapper },
  );

  // rehype-raw is absent, so embedded html is inert: no script or bold element
  // reaches the DOM, but the prose around it still renders.
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("b")).toBeNull();
  expect(screen.getByText(/before/)).toBeTruthy();
  expect(screen.getByText(/after/)).toBeTruthy();
});

test("renders a fenced block and inline code without double styling", () => {
  const { container } = render(
    <AgentMarkdown content={"```ts\nconst x = 1;\n```\n\nuse `inline` here"} />,
    { wrapper },
  );

  // The fenced block renders as one block-code element carrying its source; the
  // pre>code child is unwrapped, so the source is not also wrapped by the inline
  // code mapping (which would double-style it). Mantine's block Code renders a
  // pre, so the block code element is the pre, leaving exactly one inline code.
  const blockCode = container.querySelector("pre.mantine-Code-root");
  expect(blockCode?.textContent).toContain("const x = 1;");
  const inlineCodes = Array.from(container.querySelectorAll("code"));
  expect(inlineCodes).toHaveLength(1);
  expect(inlineCodes[0]?.textContent).toBe("inline");
});

test("renders a gfm pipe table as a table element", () => {
  const { container } = render(<AgentMarkdown content={"| a | b |\n| - | - |\n| 1 | 2 |"} />, {
    wrapper,
  });

  expect(container.querySelector("table")).toBeTruthy();
});

/**
 * streamed replays `reply` as the growing source a streaming turn renders, cut into `deltas`
 * slices of about the same length, and answers each accumulated source in order.
 */
const streamed = (reply: string, deltas: number): string[] => {
  const sources: string[] = [];
  for (let delta = 1; delta <= deltas; delta += 1) {
    sources.push(reply.slice(0, Math.round((reply.length * delta) / deltas)));
  }

  return sources;
};

/**
 * The parses a settled block of a streaming reply may cost: one, from the delta that closed it.
 *
 * A reply parsed whole per delta parses everything already on screen again on every token,
 * which is quadratic in the reply's length on the path the tokens arrive on.
 */
const STREAMING_PARSE_BUDGET = 1;

test("hot-path budget streaming-parse: two hundred streamed deltas parse each settled block at most STREAMING_PARSE_BUDGET times, and never again with what follows", () => {
  // A streaming reply grows at its end, so every block a blank line has closed is final. Parsed
  // whole per delta, the reply costs the parse of everything already on screen again on every
  // token: quadratic in the reply's length, on the path the tokens arrive on.
  const blocks = [
    "Here are three loops around the lake.\n\n",
    "**North shore**: 12 km with 400 m of ascent, mostly forest track.\n\n",
    "## South shore\n\n",
    "A gentler 9 km, with a café at the halfway point and a ferry back.\n\n",
    "Tell me which one to open and I will set it up as a new itinerary.",
  ];
  const reply = blocks.join("");
  const { rerender } = render(<AgentMarkdown content="" />, { wrapper });
  parsed.sources.length = 0;

  for (const source of streamed(reply, 200)) {
    rerender(<AgentMarkdown content={source} />);
  }

  expect(screen.getByText(/Tell me which one to open/)).toBeTruthy();

  for (const block of blocks.slice(0, -1)) {
    // Once, as the block it is, from the delta that closed it: the length is the budget and the
    // proof that the block was parsed at all.
    const settled = parsed.sources.indexOf(block);
    expect(parsed.sources.filter((source) => source === block)).toHaveLength(
      STREAMING_PARSE_BUDGET,
    );
    // And never again after that, least of all as the head of a longer source, which is the
    // whole reply parsed again. Before it closed it was the reply's growing tail, which parses
    // per delta by design.
    expect(parsed.sources.slice(settled + 1).filter((source) => source.startsWith(block))).toEqual(
      [],
    );
  }
});

test.each([
  [
    "a fence inside each item of a tight ordered list",
    "Two steps:\n\n1. Install it:\n   ```sh\n   npm install\n   ```\n2. Run it:\n   ```sh\n   npm start\n   ```\n\n",
  ],
  [
    "a fence inside an item of a loose bullet list",
    "- Install it:\n\n  ```sh\n  npm install\n  ```\n\n- Run it.\n\n",
  ],
  [
    "a fence indented at the top level",
    "Run this:\n\n  ```sh\n  npm install\n\n  npm start\n  ```\n\n",
  ],
  ["a fence inside a quotation", "> ```sh\n> npm install\n> ```\n\n"],
])("a reply holding %s still parses each block settled after it once", (_what, head) => {
  // A fence away from the margin sits in a list item, in a quotation or under an indent. Once the
  // lines around it say which, the blocks after it are final as every other closed block is.
  const blocks = [
    "That installs the route planner.\n\n",
    "## Next\n\n",
    "Open the itinerary and ask for a loop around the lake.\n\n",
    "Tell me when it is done.",
  ];
  const reply = head + blocks.join("");
  const { rerender } = render(<AgentMarkdown content="" />, { wrapper });
  parsed.sources.length = 0;

  for (const source of streamed(reply, 120)) {
    rerender(<AgentMarkdown content={source} />);
  }

  expect(screen.getByText(/Tell me when it is done/)).toBeTruthy();

  for (const block of blocks.slice(0, -1)) {
    const settled = parsed.sources.indexOf(block);
    expect(parsed.sources.filter((source) => source === block)).toHaveLength(1);
    expect(parsed.sources.slice(settled + 1).filter((source) => source.startsWith(block))).toEqual(
      [],
    );
  }
});

test("renders a reply split into blocks as the one it is", () => {
  // The blocks render into the one container the reply always had, so the spacing between them
  // is the container's and a list, a fenced block and a table each stay whole.
  const content = [
    "Intro paragraph.",
    "- one\n- two\n\n- three, after a blank line inside the list",
    "```ts\nconst a = 1;\n\nconst b = 2;\n```",
    "| a | b |\n| - | - |\n| 1 | 2 |",
    "Closing paragraph.",
  ].join("\n\n");
  const { container } = render(<AgentMarkdown content={content} />, { wrapper });

  const root = container.querySelector(".mtya-markdown");
  expect(Array.from(root?.children ?? []).map((child) => child.tagName)).toEqual([
    "P",
    "UL",
    "PRE",
    "DIV",
    "P",
  ]);
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(container.querySelector("pre")?.textContent).toContain("const b = 2;");
});

test("parses a reply carrying a link definition whole, so a reference before it resolves", () => {
  // A definition may follow the paragraph that refers to it, and only a parse that sees both
  // turns the reference into a link.
  const { container } = render(
    <AgentMarkdown
      content={"See [the guide][g] first.\n\nMore text.\n\n[g]: https://example.com"}
    />,
    { wrapper },
  );

  expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
});

test.each([
  [
    "sits in a list item",
    "See the guide [1] for details.\n\nSources:\n\n- [1]: https://example.com/guide",
  ],
  [
    "sits in a quotation",
    "Read [the notes][d] first.\n\nMore text.\n\n> [d]: https://example.com/guide",
  ],
  [
    "escapes a bracket in its label",
    "See [the guide][a\\]b] first.\n\nMore text.\n\n[a\\]b]: https://example.com/guide",
  ],
])("parses a reply whole when its definition %s, so the reference resolves", (_how, content) => {
  // A definition inside a list item or a quotation still defines its label for the whole reply,
  // and a label may escape a bracket, so any definition at all keeps the reply in one parse.
  const { container } = render(<AgentMarkdown content={content} />, { wrapper });

  expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com/guide");
});

/**
 * wholeParse is `content` with a definition nothing refers to appended: it renders nothing, and it
 * keeps the reply in one parse, so its render is the one every split of `content` must match.
 */
const wholeParse = (content: string): string => `${content}\n\n[whole]: https://example.com/whole`;

/** markupOf reads the markup a reply rendered, with the whitespace between two tags dropped. */
const markupOf = (container: HTMLElement): string =>
  (container.querySelector(".mtya-markdown")?.innerHTML ?? "").replace(/>\s+</g, "><");

test.each([
  [
    "a reply of every kind of block",
    "Intro.\n\n## Heading\n\nSome `code`.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n- one\n- two\n\nClosing.",
  ],
  [
    "a fence a list item opens and a line at the margin closes",
    "- Install it:\n\n  ```\n  npm install\n```\n\nSee the log.\n\nIt is quiet.\n```",
  ],
  [
    "a fence a list item's marker line opens",
    "- ```\n  code\n  ```\n\nText.\n\n```\nreal\n\nmore real\n```",
  ],
  ["an indented fence outside any list", "  ```\ncode\n\nmore code\n  ```\n\nAfter."],
  ["a fence inside a quotation", "> ```\n> code\n\nOutside.\n\n> more"],
  ["a loose list", "1. one\n\n   more of one\n\n2. two\n\nAfter the list."],
])("renders %s as one parse of the whole reply does", (_what, content) => {
  parsed.sources.length = 0;
  const split = render(<AgentMarkdown content={content} />, { wrapper });
  const whole = render(<AgentMarkdown content={wholeParse(content)} />, { wrapper });

  // The whole reply went to the parser as one source, so the comparison is with one parse.
  expect(parsed.sources).toContain(wholeParse(content));
  expect(markupOf(split.container)).toBe(markupOf(whole.container));
});

/**
 * The lines a reply is drawn from below: markers, fences at every indent a list item or the
 * margin gives them, quotations, text and blank lines, which is every shape the cut rule reads.
 */
const CORPUS_LINES = [
  "",
  "",
  "",
  "",
  "",
  "",
  "Some text.",
  "More text.",
  "  indented text",
  "    code or text",
  "- item",
  "- ```",
  "* other",
  "1. first",
  "2. second",
  "3) third",
  "10. tenth",
  "  - nested",
  "```",
  "```sh",
  "~~~",
  " ```",
  "  ```",
  "   ```",
  "    ```",
  "     ```",
  "   ~~~",
  "> quoted",
  "> ```",
  "  > quoted",
  "- - -",
  "12",
  "## Heading",
  "1) one",
  "+ plus",
  "- [ ] task",
  "  ```sh",
  "   - deep",
  "\t```",
  "\tcode under a tab",
  "> - quoted item",
  ">   ```",
  "---",
  "* * *",
  "| a | b |",
  "-",
  "1.",
  "  1. nested first",
  "      ```",
] as const;

/**
 * replyOf draws a reply of `length` lines from {@link CORPUS_LINES}, by a generator seeded with
 * `seed` so a failing reply is the same reply on every run.
 */
const replyOf = (seed: number, length: number): string => {
  let state = seed;
  const lines: string[] = [];
  for (let index = 0; index < length; index += 1) {
    // A linear congruential step, the constants of Numerical Recipes.
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    lines.push(CORPUS_LINES[state % CORPUS_LINES.length] ?? "");
  }

  return lines.join("\n");
};

/**
 * headParse is `content` behind a definition nothing refers to. It renders nothing, it keeps the
 * reply in one parse, and the blank line after it leaves the reply starting as it does at the
 * head of a document. It leads where {@link wholeParse} trails, since a definition after a reply
 * that ends inside a fence would be read as that fence's last line.
 */
const headParse = (content: string): string => `[whole]: https://example.com/whole\n\n${content}`;

test.each([
  [
    "a list item's fence left open, where the blank line after it belongs to neither",
    "- ```\n  code\n\nAfter the list.\n\nMore.",
  ],
  [
    "an open fence in the second item of a list",
    "- item\n- ```\n    code or text\n\nSome text.\n- item\nMore text.\n\n12\n   ~~~",
  ],
  [
    "a fence under a line that may continue the item's paragraph",
    "- item\nSome text.\n     ```\n  - nested\n\n```sh\n\n1. first\n\n> quoted",
  ],
  [
    "a number after indented code, which starts no list",
    "```sh\n\n   ```\n     ```\n\n2. second\n   ~~~\n## Heading\n\nSome text.\n> quoted",
  ],
  [
    "a fence indented less than the item above it",
    "10. tenth\n   ```\ncode\n\nmore code\n   ```\n\nAfter.",
  ],
  [
    "a nested item's fence and a fence of the item around it",
    "- a\n  - b\n    ```\n    x\n  ```\n\n  y\n\nAfter.\n\nMore.",
  ],
  [
    "a quotation after indented code that ends on an empty list item",
    "Run it:\n\n    npm install\n\n> - ",
  ],
  [
    "a quotation after indented code that opens on a number other than one",
    "    npm install\n\n> 2. second\n> 3. third\n\nAfter.",
  ],
  [
    "a quotation in a quotation after indented code, on an empty ordered item",
    "    npm install\n\n> > 1.\n\nAfter.",
  ],
])("cuts %s as one parse of the whole reply reads it", (_what, content) => {
  parsed.sources.length = 0;
  const split = render(<AgentMarkdown content={content} />, { wrapper });
  const whole = render(<AgentMarkdown content={headParse(content)} />, { wrapper });

  expect(parsed.sources).toContain(headParse(content));
  expect(markupOf(split.container)).toBe(markupOf(whole.container));
});

test("renders every reply of a seeded corpus of lists, fences and quotations as one parse does", () => {
  // The cut rule is held to the parser itself: whatever lines a reply holds, the blocks it is
  // cut into render what the whole reply renders. A wrong cut would change what a reply says.
  const mismatched: string[] = [];

  for (let seed = 1; seed <= 600; seed += 1) {
    const content = replyOf(seed, 5 + (seed % 12));
    const split = render(<AgentMarkdown content={content} />, { wrapper });
    const whole = render(<AgentMarkdown content={headParse(content)} />, { wrapper });
    if (markupOf(split.container) !== markupOf(whole.container)) {
      mismatched.push(JSON.stringify(content));
    }
    // Both trees leave the document, so the corpus costs no more memory than one reply does.
    cleanup();
  }

  expect(mismatched).toEqual([]);
  // The corpus renders every reply twice, so the case states its own ceiling: under a loaded
  // runner the default one arrives before the assertion does.
}, 30_000);

test("keeps a fence whole after a line whose backtick info string opens none", () => {
  // A backtick fence's info string holds no backtick, so the line that seems to open one here is
  // a paragraph, and the fence after it runs across its blank line to its own closer.
  const content = "``` a`b\n\n```\nconst a = 1;\n\nconst b = 2;\n```";
  const { container } = render(<AgentMarkdown content={content} />, { wrapper });

  const fences = Array.from(container.querySelectorAll("pre"));
  expect(fences).toHaveLength(1);
  expect(fences[0]?.textContent).toContain("const a = 1;");
  expect(fences[0]?.textContent).toContain("const b = 2;");
});

test("scrolls a long fenced code line inside its own block so the panel never gains a horizontal scrollbar", () => {
  const longLine = `const coordinates = "${"9".repeat(200)}";`;
  const content = ["```ts", longLine, "```"].join("\n");
  const { container } = render(<AgentMarkdown content={content} />, { wrapper });

  // The fenced block carries the internal-scroll treatment, so a long line scrolls
  // inside the block (capped at the column width) rather than widening the panel.
  const block = container.querySelector("pre.mtya-markdown-code");
  expect(block?.textContent).toContain(longLine);
});
