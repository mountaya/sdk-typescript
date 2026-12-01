import { describe, expect, test } from "vite-plus/test";

import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
} from "@mountaya/elements/profile";

import { EMBED_SESSION_ENDPOINT } from "./snippet.js";
import {
  type BuildEmbedTableCodeInput,
  buildEmbedTableCode,
  EMBED_TABLE_INSTALL_COMMAND,
} from "./tableCode.js";

/** The itinerary every snippet here reads, and the key it is read with. */
const ITINERARY_ID = "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21";
const PUBLISHABLE_KEY = "pk_0123456789abcdef";

/** The segment table as its element ships, in English and metric. */
const segmentTable: BuildEmbedTableCodeInput = {
  columns: DEFAULT_SEGMENT_TABLE_COLUMNS,
  element: "segment-table",
  itineraryId: ITINERARY_ID,
  language: "en",
  length: "metric",
  publishableKey: PUBLISHABLE_KEY,
};

/** The waypoint table as its element ships, in English and metric. */
const waypointTable: BuildEmbedTableCodeInput = {
  ...segmentTable,
  columns: DEFAULT_WAYPOINT_TABLE_COLUMNS,
  element: "waypoint-table",
};

/** module joins the lines of an expected module, as the builder joins its own. */
const module = (...lines: readonly string[]): string => lines.join("\n");

describe("the install command", () => {
  test("it installs the React elements, the elements under them and the client", () => {
    expect(EMBED_TABLE_INSTALL_COMMAND).toBe(
      "npm install @mountaya/elements-react @mountaya/elements @mountaya/client",
    );
  });

  test("it names no map renderer, which a table never draws", () => {
    expect(EMBED_TABLE_INSTALL_COMMAND).not.toContain("maplibre");
  });

  test("it installs every package a snippet imports from", () => {
    const everything = buildEmbedTableCode({
      ...waypointTable,
      columns: ["waypoint", "cutoff"],
      language: "fr",
      length: "imperial",
      requireSessionToken: true,
      serviceFilter: true,
    });
    const packages = [...everything.matchAll(/from "(@mountaya\/[\w-]+)/g)].map(([, name]) => name);

    expect(packages.length).toBeGreaterThan(0);
    for (const name of packages) {
      expect(EMBED_TABLE_INSTALL_COMMAND.split(" ")).toContain(name);
    }
  });
});

describe("the segment table's module", () => {
  test("a table left as it ships is the stylesheet, a client, the provider and the element", () => {
    expect(buildEmbedTableCode(segmentTable)).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "export const SegmentTable = () => (",
        "  <MountayaElementsProvider client={client}>",
        '    <ItinerarySegmentTable itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21" surface="published" />',
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test("columns of its own are stated, in the order they are handed", () => {
    expect(
      buildEmbedTableCode({
        ...segmentTable,
        columns: ["segment", "profile", "distance", "elevation", "altitude", "duration"],
      }),
    ).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "export const SegmentTable = () => (",
        "  <MountayaElementsProvider client={client}>",
        "    <ItinerarySegmentTable",
        '      columns={["segment", "profile", "distance", "elevation", "altitude", "duration"]}',
        '      itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21"',
        '      surface="published"',
        "    />",
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test("the default columns in another order are stated: the order is the table's", () => {
    const code = buildEmbedTableCode({
      ...segmentTable,
      columns: ["segment", "distance", "profile", "elevation"],
    });

    expect(code).toContain('columns={["segment", "distance", "profile", "elevation"]}');
  });

  test("French reads through the elements' own translation, on the provider", () => {
    expect(buildEmbedTableCode({ ...segmentTable, language: "fr" })).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { frElementsStrings } from "@mountaya/elements/i18n/fr";',
        'import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "export const SegmentTable = () => (",
        "  <MountayaElementsProvider",
        "    client={client}",
        '    language="fr"',
        "    translations={{ fr: frElementsStrings }}",
        "  >",
        '    <ItinerarySegmentTable itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21" surface="published" />',
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test("imperial distances are the table's units, built on the elements' defaults", () => {
    expect(buildEmbedTableCode({ ...segmentTable, length: "imperial" })).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";',
        'import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        'const units: UnitFormatOptions = { ...defaultUnits, length: "imperial" };',
        "",
        "export const SegmentTable = () => (",
        "  <MountayaElementsProvider client={client}>",
        "    <ItinerarySegmentTable",
        '      itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21"',
        '      surface="published"',
        "      units={units}",
        "    />",
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test("a language the elements carry no words for is stated on the provider alone", () => {
    // The elements are translated into French. Any other language still formats the table's
    // figures and dates its own way, so the provider is told the language, and no translation
    // is imported that does not exist.
    expect(buildEmbedTableCode({ ...segmentTable, language: "de" })).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "export const SegmentTable = () => (",
        '  <MountayaElementsProvider client={client} language="de">',
        '    <ItinerarySegmentTable itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21" surface="published" />',
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test.each(["de", "es", "it", "ja", "zh"] as const)(
    "in %s, the module imports no translation and states the language wherever it formats",
    (language) => {
      const code = buildEmbedTableCode({
        ...segmentTable,
        columns: ["segment", "distance"],
        language,
        length: "imperial",
      });

      expect(code).not.toContain("@mountaya/elements/i18n");
      expect(code).not.toContain("translations=");
      expect(code).toContain(`<MountayaElementsProvider client={client} language="${language}">`);
      expect(code).toContain(
        `const units: UnitFormatOptions = { ...defaultUnits, language: "${language}", length: "imperial" };`,
      );
    },
  );

  test("units in another language than English state it, so figures are written in it", () => {
    const code = buildEmbedTableCode({ ...segmentTable, language: "fr", length: "imperial" });

    expect(code).toContain(
      'const units: UnitFormatOptions = { ...defaultUnits, language: "fr", length: "imperial" };',
    );
  });

  test("the service filter is the waypoint table's: a segment table is handed none", () => {
    const code = buildEmbedTableCode({ ...segmentTable, serviceFilter: true });

    expect(code).toBe(buildEmbedTableCode(segmentTable));
    expect(code).not.toContain("useState");
  });
});

describe("the waypoint table's module", () => {
  test("a table left as it ships differs from the segment table's by its element alone", () => {
    expect(buildEmbedTableCode(waypointTable)).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { ItineraryWaypointTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "export const WaypointTable = () => (",
        "  <MountayaElementsProvider client={client}>",
        '    <ItineraryWaypointTable itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21" surface="published" />',
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test("the service filter is the controlled pair the element takes, held in state", () => {
    expect(buildEmbedTableCode({ ...waypointTable, serviceFilter: true })).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { useState } from "react";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { ItineraryWaypointTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "export const WaypointTable = () => {",
        "  // Controlled, so the chosen services can live in a URL. Several at once keep the",
        "  // waypoints that offer all of them.",
        "  const [filter, setFilter] = useState<readonly string[]>([]);",
        "",
        "  return (",
        "    <MountayaElementsProvider client={client}>",
        "      <ItineraryWaypointTable",
        "        filter={filter}",
        '        itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21"',
        "        onFilterChange={setFilter}",
        '        surface="published"',
        "      />",
        "    </MountayaElementsProvider>",
        "  );",
        "};",
      ),
    );
  });

  test("a cut-off column is handed a formatter, in the table's language", () => {
    expect(
      buildEmbedTableCode({
        ...waypointTable,
        columns: ["waypoint", "distance", "cutoff"],
        language: "fr",
      }),
    ).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { Mountaya } from "@mountaya/client/browser";',
        'import { formatDate } from "@mountaya/elements/i18n";',
        'import { frElementsStrings } from "@mountaya/elements/i18n/fr";',
        'import { ItineraryWaypointTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef" },',
        "});",
        "",
        "// A cut-off is written in the visitor's own time zone, as the elements write their own",
        "// dates: state `timeZone` to write it in your event's instead.",
        "const formatCutoffAt = (instant: Date): string =>",
        '  formatDate("fr", instant, { dateStyle: "medium", timeStyle: "short" }) ?? "";',
        "",
        "export const WaypointTable = () => (",
        "  <MountayaElementsProvider",
        "    client={client}",
        '    language="fr"',
        "    translations={{ fr: frElementsStrings }}",
        "  >",
        "    <ItineraryWaypointTable",
        '      columns={["waypoint", "distance", "cutoff"]}',
        "      formatCutoffAt={formatCutoffAt}",
        '      itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21"',
        '      surface="published"',
        "    />",
        "  </MountayaElementsProvider>",
        ");",
      ),
    );
  });

  test("the custom fields take the same formatter, since one of them may be a date", () => {
    const code = buildEmbedTableCode({
      ...waypointTable,
      columns: ["waypoint", "properties"],
    });

    expect(code).toContain("formatCutoffAt={formatCutoffAt}");
    expect(code).toContain('formatDate("en", instant, {');
  });

  test("a table with no column that states an instant is handed no formatter", () => {
    expect(buildEmbedTableCode(waypointTable)).not.toContain("formatCutoffAt");
    expect(
      buildEmbedTableCode({ ...waypointTable, columns: ["waypoint", "altitude"] }),
    ).not.toContain("formatDate");
  });

  test("everything a table can state stands together, in one module", () => {
    expect(
      buildEmbedTableCode({
        ...waypointTable,
        columns: ["waypoint", "amenities", "cutoff"],
        language: "fr",
        length: "imperial",
        requireSessionToken: true,
        serviceFilter: true,
      }),
    ).toBe(
      module(
        'import "@mountaya/elements-react/styles.css";',
        "",
        'import { useState } from "react";',
        "",
        'import { Mountaya, SessionTokenEngine } from "@mountaya/client/browser";',
        'import { formatDate } from "@mountaya/elements/i18n";',
        'import { frElementsStrings } from "@mountaya/elements/i18n/fr";',
        'import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";',
        'import { ItineraryWaypointTable } from "@mountaya/elements-react/elements";',
        'import { MountayaElementsProvider } from "@mountaya/elements-react/headless";',
        "",
        "// Your organization requires a session token. This asks your own endpoint for one, which",
        "// calls POST /v1/sessions with your secret key and answers its body, or the session in it.",
        "const session = new SessionTokenEngine({",
        "  mint: async () => {",
        '    const response = await fetch("/api/mountaya-embed-session", { credentials: "same-origin" });',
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
        "const client = new Mountaya({",
        '  credential: { publishableKey: "pk_0123456789abcdef", sessionToken: session },',
        "});",
        "",
        'const units: UnitFormatOptions = { ...defaultUnits, language: "fr", length: "imperial" };',
        "",
        "// A cut-off is written in the visitor's own time zone, as the elements write their own",
        "// dates: state `timeZone` to write it in your event's instead.",
        "const formatCutoffAt = (instant: Date): string =>",
        '  formatDate("fr", instant, { dateStyle: "medium", timeStyle: "short" }) ?? "";',
        "",
        "export const WaypointTable = () => {",
        "  // Controlled, so the chosen services can live in a URL. Several at once keep the",
        "  // waypoints that offer all of them.",
        "  const [filter, setFilter] = useState<readonly string[]>([]);",
        "",
        "  return (",
        "    <MountayaElementsProvider",
        "      client={client}",
        '      language="fr"',
        "      translations={{ fr: frElementsStrings }}",
        "    >",
        "      <ItineraryWaypointTable",
        '        columns={["waypoint", "amenities", "cutoff"]}',
        "        filter={filter}",
        "        formatCutoffAt={formatCutoffAt}",
        '        itineraryId="0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21"',
        "        onFilterChange={setFilter}",
        '        surface="published"',
        "        units={units}",
        "      />",
        "    </MountayaElementsProvider>",
        "  );",
        "};",
      ),
    );
  });
});

describe("a session token, where the organization requires one", () => {
  test("the client is handed an engine that mints through the integrator's own endpoint", () => {
    const code = buildEmbedTableCode({ ...segmentTable, requireSessionToken: true });

    expect(code).toContain(
      'import { Mountaya, SessionTokenEngine } from "@mountaya/client/browser";',
    );
    expect(code).toContain(
      `const response = await fetch("${EMBED_SESSION_ENDPOINT}", { credentials: "same-origin" });`,
    );
    expect(code).toContain(
      '  credential: { publishableKey: "pk_0123456789abcdef", sessionToken: session },',
    );
    // The engine is declared before the client that reads it.
    expect(code.indexOf("const session = ")).toBeLessThan(code.indexOf("const client = "));
  });

  test("the endpoint is the integrator's to name", () => {
    const code = buildEmbedTableCode({
      ...segmentTable,
      requireSessionToken: true,
      sessionEndpoint: "https://example.com/session",
    });

    expect(code).toContain('await fetch("https://example.com/session", {');
    expect(code).not.toContain(EMBED_SESSION_ENDPOINT);
  });

  test("an organization that requires none gets no engine, whatever endpoint is named", () => {
    const code = buildEmbedTableCode({
      ...segmentTable,
      sessionEndpoint: "https://example.com/session",
    });

    expect(code).toBe(buildEmbedTableCode(segmentTable));
    expect(code).not.toContain("SessionTokenEngine");
    expect(code).not.toContain("example.com");
  });

  test("the snippet carries no token of its own: a token is the page's to mint", () => {
    const code = buildEmbedTableCode({ ...waypointTable, requireSessionToken: true });

    expect(code).not.toMatch(/sessionToken: "/);
  });
});

describe("the published version is what every snippet reads", () => {
  test.each([segmentTable, waypointTable])("the $element reads surface=published", (input) => {
    expect(buildEmbedTableCode(input)).toContain('surface="published"');
  });
});

describe("a value cannot write code of its own into the module", () => {
  /**
   * A value that tries to leave the literal it is written in: by ending its quotes, by closing
   * the element and a script around it, by opening an expression, and by breaking the line.
   */
  const hostile = '"} /><script>alert(1)</script>{window.name}\n//';

  test("an itinerary id that is no plain id is written as an escaped expression", () => {
    const code = buildEmbedTableCode({ ...segmentTable, itineraryId: hostile });

    expect(code).toContain(`itineraryId={${JSON.stringify(hostile).replace(/</g, "\\u003c")}}`);
    // Nothing of the value is left outside a string literal: no tag it opened survives, and
    // the line it tried to break stays one line.
    expect(code).not.toContain("<script>");
    expect(code).not.toContain("</script>");
    expect(code.split("\n").filter((line) => line.includes("itineraryId="))).toHaveLength(1);
  });

  test("a plain id is written between quotes, as a reader writes one", () => {
    expect(buildEmbedTableCode(segmentTable)).toContain(`itineraryId="${ITINERARY_ID}"`);
  });

  test("a publishable key cannot end its literal", () => {
    const code = buildEmbedTableCode({ ...segmentTable, publishableKey: hostile });

    expect(code).toContain(`publishableKey: ${JSON.stringify(hostile).replace(/</g, "\\u003c")} }`);
    expect(code).not.toContain("<script>");
  });

  test("a column name cannot end its literal", () => {
    const code = buildEmbedTableCode({ ...segmentTable, columns: ["segment", hostile] });

    expect(code).toContain(
      `columns={["segment", ${JSON.stringify(hostile).replace(/</g, "\\u003c")}]}`,
    );
    expect(code).not.toContain("<script>");
  });

  test("a session endpoint cannot end its literal", () => {
    const code = buildEmbedTableCode({
      ...segmentTable,
      requireSessionToken: true,
      sessionEndpoint: hostile,
    });

    expect(code).toContain(`await fetch(${JSON.stringify(hostile).replace(/</g, "\\u003c")}, {`);
    expect(code).not.toContain("<script>");
  });

  test("every less-than sign of a value is written as its escape", () => {
    const code = buildEmbedTableCode({ ...segmentTable, itineraryId: "a<b<c" });

    expect(code).toContain('itineraryId={"a\\u003cb\\u003cc"}');
  });

  test("an escaped value reads back as the value it was", () => {
    // The escape changes how the value is written and never what it is: evaluated as the
    // JavaScript literal it is, it is the value handed in.
    const code = buildEmbedTableCode({ ...segmentTable, itineraryId: hostile });
    const literal = /itineraryId=\{(".*")\}/.exec(code)?.[1];

    expect(literal).toBeDefined();
    expect(JSON.parse(literal ?? '""')).toBe(hostile);
  });
});
