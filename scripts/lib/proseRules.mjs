/**
 * The rules the prose gates run, apart from the suites that hold them.
 *
 * `stale-prose.test.mjs` holds the tree to the rules of `staleProseRules`, and
 * `orphan-docblocks.test.mjs` and `dangling-references.test.mjs` to one rule each. The rules live
 * here so that a program which is not a suite can run them: a tool that rewrites comments judges
 * the paths it changed with the code the gates judge the tree with, so the tool and a gate cannot
 * disagree about a sentence. A gate keeps what is its own: the argument for its rule, its
 * baseline, its exemptions and its tests.
 *
 * A rule that reads one file is a function of the file's path and text. A rule that needs the
 * tree (the names a package declares, the files a path can resolve to) is built by a function of
 * the repository root, so the same code judges a fixture tree.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

import ts from "@typescript/typescript6";

import {
  authoredFiles,
  authoredText,
  isGenerated,
  lineIndex,
  MODULE_EXTENSIONS,
  parseModule,
  proseOf,
  readText,
  repositoryFiles,
} from "./proseSources.mjs";

// ---------------------------------------------------------------------------------------------
// Stale prose: the house's punctuation, and sentences that narrate a change
// ---------------------------------------------------------------------------------------------

/**
 * The phrases that narrate a change, matched across a line break.
 *
 * The last three are the past tenses a fixed defect is told in: what a thing was (`was a`), what
 * it turned into (`became`) and the failure it raised (`threw`). Each also describes a program
 * while it runs, and `PURPOSIVE` holds the shapes in which it does.
 */
export const NARRATION =
  /\b(?:no\s+longer|used\s+to|the\s+old|was\s+renamed|moved\s+to|went\s+from|was\s+previously|had\s+been|stopped\s+being|until\s+now|became|threw|was\s+an?)\b/gi;

/**
 * The things whose number changes when someone adds one, which is what makes a count of them rot.
 *
 * Each noun stands for a count the tree has carried: credentials and capabilities counted in a
 * README, seams counted in a heading, exemptions counted in the document that states the rule,
 * gates and tables counted in the contributor guide, a release train's packages counted in every
 * CHANGELOG. `surfaces` is left out on purpose: the contract has a Map Studio API, a Tile API and
 * a Data API, and a sentence that says how many counts a fixed structure rather than an inventory.
 */
const INVENTORY_NOUNS = [
  "capabilities",
  "components",
  "contracts",
  "controls",
  "credentials",
  "elements",
  "engines",
  "entries",
  "entry points",
  "examples",
  "exemptions",
  "exports",
  "gates",
  "glyphs",
  "groups",
  "handlers",
  "hooks",
  "methods",
  "modules",
  "operations",
  "packages",
  "rules",
  "schemas",
  "seams",
  "slots",
  "stores",
  "subpaths",
  "tables",
  "tools",
  "writes",
];

/**
 * A number, spelled or written, as a count of what ships is written. `one` is left out: it is an
 * article or a pronoun far more often than a count ("the one that gates the merge", "one module
 * writes"), and a set of one grows into a count that the rule then reads.
 */
const NUMBER =
  "(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|[0-9]{1,4})";

/**
 * A number before a noun of {@link INVENTORY_NOUNS}, reaching it across at most one word or one
 * code span: the candidates a count is read among, before its lead is.
 *
 * The one step between is what reaches the phrasing that rots in practice, a qualifying word or a
 * code span between the number and the noun, as a contributor guide that counts its root gates or
 * a CHANGELOG that counts its `@mountaya/*` packages writes it. One and no more, adjacent to both:
 * a sentence that counts a part of a fixed structure ("of the four boundary tests") keeps its
 * number away from an inventory noun.
 */
export const INVENTORY_COUNT = new RegExp(
  `\\b${NUMBER} (?:\`[^\`]+\` |[a-z][\\w-]* )?(?:${INVENTORY_NOUNS.join("|")})\\b`,
  "gi",
);

/**
 * What a count of an inventory stands right after: a sentence, a clause, a heading, a list item
 * or a table cell opening on the number; a definite or possessive determiner (`the`, `its`,
 * `all`); a partitive (`one of`, `each of`); or a verb that says what a package offers (`ships`,
 * `exposes`). Bold or emphasis may open on the number.
 *
 * These are the shapes in which a number tallies a set: the operations that merge counted after
 * `the`, the controls a package ships counted after `ships`, the seams a heading opens on. A
 * number the sentence passes through on its way somewhere else follows a preposition, a
 * comparison, a conjunction or a name ("in two packages", "shorter than two entries", "BCP 47
 * writes"), says how a thing is built rather than how many of something there are, and is not
 * read. `has` and `holds` are left out for the same reason: a value has or holds a fixed shape
 * ("a coordinate has two entries").
 */
const COUNT_LEAD = new RegExp(
  "(?:^\\s*|[.!?:;]\\s+|\\n[ \\t]*\\n\\s*|(?:^|\\n)[ \\t]*(?:#{1,6}|[-*+]|\\d+[.)])[ \\t]+|\\|[ \\t]*|" +
    "\\b(?:the|its|their|our|these|those|all)\\s+|\\b(?:one|each|any|none|all)\\s+of\\s+|" +
    "\\b(?:ships?|publish(?:es)?|exports?|offers?|provides?|exposes?)\\s+)(?:\\*\\*|[*_])?$",
  "i",
);

/** A count of two: a pair. */
const PAIR = /^two\b/i;

/**
 * The shapes in which a count argues for a structure rather than tallying an inventory, each
 * valued by the sentence saying why, with sentences it excuses (`legal`) and counts it must still
 * report (`refused`), both asserted by the gate. `follows` reads the text after the count.
 */
export const ARGUED_COUNTS = [
  {
    follows: new RegExp(`^,?\\s+(?:and\\s+)?not\\s+(?:a|an|one|the|${NUMBER})\\b`, "i"),
    legal: [
      "These are the two elements and not a mode, because each answers its own question.",
      "It ships two packages, not one, so a headless consumer installs no renderer.",
      "Mountaya offers four credentials, not three, and they compose differently.",
    ],
    name: "against an alternative",
    reason:
      "A count set against the shape it is not argues for that shape: a pair that is not a mode, " +
      "a split that is not one package. It stays true for as long as the argument does, and a " +
      "change of shape rewrites the whole sentence, the number with it.",
    refused: [
      "It ships the three root gates and every control.",
      "The two elements answer different questions.",
    ],
  },
];

/**
 * The inventory counts in one passage, as offsets: each candidate of {@link INVENTORY_COUNT}
 * that stands after a {@link COUNT_LEAD} and that no argued shape excuses.
 *
 * `document` is whether the passage is a document's text rather than a module's comment, and a
 * pair is read in a document alone. A comment sits beside the code it describes, so "the two
 * handlers" there names a pair the reader sees whole; a document names the same pair from where
 * the reader cannot see it grow.
 */
export const inventoryCountsIn = (text, { document = true } = {}) =>
  [...text.matchAll(INVENTORY_COUNT)]
    .filter((match) => {
      const before = text.slice(Math.max(0, match.index - 80), match.index);
      const after = text.slice(match.index + match[0].length);

      return (
        (document || !PAIR.test(match[0])) &&
        COUNT_LEAD.test(match.index < 80 ? before : before.replace(/^\S*\s/, "")) &&
        !ARGUED_COUNTS.some((entry) => entry.follows.test(after))
      );
    })
    .map((match) => match.index);

/**
 * A line of a block comment that ends a sentence and then carries a lone asterisk: the blank line
 * between two paragraphs of a doc comment, joined onto the end of the first.
 *
 * A doc comment's paragraphs are separated by a line holding only its asterisk. Joined onto the
 * line above, that asterisk is text: an editor's hover and the published declaration print it
 * after the full stop and run both paragraphs together as one. Neither the compiler nor Biome
 * reads a comment's text, so nothing else notices.
 *
 * Only a line that closes a sentence (on a full stop, a colon, a semicolon, a question mark or an
 * exclamation mark) is read. A formula that wraps inside a code span ends its line on an operand
 * and an asterisk, `altitude` then the multiplication, and its next line carries on the
 * expression, so it is not the joined blank line and is not read.
 */
const DOCBLOCK_ASTERISK = /^[ \t]*\*[ \t]+\S.*[.:;!?][ \t]+\*[ \t]*\r?$/gm;

/**
 * The rules, by the name the baseline and a failure report them under.
 *
 * `reads` is where a rule looks: `text` is the whole file, `prose` its comments and documents.
 */
export const staleProseRules = {
  count: {
    fix:
      "say what the set is or name its members rather than how many there are; a count is right " +
      "the day it is written and wrong once the set grows",
    pattern: INVENTORY_COUNT,
    reads: "prose",
  },
  "decision-record": {
    fix:
      "state the reason the record gave in the sentence itself; the record lives where no " +
      "consumer or port author can read it",
    pattern: /\bADRs?\b/g,
    reads: "text",
  },
  "docblock-asterisk": {
    fix:
      "end the line on its sentence and give the asterisk the line of its own it stood for, so " +
      "the doc comment keeps its blank line and renders two paragraphs rather than one",
    pattern: DOCBLOCK_ASTERISK,
    reads: "text",
  },
  "em-dash": {
    fix:
      "rewrite the sentence with a comma, a colon, parentheses or a full stop, chosen for that " +
      "sentence; when the character is itself the data under test, write it as the escape \\u2014",
    pattern: /\u2014/g,
    reads: "text",
  },
  narration: {
    fix:
      "say what the code does today, and the alternative with what it would cost; the history " +
      "belongs in git and .changeset/",
    pattern: NARRATION,
    reads: "prose",
  },
  "platform-vocabulary": {
    fix:
      "name the public concept a consumer sees (the renderer, the session cookie, the host) " +
      "rather than the platform's internals",
    pattern: /\b(?:web|platform)\s+(?:(?:\*|\/\/)\s*)?impl\b|\bory\b/gi,
    reads: "text",
  },
};

/**
 * Whether a file is where the history lives, so narration there is its content: a pending
 * changeset or a CHANGELOG. `.changeset/README.md` documents the release process and is prose
 * like any other.
 */
export const isHistory = (path) =>
  (path.startsWith(".changeset/") && path !== ".changeset/README.md") ||
  path.endsWith("CHANGELOG.md");

/** A word of a sentence: letters, digits, backticks, apostrophes and dashes. */
const WORD = "[\\w`'-]+";

/**
 * The words that open a relative clause or a condition: the clause after one describes a value
 * while the program runs.
 */
const CLAUSE_OPENERS = [
  "if",
  "once",
  "so",
  "that",
  "unless",
  "until",
  "when",
  "whenever",
  "where",
  "whether",
  "which",
  "while",
  "who",
  `whose\\s+${WORD}`,
];

/** The modals: what follows one is a possibility, not a report. */
const MODALS = ["can", "cannot", "could", "may", "might", "must", "should", "will", "would"];

/**
 * A relative clause, a condition or a modal ending right before the phrase: an opener and at most
 * five words (a comma ends the clause), or a modal directly before it.
 */
const RUNTIME_CLAUSE = new RegExp(
  `(?:\\b(?:${CLAUSE_OPENERS.join("|")})\\s+(?:${WORD}\\s+){0,5}|\\b(?:${MODALS.join("|")})\\s+)$`,
  "i",
);

/** The words that join or open a clause rather than continue a noun phrase. */
const CONJUNCTIONS = [
  "and",
  "because",
  "but",
  "if",
  "nor",
  "or",
  "so",
  "then",
  "when",
  "while",
  "yet",
];

/**
 * The words a contact clause cannot hang off: they end a clause, open one, or are a verb or a
 * preposition rather than the noun the clause describes. `reason` is here because "the reason X"
 * explains a change rather than describing a value.
 */
const NOT_A_NOUN = [
  ...CONJUNCTIONS,
  "after",
  "are",
  "as",
  "at",
  "be",
  "before",
  "by",
  "for",
  "from",
  "in",
  "into",
  "is",
  "of",
  "on",
  "once",
  "reason",
  "since",
  "than",
  "that",
  "to",
  "until",
  "unless",
  "was",
  "were",
  "where",
  "which",
  "who",
  "with",
];

/**
 * A relative clause without its pronoun ending right before the phrase: a noun, then the clause's
 * own subject (a determiner and at most three words, or a pronoun), then the phrase.
 */
const CONTACT_CLAUSE = new RegExp(
  `\\b(?!(?:${NOT_A_NOUN.join("|")})\\b)${WORD}\\s+(?:the|this|its|their|it|they)\\s+` +
    `(?:(?!(?:${CONJUNCTIONS.join("|")})\\b)${WORD}\\s+){0,3}(?:is\\s+|are\\s+)?$`,
  "i",
);

/**
 * The nouns naming a value the program holds and swaps while it runs: where a thing sits, how it
 * is drawn, what it says, what it is called, the credential it carries. After "the old" one of
 * these is the value a swap discards, where a noun such as behaviour, rule, build or pattern is a
 * version of the code.
 */
const RUNTIME_VALUES = [
  "cards?",
  "categor(?:y|ies)",
  "hues?",
  "labels?",
  "languages?",
  "links?",
  "names?",
  "offsets?",
  "positions?",
  "stores?",
  "styles?",
  "terms",
  "text",
  "tokens?",
  "units?",
  "urls?",
  "values?",
  "wiring",
];

/** One of `RUNTIME_VALUES` opening the text after a phrase, a possessive included. */
const RUNTIME_VALUE_NEXT = new RegExp(`^\\s+(?:${RUNTIME_VALUES.join("|")})(?:'s)?\\b`, "i");

/**
 * An indefinite noun phrase ending right before the phrase: an indefinite article and one or two
 * words, or an indefinite pronoun.
 */
const INDEFINITE_BEFORE =
  /(?:^|[^\w`'-])(?:(?:a|an|any|some)\s+(?:[\w`'-]+\s+){1,2}|(?:something|anything)\s+)$/i;

/**
 * The nouns naming what a throw hands over, and the pronouns standing for one: after one of
 * these, a subject and `threw` are a clause saying who raised the thing.
 */
const THROWN_THINGS = [
  "errors?",
  "exceptions?",
  "failures?",
  "faults?",
  "messages?",
  "values?",
  "what",
  "whatever",
];

/**
 * A thrown thing and then the clause's own subject, ending right before the phrase: at most nine
 * words, a comma allowed between the members of a list.
 */
const thrownBefore = new RegExp(
  `\\b(?:${THROWN_THINGS.join("|")})\\s+(?:${WORD},?\\s+){1,9}$`,
  "i",
);

/** `what` or `whatever` opening a clause that ends right before the phrase, four words at most. */
const whatBefore = new RegExp(`\\b(?:what|whatever)\\s+(?:${WORD}\\s+){0,4}$`, "i");

/**
 * The shapes in which a narration phrase describes a program rather than its past, each valued by
 * the sentence saying why.
 *
 * An entry reads the sentence around a match: `phrase` is which phrases it can excuse, and
 * `excuses` answers from the text of the sentence before the phrase (`before`), the phrase itself
 * and the text after it (`after`). `legal` holds sentences it excuses and `refused` narration it
 * must still count, and both are asserted below.
 */
export const PURPOSIVE = [
  {
    excuses: ({ before, phrase }) =>
      // After a pause: a participle naming what a thing serves.
      /[,)\u2014]\s*$/.test(before) ||
      // After a passive verb: a thing is used to do something.
      /\b(?:is|are|be|been|being)\s+$/.test(before) ||
      // Inside an indefinite noun phrase, or one a copula introduces: a fixture used to populate.
      /\b(?:(?:is|are)\s+(?:the|a|an)|a|an)\s+(?:(?!(?:that|which|who)\b)[\w`'/-]+\s+){1,3}$/i.test(
        before,
      ) ||
      // Opening a fragment that names a purpose.
      (/^Used/.test(phrase) && /^\s*(?:[-*]\s+)?$/.test(before)),
    legal: [
      "returns the rendered width of the label, used to lay rows out left to right",
      "an empty style (no sources, no layers) used to seed the map",
      "A fixture used to populate the store.",
      "neither the name nor its contributors may be used to endorse a product",
      "sampleSpan is a minimal valid SegmentSpan used to populate a ProfileSource",
      "`edit` is the glyph used to open an editor for the resource",
      "Two nulls stay null. Used to fold a total distance across segments.",
    ],
    name: "purpose",
    phrase: /^used\s+to$/i,
    reason:
      "Used as a participle, the phrase names what a thing serves, and the thing still serves it: " +
      "after a pause, after a passive verb, inside an indefinite noun phrase, or opening a " +
      "fragment. A subject in front of it is what makes it a history.",
    refused: [
      "The walk used to be src/ alone, which left two directories governed by nothing.",
      "It USED to be a hand-written constant beside generated code.",
      "The constructor used to subscribe with an inline closure.",
      "a plugin that took a tool off the bus used to break the studio",
      "the prop that used to accept bare geometry was a second path in",
    ],
  },
  {
    excuses: ({ before }) => RUNTIME_CLAUSE.test(before),
    legal: [
      "an anchor resolved against an id that no longer exists throws from inside the renderer",
      "an older analyze whose token no longer matches is dropped",
      "returns null when the slug is no longer in the catalog",
      "so when an older resolution lands its token no longer matches",
      "so a probe that stopped being false fails to compile",
      "a 401, as if no credential had been sent",
      "a property that was renamed or removed out from under it",
      "stops a resolved itinerary being applied to an element that moved to another id",
      "Reports where the cursor moved to.",
      "the local copy can no longer be trusted, so refetch the entity",
      "A parser that threw here would turn the success path of a whole verb into an error.",
      "an element that became an object with a `render` on it would break every existing call site",
      "Reading only the status loses the message; reading only the body misses that it was a 402.",
      "Which field of a record was the one truncated, when it was a record rather than an array.",
    ],
    name: "runtime-clause",
    phrase:
      /^(?:no\s+longer|stopped\s+being|had\s+been|was\s+renamed|was\s+previously|moved\s+to|became|threw|was\s+an?)$/i,
    reason:
      "Inside a relative clause, a condition or after a modal, the phrase describes a value's " +
      "state while the program runs, or in a hypothetical a test sets up, rather than the history " +
      "of the code describing it.",
    refused: [
      "They no longer share one, so the prefix is worse than redundant.",
      "The eviction set no longer reads identity at all.",
      "One constant was renamed on the way in.",
      "The hooks moved to @mountaya/studio-react with the surfaces.",
      "The custom-field value stopped being one text box for six formats.",
      "When it landed, the client no longer retried a refused write.",
      "The fallback was a table indexed on resolution alone.",
      "Nothing threw; the copy simply did not change.",
      "rollup hoisted terra-draw into a chunk both entries share and the entry file became a re-export",
    ],
  },
  {
    excuses: ({ before }) => thrownBefore.test(before),
    legal: [
      "An operation's failure rejects the iteration with the error the operation threw.",
      "except a fault the subscriber's own `onFrame` or `onLastEventId` threw",
      "except a fault the caller's own `applyAuth`, `decode`, `onFrame` or `onLastEventId` threw",
      "so a failure a second copy of this package threw is read the same way",
      "`error` is always the value the plugin actually threw.",
      "reads what each call threw and where the camera came to rest",
    ],
    name: "thrown-thing",
    phrase: /^threw$/i,
    reason:
      "After the thing a throw hands over (an error, a fault, a value, or `what` standing for " +
      "one), a subject and the phrase are a clause saying who raised it while the program runs.",
    refused: [
      "Reading `.length` off it directly threw here.",
      "The late failure: everything worked until the origin filled up, and then one `setItem` " +
        "threw from inside a segment commit.",
    ],
  },
  {
    excuses: ({ after, before }) =>
      INDEFINITE_BEFORE.test(before) || /\bor\s+$/i.test(before) || /^\s+or\b/i.test(after),
    legal: [
      "a contribution's verb threw or rejected",
      "a contribution's `view` threw during render, and its boundary drew nothing in its place",
      "the handler returned { ok: false, error } or threw",
      "it threw or rejected, and the throw was caught here",
    ],
    name: "any-thrower",
    phrase: /^threw$/i,
    reason:
      "After an indefinite subject, or beside `or` as one of the ways a call ends, the phrase " +
      "names a kind of event, whichever handler it happens to, and no one defect that is gone.",
    refused: [
      "a private-mode Safari window threw on the read from inside a component body",
      "Firefox on Android historically threw on certain names",
    ],
  },
  {
    excuses: ({ before }) => whatBefore.test(before),
    legal: [
      "decodedAt parses `{ at: value }` with `at` declared an instant, and answers what `at` became.",
      "This region says what the run became.",
      "a draft signal chained behind it must leave whatever became of this one",
    ],
    name: "outcome",
    phrase: /^became$/i,
    reason:
      "After `what` or `whatever` the phrase names the result of a step the program took, which " +
      "a caller reads, rather than a turn in the history of the code.",
    refused: [
      "An embed URL pasted into a customer's page before the UnitPace members became kebab-case " +
        "still says `per_distance`.",
    ],
  },
  {
    excuses: ({ after }) => /^\s+(?:bit|couple|few|little|lot)\b/i.test(after),
    legal: ["rather than refusing because the release was a few meters off the centreline"],
    name: "quantity",
    phrase: /^was\s+an?$/i,
    reason:
      "Before a word of quantity (a few, a little, a lot) the phrase measures something and " +
      "names nothing the code once was.",
    refused: [
      "It was a hand-written list, and it went stale the way a copy does.",
      "The alternative was a second deep partial beside this one.",
    ],
  },
  {
    excuses: ({ before }) => CONTACT_CLAUSE.test(before),
    legal: [
      "the editor would go on rendering a shape the server no longer holds",
      "keeping names the enum no longer has and missing the ones it does",
      "those bands describe a query the surface is no longer offering",
      "in place of the three pickers it no longer shows",
      "every class it had been covering would go unchecked",
    ],
    name: "contact-clause",
    phrase: /^(?:no\s+longer|stopped\s+being|had\s+been)$/i,
    reason:
      "A relative clause written without its pronoun (a shape the server no longer holds) " +
      "describes a value at runtime just as the full clause does: a noun, then the clause's own " +
      "subject, then the phrase.",
    refused: [
      "The hint no longer carries the truncate treatment.",
      "It no longer names a publish.",
      "A canvas is still exposed (the engine no longer mounts a cursor into it).",
      "and the engine no longer mounts a cursor into it",
      "`tokens` is one: the contract no longer declares it.",
      "which is the reason the paragraph below no longer says so",
    ],
  },
  {
    excuses: ({ after, before }) =>
      INDEFINITE_BEFORE.test(before) && /^\s+(?:in|on|shown|there)\b/i.test(after),
    legal: [
      "No selection, or a `selectedSeed` no longer in the list, paints no line.",
      "A null seed, or a seed no longer in the list, resolves to null and paints no line.",
      "A stale anchor is an element no longer on the page.",
      "would keep anchoring later inserts against something no longer on the map",
      "so the CTA and the elevation preview never point at a candidate no longer shown",
    ],
    name: "reduced-relative",
    phrase: /^no\s+longer$/i,
    reason:
      "After an indefinite noun and before where the thing is (in, on, there, shown), the phrase " +
      "is a relative clause without its pronoun (a seed that is no longer in the list) and " +
      "describes a value at runtime.",
    refused: [
      "The preview is no longer here: it lives on the persistent preview stage the shell owns.",
      "a re-entry after unlock no longer re-pins anything",
      "Visibility no longer gates the snippet.",
    ],
  },
  {
    excuses: ({ after, before }) => /\band\s+$/i.test(before) && /^\s*(?:[.;:,)]|$)/.test(after),
    legal: ["keeps the records for the lifetime of the object and no longer."],
    name: "duration",
    phrase: /^no\s+longer$/i,
    reason:
      "Closing a clause after `and`, the phrase bounds a duration (for the object's lifetime and " +
      "not beyond it) and says nothing about a change.",
    refused: ["The handler reads the store and no longer retries a refused write."],
  },
  {
    excuses: ({ after, sentence }) => /^\s+ones?\b/i.test(after) || /\bnew\b/i.test(sentence),
    legal: [
      "a rotated share token must drop the old one and leave the session alone",
      "matching on it would run the OLD closure against the NEW declaration",
      "a new id takes the old pin down before the new one is written",
      "a change to any of them shows up here rather than in a copy that agrees with the old ones",
    ],
    name: "replacement",
    phrase: /^the\s+old$/i,
    reason:
      "Beside the new value that replaces it, or as the one a swap discards, the phrase names a " +
      "value the program holds for a moment during a replacement.",
    refused: [
      "Under the old rule an override aimed at the wrong key slipped through.",
      "Matches sharing and video (new). The old any-overlap rule returned both.",
      "The band drops the old landscape width cap.",
    ],
  },
  {
    excuses: ({ after }) => RUNTIME_VALUE_NEXT.test(after),
    legal: [
      "the saved waypoint shows without a pan/zoom, and the stale tile copy at the old position " +
        "is evicted",
      "a rotated share token must drop the old token's and leave the session's",
      "the backend would keep the old value",
      "an effect would paint the old category's highlight for one frame first",
      "Reset link rotates the token (the old URL stops working) and Disable link revokes it",
      "In that window map.isStyleLoaded() still reports the old style as loaded.",
    ],
    name: "runtime-value",
    phrase: /^the\s+old$/i,
    reason:
      "Before a noun naming a value the program holds (a position, a style, a label, a token), " +
      "the phrase names the value a swap discards while the program runs rather than a version " +
      "of the code.",
    refused: [
      "The seam's default has to BE the old behaviour.",
      "the behavior the old build never reached",
      "Controls, including the exact spelling the old pattern could not see.",
      "The one-copy argument the old comment made is intact.",
    ],
  },
  {
    excuses: ({ before }) => {
      const line = before.slice(before.lastIndexOf("\n") + 1);

      return (line.split("`").length - 1) % 2 === 1 || (line.split('"').length - 1) % 2 === 1;
    },
    legal: [
      'The phrases "no longer" and "used to" are what the rule refuses.',
      "a sentence with `the old` in it",
    ],
    name: "quotation",
    phrase: /./,
    reason:
      "Inside a code span or double quotes, the phrase is mentioned rather than used: a message " +
      "quoted as the program prints it, or the phrase itself under discussion.",
    refused: ["The walk used to read `src/` alone."],
  },
];

/** The sentence around a match in a passage: the text before it, and the text after it. */
const sentenceAround = (text, start, end) => {
  const head = text.slice(0, start);
  let from = 0;
  for (const match of head.matchAll(/[.!?](?=\s)|\n\s*\n/g)) {
    from = match.index + match[0].length;
  }

  const tail = text.slice(end);
  const stop = tail.search(/[.!?](?=\s|$)|\n\s*\n/);

  return { after: stop === -1 ? tail : tail.slice(0, stop), before: head.slice(from) };
};

/** The narration matches in one passage that no purposive shape excuses, as offsets. */
export const narrationIn = (text) =>
  [...text.matchAll(NARRATION)]
    .filter((match) => {
      const phrase = match[0];
      const { after, before } = sentenceAround(text, match.index, match.index + phrase.length);
      const sentence = `${before}${phrase}${after}`;

      return !PURPOSIVE.some(
        (entry) => entry.phrase.test(phrase) && entry.excuses({ after, before, phrase, sentence }),
      );
    })
    .map((match) => match.index);

/**
 * Every violation in one file, by rule, each with its line and the line's text.
 *
 * `path` is repository-relative, the shape every baseline key takes, so a synthetic file and a
 * real one are judged by the same code.
 */
export const judgeStaleProse = (path, text) => {
  const lines = text.split("\n");
  const authored = authoredText(path, text);
  const lineOf = lineIndex(authored);
  const found = {};
  const record = (rule, line) => {
    found[rule] ??= [];
    found[rule].push({ line, text: (lines[line - 1] ?? "").trim().slice(0, 140) });
  };

  for (const [rule, { pattern, reads }] of Object.entries(staleProseRules)) {
    if (reads === "text") {
      for (const match of authored.matchAll(pattern)) {
        record(rule, lineOf(match.index));
      }
    }
  }

  // A count reads the history's own files too: `changeset version` copies a changeset into a
  // CHANGELOG word for word, and every CHANGELOG ships in its package's tarball.
  const document = extname(path) === ".md";

  for (const passage of proseOf(path, text)) {
    for (const offset of inventoryCountsIn(passage.text, { document })) {
      record("count", passage.line(offset));
    }
    if (!isHistory(path)) {
      for (const offset of narrationIn(passage.text)) {
        record("narration", passage.line(offset));
      }
    }
  }

  return found;
};

/** How many occurrences of each rule a verdict holds, in the baseline's shape. */
export const countsOf = (found) =>
  Object.fromEntries(Object.entries(found).map(([rule, hits]) => [rule, hits.length]));

// ---------------------------------------------------------------------------------------------
// Orphan docblocks: a doc comment over a declaration it was not written for
// ---------------------------------------------------------------------------------------------

/** The shapes a name takes when it is code: camelCase, PascalCase, CONSTANT_CASE. */
const CODE_SHAPED = [
  /^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/,
  /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$/,
  /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/,
];

/** The first line of a block, which is how an orphan is named in the failure. */
const firstLine = (text) =>
  text
    .replace(/^\/\*\*/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .find((line) => line.length > 0)
    ?.slice(0, 80) ?? "(empty)";

/**
 * The declarations the member rule governs: the members of an interface, a type literal or an
 * enum.
 *
 * Narrow on purpose, and the boundary is a convention rather than a limitation of the parser.
 * At module scope a section header is a block introducing the declarations below it, followed by
 * each declaration's own, so two blocks over one declaration is a shape the module-scope rule
 * reads by its first word instead. Inside a member list there is no such convention and no such
 * reading. A `{` ... `}` is a list of things a consumer picks from, one line each, and a block
 * above a member is that member's documentation or it is nothing. That is also where an orphan
 * does its damage: an interface member's doc comment is what a consumer's editor shows on hover,
 * and what the props table is generated from.
 */
const isMember = (node) =>
  ts.isPropertySignature(node) ||
  ts.isMethodSignature(node) ||
  ts.isPropertyDeclaration(node) ||
  ts.isEnumMember(node);

/**
 * Every orphaned member block in one parsed module, and how many members it read.
 *
 * Read off the parser rather than by regular expression, for the reason the props generator
 * gives: a `/**` inside a template literal or a string is not a doc comment, and telling those
 * apart is exactly the job a tokenizer already does. The parser attaches the blocks to each node
 * as a property the public node type does not declare, and every tool that needs them reads it.
 */
export const orphansIn = (source) => {
  const found = [];
  let members = 0;

  const visit = (node) => {
    // The LAST block belongs to this member. Everything before it lost the member it was
    // written for, and documents this one in silence.
    if (isMember(node)) {
      members += 1;
      for (const doc of (node.jsDoc ?? []).slice(0, -1)) {
        const { line } = source.getLineAndCharacterOfPosition(doc.getStart());
        found.push({
          line: line + 1,
          summary: firstLine(doc.getText()),
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return { found, members };
};

/** The names a binding introduces, through any destructuring pattern. */
const bindingNames = (name) =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
      );

/**
 * The names a module-scope statement declares, or an empty list for one that declares none (an
 * import, a star re-export, the end of the file). A named re-export declares the names it
 * exports: a block over `export type { A } from "./a.js"` documents `A`.
 */
const declaredBy = (statement) => {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap(({ name }) => bindingNames(name));
  }

  if (
    (ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement) ||
      ts.isModuleDeclaration(statement)) &&
    statement.name !== undefined
  ) {
    return [statement.name.text];
  }

  if (
    ts.isExportDeclaration(statement) &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
  ) {
    return statement.exportClause.elements.map(({ name }) => name.text);
  }

  return [];
};

/** The names a module imports. */
const importedBy = (source) =>
  new Set(
    source.statements.flatMap((statement) => {
      const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
      if (clause === undefined) {
        return [];
      }

      const named = clause.namedBindings;

      return [
        ...(clause.name === undefined ? [] : [clause.name.text]),
        ...(named === undefined
          ? []
          : ts.isNamespaceImport(named)
            ? [named.name.text]
            : named.elements.map(({ name }) => name.text)),
      ];
    }),
  );

/** The declarations that bind a name in the scope they sit in. */
const BINDERS = [
  ts.isBindingElement,
  ts.isClassDeclaration,
  ts.isEnumDeclaration,
  ts.isFunctionDeclaration,
  ts.isInterfaceDeclaration,
  ts.isParameter,
  ts.isTypeAliasDeclaration,
  ts.isVariableDeclaration,
];

/** Every name a module binds, in any scope. */
const boundBy = (source) => {
  const bound = new Set();

  const visit = (node) => {
    if (
      BINDERS.some((binds) => binds(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      bound.add(node.name.text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return bound;
};

/**
 * A name's letters alone, so a CONSTANT_CASE name, its camelCase spelling and a kebab-case file
 * name read as one word.
 */
const squash = (name) => name.toLowerCase().replace(/[-_]/g, "");

/** The text of a block with its markers taken off. */
const bodyOf = (doc) =>
  doc
    .getText()
    .replace(/^\/\*\*/, "")
    .replace(/\*\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, ""))
    .join("\n")
    .trim();

/**
 * The names of the naming conventions. Each is shaped like the names it describes and names no
 * declaration, so a block opening with one ("PascalCase and lowerCamelCase, alphanumerics only")
 * opens with prose.
 */
const CONVENTIONS = new Set([
  "CONSTANT_CASE",
  "PascalCase",
  "SCREAMING_SNAKE_CASE",
  "UpperCamelCase",
  "camelCase",
  "lowerCamelCase",
]);

/**
 * The name a block opens with, or null when it opens with prose.
 *
 * A backticked first word is read without its backticks and a trailing `()` is dropped. A
 * possessive (`MapClient's events`) describes something through another name rather than naming
 * it, and a dotted or slashed first word is a member or a path, so each is prose here, and so is
 * a naming convention's name. What is left counts as a name when it is shaped like code or when
 * `isDeclared` answers that a declaration the block's module can see makes it one.
 */
const leadingName = (text, isDeclared) => {
  const match = /^(`[^`\n]+`|[^\s,:;()!?`]+)/.exec(text);
  if (match === null) {
    return null;
  }

  const word = (match[1] ?? "").replace(/^`|`$/g, "").replace(/\.$/, "").replace(/\(\)$/, "");
  if (/['\u2019]s$/.test(word) || !/^[A-Za-z_$][\w$]*$/.test(word) || CONVENTIONS.has(word)) {
    return null;
  }

  return CODE_SHAPED.some((shape) => shape.test(word)) || isDeclared(word) ? word : null;
};

/**
 * The shapes in which a block opens with another name and is still right, each valued by the
 * sentence saying why.
 *
 * Each `applies` answers for one block from its context: `name` is the name it opens with,
 * `documents` the names the statement under it declares, `statement` that statement, `index` the
 * block's place in the stack over it and `last` whether it is the stack's final block, `text`
 * the block's words, and `module` what the whole module declares, binds and imports. `passes` is
 * a module the skip lets through and `fails` the defect written beside it, which it must not; the
 * tests below hold both, and hold that `passes` is found once the skip is taken away.
 */
export const ORPHAN_SKIPS = [
  {
    applies: ({ index, last, module, statement }) =>
      statement === module.opening && index === 0 && (!last || ts.isImportDeclaration(statement)),
    fails: {
      finding: "3 UnitLength over nothing",
      text: 'import { a } from "./a.js";\n\n/** UnitLength is re-exported here. */\nimport { b } from "./b.js";\n',
    },
    name: "a module overview",
    passes: {
      text: '/** MountayaMap is a map in one constructor. */\nimport { a } from "./a.js";\n',
    },
    reason:
      "The first block of a module, over its imports or heading the first declaration's own " +
      "block, describes the whole module, and often by the name of what the module exports.",
  },
  {
    applies: ({ statement }) => ts.isExpressionStatement(statement),
    fails: {
      finding: "2 defaultSegmentName over cases",
      path: "packages/probe/src/rules/naming.test.ts",
      text: "const x = 1;\n/** defaultSegmentName formats a name. */\nconst cases = [];\n",
    },
    name: "a suite's call",
    passes: {
      path: "packages/probe/src/rules/naming.test.ts",
      text: '/** defaultSegmentName formats a name. */\ntest("names", () => {});\n',
    },
    reason:
      "A block over a test() or describe() call documents the suite and opens with the name of " +
      "what it tests; a call has no hover for the block to mislead.",
  },
  {
    applies: ({ module, name }) => module.imported.has(name),
    fails: {
      finding: "2 TerraDraw over MID_POINT",
      text: "export const x = 1;\n/** TerraDraw tags a midpoint. */\nexport const MID_POINT = 1;\n",
    },
    name: "a dependency's name",
    passes: {
      text:
        'import { TerraDraw } from "terra-draw";\n\n/** TerraDraw tags a midpoint. */\n' +
        "export const MID_POINT = 1;\n",
    },
    reason:
      "A name the module imports opens a sentence about what that dependency does to the " +
      "declaration below (TerraDraw tags a midpoint), which is that declaration's documentation.",
  },
  {
    applies: ({ module, name }) => module.subject !== null && squash(name) === module.subject,
    fails: {
      finding: "2 SegmentList over y",
      path: "packages/probe/src/components/Other.test.tsx",
      text: "export const x = 1;\n/** SegmentList is the editor. */\nexport const y = 2;\n",
    },
    name: "a suite's subject",
    passes: {
      path: "packages/probe/src/components/SegmentList.test.tsx",
      text: "export const x = 1;\n/** SegmentList is the editor. */\nexport const y = 2;\n",
    },
    reason:
      "A suite's own block names the module under test, whose file name the suite repeats, " +
      "wherever in the suite the block sits.",
  },
  {
    applies: ({ documents, module, name }) =>
      module.bound.has(name) && documents.some((own) => squash(own) === squash(name)),
    fails: {
      finding: "2 MIXED_OVERLAY over mixedOverlay",
      text: "export const x = 1;\n/** MIXED_OVERLAY carries a layer. */\nconst mixedOverlay = 1;\n",
    },
    name: "a value and its type",
    passes: {
      declared: ["recorder"],
      text:
        "export const x = 1;\n/** recorder captures every call. */\ninterface Recorder {\n" +
        "  calls: string[];\n}\nexport const make = (recorder: Recorder) => recorder;\n",
    },
    reason:
      "A value and its type spelled alike but for case describe one thing, so either may carry " +
      "the block that describes both.",
  },
  {
    applies: ({ documents, module, name }) =>
      (module.declarations.get(name)?.jsDoc ?? []).length > 0 &&
      documents.some(
        (own) => squash(own).includes(squash(name)) || squash(name).includes(squash(own)),
      ),
    fails: {
      finding: "2 PickerCard over PickerCardBase",
      text:
        "export const x = 1;\n/** PickerCard renders a card. */\nconst PickerCardBase = () => null;\n" +
        "export const PickerCard = memo(PickerCardBase);\n",
    },
    name: "a documented pair",
    passes: {
      text:
        "export const x = 1;\n/** PickerCard renders a card. */\nconst PickerCardBase = () => null;\n" +
        "/** The card, memoized. */\nexport const PickerCard = memo(PickerCardBase);\n",
    },
    reason:
      "A block on FooRoot or FooBase that names Foo, where Foo carries a block of its own, " +
      "describes the pair from the half that implements it.",
  },
  {
    applies: ({ documents, text }) => {
      const firstSentence = text.split(/(?<=[.!?])\s/)[0] ?? "";

      return documents.some((own) =>
        new RegExp(`(?<![\\w$])${own.replaceAll("$", "\\$")}(?![\\w$])`).test(firstSentence),
      );
    },
    fails: {
      finding: "2 POI_SELECTOR over POI_ATTRIBUTE",
      text:
        "export const x = 1;\n/** POI_SELECTOR reads the engine's mark. */\n" +
        "export const POI_ATTRIBUTE = 1;\n",
    },
    name: "a named declaration",
    passes: {
      text:
        "export const x = 1;\n/** POI_SELECTOR and POI_ATTRIBUTE read the engine's mark. */\n" +
        "export const POI_ATTRIBUTE = 1;\n",
    },
    reason:
      "A first sentence that also names the declaration under it documents that declaration " +
      "beside another, as a block over one of two constants that work together does.",
  },
];

/** The end of a suite's file name: a Vitest suite or a Playwright spec, in any module syntax. */
const SUITE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** What one parsed module declares, binds and imports, which every skip reads. */
const moduleContext = (path, source) => ({
  bound: boundBy(source),
  declarations: new Map(
    source.statements.flatMap((statement) =>
      declaredBy(statement).map((name) => [name, statement]),
    ),
  ),
  imported: importedBy(source),
  // The statement a module overview sits over: the first one that is not a directive such as
  // "use client".
  opening: source.statements.find(
    (statement) =>
      !(ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)),
  ),
  subject: SUITE.test(path) ? squash(basename(path).replace(SUITE, "")) : null,
});

/**
 * Every module-scope finding in one parsed module: the line, the name the block opens with (or
 * its first words when it opens with none), and the names of the statement under it (empty when
 * it declares none).
 *
 * `declaredInPackage` maps every name the package declares at module scope to where
 * (`<path>:<line>`), which is what lets a first word that is not shaped like code count as a
 * name. The module's own declarations count beside it: a suite's are in no package map, since a
 * helper a suite keeps for itself is a name in that suite and a plain word in every other
 * module. A finding whose first word is a name by a declaration alone carries that declaration's
 * place as `namedBy`, so the failure says which line made the word a name. `skips` is
 * `ORPHAN_SKIPS` unless a test takes one away to show it decides something.
 */
export const moduleFindingsIn = (path, source, declaredInPackage, skips = ORPHAN_SKIPS) => {
  const module = moduleContext(path, source);
  const found = [];
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  // Where the declaration that makes a word a name sits: in this module first, then the package.
  const declaredAt = (word) => {
    const own = module.declarations.get(word);

    return own === undefined
      ? (declaredInPackage.get(word) ?? null)
      : `${path}:${String(lineOf(own))}`;
  };

  for (const statement of [...source.statements, source.endOfFileToken]) {
    const blocks = statement.jsDoc ?? [];
    const atEnd = statement === source.endOfFileToken;
    const documents = atEnd ? [] : declaredBy(statement);

    blocks.forEach((block, index) => {
      const text = bodyOf(block);
      const name = leadingName(text, (word) => declaredAt(word) !== null);
      const { line } = source.getLineAndCharacterOfPosition(block.getStart());
      const context = { documents, index, last: index === blocks.length - 1, module, name };
      const namedBy =
        name === null || CODE_SHAPED.some((shape) => shape.test(name)) ? null : declaredAt(name);

      // At the end of a module there is no region for a header to open: every block there
      // documents nothing, whatever it opens with.
      if (atEnd) {
        found.push({
          documents,
          lead: name ?? `"${text.split("\n")[0].slice(0, 60)}"`,
          line: line + 1,
          namedBy,
        });
        return;
      }

      if (
        name === null ||
        documents.includes(name) ||
        skips.some(({ applies }) => applies({ ...context, statement, text }))
      ) {
        return;
      }

      found.push({ documents, lead: name, line: line + 1, namedBy });
    });
  }

  return found;
};

/** A finding's baseline key: the name a block opens with and what it sits over. */
export const orphanKey = ({ documents, lead }) =>
  `${lead} over ${documents.length === 0 ? "nothing" : documents.join(", ")}`;

/**
 * The orphan-docblock rules over the repository at `root`.
 *
 * `files` is every module under the root, generated ones included, as repository-relative paths,
 * and `authored` the ones a person writes, which the module-scope rule reads. `parsed()` answers
 * every module parsed once, `packageDeclarations()` the names each package declares at module
 * scope, and `moduleFindings()` every module-scope finding in the tree.
 */
export const orphanDocblocks = (root) => {
  const files = repositoryFiles(root).filter((path) => MODULE_EXTENSIONS.has(extname(path)));
  const authored = files.filter((path) => !isGenerated(path));

  /**
   * The package a module belongs to: the directory of the nearest manifest above it, relative to
   * the root, which is `""` for the root's own scripts and configs.
   */
  const packageOf = (path) => {
    for (let directory = dirname(path); directory !== "."; directory = dirname(directory)) {
      if (existsSync(join(root, directory, "package.json"))) {
        return directory;
      }
    }

    return "";
  };

  /** Every module parsed once, by repository-relative path: both rules read the same trees. */
  let parsedFiles = null;
  const parsed = () => {
    if (parsedFiles === null) {
      parsedFiles = new Map(
        files.map((path) => [path, parseModule(path, readFileSync(join(root, path), "utf8"))]),
      );
    }

    return parsedFiles;
  };

  /**
   * Every name each package declares at module scope, by `packageOf`, each with where its first
   * declaration sits as `<path>:<line>`. A generated module's names are the package's too, so a
   * block opening with a contract type's name counts as naming it. A suite's are not: what a
   * `*.test.*` or a `*.spec.*` file declares for itself is a name inside that file alone, so a
   * helper one suite gains never turns a plain word in another module into a name.
   */
  const packageDeclarations = () => {
    const declared = new Map();

    for (const path of files) {
      const pkg = packageOf(path);
      const names = declared.get(pkg) ?? new Map();
      declared.set(pkg, names);

      if (SUITE.test(path)) {
        continue;
      }

      const source = parsed().get(path);
      for (const statement of source.statements) {
        for (const name of declaredBy(statement)) {
          if (!names.has(name)) {
            const { line } = source.getLineAndCharacterOfPosition(statement.getStart(source));
            names.set(name, `${path}:${String(line + 1)}`);
          }
        }
      }
    }

    return declared;
  };

  /** Every module-scope finding in the tree, with its repository-relative path. */
  const moduleFindings = () => {
    const declared = packageDeclarations();

    return authored.flatMap((path) =>
      moduleFindingsIn(path, parsed().get(path), declared.get(packageOf(path)) ?? new Map()).map(
        (finding) => ({ ...finding, path }),
      ),
    );
  };

  return { authored, files, moduleFindings, packageDeclarations, packageOf, parsed };
};

// ---------------------------------------------------------------------------------------------
// Dangling references: a backticked name or path that resolves to nothing
// ---------------------------------------------------------------------------------------------

/**
 * A name spelled with a placeholder: a lone capital X standing for any word (`onXChange`,
 * `useStudioX`), or the metasyntactic Foo and Bar.
 */
const PLACEHOLDER = /(?:^|[a-z])X(?:[A-Z]|$)|^(?:Foo|Bar|Baz|foo|bar|baz)(?:[A-Z]|$)/;

/** A file name that stands for any file of its kind. */
const PLACEHOLDER_FILE = /(?:^|\/)(?:Foo|Bar|foo|bar|x|y|PascalCase|camelCase)\./;

/**
 * The words that introduce a name as hypothetical rather than cite it: an indefinite article,
 * with at most one capitalised qualifier (a Vue `shallowRef`), a negation (no, not, nor, never),
 * or a contrast earlier in the same clause (rather than, instead of). A design argument names the
 * alternative it rejects this way (one prop rather than an `embedOrigin`), and that name exists
 * nowhere because it was rejected. A lowercase qualifier does not count, because "a bare" or "a
 * local" before a type's name still cites that type.
 */
const HYPOTHETICAL =
  /(?:\b[Aa]n?\s+(?:[A-Z][\w-]*\s+)?|\b(?:[Nn]o|[Nn]ot|[Nn]or|[Nn]ever)\s+(?:an?\s+)?|\b(?:[Rr]ather\s+than|[Ii]nstead\s+of)\b[^,.;:!?]{0,40})$/;

/** Whether a name is shaped like code and names no placeholder. */
const isCodeName = (name) =>
  CODE_SHAPED.some((shape) => shape.test(name)) && !PLACEHOLDER.test(name);

/** The extensions a `.js`-family specifier compiles from. */
const COMPILED_FROM = {
  ".cjs": [".cjs", ".cts"],
  ".js": [".js", ".ts", ".tsx"],
  ".jsx": [".jsx", ".tsx"],
  ".mjs": [".mjs", ".mts"],
};

/**
 * What one backticked span refers to: `{ kind: "path", path }`, `{ kind: "name", names }` with
 * every code-shaped part of it, or null when it is neither shape.
 */
export const referenceIn = (span, { extensions, installed }) => {
  const text = span.trim();

  // A path: word characters, dots, slashes and dashes, ending in a short lowercase extension,
  // maybe a :line. A member chain (`MapClient.onViewportChange`) ends in a name instead.
  const pathMatch = /^((?:\.{1,2}\/)*[\w./-]+?)(?::\d[\d,:-]*|#L\d+)?$/.exec(text);
  const extension = pathMatch === null ? "" : extname(pathMatch[1] ?? "");
  if (pathMatch !== null && /^\.[a-z][a-z0-9]{0,4}$/.test(extension)) {
    const path = pathMatch[1] ?? "";
    const firstSegment = path.replace(/^(?:\.{1,2}\/)+/, "").split("/")[0] ?? "";
    const foreign =
      !(extensions.has(extension) || extension in COMPILED_FROM) ||
      /^\.[^./]/.test(path) ||
      path.includes("dist/") ||
      /\.d\.[cm]?ts$/.test(path) ||
      PLACEHOLDER_FILE.test(path) ||
      (path.includes("/") && installed(firstSegment));

    return foreign ? null : { kind: "path", path };
  }

  // A name: strip what a snippet adds around one, then read the member chain.
  let code = text.replace(/^(?:new|typeof|keyof|await)\s+/, "");
  const tag = /^<\/?([A-Za-z][\w.]*)(?:\s[^>]*)?\/?>$/.exec(code);
  if (tag !== null) {
    code = tag[1] ?? "";
  }
  code = code.replace(/\(.*\)$/, "").replace(/(?:<.*>|\[.*\]|\?|!)+$/, "");

  const chain = /^[A-Za-z_$][\w$]*(?:(?:\.|#|\?\.)[A-Za-z_$][\w$]*)*$/.exec(code);
  if (chain === null) {
    return null;
  }

  const names = code.split(/\?\.|\.|#/).filter(isCodeName);

  return names.length === 0 ? null : { kind: "name", names };
};

/** The declarations whose name the repository's vocabulary takes, in any scope. */
const DECLARATIONS = [
  ts.isBindingElement,
  ts.isClassDeclaration,
  ts.isClassExpression,
  ts.isEnumDeclaration,
  ts.isEnumMember,
  ts.isExportSpecifier,
  ts.isFunctionDeclaration,
  ts.isFunctionExpression,
  ts.isGetAccessorDeclaration,
  ts.isImportClause,
  ts.isImportSpecifier,
  ts.isInterfaceDeclaration,
  ts.isJsxAttribute,
  ts.isMethodDeclaration,
  ts.isMethodSignature,
  ts.isModuleDeclaration,
  ts.isNamespaceImport,
  ts.isParameter,
  ts.isPropertyAssignment,
  ts.isPropertyDeclaration,
  ts.isPropertySignature,
  ts.isSetAccessorDeclaration,
  ts.isShorthandPropertyAssignment,
  ts.isTypeAliasDeclaration,
  ts.isTypeParameterDeclaration,
  ts.isVariableDeclaration,
];

/**
 * The JSON files whose keys are configuration this repository declares: every manifest and
 * tsconfig, and the configuration of Turborepo, Biome and Changesets. A baseline or a budget
 * file is data, and its keys declare nothing.
 */
const CONFIGURATION =
  /(?:^|\/)(?:package|turbo|biome|tsconfig[\w.-]*)\.json$|^\.changeset\/config\.json$/;

/** Whether a module's strings are wire values rather than test data: it is not a suite. */
const holdsWireValues = (path) => !/\.test\.|(?:^|\/)tests?\/|^scripts\//.test(path);

/**
 * Every name the repository declares, and every identifier-shaped string its non-test modules
 * hold, read off the parser rather than the text so that a name a comment mentions never
 * declares itself. The keys of the repository's own JSON configuration count as declared.
 */
const repositoryVocabulary = (root, files) => {
  const declared = new Set();
  const values = new Set();

  for (const path of files) {
    if (CONFIGURATION.test(path)) {
      const collect = (value) => {
        if (value !== null && typeof value === "object") {
          for (const [key, inner] of Object.entries(value)) {
            if (!Array.isArray(value)) {
              declared.add(key);
            }
            collect(inner);
          }
        }
      };

      try {
        collect(JSON.parse(readFileSync(join(root, path), "utf8")));
      } catch {
        // A JSON file with comments is a tsconfig; its keys are TypeScript's, read below.
      }
      continue;
    }

    if (!/\.(?:[cm]?[jt]sx?)$/.test(path)) {
      continue;
    }

    const text = readFileSync(join(root, path), "utf8");
    const source = ts.createSourceFile(
      path,
      text,
      ts.ScriptTarget.ESNext,
      false,
      /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const literal = holdsWireValues(path);

    const visit = (node) => {
      if (
        DECLARATIONS.some((declares) => declares(node)) &&
        node.name !== undefined &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
      ) {
        declared.add(node.name.text);
      }

      if (
        literal &&
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(node.text)
      ) {
        values.add(node.text);
      }

      ts.forEachChild(node, visit);
    };

    visit(source);
  }

  return { declared, values };
};

/** Every identifier a declaration text holds, its comments taken out first. */
const wordsIn = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .match(/[A-Za-z_$][\w$]*/g) ?? [];

/** Every declaration file under a directory, never entering a nested `node_modules`. */
const declarationFilesUnder = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : declarationFilesUnder(path);
    }

    return /\.d\.[cm]?ts$/.test(entry.name) ? [path] : [];
  });

/** The installed directory of a package, looked up the way Node looks it up from `from`. */
const installedAt = (from, name) => {
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) {
      return candidate;
    }

    if (dirname(directory) === directory) {
      return null;
    }
  }
};

/**
 * The names TypeScript itself declares: every `lib.*.d.ts`, the compiler's own API, and every
 * `@types` package installed at the root, which the compiler would load as ambient.
 */
const ambientVocabulary = (root) => {
  const lib = dirname(ts.getDefaultLibFilePath({}));
  const types = join(root, "node_modules", "@types");
  const files = [
    ...readdirSync(lib)
      .filter((name) => /^lib\..*\.d\.ts$/.test(name) || name === "typescript.d.ts")
      .map((name) => join(lib, name)),
    ...(existsSync(types)
      ? readdirSync(types).flatMap((name) => declarationFilesUnder(join(types, name)))
      : []),
  ];

  return new Set(files.flatMap((file) => wordsIn(readFileSync(file, "utf8"))));
};

/**
 * How deep a dependency's own dependencies are followed. One level down is where the names a
 * wrapper re-exports are declared (the matchers `vitest` hands out, the query methods
 * `@tanstack/react-query` inherits), and a second covers the wrapper of a wrapper.
 */
const DEPENDENCY_DEPTH = 2;

/** Every name a dependency's declarations hold, and those of its own dependencies, cached. */
const dependencyWords = new Map();
const wordsOfDependency = (from, name, depth = DEPENDENCY_DEPTH) => {
  const directory = installedAt(from, name);
  const key = `${directory ?? name}#${depth}`;
  const cached = dependencyWords.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const words = new Set();
  dependencyWords.set(key, words);

  const typesName = `@types/${name.replace(/^@([^/]+)\//, "$1__")}`;
  for (const found of [directory, installedAt(from, typesName)]) {
    if (found === null) {
      continue;
    }

    for (const file of declarationFilesUnder(found)) {
      for (const word of wordsIn(readFileSync(file, "utf8"))) {
        words.add(word);
      }
    }

    // A tool configured in JSON declares its option names in a schema beside its manifest.
    for (const schema of readdirSync(found).filter((file) => /schema.*\.json$/.test(file))) {
      for (const word of wordsIn(readFileSync(join(found, schema), "utf8"))) {
        words.add(word);
      }
    }

    if (depth > 0) {
      const manifest = JSON.parse(readFileSync(join(found, "package.json"), "utf8"));
      for (const inner of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })) {
        for (const word of wordsOfDependency(found, inner, depth - 1)) {
          words.add(word);
        }
      }
    }
  }

  return words;
};

/** The directory of the manifest that governs a repository path: the nearest one above it. */
const manifestOf = (root, path) => {
  for (let directory = dirname(join(root, path)); ; directory = dirname(directory)) {
    if (existsSync(join(directory, "package.json")) || directory === root) {
      return directory;
    }
  }
};

/**
 * The dependencies a manifest declares, as `[directory, name]` pairs, with a workspace
 * dependency's own declared dependencies in place of the workspace package itself.
 */
const declaredDependencies = (root, directory, seen = new Set()) => {
  if (seen.has(directory)) {
    return [];
  }
  seen.add(directory);

  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));

  return Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
  }).flatMap((name) => {
    if (!name.startsWith("@mountaya/")) {
      return [[directory, name]];
    }

    const workspace = join(root, "packages", name.slice("@mountaya/".length));

    return existsSync(join(workspace, "package.json"))
      ? declaredDependencies(root, workspace, seen)
      : [];
  });
};

/**
 * The bare packages a text imports, by package name.
 *
 * A relative specifier names a module of the file's own package, never a dependency, so it adds
 * no vocabulary. Read as a package name, `..` would find the package's own directory above
 * `node_modules`, and every declaration under it, its build output included, would decide the
 * verdict: a reference would resolve or dangle depending on whether a build had run.
 */
const importedPackages = (text) =>
  [
    ...new Set(
      [...text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']((?:@[\w.-]+\/)?[\w.-]+)[^"']*["']/g)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ].filter(
    (name) =>
      name.length > 0 &&
      !name.startsWith(".") &&
      !name.startsWith("@mountaya/") &&
      !name.startsWith("node"),
  );

/** Whether a path names a file in the repository or an asset a package publishes. */
const resolvesPath = (path, { index, published }) => {
  const bare = path.replace(/^(?:\.{1,2}\/)+/, "");
  const extension = extname(bare);
  const stem = bare.slice(0, -extension.length);
  const candidates = (COMPILED_FROM[extension] ?? [extension]).map((each) => `${stem}${each}`);

  return (
    published.has(bare) ||
    index.files.some((file) =>
      candidates.some((candidate) => file === candidate || file.endsWith(`/${candidate}`)),
    )
  );
};

/**
 * The dangling-reference rule over the repository at `root`.
 *
 * `danglingIn(path, text)` answers for one file and `scan()` for every authored file. Both
 * resolve against one vocabulary, built from the whole tree on first use.
 */
export const danglingReferences = (root) => {
  /** Every file in the repository, generated ones included, computed once. */
  let repository = null;
  const repositoryIndex = () => {
    if (repository === null) {
      const files = repositoryFiles(root);

      repository = {
        extensions: new Set(files.map((path) => extname(path)).filter((extension) => extension)),
        files,
        packages: readdirSync(join(root, "packages")).filter((name) =>
          existsSync(join(root, "packages", name, "package.json")),
        ),
        stems: new Set(files.map((path) => (path.split("/").at(-1) ?? "").split(".")[0] ?? "")),
      };
    }

    return repository;
  };

  /** What a reference resolves against, built once: every test reads the same vocabulary. */
  let vocabulary = null;
  const vocabularyOf = () => {
    if (vocabulary === null) {
      const index = repositoryIndex();
      const published = new Set(
        index.packages.flatMap((name) =>
          Object.keys(
            JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8"))
              .exports ?? {},
          ).map((subpath) => subpath.replace(/^\.\//, "")),
        ),
      );

      vocabulary = {
        ...repositoryVocabulary(root, index.files),
        ambient: ambientVocabulary(root),
        index,
        installed: (name) => existsSync(join(root, "node_modules", name, "package.json")),
        published,
      };
    }

    return vocabulary;
  };

  /**
   * The references one file's prose holds that resolve to nothing, with their lines, and how many
   * references it checked. `path` is repository-relative, so a synthetic file is judged by the
   * dependencies its package declares, exactly as a real one is.
   */
  const danglingIn = (path, text) => {
    const known = vocabularyOf();
    let dependencies = null;

    const resolvesName = (name) => {
      if (
        known.declared.has(name) ||
        known.values.has(name) ||
        known.ambient.has(name) ||
        known.index.stems.has(name)
      ) {
        return true;
      }

      dependencies ??= [
        ...declaredDependencies(root, manifestOf(root, path)),
        ...importedPackages(text).map((dependency) => [manifestOf(root, path), dependency]),
      ].map(([from, dependency]) => wordsOfDependency(from, dependency));

      return dependencies.some((words) => words.has(name));
    };

    const dangling = [];
    let checked = 0;

    for (const passage of proseOf(path, text)) {
      for (const match of passage.text.matchAll(/`([^`\n]+)`/g)) {
        const reference = referenceIn(match[1] ?? "", {
          extensions: known.index.extensions,
          installed: known.installed,
        });
        if (reference === null) {
          continue;
        }

        checked += 1;
        const before = passage.text.slice(Math.max(0, match.index - 80), match.index);
        const chain = (match[1] ?? "").trim();
        const resolved =
          reference.kind === "path"
            ? resolvesPath(reference.path, known)
            : HYPOTHETICAL.test(before) ||
              known.declared.has(chain) ||
              known.values.has(chain) ||
              reference.names.every(resolvesName);

        if (!resolved) {
          dangling.push({ line: passage.line(match.index), reference: (match[1] ?? "").trim() });
        }
      }
    }

    return { checked, dangling };
  };

  /** Every authored file's dangling references, computed once. */
  let scanned = null;
  const scan = () => {
    if (scanned === null) {
      let checked = 0;
      const dangling = [];

      for (const path of authoredFiles(root)) {
        const text = readText(root, path);
        if (text === null || isHistory(path)) {
          continue;
        }

        const found = danglingIn(path, text);
        checked += found.checked;
        dangling.push(...found.dangling.map((each) => ({ ...each, path })));
      }

      scanned = { checked, dangling };
    }

    return scanned;
  };

  return { danglingIn, scan };
};
