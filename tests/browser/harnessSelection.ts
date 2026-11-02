/**
 * Which Playwright projects this invocation runs, read from the command line.
 *
 * `webServer` is config-wide (Playwright has no per-project form), so a config that listed
 * every Vite harness would boot each of them even when one project is selected: a dev server
 * per harness, each one seconds of start-up and memory spent on nothing.
 *
 * Reading the selection here lets the config include only the harnesses the selected projects
 * consume. When nothing is selected (a bare `playwright test`, or a run narrowed by file path
 * and not by project) the selection is empty and every harness is booted, because the command
 * line alone does not say which projects a path filter reaches.
 *
 * The flag is read as Playwright reads it, so the two never select differently: a name written
 * with an equals sign is one name, every argument after a bare `--project` is a name up to the
 * next option, a name is matched without regard to case, and `*` stands for any run of
 * characters.
 */

const PROJECT_FLAG = "--project";

/**
 * The project names passed through `--project`, as they are written. Empty when none were given.
 *
 * @param argv The command line. Left out, the process's own.
 */
export const selectedProjects = (argv: readonly string[] = process.argv): ReadonlySet<string> => {
  const selected = new Set<string>();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }

    // `--` ends option parsing; everything after it is a positional file filter.
    if (arg === "--") {
      break;
    }

    if (arg.startsWith(`${PROJECT_FLAG}=`)) {
      const value = arg.slice(PROJECT_FLAG.length + 1);
      if (value !== "") {
        selected.add(value);
      }

      continue;
    }

    if (arg === PROJECT_FLAG) {
      // The flag takes every argument that follows it, up to the next option. With none, or
      // with an option straight after it, it names nothing.
      for (let next = argv[index + 1]; next !== undefined && !next.startsWith("-"); ) {
        selected.add(next);
        index += 1;
        next = argv[index + 1];
      }
    }
  }

  return selected;
};

/** Reads a name of the selection as the pattern Playwright matches a project's name with. */
const patternOf = (name: string): RegExp =>
  new RegExp(
    `^${name
      .toLocaleLowerCase()
      .split("*")
      .map((literal) => literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  );

/**
 * Whether a project will run, given the selection. An empty selection means "everything", which
 * is Playwright's own reading of a bare `playwright test`.
 *
 * @param selection The names {@link selectedProjects} answers.
 * @param project The name of a project of the configuration.
 */
export const willRunProject = (selection: ReadonlySet<string>, project: string): boolean =>
  selection.size === 0 ||
  [...selection].some((name) => patternOf(name).test(project.toLocaleLowerCase()));
