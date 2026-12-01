import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * The README's account of how the host holds each configuration member, against the members'
 * own documentation in `studioConfig.ts`.
 *
 * A member documented as read when it is used may be written inline at no cost, and the README
 * says which ones by name: it reads them "when it uses them", and keys "the rest" on their
 * identity, which tells a host to declare them outside the component. A member the README leaves
 * off that list is one a host is told to hoist for nothing, so the list follows the docblocks.
 */

/** The groups a member is named under, by the interface that declares it. */
const groupInterfacePattern =
  /export interface Studio(?:Host)?(I18n|Appearance|Assets|Behavior|Data|Plugins)Config\b[^{]*\{([\s\S]*?)\n\}/g;

/** A member's docblock and its name, within one interface. */
const documentedMemberPattern = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*readonly (\w+)\??:/g;

/** How a docblock says the host reads the member when it uses it, rather than by its identity. */
const readAtUsePattern = /\bread when\b|\bthrough a ref\b/i;

const source = readFileSync(join(import.meta.dirname, "studioConfig.ts"), "utf8");
const readme = readFileSync(join(import.meta.dirname, "..", "..", "README.md"), "utf8");

/**
 * documentedMembers answers every member the configuration groups declare, as `group.member`,
 * each with whether its docblock says it is read at use.
 */
const documentedMembers = (): Map<string, boolean> => {
  const members = new Map<string, boolean>();
  for (const [, group = "", body = ""] of source.matchAll(groupInterfacePattern)) {
    const prefix = `${group.charAt(0).toLowerCase()}${group.slice(1)}`;
    for (const [, doc = "", name = ""] of body.matchAll(documentedMemberPattern)) {
      members.set(`${prefix}.${name}`, readAtUsePattern.test(doc));
    }
  }

  return members;
};

/**
 * namedBetween answers the members a README passage names in code quotes, the passage being the
 * text between `start` and the first `end` after it.
 */
const namedBetween = (start: string, end: string): string[] => {
  const from = readme.indexOf(start);
  const to = from === -1 ? -1 : readme.indexOf(end, from + start.length);
  if (to === -1) {
    throw new Error(
      `the README no longer says ${JSON.stringify(start)} then ${JSON.stringify(end)}: re-anchor this claim`,
    );
  }

  const passage = readme.slice(from + start.length, to);

  return [...passage.matchAll(/`(\w+\.\w+)`/g)].map(([, name = ""]) => name);
};

const readAtUse = namedBetween("and it reads ", " when it uses them.");
const keyedOnIdentity = namedBetween("Declare these once, outside the component:", ". Build");

test("the README names every member read at use in the list the host reads when it uses them", () => {
  const documented = [...documentedMembers()].filter(([, read]) => read).map(([name]) => name);

  // The docblocks name some: an empty set would mean the pattern above stopped matching them.
  expect(documented).toContain("behavior.onSignInRefused");
  expect(documented).toContain("behavior.recoveryAddendum");
  for (const member of documented) {
    expect(readAtUse, member).toContain(member);
  }
});

test("the README's two lists name members the configuration declares, and no member twice", () => {
  const members = documentedMembers();

  for (const member of [...readAtUse, ...keyedOnIdentity]) {
    expect(members.has(member), `${member} is declared in studioConfig.ts`).toBe(true);
  }

  // A member read at use is not one to declare outside the component.
  for (const member of readAtUse) {
    expect(keyedOnIdentity, member).not.toContain(member);
  }
});
