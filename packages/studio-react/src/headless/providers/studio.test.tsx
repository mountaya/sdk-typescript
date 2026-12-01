// @vitest-environment happy-dom

import { dirname, join } from "node:path";

import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import ts from "@typescript/typescript6";
import { memo, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  type StudioToolContext,
  type StudioToolInputs,
  type ToolCapability,
} from "@mountaya/studio";
import { memoryStudioStorage } from "@mountaya/studio/seams";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { useStudioDispatch } from "../hooks/useStudioDispatch.js";
import { useUiStore } from "../hooks/useUiStore.js";
import {
  type StudioContextValue,
  StudioProvider,
  type StudioProviderProps,
  useCapability,
  useStudioContext,
  useStudioDensity,
  useStudioLanguages,
  useStudioStrings,
  useStudioTokens,
} from "./studio.js";

/**
 * The provider's own contract, apart from the seams and the strings, which have a suite each:
 * how the context types the bus it carries, what a host compiling with
 * `exactOptionalPropertyTypes` may hand it, and the two values it derives from a prop.
 */

afterEach(cleanup);

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Whether two types are one type, by the compiler's identity and not by mutual assignability. */
type Same<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2 ? true : false;

/** The `ok` arm of an answer, which is where its data is. */
type Answered<TResult> = Extract<TResult, { ok: true }>;

/** A verb of the studio with an answer of this suite's own, so no contract moves the probe. */
interface ContextProbeOutputs {
  "studio.itinerary.rename": { renamed: boolean };
}

/** The bus a context holds when its reader names an outputs map, and when it names none. */
type ContextBusOver<TOutputs extends object> = NonNullable<
  StudioContextValue<StudioToolContext, StudioToolInputs, TOutputs>["bus"]
>;
type ContextBusUnstated = NonNullable<
  StudioContextValue<StudioToolContext, StudioToolInputs>["bus"]
>;

/** A rename through the context's bus, read by the outputs map the reader named. */
const renameThrough = (bus: ContextBusOver<ContextProbeOutputs>, context: StudioToolContext) =>
  bus.dispatch(context, "studio.itinerary.rename", { itineraryId: "i1", name: "Col du Bonhomme" });

/** The same rename through a context read with no outputs map. */
const renameUnstated = (bus: ContextBusUnstated, context: StudioToolContext) =>
  bus.dispatch(context, "studio.itinerary.rename", { itineraryId: "i1", name: "Col du Bonhomme" });

test("a context read with an outputs map answers each verb's own data from its bus", () => {
  type Renamed = Answered<Awaited<ReturnType<typeof renameThrough>>>;
  type Unstated = Answered<Awaited<ReturnType<typeof renameUnstated>>>;

  // The control: a reader that names no outputs map reads `unknown`, as a host with no
  // augmentation does.
  held<Same<Unstated["data"], unknown>>(true);
  refuted<Same<Renamed["data"], unknown>>(false);

  held<Same<Renamed["data"], { renamed: boolean }>>(true);

  // The hook hands the same map through, so a reader takes the typed bus off it as it stands.
  const Reader = () => {
    const { bus } = useStudioContext<StudioToolContext, StudioToolInputs, ContextProbeOutputs>();
    held<Same<typeof bus, ContextBusOver<ContextProbeOutputs> | null>>(true);

    return <span data-testid="bus">{bus === null ? "none" : "held"}</span>;
  };

  render(<Reader />);

  expect(screen.getByTestId("bus").textContent).toBe("none");
});

describe("the provider's props, as a consumer under exactOptionalPropertyTypes writes them", () => {
  /**
   * exactDiagnosticsOf type-checks `lines` as a module beside this suite, under the options the
   * package's suites are checked with and `exactOptionalPropertyTypes` on, and answers each
   * diagnostic by its code and the text it underlines.
   *
   * A conditional-type probe cannot stand in for it: the flag changes what an assignment of
   * `undefined` to an optional member means, and `extends` reads the member's declared type.
   */
  const exactDiagnosticsOf = (
    lines: readonly string[],
  ): ReadonlyArray<{ at: string; code: number }> => {
    const configPath = join(import.meta.dirname, "../../../tsconfig.test.json");
    const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
    if (error !== undefined) {
      throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
    }

    const options = {
      ...ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath)).options,
      exactOptionalPropertyTypes: true,
    };
    const path = join(import.meta.dirname, "studio.judged.ts");
    const text = lines.join("\n");

    // The module exists nowhere but here: the host answers for it, and reads every other file
    // from disk.
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile } = host;
    host.fileExists = (file) => file === path || fileExists(file);
    host.readFile = (file) => (file === path ? text : readFile(file));

    const program = ts.createProgram({ host, options, rootNames: [path] });
    const module = program.getSourceFile(path);
    if (module === undefined) {
      throw new Error("the judged module was not read");
    }

    return [
      ...program.getSyntacticDiagnostics(module),
      ...program.getSemanticDiagnostics(module),
    ].map((diagnostic) => ({
      at: text.slice(diagnostic.start ?? 0, (diagnostic.start ?? 0) + (diagnostic.length ?? 0)),
      code: diagnostic.code,
    }));
  };

  test("a bus takes an observe written as undefined, and a seam override a member written so", () => {
    // Typed `Partial<ToolBusObserve>` and `Partial<StudioSeams>`, each line is TS2375 for a
    // consumer compiling with the flag, against a declaration they cannot edit.
    expect(
      exactDiagnosticsOf([
        'import type { ToolBusContext, ToolBusDispatch, ToolDispatchObserver } from "@mountaya/studio";',
        'import type { Clock, StudioStorage } from "@mountaya/studio/seams";',
        'import type { StudioContextValue, StudioProviderDataConfig, StudioSeamOverrides } from "./studio.js";',
        "declare const slice: ToolBusDispatch<ToolBusContext>;",
        "declare const observe: ((observer: ToolDispatchObserver) => () => void) | undefined;",
        "declare const clock: Clock | undefined;",
        "declare const storage: StudioStorage | undefined;",
        "export const data: StudioProviderDataConfig = { bus: { ...slice, observe } };",
        'export const held: StudioContextValue["bus"] = { ...slice, observe };',
        "export const seams: StudioSeamOverrides = { clock, storage };",
      ]),
    ).toEqual([]);
  }, 120_000);

  test("a seam override still refuses a member the studio has no seam for", () => {
    expect(
      exactDiagnosticsOf([
        'import type { StudioSeamOverrides } from "./studio.js";',
        "export const seams: StudioSeamOverrides = { telemetry: undefined };",
        "export const clocked: StudioSeamOverrides = { clock: 12 };",
      ]).map(({ at }) => at),
    ).toEqual(["telemetry", "clock"]);
  }, 120_000);
});

/** Renders whether the studio above it holds the editor's capability. */
const EditorGrant = (): ReactNode => (
  <span data-testid="grant">{useCapability("editor") ? "granted" : "withheld"}</span>
);

test("capabilities handed as one iterator are held across every render of the provider", () => {
  // What `useMemo(() => grants.values(), [grants])` hands a host: an iterator, which yields its
  // members once. Read again on the second render it is empty, and a provider that reads it
  // there holds no capability.
  const once = new Set<ToolCapability>(["editor"]).values();
  const tree = (label: string): ReactNode => (
    <StudioProvider data={{ capabilities: once }}>
      <EditorGrant />
      <span>{label}</span>
    </StudioProvider>
  );

  const view = render(tree("first"));
  expect(screen.getByTestId("grant").textContent).toBe("granted");

  view.rerender(tree("second"));
  expect(screen.getByTestId("grant").textContent).toBe("granted");
});

test("capabilities handed as a collection follow its members from one render to the next", () => {
  // The control for the case above: a set a host mutates in place and hands again is read again.
  const grants = new Set<ToolCapability>();
  const tree = (label: string): ReactNode => (
    <StudioProvider data={{ capabilities: grants }}>
      <EditorGrant />
      <span>{label}</span>
    </StudioProvider>
  );

  const view = render(tree("first"));
  expect(screen.getByTestId("grant").textContent).toBe("withheld");

  grants.add("editor");
  view.rerender(tree("second"));
  expect(screen.getByTestId("grant").textContent).toBe("granted");
});

/**
 * The objects `useStudioTokens` may answer for one token set: one.
 *
 * A surface hands the answer to a memoized element as `style`, so a new object per call renders
 * that element with its parent on every render of the studio.
 */
const TOKEN_IDENTITY_BUDGET = 1;

test("hot-path budget token-identity: useStudioTokens answers at most TOKEN_IDENTITY_BUDGET objects per token set", () => {
  const seen: Record<string, string>[] = [];
  const Reader = ({ label }: { readonly label: string }): ReactNode => {
    seen.push(useStudioTokens());

    return <span>{label}</span>;
  };
  const tokens = { "--mtya-accent": "#e9501e" } as const;
  const tree = (label: string, held: typeof tokens | { "--mtya-accent": string }): ReactNode => (
    <StudioProvider appearance={{ tokens: held }}>
      <Reader label={label} />
    </StudioProvider>
  );

  const view = render(tree("first", tokens));
  view.rerender(tree("second", tokens));

  // A memoized element handed the answer as `style` renders again only when a token moved.
  expect(seen).toHaveLength(2);
  expect(new Set(seen).size).toBeLessThanOrEqual(TOKEN_IDENTITY_BUDGET);
  expect(seen[0]).toEqual({ "--mtya-accent": "#e9501e" });

  view.rerender(tree("third", { "--mtya-accent": "#0b7285" }));
  expect(seen[2]).not.toBe(seen[0]);
  expect(seen[2]).toEqual({ "--mtya-accent": "#0b7285" });
});

test("useStudioTokens answers one empty object where a host declared no token", () => {
  const seen: Record<string, string>[] = [];
  const Reader = ({ label }: { readonly label: string }): ReactNode => {
    seen.push(useStudioTokens());

    return <span>{label}</span>;
  };

  const view = render(
    <StudioProvider>
      <Reader label="first" />
    </StudioProvider>,
  );
  view.rerender(
    <StudioProvider>
      <Reader label="second" />
    </StudioProvider>,
  );

  expect(seen[1]).toBe(seen[0]);
  expect(seen[0]).toEqual({});
});

/** What a host states on the provider, without the children a render adds. */
type StatedProviderProps = Omit<StudioProviderProps, "children">;

/**
 * Renders a reader under a provider whose props the test restates between renders.
 *
 * Each render hands the provider the props `restate` built last, so a case writes the object
 * literals a host's component body writes: new on every render, and equal or not by content.
 */
const underRestatedProvider = <TRead,>(read: () => TRead, restate: () => StatedProviderProps) =>
  renderHook(read, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider {...restate()}>{children}</StudioProvider>
    ),
  });

describe("the languages a studio's pickers offer", () => {
  test("are the codes a host names, in its order, each labelled by its endonym", () => {
    // The label beside a code is a fact about the language, so a host names codes and no labels:
    // two pickers cannot disagree about what `fr` is called.
    const { result } = underRestatedProvider(useStudioLanguages, () => ({
      i18n: { languages: ["fr", "de", "ja"] },
    }));

    expect(result.current).toEqual([
      { label: "Français", value: "fr" },
      { label: "Deutsch", value: "de" },
      { label: "日本語", value: "ja" },
    ]);
  });

  test("keep one list for as long as the codes stand, whatever array states them", () => {
    let codes: readonly ("de" | "en" | "fr")[] = ["fr", "en"];
    const { rerender, result } = underRestatedProvider(useStudioLanguages, () => ({
      // An inline literal in a host's render: a new array every time.
      i18n: { languages: [...codes] },
    }));
    const first = result.current;

    rerender();
    expect(result.current).toBe(first);

    codes = ["fr", "de"];
    rerender();
    expect(result.current).not.toBe(first);
    expect(result.current.map(({ value }) => value)).toEqual(["fr", "de"]);
  });

  test("are none for an empty list, and English with each language handed over for no list", () => {
    // English is the one language built in, so a studio handed no translation offers it alone.
    const builtIn = renderHook(useStudioLanguages).result.current;
    expect(builtIn).toEqual([{ label: "English", value: "en" }]);

    const unstated = underRestatedProvider(useStudioLanguages, () => ({}));
    expect(unstated.result.current).toEqual(builtIn);

    const handedOver = underRestatedProvider(useStudioLanguages, () => ({
      i18n: { studioTranslations },
    }));
    expect(handedOver.result.current.map(({ value }) => value)).toEqual(["en", "fr"]);

    // A host that names no language offers none. Reading an empty list as an omitted one would
    // put every shipped language back in the picker of a studio that withdrew them.
    const emptied = underRestatedProvider(useStudioLanguages, () => ({ i18n: { languages: [] } }));
    expect(emptied.result.current).toEqual([]);
  });
});

describe("the context value", () => {
  /** A store one test holds across its renders, as a host holds its own. */
  const heldStore = createUiStore();

  test("keeps its identity across a render of the provider that states the same things again", () => {
    // Every surface of the studio reads this object, so a new one per render of the host renders
    // all of them. The groups, the capability set and the language list are restated as new
    // objects here, as a component body restates them, with equal members.
    const { rerender, result } = underRestatedProvider(useStudioContext, () => ({
      appearance: { density: "comfortable" },
      data: { capabilities: new Set<ToolCapability>(["editor"]), store: heldStore },
      i18n: { language: "fr", languages: ["fr", "en"], studioTranslations },
    }));
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
    expect(result.current.store).toBe(heldStore);
    expect(result.current.density).toBe("comfortable");
  });

  test("keeps its identity across renders that restate the same tokens and the same seams inline", () => {
    // `appearance={{ tokens: { … } }}` and `behavior={{ seams: { storage } }}` are written in
    // the JSX, a new object each at every render of the host, with the same members.
    const storage = memoryStudioStorage();
    const { rerender, result } = underRestatedProvider(useStudioContext, () => ({
      appearance: { tokens: { "--mtya-accent": "#e9501e" } },
      behavior: { seams: { storage } },
      data: { store: heldStore },
    }));
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
    expect(result.current.seams.storage).toBe(storage);
    expect(result.current.tokens).toEqual({ "--mtya-accent": "#e9501e" });
  });

  test("is a new object once a token moved", () => {
    // The control for the case above, on a member written inline.
    let accent = "#e9501e";
    const { rerender, result } = underRestatedProvider(useStudioContext, () => ({
      appearance: { tokens: { "--mtya-accent": accent } },
      data: { store: heldStore },
    }));
    const first = result.current;

    accent = "#0b7285";
    rerender();

    expect(result.current).not.toBe(first);
    expect(result.current.tokens).toEqual({ "--mtya-accent": "#0b7285" });
  });

  test("is a new object once a member moved", () => {
    // The control for the case above: the identity follows the members and is no constant.
    let density: "comfortable" | "compact" = "comfortable";
    const { rerender, result } = underRestatedProvider(useStudioContext, () => ({
      appearance: { density },
      data: { store: heldStore },
    }));
    const first = result.current;

    density = "compact";
    rerender();

    expect(result.current).not.toBe(first);
    expect(result.current.density).toBe("compact");
  });
});

describe("what each reader of the studio renders for", () => {
  /** How many times each memoized reader below has rendered. */
  const renders = { capability: 0, config: 0, store: 0, words: 0 };

  const StoreReader = memo((): ReactNode => {
    renders.store += 1;

    return <span>{String(useUiStore((state) => state.agentDriving))}</span>;
  });
  const WordsReader = memo((): ReactNode => {
    renders.words += 1;

    return <span>{useStudioStrings().failure.canceled}</span>;
  });
  const CapabilityReader = memo((): ReactNode => {
    renders.capability += 1;

    return <span>{String(useCapability("editor"))}</span>;
  });
  const ConfigReader = memo((): ReactNode => {
    renders.config += 1;

    return <span>{useStudioDensity()}</span>;
  });

  /** One element across every render of the host, so `memo` alone decides what renders. */
  const readers = (
    <>
      <StoreReader />
      <WordsReader />
      <CapabilityReader />
      <ConfigReader />
    </>
  );

  /** A host whose body restates its provider's props at each render, as a component does. */
  const Host = ({
    restate,
  }: {
    readonly restate: () => StatedProviderProps;
    readonly tick: number;
  }) => <StudioProvider {...restate()}>{readers}</StudioProvider>;

  /** Renders the host `times` times, and answers how often each reader rendered. */
  const renderHost = (times: number, restate: () => StatedProviderProps) => {
    renders.capability = 0;
    renders.config = 0;
    renders.store = 0;
    renders.words = 0;
    const view = render(<Host restate={restate} tick={0} />);
    for (let tick = 1; tick < times; tick += 1) {
      view.rerender(<Host restate={restate} tick={tick} />);
    }

    return { ...renders };
  };

  const heldStore = createUiStore();
  const location = (): string => "/";
  const navigate = (): void => {};

  test("every reader, a reader of the config among them, renders once across restated navigation and a header", () => {
    // `behavior={{ navigation: { location, navigate } }}` and `appearance={{ header: { … } }}` are
    // written in the JSX, new at every render of the host, over members declared once.
    const counted = renderHost(5, () => ({
      appearance: { header: { title: "Acme" } },
      behavior: { navigation: { location, navigate } },
      data: { capabilities: ["editor"], store: heldStore },
    }));

    expect(counted).toEqual({ capability: 1, config: 1, store: 1, words: 1 });
  });

  test("a store and a words reader render once across a tool context rebuilt over the same store", () => {
    // A host rebuilds its tool context when the viewer, the cache or the url seam moves, and the
    // store it carries stays the same instance.
    const bus = studioToolBus();
    const counted = renderHost(3, () => ({
      data: { bus, context: fakeStudioToolContext({ bus, ui: heldStore }), store: heldStore },
    }));

    expect(counted.store).toBe(1);
    expect(counted.words).toBe(1);
    expect(counted.capability).toBe(1);
  });

  test("a capability reader renders again once a grant moved", () => {
    // The control: what a reader reads still reaches it.
    let grants: ToolCapability[] = ["editor"];
    renders.capability = 0;
    const restate = () => ({ data: { capabilities: [...grants], store: heldStore } });
    const view = render(<Host restate={restate} tick={0} />);
    grants = [];
    view.rerender(<Host restate={restate} tick={1} />);

    expect(renders.capability).toBe(2);
    expect(view.container.textContent).toContain("false");
  });

  test("useStudioDispatch answers one dispatch across a rebuilt tool context, run on the latest", async () => {
    const bus = studioToolBus();
    const heard: StudioToolContext[] = [];
    const listening = {
      dispatch: bus.dispatch.bind(bus),
      dispatchUnsafe: (context: StudioToolContext, name: string, input: unknown) => {
        heard.push(context);

        return bus.dispatchUnsafe(context, name, input);
      },
    };
    let context = fakeStudioToolContext({ bus, ui: heldStore });
    const { rerender, result } = renderHook(() => useStudioDispatch().dispatch, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioProvider data={{ bus: listening, context, store: heldStore }}>
          {children}
        </StudioProvider>
      ),
    });
    const first = result.current;

    context = fakeStudioToolContext({ bus, ui: heldStore });
    rerender();

    expect(result.current).toBe(first);

    const spy = vi.spyOn(listening, "dispatch");
    await act(() => first("studio.alert.dismiss", {}));

    expect(spy.mock.calls[0]?.[0]).toBe(context);
    expect(heard).toEqual([]);
  });
});
