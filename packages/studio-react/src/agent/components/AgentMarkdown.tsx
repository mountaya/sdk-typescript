import { Anchor, Code, Divider, List, Table, Text } from "@mantine/core";
import { Children, isValidElement, memo, type ReactNode } from "react";
import type { Components } from "react-markdown";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * REMARK_PLUGINS enables GitHub Flavored Markdown (tables, strikethrough,
 * autolinks, task lists) so an assistant reply that uses them renders as
 * structured content rather than raw pipes and brackets. Hoisted so the plugin
 * array is a stable reference across every parse rather than a new array per
 * render.
 */
const REMARK_PLUGINS = [remarkGfm];

/**
 * unwrapPreCode reads the source text out of a fenced block's single `<code>`
 * child. react-markdown renders a fenced block as `pre > code`, so the `pre`
 * mapping owns the block frame while its lone child carries the code. Unwrapping
 * here lets the block render as one `Code block` element instead of nesting the
 * inline `code` mapping inside the block frame, which would double-style it.
 * Returns the raw children unchanged when the single child is not a `code`
 * element, so an unexpected shape still renders rather than dropping content.
 */
const unwrapPreCode = (children: ReactNode): ReactNode => {
  const only = Children.toArray(children);
  if (only.length === 1) {
    const [child] = only;
    if (isValidElement<{ children?: ReactNode }>(child)) {
      return child.props.children;
    }
  }

  return children;
};

/**
 * markdownComponents maps each markdown element to a Mantine primitive sized for
 * the narrow chat column: no real heading or table elements live in a chat bubble,
 * so headings collapse to weighted text and tables scroll inside a wrapper. Every
 * mapping destructures only the props it forwards, so react-markdown's internal
 * `node` prop never reaches the DOM.
 */
const markdownComponents: Components = {
  a: ({ children, href }) => (
    <Anchor href={href} rel="noreferrer noopener" target="_blank">
      {children}
    </Anchor>
  ),
  blockquote: ({ children }) => (
    <blockquote className={"mtya-markdown-blockquote"}>{children}</blockquote>
  ),
  code: ({ children, className }) => <Code className={className}>{children}</Code>,
  h1: ({ children }) => (
    <Text component="p" fw={700}>
      {children}
    </Text>
  ),
  h2: ({ children }) => (
    <Text component="p" fw={700}>
      {children}
    </Text>
  ),
  h3: ({ children }) => (
    <Text component="p" fw={700}>
      {children}
    </Text>
  ),
  h4: ({ children }) => (
    <Text component="p" fw={700}>
      {children}
    </Text>
  ),
  h5: ({ children }) => (
    <Text component="p" fw={700}>
      {children}
    </Text>
  ),
  h6: ({ children }) => (
    <Text component="p" fw={700}>
      {children}
    </Text>
  ),
  hr: () => <Divider />,
  img: ({ alt }) =>
    alt ? (
      <Text c="dimmed" component="span" fs="italic">
        {alt}
      </Text>
    ) : null,
  li: ({ children }) => <List.Item>{children}</List.Item>,
  ol: ({ children }) => <List type="ordered">{children}</List>,
  p: ({ children }) => <Text>{children}</Text>,
  pre: ({ children }) => (
    <Code block className={"mtya-markdown-code"}>
      {unwrapPreCode(children)}
    </Code>
  ),
  table: ({ children }) => (
    <div className={"mtya-markdown-table"}>
      <Table withTableBorder>{children}</Table>
    </div>
  ),
  tbody: ({ children }) => <Table.Tbody>{children}</Table.Tbody>,
  td: ({ children }) => <Table.Td>{children}</Table.Td>,
  th: ({ children }) => <Table.Th>{children}</Table.Th>,
  thead: ({ children }) => <Table.Thead>{children}</Table.Thead>,
  tr: ({ children }) => <Table.Tr>{children}</Table.Tr>,
  ul: ({ children }) => <List>{children}</List>,
};

/**
 * SourceBlock is one block of a reply's markdown source: its text, the blank lines that close it
 * included, and the offset its first character sits at in the reply.
 */
interface SourceBlock {
  /** Where the block starts in the reply, which is what keys its render. */
  readonly offset: number;
  /** The block's markdown source. */
  readonly source: string;
}

/**
 * The mark every link and footnote definition carries: its label's closing bracket, and the colon
 * that follows it at once. A definition may sit in any block of the reply, a list item's or a
 * quotation's included, its label may run across lines or escape a bracket, and it may be referred
 * to from any other block, before it as well as after, so only a parse of the whole resolves it.
 * A reply carrying the mark anywhere is parsed whole.
 */
const DEFINITION_MARK = "]:";

/**
 * A line that may open a raw HTML block. Some of those run across blank lines to an end marker of
 * their own (a comment's `-->`, say), so no blank line inside one is a safe place to cut.
 */
const htmlLine = /^ {0,3}</m;

/**
 * A fence's opening run at the start of a line's text: three or more backticks or tildes. A
 * backtick fence's info string holds no backtick, so a run of backticks whose info string holds
 * one opens no fence and reads as a paragraph.
 */
const fenceOpen = /^(`{3,}(?=[^`]*$)|~{3,})/;

/** A run of backticks or tildes that may open or close a fence, wherever it sits in a line. */
const fenceRun = /`{3}|~{3}/;

/**
 * A line that, after a blank line, may still belong to what came before it: an indented line (a
 * list item's next paragraph, or indented code), and a list item's marker line or what may yet
 * become one as the line streams in (`-`, `+` or `*` before a space, a number before `.` or `)`
 * and a space), which keeps a loose list in one block with its numbering. A cut before either
 * could change what the block above it is. A line that has become neither never becomes either
 * as it grows, so a cut, once made, stays made.
 */
const continuationLine = /^([ \t]|[-+*]([ \t]|$)|\d{1,9}([.)]([ \t]|$)|$))/;

/** A line holding nothing but spaces and tabs. */
const blankLine = /^[ \t]*$/;

/**
 * A list item's marker at the start of a line's text, with what follows it: a bullet or a number
 * and its delimiter, the spaces after it, and the item's first content.
 */
const itemMarker = /^([-+*]|(\d{1,9})([.)]))( +)(\S)/;

/**
 * A line that is a thematic break, which a run of spaced bullets reads as before it reads as an
 * item.
 */
const thematicBreak = /^ {0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/;

/**
 * The most spaces a marker is followed by while they still set where its content starts. Past
 * it the content starts one column after the marker and the rest is indented code.
 */
const MARKER_GAP_MAX = 4;

/** The deepest indent at which a line still opens a fence or a quotation outside any container. */
const BLOCK_INDENT_MAX = 3;

/**
 * A line indented as code: four columns of indent, which a tab reaches from any of the first
 * three. The parser holds an indented code block open across the blank lines after such a line.
 */
const codeIndent = /^(?: {0,3}\t| {4})/;

/**
 * closesFence reports whether `line` closes the fence `opener` opened: up to three spaces, then a
 * run of the opener's character at least as long as the opener's, and nothing after it but spaces
 * and tabs.
 */
const closesFence = (line: string, opener: string): boolean => {
  const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];

  return closing !== undefined && closing[0] === opener[0] && closing.length >= opener.length;
};

/**
 * ListItem is the list item at the margin a line is known to sit in: the column its content
 * starts at, and the delimiter of an ordered marker, which a sibling's has to match.
 */
interface ListItem {
  /** The delimiter of an ordered item's marker, or null for a bullet. */
  readonly delimiter: string | null;
  /** The column the item's content starts at. A line indented this far is inside the item. */
  readonly offset: number;
}

/**
 * Where a line outside any fence at the margin sits, as far as the lines above it say:
 *
 * - `item` is the list item at the margin every line since its marker has been inside, or null.
 * - `itemFence` is the fence open inside a list item: its opener where `item` holds one, null
 *   where none is open, and undefined where one may be, in an item this walk did not follow or
 *   under a container `item` holds.
 * - `nested` is true once a line inside `item` opened a list item or a quotation of its own.
 * - `unsure` is true once a line may sit in a list item this walk did not follow: a marker it
 *   could not read as one, a line that may continue a paragraph or end the item.
 *
 * With `item` null and `unsure` false the line is known to sit in no list item.
 */
interface Containers {
  item: ListItem | null;
  itemFence: string | null | undefined;
  nested: boolean;
  unsure: boolean;
}

/** The state of a walk that has read no line yet, and of one at a line no container holds. */
const noContainers = (): Containers => ({
  item: null,
  itemFence: null,
  nested: false,
  unsure: false,
});

/**
 * itemStart reads `rest`, a line's text at the margin, as the marker line of a list item this
 * walk can follow, or answers null where it is none or may be none.
 *
 * It answers an item only where the line starts one whatever precedes it. A bullet and the
 * number `1` start an item even over a paragraph, so they do after a blank line, at the start of
 * the reply and straight after a line of a followed item. Any other number starts one only as
 * the next item of the list above it, which is an ordered item with the same delimiter:
 * elsewhere it may be the text of what precedes it, after a blank line included, where the
 * parser still holds an indented code block open.
 */
const itemStart = (rest: string, fresh: boolean, above: ListItem | null): ListItem | null => {
  const marker = itemMarker.exec(rest);
  if (marker === null || thematicBreak.test(rest)) {
    return null;
  }

  const [, mark = "", ordinal, delimiter = null, gap = ""] = marker;
  if (gap.length > MARKER_GAP_MAX) {
    return null;
  }

  const interrupts = delimiter === null || ordinal === "1";
  const continues = above !== null && delimiter !== null && delimiter === above.delimiter;
  if (!continues && !(interrupts && (fresh || above !== null))) {
    return null;
  }

  return { delimiter, offset: mark.length + gap.length };
};

/**
 * readItemLine reads `inner`, a line of the followed item with the item's indent removed, for
 * the fence it opens or closes inside the item.
 *
 * A fence the item holds is followed only while nothing else is: once a line of the item opened
 * a container of its own, a fence run may sit in that container or in the item, and the answer
 * is that one may be open.
 */
const readItemLine = (inner: string, containers: Containers): void => {
  if (typeof containers.itemFence === "string") {
    if (closesFence(inner, containers.itemFence)) {
      containers.itemFence = null;
    }

    return;
  }

  const text = inner.trimStart();
  const indent = inner.length - text.length;
  if (text.startsWith(">") || continuationLine.test(text)) {
    containers.nested = true;
  }

  if (containers.itemFence === undefined || !fenceRun.test(inner)) {
    return;
  }

  const plain = !containers.nested && !inner.slice(0, indent).includes("\t");
  containers.itemFence =
    plain && indent <= BLOCK_INDENT_MAX ? fenceOpen.exec(text)?.[1] : undefined;
};

/**
 * marginFence reads one line outside any fence at the margin, moves `containers` to where the
 * next line sits, and answers what the line does to the fence state at the margin:
 *
 * - a string is the opener of a fence the line opens at the margin;
 * - `null` is a line that opens none, whatever fence runs it holds: a run inside a followed list
 *   item or a quotation, after a marker, in the middle of a line, or indented as code;
 * - `undefined` is a line whose run may open a fence at the margin or sit in a list item this
 *   walk did not follow, which nothing here can tell apart.
 *
 * A fence a container opens ends with the container, so only a fence at the margin can hold a
 * later line at the margin inside it, and only those are answered. A fence a list item opens is
 * kept on `containers`, for the one place it matters: see {@link sourceBlocks}.
 */
const marginFence = (
  line: string,
  fresh: boolean,
  containers: Containers,
): string | null | undefined => {
  const indent = line.length - line.trimStart().length;
  const rest = line.slice(indent);
  const { item } = containers;
  const run = fenceRun.test(line);

  if (line.slice(0, indent).includes("\t")) {
    // A tab's width depends on its column, so where the line sits is not read from it.
    containers.item = null;
    containers.unsure = true;
    containers.itemFence = undefined;

    return run ? undefined : null;
  }

  if (item !== null && indent >= item.offset) {
    readItemLine(line.slice(item.offset), containers);

    return null;
  }

  if (item !== null) {
    // The line is indented less than the followed item's content, so it leaves the item, and
    // a fence the item held has ended with it.
    containers.itemFence = null;
    containers.nested = false;
  }

  if (rest.startsWith(">")) {
    // A quotation starts a block, so it ends a followed item it is not indented into. Its own
    // fence ends with it.
    containers.unsure = item === null && containers.unsure;
    containers.item = null;
    if (run && containers.unsure) {
      containers.itemFence = undefined;
    }

    return null;
  }

  if (continuationLine.test(rest)) {
    // A marker line, or what may yet become one. Its fence run sits after the marker.
    const next = indent === 0 ? itemStart(rest, fresh, item) : null;
    containers.item = next;
    containers.unsure = true;
    if (next !== null) {
      const content = rest.slice(next.offset);
      containers.itemFence = fenceOpen.exec(content)?.[1] ?? (run ? undefined : null);
    } else if (run) {
      containers.itemFence = undefined;
    }

    return null;
  }

  const opener = indent > BLOCK_INDENT_MAX ? undefined : fenceOpen.exec(rest)?.[1];
  if (opener !== undefined) {
    // A fence line at the margin, or indented less than a followed item's content, sits in no
    // item: it ends the item and opens a fence. Indented under a marker this walk did not follow
    // it may be either.
    if (indent > 0 && item === null && containers.unsure) {
      return undefined;
    }

    Object.assign(containers, noContainers());

    return opener;
  }

  if (item !== null) {
    // The line may continue the item's paragraph or end the item.
    containers.item = null;
    containers.unsure = true;
  }

  if (run && containers.unsure) {
    containers.itemFence = undefined;
  }

  return null;
};

/**
 * sourceBlocks cuts a reply's markdown source into blocks, at the blank lines where parsing each
 * block on its own renders exactly what parsing the whole reply does.
 *
 * A streaming reply grows at its end, so every block a blank line closed is final, and parsed on
 * its own it is parsed once however long the reply keeps streaming. Parsed with the rest, every
 * token re-parses everything already on screen, a cost that grows with the square of the reply.
 *
 * A cut is made only where it is safe: at a blank line outside a fenced block, before a line that
 * has already started and that cannot continue what precedes it (see {@link continuationLine}).
 * Such a line sits in no list item and no quotation, so every fence one of those opened has ended
 * with it. Two such places are passed over. One is where a fence a list item opened is still
 * open, or may be: the parser gives the blank lines between that fence and the line after the
 * list to neither, and a block that ended on them would give them to the fence. The other is
 * before a quotation that follows a line indented as code: the quotation interrupts the code
 * block the parser still holds open, and a list marker on its first line then starts a list only
 * where it could interrupt a paragraph, so an empty item and a number other than `1` read as
 * text there and as a list in a block of their own. A reply carrying a definition or a raw HTML
 * line is not cut at all, and one carrying a fence line that may sit at the margin or in a list
 * item is not cut past it (see {@link marginFence}). Too few cuts cost a parse; a wrong one would
 * change what a reply says, so every doubt is resolved toward fewer.
 */
const sourceBlocks = (content: string): SourceBlock[] => {
  if (content.includes(DEFINITION_MARK) || htmlLine.test(content)) {
    return [{ offset: 0, source: content }];
  }

  const blocks: SourceBlock[] = [];
  const containers = noContainers();
  let start = 0;
  let lineStart = 0;
  let afterBlank = false;
  let codeAbove = false;
  let fence: string | null = null;

  for (const raw of content.split("\n")) {
    const at = lineStart;
    lineStart += raw.length + 1;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;

    if (fence !== null) {
      if (closesFence(line, fence)) {
        fence = null;
      }

      continue;
    }

    if (blankLine.test(line)) {
      afterBlank = true;

      continue;
    }

    const fresh = afterBlank || at === 0;
    if (afterBlank && !continuationLine.test(line)) {
      // A line at the margin after a blank line, and no marker: every list item and every
      // quotation above it has ended.
      const interrupts = codeAbove && line.startsWith(">");
      if (containers.itemFence === null && !interrupts && at > start) {
        blocks.push({ offset: start, source: content.slice(start, at) });
        start = at;
      }

      Object.assign(containers, noContainers());
    }

    afterBlank = false;
    codeAbove = codeIndent.test(line);
    const opened = marginFence(line, fresh, containers);
    if (opened === undefined) {
      break;
    }

    fence = opened;
  }

  blocks.push({ offset: start, source: content.slice(start) });

  return blocks;
};

/** ParsedBlockProps carry the source of one block of a reply. */
interface ParsedBlockProps {
  source: string;
}

/**
 * ParsedBlock renders one block of a reply, memoized on its source, so a block the stream has
 * closed is parsed when it closes and never again.
 */
const ParsedBlock = memo(({ source }: ParsedBlockProps) => (
  <Markdown components={markdownComponents} remarkPlugins={REMARK_PLUGINS}>
    {source}
  </Markdown>
));

/**
 * AgentMarkdownProps carries the raw markdown source of one transcript entry.
 */
interface AgentMarkdownProps {
  content: string;
}

/**
 * AgentMarkdownBase renders one assistant reply's markdown source as Mantine
 * primitives, block by block (see {@link sourceBlocks}) into the one container the
 * whole reply shares, whose spacing sits between every block as it would in one parse.
 * Raw HTML stays inert: rehype-raw is deliberately absent, so react-markdown drops
 * embedded HTML, and its default urlTransform strips `javascript:` URLs; both defaults
 * are kept so a model reply can never inject markup or a script URL into the chat
 * panel. Images render as their alt text only, so the panel never hot-loads an
 * arbitrary remote URL.
 */
const AgentMarkdownBase = ({ content }: AgentMarkdownProps) => (
  <div className={"mtya-markdown"}>
    {sourceBlocks(content).map((block) => (
      <ParsedBlock key={block.offset} source={block.source} />
    ))}
  </div>
);

/**
 * AgentMarkdown memoizes the parse twice over. A completed transcript entry has stable
 * content, so memo keeps every settled reply parse-free across the deferred commits
 * that the streaming tail triggers. And within the entry still streaming, each block
 * a blank line has closed is memoized on its own source, so only the last block
 * re-parses as the accumulated content grows.
 */
export const AgentMarkdown = memo(AgentMarkdownBase);
