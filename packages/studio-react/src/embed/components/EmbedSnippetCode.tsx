// `@mantine/code-highlight` brings its own stylesheet, and this package deliberately does
// NOT import it, the same call `@mantine/dates` and `@mantine/dropzone` took. Mantine states
// the contract for each of its extras the same way: the consumer imports the sheet, which is
// what stops a studio that never opens the embed wizard downloading a highlighter's rules.

import {
  CodeHighlight,
  type CodeHighlightAdapter,
  CodeHighlightAdapterProvider,
  createShikiAdapter,
} from "@mantine/code-highlight";
import { Box } from "@mantine/core";
import type { CSSProperties } from "react";

import { CopyIconButton } from "../../primitives/components/CopyIconButton.js";

/**
 * buildHighlighter builds what tokenizes an embed's code, and it starts with exactly one grammar.
 *
 * The hosted map's snippet is an HTML fragment, an `<iframe>` and a `<script>`, so the
 * highlighter registers that grammar as it is built. A table's snippet is a React module, and
 * its grammar is fetched the first time a block asks for it ({@link grammarFor}). shiki itself
 * is heavy and stays behind a dynamic import that resolves only when a block first highlights,
 * so the wizard's other sections never pay for it.
 *
 * **`shiki/core` and named grammars, not `shiki`.** Asking the full bundle for
 * `langs: ["html"]` registers one grammar at RUNTIME and bundles every grammar it ships: its
 * registry references all of them statically, so a bundler cannot see that the rest are
 * unreachable, and a consumer's build carries a syntax definition for every language shiki
 * knows in order to colour two kinds of snippet. Naming each import is what makes the sentence
 * above true of the bytes rather than only of the intent.
 *
 * The JavaScript regex engine rather than Oniguruma, because Oniguruma fetches a WASM binary
 * before it can tokenize anything and these are short snippets.
 *
 * The adapter resolves asynchronously and the block renders unhighlighted until it does, which
 * is plain readable code rather than a gap. Mantine supplies its own theme per colour scheme,
 * so the highlighter is created with the grammar alone.
 *
 * One highlighter serves every block. The provider asks the adapter for its context each time
 * it mounts, and a highlighter compiles its grammar as it is built, so the first block builds
 * it and every later one awaits the same promise ({@link loadHighlighter}).
 */
const buildHighlighter = async () => {
  const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, html] = await Promise.all([
    import("shiki/core"),
    import("@shikijs/engine-javascript"),
    import("@shikijs/langs/html"),
  ]);

  return createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    langs: [html.default],
    themes: [],
  });
};

/** The one highlighter, as the promise of it, or undefined until a block first asks. */
let highlighter: ReturnType<typeof buildHighlighter> | undefined;

/**
 * loadHighlighter answers the one highlighter, building it on the first call.
 *
 * A build that fails is forgotten, so the next block asks again: a chunk that did not load is
 * an interruption, and a promise kept rejected would leave every later block unhighlighted.
 */
const loadHighlighter = (): ReturnType<typeof buildHighlighter> => {
  highlighter ??= buildHighlighter().catch((error: unknown) => {
    highlighter = undefined;

    throw error;
  });

  return highlighter;
};

/**
 * grammarFor answers how the highlighter loads the grammar of a language it was not built
 * with: the React module's, behind an import of its own, so a publisher who embeds the map
 * alone never fetches it. A language it has no grammar for is drawn as plain text.
 */
const grammarFor = (language: string) =>
  language === "tsx" ? () => import("@shikijs/langs/tsx") : undefined;

const snippetHighlighter: CodeHighlightAdapter = createShikiAdapter(loadHighlighter, {
  resolveLanguage: grammarFor,
});

/**
 * copyOverlayStyle pins the copy affordance to the code block's top-right corner,
 * above the highlighted code, so it reads like the rest of the app's copy buttons
 * rather than the code-highlight package's built-in control (which is disabled
 * below). The block is the positioning context (position:relative on the root Box).
 * Hoisted so the object is a stable reference across renders.
 */
const copyOverlayStyle = {
  position: "absolute",
  right: "var(--mantine-spacing-xxs)",
  top: "var(--mantine-spacing-xxs)",
  zIndex: 1,
} satisfies CSSProperties;

/**
 * EmbedSnippetCodeProps carry the code to highlight, the language it is written in, and the
 * copy button's localized labels (the component stays locale-agnostic, so the caller passes its
 * own translated copy).
 */
interface EmbedSnippetCodeProps {
  ariaLabel: string;
  code: string;
  copiedLabel: string;
  copyLabel: string;
  /**
   * The language the code is written in: the hosted map's HTML fragment, a table's React
   * module, or a command a reader runs, which is drawn as plain text.
   */
  language: "html" | "text" | "tsx";
}

/**
 * EmbedSnippetCode renders an embed's copyable code as a syntax-highlighted block: Mantine's
 * CodeHighlight over this module's own shiki adapter ({@link loadHighlighter}). shiki is heavy
 * and the adapter resolves it behind a dynamic import, so this whole module is React.lazy-loaded
 * by the section that shows code (it pulls @mantine/code-highlight and the adapter), and the
 * module provides the adapter itself rather than relying on a provider the host may not mount.
 * The package's built-in copy control is disabled in favour of the shared CopyIconButton overlaid
 * top-right, so the snippet's copy button matches every other copy button of the studio. The
 * block is width-constrained and its <pre> scrolls horizontally inside the container (the
 * `mtya-embed-snippet` rule of the studio's stylesheet), so a long iframe src URL never widens
 * the section that holds it or overflows the modal on the x axis.
 */
export const EmbedSnippetCode = ({
  ariaLabel,
  code,
  copiedLabel,
  copyLabel,
  language,
}: EmbedSnippetCodeProps) => (
  <CodeHighlightAdapterProvider adapter={snippetHighlighter}>
    {/* mantine:exempt (see copyOverlayStyle and the `mtya-embed-snippet` rule): position:relative
        anchors the overlaid copy button, and the root clips so the inner <pre>
        scrolls horizontally rather than widening the column. */}
    <Box className="mtya-embed-snippet" pos="relative">
      <CopyIconButton
        ariaLabel={ariaLabel}
        copiedLabel={copiedLabel}
        copyLabel={copyLabel}
        style={copyOverlayStyle}
        value={code}
      />
      <CodeHighlight code={code} language={language} withCopyButton={false} />
    </Box>
  </CodeHighlightAdapterProvider>
);
