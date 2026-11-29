import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
} from "@mountaya/elements/profile";

import type { EmbedConfig } from "../../search/rules/params.js";
import type { EmbedTableElement } from "./embedElements.js";
import { EMBED_SESSION_ENDPOINT } from "./snippet.js";

/**
 * EMBED_TABLE_INSTALL_COMMAND is the one line that installs what a table's snippet imports: the
 * React elements, the elements they are built on, and the client that carries the publishable
 * key.
 *
 * It names no renderer. A table draws no map, so `maplibre-gl`, an optional peer of the
 * elements, stays out of an application that renders tables alone.
 */
export const EMBED_TABLE_INSTALL_COMMAND =
  "npm install @mountaya/elements-react @mountaya/elements @mountaya/client";

/** What each table is published as, and the name its snippet exports its component under. */
const tableComponents = {
  "segment-table": { element: "ItinerarySegmentTable", wrapper: "SegmentTable" },
  "waypoint-table": { element: "ItineraryWaypointTable", wrapper: "WaypointTable" },
} as const satisfies Record<EmbedTableElement, { element: string; wrapper: string }>;

/** The columns each table draws where its snippet states none. */
const defaultColumns: Record<EmbedTableElement, readonly string[]> = {
  "segment-table": DEFAULT_SEGMENT_TABLE_COLUMNS,
  "waypoint-table": DEFAULT_WAYPOINT_TABLE_COLUMNS,
};

/**
 * The waypoint table's columns that state an instant, which the element writes through the
 * caller's own formatter alone: a cut-off, and a custom field in the date format.
 */
const instantColumns: ReadonlySet<string> = new Set(["cutoff", "properties"]);

/** BuildEmbedTableCodeInput is what a table's snippet is written from. */
export interface BuildEmbedTableCodeInput {
  /**
   * The columns the table carries, in order. A list equal to the element's own default is not
   * stated in the snippet, which then follows the element as it ships.
   */
  readonly columns: readonly string[];
  /** The table to render. */
  readonly element: EmbedTableElement;
  /** The itinerary the table reads. */
  readonly itineraryId: string;
  /** The language the table's words and figures are written in. */
  readonly language: EmbedConfig["preferredLanguage"];
  /** The system the table states its distances in. */
  readonly length: EmbedConfig["preferredUnitLength"];
  /** The publishable key of the organization that owns the itinerary. */
  readonly publishableKey: string;
  /**
   * Whether the organization requires a session token on every read. The snippet then asks the
   * integrator's own endpoint for one and keeps it fresh.
   *
   * @default false
   */
  readonly requireSessionToken?: boolean | undefined;
  /**
   * Whether the waypoint table lets a visitor filter its rows by the services they offer. Read
   * for the waypoint table alone.
   *
   * @default false
   */
  readonly serviceFilter?: boolean | undefined;
  /**
   * The path or URL of the integrator's endpoint that mints a session token.
   *
   * @default EMBED_SESSION_ENDPOINT
   */
  readonly sessionEndpoint?: string | undefined;
}

/**
 * codeString renders a value as a JavaScript string literal: JSON's own quoting, with every `<`
 * written `<`, so a value can neither end the literal that holds it nor close a `<script>`
 * the snippet is pasted into.
 */
const codeString = (value: string): string => JSON.stringify(value).replace(/</g, "\\u003c");

/** A value a JSX attribute can hold between quotes as it is written. */
const plainAttribute = /^[\w-]*$/;

/**
 * attribute renders a JSX attribute holding a string. A value made of word characters and
 * hyphens is written between quotes, as a reader writes an id. Any other is written as an
 * expression holding a {@link codeString}, since a JSX attribute's quotes take no escape.
 */
const attribute = (name: string, value: string): string =>
  plainAttribute.test(value) ? `${name}="${value}"` : `${name}={${codeString(value)}}`;

/** sameOrder answers whether two lists hold the same members in the same order. */
const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * sessionLines is the part of the snippet that keeps a session token: an engine that asks the
 * integrator's endpoint for a token and mints again before each expires.
 *
 * The endpoint is the hosted embed's own, so one route serves a page that shows both. It may
 * pass the API's answer through as it came or answer the session unwrapped, as the hosted
 * embed's script reads either.
 */
const sessionLines = (endpoint: string): readonly string[] => [
  "// Your organization requires a session token. This asks your own endpoint for one, which",
  "// calls POST /v1/sessions with your secret key and answers its body, or the session in it.",
  "const session = new SessionTokenEngine({",
  "  mint: async () => {",
  `    const response = await fetch(${codeString(endpoint)}, { credentials: "same-origin" });`,
  "    if (!response.ok) {",
  '      throw new Error("Session endpoint answered " + response.status);',
  "    }",
  "    const body = await response.json();",
  "",
  "    return body.data ?? body;",
  "  },",
  "});",
  "// The engine mints again before each token expires, for as long as something subscribes.",
  "session.subscribe(() => undefined);",
  "",
];

/**
 * buildEmbedTableCode renders the copy-paste React module that draws one of an itinerary's
 * tables in a developer's own application: the stylesheet, a client built on the organization's
 * publishable key, the provider that hands it to the element, and the element itself.
 *
 * The element reads the itinerary's published version (`surface="published"`), which is what a
 * visitor is served whatever credential the page ends up holding, and what the wizard previews.
 *
 * It states only what differs from the element as it ships: its columns where they are not the
 * default ones, French through the elements' own translation, imperial distances through
 * `units`, and the service filter as the controlled pair the element takes. A waypoint table
 * that carries a cut-off or the custom fields is handed a formatter for instants, since the
 * element writes none without one.
 *
 * An organization that requires a session token gets a `SessionTokenEngine` beside the key: the
 * token is the page's to mint, through the integrator's own endpoint, and never the snippet's
 * to carry.
 *
 * Every value it writes is a JavaScript string literal that cannot end the literal holding it,
 * so an id, a key or a column name cannot write code of its own into the module.
 *
 * @param input The table, the itinerary, the key and what the table states.
 * @returns The module's source, as TSX.
 *
 * @example
 * ```ts
 * const code = buildEmbedTableCode({
 *   columns: ["segment", "profile", "distance", "elevation"],
 *   element: "segment-table",
 *   itineraryId: "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21",
 *   language: "en",
 *   length: "metric",
 *   publishableKey: "pk_your_publishable_key",
 * });
 * ```
 */
export const buildEmbedTableCode = (input: BuildEmbedTableCodeInput): string => {
  const { element, wrapper } = tableComponents[input.element];
  const requireSessionToken = input.requireSessionToken === true;
  const filtered = input.element === "waypoint-table" && input.serviceFilter === true;
  const statesColumns = !sameOrder(input.columns, defaultColumns[input.element]);
  const formatsInstants =
    input.element === "waypoint-table" &&
    input.columns.some((column) => instantColumns.has(column));
  const french = input.language === "fr";
  const imperial = input.length === "imperial";

  const imports = [
    ...(filtered ? ['import { useState } from "react";', ""] : []),
    `import { Mountaya${requireSessionToken ? ", SessionTokenEngine" : ""} } from "@mountaya/client/browser";`,
    ...(formatsInstants ? ['import { formatDate } from "@mountaya/elements/i18n";'] : []),
    ...(french ? ['import { frElementsStrings } from "@mountaya/elements/i18n/fr";'] : []),
    ...(imperial
      ? ['import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";']
      : []),
    `import { ${element} } from "@mountaya/elements-react/elements";`,
    'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
  ];

  const credential = requireSessionToken
    ? `{ publishableKey: ${codeString(input.publishableKey)}, sessionToken: session }`
    : `{ publishableKey: ${codeString(input.publishableKey)} }`;

  const units = imperial
    ? [
        `const units: UnitFormatOptions = { ...defaultUnits, ${
          input.language === "en" ? "" : `language: ${codeString(input.language)}, `
        }length: "imperial" };`,
        "",
      ]
    : [];

  const formatter = formatsInstants
    ? [
        "// A cut-off is written in the visitor's own time zone, as the elements write their own",
        "// dates: state `timeZone` to write it in your event's instead.",
        "const formatCutoffAt = (instant: Date): string =>",
        `  formatDate(${codeString(input.language)}, instant, { dateStyle: "medium", timeStyle: "short" }) ?? "";`,
        "",
      ]
    : [];

  // The provider states a language only where the table reads in another than English, and the
  // translation only for the one the elements carry.
  const provider = french
    ? [
        "<MountayaElementsProvider",
        "  client={client}",
        '  language="fr"',
        "  translations={{ fr: frElementsStrings }}",
        ">",
      ]
    : input.language === "en"
      ? ["<MountayaElementsProvider client={client}>"]
      : [`<MountayaElementsProvider client={client} ${attribute("language", input.language)}>`];

  // The element's props, in the order a formatter sorts them.
  const props = [
    ...(statesColumns ? [`columns={[${input.columns.map(codeString).join(", ")}]}`] : []),
    ...(filtered ? ["filter={filter}"] : []),
    ...(formatsInstants ? ["formatCutoffAt={formatCutoffAt}"] : []),
    attribute("itineraryId", input.itineraryId),
    ...(filtered ? ["onFilterChange={setFilter}"] : []),
    'surface="published"',
    ...(imperial ? ["units={units}"] : []),
  ];

  const tree = [
    ...provider,
    ...(props.length <= 2
      ? [`  <${element} ${props.join(" ")} />`]
      : [`  <${element}`, ...props.map((prop) => `    ${prop}`), "  />"]),
    "</MountayaElementsProvider>",
  ];

  const component = filtered
    ? [
        `export const ${wrapper} = () => {`,
        "  // Controlled, so the chosen services can live in a URL. Several at once keep the",
        "  // waypoints that offer all of them.",
        "  const [filter, setFilter] = useState<readonly string[]>([]);",
        "",
        "  return (",
        ...tree.map((line) => `    ${line}`),
        "  );",
        "};",
      ]
    : [`export const ${wrapper} = () => (`, ...tree.map((line) => `  ${line}`), ");"];

  return [
    'import "@mountaya/elements-react/styles.css";',
    "",
    ...imports,
    "",
    ...(requireSessionToken ? sessionLines(input.sessionEndpoint ?? EMBED_SESSION_ENDPOINT) : []),
    "const client = new Mountaya({",
    `  credential: ${credential},`,
    "});",
    "",
    ...units,
    ...formatter,
    ...component,
  ].join("\n");
};
