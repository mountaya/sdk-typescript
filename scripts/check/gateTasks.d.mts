import type { UserConfig } from "vite-plus";

/** The tasks of the package at `directory`, for the `run.tasks` of its `vite.config.ts`. */
export function gateTasks(directory: string): NonNullable<NonNullable<UserConfig["run"]>["tasks"]>;
