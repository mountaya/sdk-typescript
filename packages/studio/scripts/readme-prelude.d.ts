/**
 * Ambient scope for the README's snippets, compiled alongside them by
 * scripts/check/readme/check-readme-snippets.mjs. Nothing else reads this file.
 *
 * A README is a sequence of excerpts, and an excerpt names things the page established earlier:
 * the bus from the first fence, the context every handler is dispatched with. Rewriting each
 * fence into a program that declares all of them would cost the reader far more than it costs
 * the gate, so they are declared here instead.
 *
 * Every type below is read out of this package's real exports. Widening any of them to `any`
 * would leave the gate green on exactly the mistakes it exists to catch.
 */

/**
 * The bus is typed by the studio's inputs and outputs by name. The page's own augmentation of the
 * two registries would bind them too, and a snippet's types may not depend on which fence the
 * compiler happens to have read.
 */
type ReadmeBus = import("@mountaya/studio").ToolBus<
  import("@mountaya/studio").StudioToolContext,
  import("@mountaya/studio").StudioToolInputs,
  import("@mountaya/studio").StudioToolOutputs
>;

/** The tool bus the first fence creates, which every later snippet is written as holding. */
declare const bus: ReadmeBus;

/** The execution context every dispatch carries: the client, the stores, the viewer, the seams. */
declare const ctx: import("@mountaya/studio").StudioToolContext;

/** The store the studio's surfaces read, as `createUiStore()` returns it. */
declare const store: import("@mountaya/studio").UiStoreApi;
