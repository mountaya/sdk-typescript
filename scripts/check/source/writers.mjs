import ts from "@typescript/typescript6";

/**
 * Who writes a fact: the reader the arithmetic gates share, and the judge that holds a fact's
 * writers to its one home and a ratchet.
 *
 * `one-declaration.test.mjs` asks where the Web Mercator scale is written and
 * `unit-conversions.test.mjs` where a unit conversion is. Both read a module through the
 * TypeScript parser, so a comment or a string never matches, and both judge what they find the
 * same way: a writer outside the home is either excused by a ratchet entry or reported by name,
 * and an entry that excuses nothing is reported as stale. Each gate keeps the readers that are
 * about its own fact; what they share lives here once, so a fix to the judge reaches every gate
 * that uses it.
 */

// The parser the prose gates find a module's comments with and the README generators read a
// module with, handed on to the arithmetic gates that import the rest of this module, so each of
// them reads a `.mjs` or a `.tsx` module as the others do.
export { parseModule } from "../../lib/proseSources.mjs";

/** writtenAt states where a node is written and what it says, as `<line>: <text>`. */
export const writtenAt = (source, node) => {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));

  return `${line + 1}: ${node.getText(source).replace(/\s+/g, " ")}`;
};

/** isProductStep tells whether a node is a multiplication or a division. */
export const isProductStep = (node) =>
  ts.isBinaryExpression(node) &&
  (node.operatorToken.kind === ts.SyntaxKind.AsteriskToken ||
    node.operatorToken.kind === ts.SyntaxKind.SlashToken);

/** unwrapped is a node with its parentheses taken off. */
export const unwrapped = (node) =>
  ts.isParenthesizedExpression(node) ? unwrapped(node.expression) : node;

/**
 * isOutermostStep tells whether a product step starts its chain: its parent, parentheses aside,
 * is not a product step. A reader takes a chain from its outermost step only, so
 * `(a * Math.PI) / 180` is one conversion rather than a conversion and the product inside it.
 */
export const isOutermostStep = (node) => {
  let parent = node.parent;
  while (parent !== undefined && ts.isParenthesizedExpression(parent)) {
    parent = parent.parent;
  }

  return isProductStep(node) && !(parent !== undefined && isProductStep(parent));
};

/**
 * factorsOf lists the factors of a chain of multiplications and divisions, each with whether it
 * sits below the line: `(a * b) / c` gives `a` and `b` above it and `c` below, and
 * `a / (b / c)` gives `c` above it again. A factor that is not itself a product step (a call, a
 * sum, a literal) is one factor, however much it holds.
 */
export const factorsOf = (node, below = false, found = []) => {
  const bare = unwrapped(node);

  if (!isProductStep(bare)) {
    found.push({ below, node: bare });

    return found;
  }

  factorsOf(bare.left, below, found);
  factorsOf(
    bare.right,
    bare.operatorToken.kind === ts.SyntaxKind.SlashToken ? !below : below,
    found,
  );

  return found;
};

/**
 * judgeWriters holds the modules that write a fact to its home and a ratchet.
 *
 * `writers` maps a repository-relative path to what a reader found there, each finding a string.
 * The answer lists the writers outside `home` that `list` excuses (`exempt`), the ones it does
 * not, each with what it writes (`unlisted`), and the entries of `list` that describe no writer
 * (`stale`), all sorted.
 */
export const judgeWriters = (writers, home, list) => {
  const offenders = [...writers.keys()].filter((path) => path !== home).sort();

  return {
    exempt: offenders.filter((path) => path in list),
    stale: Object.keys(list)
      .filter((path) => !offenders.includes(path))
      .sort(),
    unlisted: offenders
      .filter((path) => !(path in list))
      .map((path) => `${path} ${(writers.get(path) ?? []).join("; ")}`),
  };
};
