// @vitest-environment node

import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";

import type { SearchFetch } from "@mountaya/elements/search";

import { useSearch } from "./useSearch.js";

/**
 * The search hook, rendered the way a server renders it: `renderToString` in a runtime with no
 * document, where nothing subscribes and no effect runs.
 *
 * A module marked `"use client"` still renders on the server first, and React's server renderer
 * reads an external store through the server snapshot alone. A hook that hands it none throws
 * "Missing getServerSnapshot" there and nowhere else, so no case that renders into a document can
 * see it. Node rather than happy-dom because it is the runtime a server renders in: a module that
 * reached for `document` or `window` while importing or rendering fails here as it would there.
 */

test("useSearch renders on the server with every section settled and empty, and asks nothing", () => {
  const fetch = vi.fn<SearchFetch>();
  const Results = () => {
    const { snapshot } = useSearch({
      fetch,
      open: true,
      query: "chamonix",
      targets: ["itineraries", "zones"],
      viewportScope: false,
    });

    return (
      <output>
        {snapshot.sections.map((section) => `${section.id}:${section.state.kind}`).join(",")}
      </output>
    );
  };

  expect(renderToString(<Results />)).toContain(
    "<output>itineraries:settled,zones:settled</output>",
  );
  expect(fetch).not.toHaveBeenCalled();
});
