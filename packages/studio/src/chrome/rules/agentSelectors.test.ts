import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

import { refuted } from "../../../test/typeProbes.js";
import type { WaypointEditBegin } from "../../waypoints/stores/waypointEdit.js";
import { createUiStore } from "../stores/uiStore.js";
import {
  type ActiveEditEngine,
  type AgentHandoffTarget,
  agentHandoffTarget,
  selectActiveEditEngine,
  selectSuggestionSession,
} from "./agentSelectors.js";

/**
 * The reads an agent run makes of the UI state, held by a module that loads no slice.
 *
 * `selectActiveEditEngine` is published and read by identity (a store subscription compares its
 * snapshots with `Object.is`), so the object it answers is part of its contract: one object for
 * as long as one engine is armed on one target.
 */

/** Writable is a type with `readonly` taken off every member, arm by arm for a union. */
type Writable<T> = T extends T ? { -readonly [Key in keyof T]: T[Key] } : never;

/**
 * Identical is `true` for two types that agree member for member with their modifiers, where
 * `extends` reads a read-only member and a writable one as the same.
 */
type Identical<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe("selectActiveEditEngine", () => {
  test("answers null while no engine is armed", () => {
    expect(selectActiveEditEngine(createUiStore().getState())).toBeNull();
  });

  test("two reads of one state answer the same object", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    const state = store.getState();

    expect(selectActiveEditEngine(state)).toEqual({ kind: "directions", segmentId: "seg-a" });
    expect(selectActiveEditEngine(state)).toBe(selectActiveEditEngine(state));
  });

  test("a gesture inside a session keeps the object the session was read as", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
    const armed = selectActiveEditEngine(store.getState());

    store.getState().pushSegmentDraft({
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "LineString",
    });
    store.getState().bumpEditDirtyTick();

    expect(selectActiveEditEngine(store.getState())).toBe(armed);
  });

  test("a waypoint and a zone session each keep one object too", () => {
    const store = createUiStore();
    store.getState().beginWaypointEdit({
      initialColor: "#fa5252",
      initialIcon: "flag",
      initialLngLat: null,
      initialName: "",
      intent: "create",
      mode: "poi-pick",
      waypointId: "wp-a",
    });
    const waypoint = selectActiveEditEngine(store.getState());
    store.getState().setWaypointDraftName("Col");

    expect(waypoint).toEqual({ kind: "poi-pick", waypointId: "wp-a" });
    expect(selectActiveEditEngine(store.getState())).toBe(waypoint);

    store.getState().commitWaypointEdit();
    store
      .getState()
      .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });
    const zone = selectActiveEditEngine(store.getState());
    store.getState().setZoneEditLevel("danger");

    expect(zone).toEqual({ kind: "zone", zoneId: "zone-a" });
    expect(selectActiveEditEngine(store.getState())).toBe(zone);
  });

  test("another target, another engine and a second studio each read by what is armed", () => {
    const first = createUiStore();
    const second = createUiStore();
    first.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    second.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    const armed = selectActiveEditEngine(first.getState());

    // Two studios editing one segment read one engine: the readout is a value, and two stores
    // that agree on it share the object.
    expect(selectActiveEditEngine(second.getState())).toBe(armed);

    second.getState().commitSegmentEdit();
    second.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
    expect(selectActiveEditEngine(second.getState())).toEqual({
      kind: "linestring",
      segmentId: "seg-a",
    });

    second.getState().commitSegmentEdit();
    second.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
    expect(selectActiveEditEngine(second.getState())).toEqual({
      kind: "directions",
      segmentId: "seg-b",
    });
    expect(selectActiveEditEngine(first.getState())).toBe(armed);
  });

  test("the readout is frozen, so one reader cannot move it under another", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

    expect(Object.isFrozen(selectActiveEditEngine(store.getState()))).toBe(true);

    // The published type says what the value is. Every member is read-only, so a write to one
    // fails to compile, where a writable member would compile and throw in the writer's hands.
    refuted<Identical<ActiveEditEngine, Writable<ActiveEditEngine>>>(false);
  });

  test("an engine armed long ago and read again answers its readout by value", () => {
    // The readouts are kept for a bounded number of targets. One that left the table is built
    // again, equal by value, and from then on one object again.
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-first" });
    const first = selectActiveEditEngine(store.getState());
    store.getState().commitSegmentEdit();

    for (let index = 0; index < 200; index += 1) {
      store.getState().beginSegmentEdit({ mode: "directions", segmentId: `seg-${index}` });
      selectActiveEditEngine(store.getState());
      store.getState().commitSegmentEdit();
    }

    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-first" });
    const again = selectActiveEditEngine(store.getState());

    expect(again).toEqual(first);
    expect(selectActiveEditEngine(store.getState())).toBe(again);
  });
});

describe("agentHandoffTarget and selectSuggestionSession", () => {
  test("read the same state the store's own selectors read", () => {
    const store = createUiStore();

    expect(agentHandoffTarget(store.getState())).toBeNull();
    expect(selectSuggestionSession(store.getState())).toBeNull();

    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    expect(agentHandoffTarget(store.getState())).toEqual({ id: "seg-a", kind: "segment" });
  });
});

describe("agentHandoffTarget, read by identity", () => {
  /** What begins the edit of a waypoint placed as a point, by the id it is keyed on. */
  const waypointBegin = (waypointId: string): WaypointEditBegin => ({
    initialColor: "#fa5252",
    initialIcon: "flag",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId,
  });

  test("answers one object for as long as one engine is armed on one target", () => {
    // A store hook compares what a selector answers with `Object.is`. An object built for each
    // call is a new answer for a state that did not change, which a subscription reads as a
    // store that never settles.
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
    const handed = agentHandoffTarget(store.getState());

    store.getState().pushSegmentDraft({
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "LineString",
    });
    store.getState().bumpEditDirtyTick();

    expect(handed).toEqual({ id: "seg-a", kind: "segment" });
    expect(agentHandoffTarget(store.getState())).toBe(handed);
    expect(agentHandoffTarget(store.getState())).toBe(agentHandoffTarget(store.getState()));
  });

  test("answers another object for another target, and null for a zone and for no engine", () => {
    const store = createUiStore();
    store.getState().beginWaypointEdit(waypointBegin("wp-a"));
    const first = agentHandoffTarget(store.getState());
    store.getState().commitWaypointEdit();
    store.getState().beginWaypointEdit(waypointBegin("wp-b"));
    const second = agentHandoffTarget(store.getState());
    store.getState().commitWaypointEdit();

    expect(first).toEqual({ id: "wp-a", kind: "waypoint" });
    expect(second).toEqual({ id: "wp-b", kind: "waypoint" });
    expect(second).not.toBe(first);
    expect(agentHandoffTarget(store.getState())).toBeNull();

    store
      .getState()
      .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });
    expect(agentHandoffTarget(store.getState())).toBeNull();
  });

  test("the target is frozen, and its type refuses the write first", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

    expect(Object.isFrozen(agentHandoffTarget(store.getState()))).toBe(true);
    refuted<Identical<AgentHandoffTarget, Writable<AgentHandoffTarget>>>(false);
  });
});

describe("the module is a leaf", () => {
  /** Every module a file loads at runtime, itself included, followed through relative imports. */
  const runtimeGraph = (entry: string): string[] => {
    const seen = new Set<string>();
    const queue = [entry];

    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);

      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext);
      for (const statement of source.statements) {
        const erased =
          (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly === true) ||
          (ts.isExportDeclaration(statement) && statement.isTypeOnly);
        const specifier =
          ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
            ? statement.moduleSpecifier
            : undefined;

        if (
          !erased &&
          specifier !== undefined &&
          ts.isStringLiteral(specifier) &&
          specifier.text.startsWith(".")
        ) {
          const target = join(dirname(file), specifier.text.replace(/\.js$/, ".ts"));
          if (existsSync(target)) {
            queue.push(target);
          }
        }
      }
    }

    return [...seen];
  };

  test("it loads no module of this package at runtime, and so no store slice", () => {
    // `@mountaya/studio/agent` reads these and nothing else of the UI store. A value
    // import here is a module, and through it a slice, in the agent entry's graph.
    const leaf = join(import.meta.dirname, "agentSelectors.ts");

    expect(runtimeGraph(leaf)).toEqual([leaf]);
  });

  test("the walk it is held by does follow a runtime import", () => {
    // The control: a walk that followed nothing would pass the case above for any module.
    const store = join(import.meta.dirname, "..", "stores", "uiStore.ts");

    expect(runtimeGraph(store).length).toBeGreaterThan(10);
  });
});

describe("the agent-facing selectors have one address inside the package", () => {
  const SOURCE_ROOT = join(import.meta.dirname, "..", "..");
  const SELECTORS = ["agentHandoffTarget", "selectActiveEditEngine", "selectSuggestionSession"];

  /** Every hand-written module of the package that is no suite, as a path under `src/`. */
  const modules = (directory: string = SOURCE_ROOT): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        return modules(path);
      }

      return /\.ts$/.test(entry.name) && !/\.(?:test|gen)\.ts$/.test(entry.name)
        ? [relative(SOURCE_ROOT, path).split(sep).join("/")]
        : [];
    });

  /**
   * readsThemFromTheStore reports whether a module's text imports or re-exports one of the
   * selectors from the store that assembles every slice, read through the parser.
   */
  const readsThemFromTheStore = (path: string, text: string): boolean => {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext);

    return source.statements.some((statement) => {
      const specifier =
        ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
          ? statement.moduleSpecifier
          : undefined;
      if (
        specifier === undefined ||
        !ts.isStringLiteral(specifier) ||
        !specifier.text.endsWith("stores/uiStore.js")
      ) {
        return false;
      }

      const named = ts.isImportDeclaration(statement)
        ? statement.importClause?.namedBindings
        : ts.isExportDeclaration(statement)
          ? statement.exportClause
          : undefined;

      return (
        named !== undefined &&
        (ts.isNamedImports(named) || ts.isNamedExports(named)) &&
        named.elements.some((element) =>
          SELECTORS.includes((element.propertyName ?? element.name).text),
        )
      );
    });
  };

  test("a module reads them from this leaf, and the root publishes them from it", () => {
    // A handler that reads `selectActiveEditEngine` through the store loads every slice for one
    // function that reads three slots, and puts the store on the path of each entry that
    // reaches the handler.
    const through = modules().filter((path) =>
      readsThemFromTheStore(path, readFileSync(join(SOURCE_ROOT, path), "utf8")),
    );

    expect(through).toEqual([]);

    // The controls: the reader sees both statement kinds, and no other name of the store.
    expect(
      readsThemFromTheStore(
        "probe.ts",
        'import { selectActiveEditEngine } from "../../chrome/stores/uiStore.js";',
      ),
    ).toBe(true);
    expect(
      readsThemFromTheStore(
        "probe.ts",
        'export { agentHandoffTarget, createUiStore } from "./chrome/stores/uiStore.js";',
      ),
    ).toBe(true);
    expect(
      readsThemFromTheStore(
        "probe.ts",
        'import { createUiStore, type UiState } from "../stores/uiStore.js";',
      ),
    ).toBe(false);
    expect(
      readsThemFromTheStore(
        "probe.ts",
        'import { agentHandoffTarget } from "./agentSelectors.js";',
      ),
    ).toBe(false);
  });
});
