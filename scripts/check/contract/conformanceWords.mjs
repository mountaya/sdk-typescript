// What every conformance runner module reads a case's words and a thrown value's name through.
import { expect } from "vite-plus/test";

/**
 * A thrown value's class, named the way the CONTRACT names it.
 *
 * A fixture says `BadRequestError`, because the name has to mean the same thing in five
 * languages and `Mountaya` is this package's own namespace rather than the contract's. The
 * prefix is ONE CONSTANT stripped from every class and never a per-class table: a table is what
 * lets two SDKs answer the same fixture with names that only their own runner can reconcile,
 * which is the drift a language-neutral `expect` exists to prevent.
 */
export const contractName = (error) => error.name.replace(/^Mountaya/, "");

/**
 * A contract name spelled the way this package's errors declare it: the inverse of
 * {@link contractName}, and the same one constant.
 */
export const declaredName = (name) => `Mountaya${name}`;

/**
 * What a table holds under one word of a case, where the table's keys are every word its runner
 * knows.
 *
 * A word outside the table fails the case by name. A runner that compares a word instead
 * (`input.stream === "agent"`, and everything else is the feed) runs a misspelt word, and a word
 * the contract adds, as its last branch: the case passes or fails by what that branch answers,
 * and a harness that reads the fixture as written disagrees with this one in silence.
 * `the runners read each word of a case through a table` holds every runner to it.
 */
export const wordOf = (table, word, what) => {
  expect(Object.keys(table), `${what} ${JSON.stringify(word)}`).toContain(word);

  return table[word];
};
