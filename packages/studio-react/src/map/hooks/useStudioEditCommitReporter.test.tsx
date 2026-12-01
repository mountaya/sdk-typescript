// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolResult,
} from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioEditCommitReporter } from "./useStudioEditCommitReporter.js";

/**
 * What the editing keyboard's Enter tells the reader of the commit it dispatched: that the edit
 * is still open when the save left it so, why a refused save failed where the family states a
 * sentence for it, and nothing for a save that closed its edit.
 */

afterEach(cleanup);

/** The sentence the segment family names its refused save with. */
const SAVE_FAILED = studioStrings.en.editing.segmentSaveFailed;

/**
 * commitReporterOver mounts the hook under a bus that records each dispatch, in `language`, and
 * answers the reporter with the record.
 */
const commitReporterOver = (failed: string | null, language: "en" | "fr" = "en") => {
  const alerts = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, summary: "" }));
  const bus: ToolBusDispatch<ToolBusContext> = { dispatch: alerts, dispatchUnsafe: alerts };
  const store = createUiStore();
  const context = { capabilities: new Set<string>(), map: null, ui: store };
  const { result } = renderHook(() => useStudioEditCommitReporter(failed), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
        {children}
      </StudioProvider>
    ),
  });

  return { alerts, context, report: result.current };
};

test.each([["en"], ["fr"]] as const)(
  "a save that left the edit open is said so, as a warning, in %s",
  (language) => {
    const { alerts, context, report } = commitReporterOver(SAVE_FAILED, language);

    report({ data: { closed: false }, ok: true, summary: "Saved." });

    expect(alerts).toHaveBeenCalledExactlyOnceWith(context, "studio.alert.show", {
      level: "warning",
      message: studioCopy[language].editing.changedWhileSaving,
    });
  },
);

test("the sentence is the language's own", () => {
  expect(studioCopy.fr.editing.changedWhileSaving).not.toBe(
    studioStrings.en.editing.changedWhileSaving,
  );
});

test("a family with no sentence for a refused save still says its edit was left open", () => {
  const { alerts, report } = commitReporterOver(null);

  report({ data: { closed: false }, ok: true, summary: "Saved." });

  expect(alerts).toHaveBeenCalledTimes(1);
});

test("a refused save is named ahead of its reason", () => {
  const { alerts, context, report } = commitReporterOver(SAVE_FAILED);

  report({ code: "forbidden", error: "403", ok: false });

  expect(alerts).toHaveBeenCalledExactlyOnceWith(context, "studio.alert.show", {
    level: "error",
    message: `${SAVE_FAILED} ${studioStrings.en.failure.forbidden}`,
  });
});

test("a refused save stays silent for a family that states no sentence for it", () => {
  const { alerts, report } = commitReporterOver(null);

  report({ code: "forbidden", error: "403", ok: false });

  expect(alerts).not.toHaveBeenCalled();
});

test.each<ToolResult>([
  { data: { closed: true }, ok: true, summary: "Saved." },
  { ok: true, summary: "Saved." },
])("a save that closed its edit, or states no session, raises nothing: %j", (result) => {
  const { alerts, report } = commitReporterOver(SAVE_FAILED);

  report(result);

  expect(alerts).not.toHaveBeenCalled();
});
