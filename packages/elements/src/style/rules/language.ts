/**
 * The relabel that switches the base map's labels between the languages it carries.
 *
 * The languages themselves, and the rule that reads one from a language tag, are declared in
 * `@mountaya/elements/i18n` and re-exported here beside the walk that consumes them.
 */

import type { MapLanguage } from "../../i18n/rules/language.js";

/**
 * The label languages, re-exported from `@mountaya/elements/i18n`, where they are declared.
 *
 * Published here too because this is where the relabel that consumes them lives, and a consumer
 * of `./style` or the package root keeps one import for the language and the walk it drives.
 */
export {
  clampMapLanguage,
  languageEndonym,
  MAP_LANGUAGES,
  type MapLanguage,
} from "../../i18n/rules/language.js";

/**
 * LanguageStyleTarget is the slice of a map the relabel reads and writes: whether its style is
 * loaded, the style's layers, and the one layout property it rewrites.
 *
 * Structural, so the relabel drives a map this package constructed, a map a consumer owns, or a
 * recording double equally well, and so `./style` states it without naming a renderer type. A
 * MapLibre `Map` satisfies it as it is. The members are written in method syntax on purpose:
 * MapLibre's `setLayoutProperty` is generic over the property it sets, and a method parameter is
 * compared in both directions where a function property's is compared in one, which is what keeps
 * that signature assignable to this one.
 *
 * A layer is read for its id, its type and its layout. The layout is any object, because a style
 * mixes layer types and each types its layout differently; the walk reads `text-field` off it
 * only after asking whether it is there. `isStyleLoaded` is read for its truth alone, so it may
 * answer what MapLibre's does (`boolean | void`) or anything else a renderer answers.
 */
export interface LanguageStyleTarget {
  isStyleLoaded(): unknown;
  getStyle(): {
    readonly layers: readonly {
      readonly id: string;
      readonly type: string;
      readonly layout?: object | undefined;
    }[];
  };
  setLayoutProperty(layerId: string, name: "text-field", value: unknown): unknown;
}

/**
 * textFieldOf reads a layer's label expression off its layout, or `undefined` when the layout
 * states none.
 */
const textFieldOf = (layout: object | undefined): unknown =>
  layout !== undefined && "text-field" in layout ? layout["text-field"] : undefined;

/**
 * The feature properties that hold a name: OpenMapTiles' default `name` and its variants,
 * `name:{lang}`, `name:latin`, `name:nonlatin`, `name_en` and `name_int` among them.
 *
 * The match is on the whole key, so `place_name` and `ref_name` are other fields: a road shield
 * and a caller's own property never read as the base map's name.
 */
const nameFieldPattern = /^name(?:[:_].+)?$/;

/**
 * What the walk makes of one node of a label.
 *
 * A label is the style's own JSON: a token string, an expression array or a legacy function,
 * of no type this package declares. So a node is `unknown`, and each rule narrows it where it
 * reads it.
 */
interface LabelPart {
  /** Whether the node, or one under it, draws the localized name. */
  readonly hasName: boolean;
  /** Whether the node draws something that is neither a name nor constant text: another field. */
  readonly hasOther: boolean;
  /**
   * Whether the node, or one under it, is constant text that is not white space alone: text the
   * style wrote to be drawn, where white space only sets two parts apart.
   */
  readonly hasText: boolean;
  /** Whether `value` is the localized name itself, and nothing more. */
  readonly isName: boolean;
  /**
   * Whether the node, or one under it, is a row that holds the name more than once beside
   * another field or beside constant text. Such a row folds into no single name, and its label
   * is left alone.
   */
  readonly isUnfolded: boolean;
  /** Whether the node, or one under it, reads a name in a form the walk does not rewrite. */
  readonly isUnreadable: boolean;
  /** The node as the relabelled label states it. */
  readonly value: unknown;
}

/** The operators whose arguments are text the label draws, each walked as an output. */
const TEXT_OPERATORS: readonly string[] = ["downcase", "string", "to-string", "upcase"];

/** The operators that draw one of several outputs, as {@link branchesOf} reads them. */
const BRANCH_OPERATORS: readonly string[] = ["case", "match", "step"];

/**
 * Where a node stands, by what the style makes of nothing there.
 *
 * - `"label"`: the node's value is the label's own, typed by the property, which draws nothing
 *   and an empty string alike. That is the label itself and, through it, each output of a
 *   `case`, a `match` and a `step` and the result of a `let`.
 * - `"row"`: a part of a row, which writes nothing for nothing.
 * - `"operand"`: anywhere else, where nothing and a string differ. A `coalesce` answers its
 *   next operand for nothing, `upcase` refuses it, and a branch under a row is typed by its
 *   first output.
 *
 * A row is a string whatever the feature holds, and the bare name is nothing for a feature
 * that holds none. So the name that stands for a row is bare where the two read alike, and a
 * row of one at an `"operand"`.
 */
type LabelPlace = "label" | "operand" | "row";

/** branchPlace is where the outputs of a branch stand, by where the branch does. */
const branchPlace = (place: LabelPlace): LabelPlace => (place === "label" ? "label" : "operand");

/** nameIn is the localized name: the language's own field, falling back to the default `name`. */
const nameIn = (language: MapLanguage): LabelPart => ({
  hasName: true,
  hasOther: false,
  hasText: false,
  isName: true,
  isUnfolded: false,
  isUnreadable: false,
  value: ["coalesce", ["get", `name:${language}`], ["get", "name"]],
});

/**
 * isDrawnText answers whether a node is a constant the label draws as text: a string that is not
 * white space alone, a number or a boolean. An array and an object are an expression or data,
 * read by the rule that walks them.
 */
const isDrawnText = (value: unknown): boolean =>
  typeof value === "string"
    ? value.trim() !== ""
    : typeof value === "number" || typeof value === "boolean";

/**
 * isDrawnLiteral answers whether the value a `literal` states is text the label draws: what
 * {@link isDrawnText} reads as text, and an array or an object, which a row prints as its JSON.
 * A `literal` of nothing draws nothing.
 */
const isDrawnLiteral = (value: unknown): boolean =>
  isDrawnText(value) || (typeof value === "object" && value !== null);

/**
 * partOf states a node that is not a name, built over the parts under it: it draws the name
 * when one of them does, draws another field when one of them does, and is unreadable when one
 * of them is. With no part under it, it is constant text.
 */
const partOf = (value: unknown, under: readonly LabelPart[] = []): LabelPart => ({
  hasName: under.some((part) => part.hasName),
  hasOther: under.some((part) => part.hasOther),
  hasText: under.some((part) => part.hasText) || isDrawnText(value),
  isName: false,
  isUnfolded: under.some((part) => part.isUnfolded),
  isUnreadable: under.some((part) => part.isUnreadable),
  value,
});

/** otherOf states a node kept as written that draws a field other than a name. */
const otherOf = (value: unknown): LabelPart => ({ ...partOf(value), hasOther: true });

/** unreadable states a node kept as written because a name is read in a form the walk skips. */
const unreadable = (value: unknown): LabelPart => ({ ...partOf(value), isUnreadable: true });

/** unfolded states a row whose names fold into no single name, over the parts it holds. */
const unfolded = (value: unknown, under: readonly LabelPart[]): LabelPart => ({
  ...partOf(value, under),
  isUnfolded: true,
});

/** Whether a node reads a name field off the feature: `["get", "name:latin"]`. */
const isNameRead = (node: unknown): boolean =>
  Array.isArray(node) &&
  node.length === 2 &&
  node[0] === "get" &&
  typeof node[1] === "string" &&
  nameFieldPattern.test(node[1]);

/** Whether a node reads a name field somewhere inside it. */
const readsName = (node: unknown): boolean =>
  Array.isArray(node) && (isNameRead(node) || node.some(readsName));

/**
 * joinedNames folds the names a row prints side by side into one, and answers `undefined` for
 * a row that still holds the name more than once.
 *
 * A style prints a name in two scripts, one above the other or one after the other. In the
 * reader's language that is one name, so two names with nothing but white space between them
 * read as the first, and the white space goes with the second. A row that holds the name twice
 * after that has no single reading: names joined by other text (`"{name} ({name:en})"`), a name
 * on each side of a field, a name beside a branch that adds a second line. Localized one by
 * one, each would say the same name.
 */
const joinedNames = (parts: readonly LabelPart[]): LabelPart[] | undefined => {
  const folded: LabelPart[] = [];
  // The constant text since the last part that is not constant text, and that part.
  let text: LabelPart[] = [];
  let before: LabelPart | undefined;

  for (const part of parts) {
    if (typeof part.value === "string" && !part.hasName) {
      text.push(part);
      continue;
    }

    const isSameName =
      part.isName &&
      before?.isName === true &&
      text.every((between) => String(between.value).trim() === "");

    if (!isSameName) {
      folded.push(...text, part);
      before = part;
    }

    text = [];
  }

  folded.push(...text);

  return folded.filter((part) => part.hasName).length > 1 ? undefined : folded;
};

/**
 * Whether a row draws nothing but names and white space, each name in a form the walk rewrites.
 * Such a row is the name, however many times it holds it.
 *
 * Constant text that is not white space is something the row draws beside its names, wherever
 * the row holds it: nothing says which part of it set two spellings apart, so the name alone
 * would drop a suffix with the separator.
 */
const isNamesAlone = (parts: readonly LabelPart[]): boolean =>
  parts.every((part) => !part.hasOther && !part.hasText && !part.isUnreadable);

/**
 * concatOf states parts as one node: the name alone when that is all they come to.
 *
 * A row that still holds the name more than once is the name alone when it draws nothing but
 * names and white space, so its second spelling goes, and a row to leave alone when it draws
 * another field or constant text.
 *
 * The name that stands for the row is bare, or a row of one where {@link LabelPlace} says a
 * string and nothing differ.
 */
const concatOf = (
  parts: readonly LabelPart[],
  language: MapLanguage,
  place: LabelPlace,
): LabelPart => {
  const folded = joinedNames(parts);
  if (folded === undefined && !isNamesAlone(parts)) {
    return unfolded(["concat", ...parts.map((part) => part.value)], parts);
  }

  const row = folded ?? [nameIn(language)];
  const [only] = row;

  if (row.length !== 1 || only?.isName !== true) {
    return partOf(["concat", ...row.map((part) => part.value)], row);
  }

  return place === "operand" ? partOf(["concat", only.value], [only]) : only;
};

/**
 * tokensOf reads a legacy token string: each `{field}` a read, each stretch of text itself.
 *
 * A token names a field in one character or more, as a renderer reads one, so empty braces are
 * text.
 */
const tokensOf = (text: string, language: MapLanguage): LabelPart =>
  concatOf(
    text
      .split(/\{([^{}]+)\}/)
      .map((piece, index) => {
        // `split` with one capture alternates: text at each even place, a field at each odd one.
        if (index % 2 === 0) {
          return partOf(piece);
        }

        return nameFieldPattern.test(piece) ? nameIn(language) : otherOf(["get", piece]);
      })
      .filter((part) => part.value !== ""),
    language,
    "label",
  );

/**
 * formatOf walks a `format` expression, whose arguments are sections: a text, then the options
 * it is drawn with when it states any. A row of names keeps the first one's options.
 */
const formatOf = (sections: readonly unknown[], language: MapLanguage): LabelPart => {
  const options = new Map<LabelPart, unknown>();
  const parts: LabelPart[] = [];

  for (const argument of sections) {
    const last = parts.at(-1);
    const isOptions = typeof argument === "object" && argument !== null && !Array.isArray(argument);

    if (isOptions && last !== undefined && !options.has(last)) {
      options.set(last, argument);
    } else {
      parts.push(outputOf(argument, language, "row"));
    }
  }

  const folded = joinedNames(parts);
  const stated = (part: LabelPart): unknown[] =>
    options.has(part) ? [part.value, options.get(part)] : [part.value];

  if (folded !== undefined) {
    return partOf(["format", ...folded.flatMap(stated)], folded);
  }

  if (!isNamesAlone(parts)) {
    return unfolded(["format", ...parts.flatMap(stated)], parts);
  }

  // The name alone, as `concatOf` states such a row, drawn as the first of its names is.
  const name = nameIn(language);
  const first = parts.find((part) => part.hasName);
  if (first !== undefined && options.has(first)) {
    options.set(name, options.get(first));
  }

  return partOf(["format", ...stated(name)], [name]);
};

/**
 * branchesOf walks the outputs of an operator that draws one of them, and leaves alone the
 * arguments that only decide: a `case` condition, a `match` input and its labels, a `step`
 * input and its stops. Those ask what the feature holds, in any language.
 *
 * One output is drawn, so a name in each of them says nothing twice, and each keeps what it
 * draws: the node is never one name for holding several.
 */
const branchesOf = (
  operator: string,
  operands: readonly unknown[],
  language: MapLanguage,
  place: LabelPlace,
): LabelPart => {
  const last = operands.length - 1;
  const isOutput = (index: number): boolean => {
    if (operator === "match") {
      return index === last || (index > 0 && index % 2 === 0);
    }

    // `case` and `step`: an output at each odd place, and `case` ends on one.
    return index % 2 === 1 || (operator === "case" && index === last);
  };

  const outputs: LabelPart[] = [];
  const stated = operands.map((operand, index) => {
    if (!isOutput(index)) {
      return operand;
    }

    const output = outputOf(operand, language, branchPlace(place));
    outputs.push(output);

    return output.value;
  });

  return partOf([operator, ...stated], outputs);
};

/**
 * resultOf walks a `let`: its last operand is the output, and its bindings stay as written.
 *
 * A variable is drawn wherever the result reads it, or only decides there, and the walk follows
 * none. So a name a `let` binds is read in a form the walk does not rewrite: two bound names
 * localized where they are bound would say one name twice.
 */
const resultOf = (
  operands: readonly unknown[],
  language: MapLanguage,
  place: LabelPlace,
): LabelPart => {
  const bindings = operands.slice(0, -1);
  if (bindings.some(readsName)) {
    return unreadable(["let", ...operands]);
  }

  const result = outputOf(operands.at(-1), language, branchPlace(place));

  return partOf(["let", ...bindings, result.value], [result]);
};

/** outputOf walks one node whose value the label draws, standing at `place`. */
const outputOf = (node: unknown, language: MapLanguage, place: LabelPlace): LabelPart => {
  if (!Array.isArray(node)) {
    return partOf(node);
  }

  if (isNameRead(node)) {
    return nameIn(language);
  }

  const [operator, ...operands] = node;
  if (operator === "literal") {
    // Data, never a read. What it states is drawn as the bare constant is, so it is text where
    // that would be: a separator a style wrote as a `literal` is still a separator.
    return { ...partOf(node), hasText: isDrawnLiteral(operands[0]) };
  }

  if (typeof operator !== "string") {
    // Data, never a read: an array that states no operator.
    return partOf(node);
  }

  if (operator === "concat") {
    return concatOf(
      operands.map((operand) => outputOf(operand, language, "row")),
      language,
      place,
    );
  }

  if (operator === "coalesce") {
    // The first of several names in a row is the one that answers, so the row is one name.
    const parts = operands
      .map((operand) => outputOf(operand, language, "operand"))
      .filter((part, index, all) => !(part.isName && all[index - 1]?.isName === true));
    const [only] = parts;

    return parts.length === 1 && only?.isName === true
      ? only
      : partOf(["coalesce", ...parts.map((part) => part.value)], parts);
  }

  if (operator === "format") {
    return formatOf(operands, language);
  }

  if (BRANCH_OPERATORS.includes(operator)) {
    return branchesOf(operator, operands, language, place);
  }

  if (operator === "let" && operands.length > 0) {
    return resultOf(operands, language, place);
  }

  if (TEXT_OPERATORS.includes(operator)) {
    const parts = operands.map((operand) => outputOf(operand, language, "operand"));

    return partOf([operator, ...parts.map((part) => part.value)], parts);
  }

  // Any other operator is kept as written: it draws a field, or something made from one. A
  // name read under it is read in a form this walk does not rewrite.
  return readsName(node) ? unreadable(node) : otherOf(node);
};

/**
 * functionOf reads a legacy function object (`{ stops: [[zoom, output]] }`).
 *
 * A function states one output per stop and takes no expression for one, so a name cannot be
 * localized inside it. Where every output is the name alone, the label is the name alone; any
 * other function that reads a name is left as written.
 */
const functionOf = (textField: object, language: MapLanguage): LabelPart => {
  const stops = "stops" in textField && Array.isArray(textField.stops) ? textField.stops : [];
  const outputs = stops.map((stop: unknown) =>
    Array.isArray(stop) && typeof stop[1] === "string"
      ? tokensOf(stop[1], language)
      : unreadable(stop),
  );

  return outputs.length > 0 && outputs.every((output) => output.isName)
    ? nameIn(language)
    : unreadable(textField);
};

/**
 * MAX_LABEL_DEPTH is how many arrays deep a label may nest and still be relabelled.
 *
 * The walk recurses once per level, so a depth with no bound would end on the runtime's stack
 * limit, with a `RangeError` from outside this family, for a label a stored style nests by the
 * thousand. A label a designer writes is a few levels deep: a `case` around a `concat` around a
 * `coalesce` of reads.
 */
const MAX_LABEL_DEPTH = 64;

/**
 * isNestedPast answers whether an expression nests arrays deeper than `limit`.
 *
 * It keeps its own stack and never recurses: it is the one read of a label that has to end
 * whatever the label holds.
 */
const isNestedPast = (expression: readonly unknown[], limit: number): boolean => {
  const pending: { readonly depth: number; readonly node: readonly unknown[] }[] = [
    { depth: 1, node: expression },
  ];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.depth > limit) {
      return true;
    }

    for (const child of next.node) {
      if (Array.isArray(child)) {
        pending.push({ depth: next.depth + 1, node: child });
      }
    }
  }

  return false;
};

/**
 * localizedLabel answers the text-field a symbol layer takes for a language, or `undefined`
 * when the layer is left as it is: its label reads no name, reads one in a form the walk does
 * not rewrite, holds one more than once beside another field or constant text, or nests deeper
 * than {@link MAX_LABEL_DEPTH}.
 */
const localizedLabel = (textField: unknown, language: MapLanguage): unknown => {
  if (textField === undefined || textField === null) {
    return undefined;
  }

  if (Array.isArray(textField) && isNestedPast(textField, MAX_LABEL_DEPTH)) {
    return undefined;
  }

  const label =
    typeof textField === "string"
      ? tokensOf(textField, language)
      : Array.isArray(textField)
        ? outputOf(textField, language, "label")
        : typeof textField === "object"
          ? functionOf(textField, language)
          : partOf(textField);

  return label.hasName && !label.isUnreadable && !label.isUnfolded ? label.value : undefined;
};

/**
 * isSameLabel answers whether two labels state the same thing: equal constants, or arrays and
 * objects equal member by member, in the style's own JSON.
 *
 * Iterative, as {@link isNestedPast} is and for its reason: the label already written is read
 * here as a style holds it, at any depth.
 */
const isSameLabel = (a: unknown, b: unknown): boolean => {
  const pending: [unknown, unknown][] = [[a, b]];

  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [left, right] = pair;
    if (left === right) {
      continue;
    }

    if (
      typeof left !== "object" ||
      typeof right !== "object" ||
      left === null ||
      right === null ||
      Array.isArray(left) !== Array.isArray(right)
    ) {
      return false;
    }

    const leftEntries = Object.entries(left);
    const members: Readonly<Record<string, unknown>> = Object.fromEntries(Object.entries(right));
    if (leftEntries.length !== Object.keys(members).length) {
      return false;
    }

    for (const [key, value] of leftEntries) {
      if (!Object.hasOwn(members, key)) {
        return false;
      }

      pending.push([value, members[key]]);
    }
  }

  return true;
};

/**
 * applyLanguageToStyle relabels a live style for a language: every symbol layer whose label
 * reads a name field reads `name:{language}` there instead, falling back to the default `name`.
 *
 * The fallback is what keeps a label from blanking: a feature with no translation, or a source
 * that predates a language, still draws its default name.
 *
 * **The name is localized where the label reads it, and the rest of the label stays.** A name
 * field is `name` or one of its variants (`name:fr`, `name:latin`, `name_en`), read by a
 * `["get", ...]` or a legacy `{token}`. A label that composes a name with another field (a
 * peak's elevation, a road's ref) keeps the field: a token string is written as the `concat`
 * that says the same thing, and an expression keeps its shape. A `case`, a `match` and a `step`
 * draw one of their branches, so each branch says the name where it read one and every branch
 * stays: nothing below a zoom, a constant for a feature with no name, the size a `format` draws
 * each one at.
 *
 * **A row says the name once.** A row is what a token string, a `concat` or a `format` sets
 * side by side. Name variants joined by nothing but white space
 * (`"{name:latin}\n{name:nonlatin}"`) read as one name. A row that draws nothing but names and
 * white space and still holds the name more than once (a name beside a branch that adds a
 * second line) is written as the name alone where the row stands: its second spelling goes.
 * Where nothing and a string differ (an operand of `coalesce`, of `upcase`,
 * `downcase` or a string conversion, a branch under a row), the name that stands for a `concat`
 * is written as a `concat` of one: a row is a string for a feature that holds no name, where
 * the bare name is nothing. The written label is one this function reads again, so a second
 * call relabels it in another language, and a second call in the same language writes nothing.
 *
 * **A layer is left alone** when it is not a symbol layer, when its label reads no name field
 * (a road shield's `ref`, an icon with no text, a constant), when `skip` claims it, and when its
 * label reads a name in a form the walk does not rewrite: under an operator other than `get`,
 * `coalesce`, `concat`, `format`, `case`, `match`, `step`, the result of a `let` and the string
 * conversions, in a binding of a `let`, whose variable the walk does not follow, in a legacy
 * function that is not the name alone at every stop, or in a row that holds the name more than
 * once beside another field (`"{name} ({name:en}) {ref}"`) or beside constant text that is not
 * white space (`"{name} ({name:en})"`, `"{name} / {name:en} (closed)"`). Each read localized
 * there would say one name twice, and the name alone would drop text the label draws, since
 * nothing says which part of it set the spellings apart. A wrong label is worse than one in the
 * style's own language. A label nested more than 64 arrays deep is left alone too: no
 * style a designer writes is that deep, and the walk reads one level per call.
 *
 * A style that is not loaded is left alone, never queued: the caller owns the deferral, because
 * it is the one that knows whether a reload is in flight. On a `MountayaMap` that is
 * `events.afterStyleLoad`; on a map you drive yourself it is your own `style.load` handler.
 *
 * @param map Any {@link LanguageStyleTarget}; a MapLibre map is one as it is.
 * @param language The language to label in.
 * @param options `skip` answers `true` for a layer the caller added, by its id. Such a layer
 * draws from a source the base style knows nothing about, and a `name` there is the caller's
 * own property.
 */
export const applyLanguageToStyle = (
  map: LanguageStyleTarget,
  language: MapLanguage,
  options: { readonly skip?: ((layerId: string) => boolean) | undefined } = {},
): void => {
  if (!map.isStyleLoaded()) {
    return;
  }

  const skip = options.skip;

  // getStyle is deliberate here where the anchor resolver reads getLayersOrder: this walk
  // needs the layer OBJECTS (type and text-field layout), and it runs once per style load
  // rather than once per insertion.
  for (const layer of map.getStyle().layers) {
    if (layer.type !== "symbol" || skip?.(layer.id) === true) {
      continue;
    }

    const written = textFieldOf(layer.layout);
    const label = localizedLabel(written, language);
    // A layout write re-lays the layer's symbols out, so a label that already reads the
    // language is left as it stands: a second call in one language writes nothing.
    if (label !== undefined && !isSameLabel(label, written)) {
      map.setLayoutProperty(layer.id, "text-field", label);
    }
  }
};
