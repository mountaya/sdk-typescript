import type { UserConfig } from "vite-plus";

type Pack = NonNullable<UserConfig["pack"]>;

/** A package's `pack` block, for its `vite.config.ts`. */
export function packConfig(options: {
  /** The package's directory. */
  readonly directory: string;
  /** Each entry's output path and its source. */
  readonly entry: Readonly<Record<string, string>>;
  /** Whether no external has effects when it loads, so that a file loads only those it reads. */
  readonly inertExternals?: boolean;
  /** The formats whose entries share no chunk. */
  readonly selfContained?: readonly ("cjs" | "esm")[];
}): Pack;
