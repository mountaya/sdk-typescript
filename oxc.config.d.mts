import type { UserConfig } from "vite-plus";

/** What the linter is told. */
export const lint: NonNullable<UserConfig["lint"]>;

/** What the formatter is told. */
export const fmt: NonNullable<UserConfig["fmt"]>;
