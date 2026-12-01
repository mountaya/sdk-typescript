// The compiler API a build emits declarations with: TypeScript's, whose programs are checked whole
// before a declaration is emitted from them.
//
// The declaration bundler emits one module at a time, in whatever order the bundler asked for them,
// and that has two costs this pays off.
//
// **A type error would be published.** Emitting a module's declarations does not check it, so a
// program that does not compile emits declarations all the same, with `any` where a type failed to
// resolve. A program with an error stops the build here, which is what a compiler asked to emit
// does.
//
// **Two builds of one tree would differ.** A union prints its members in the order the checker
// first met them, so an inferred type printed into a declaration reads one way or another by the
// order the modules were asked for. Checked whole, in the order of their paths, the members are met
// in the same order every time.

"use strict";

const ts = require("@typescript/typescript6");

const byPath = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

/** The errors of a program, its source files read in the order of their paths. */
const errorsOf = (program) => [
  ...program.getOptionsDiagnostics(),
  ...program.getGlobalDiagnostics(),
  ...program
    .getSourceFiles()
    .filter((file) => !file.isDeclarationFile)
    .toSorted((left, right) => byPath(left.fileName, right.fileName))
    .flatMap((file) => [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ]),
];

const createProgram = (options, ...rest) => {
  // The form the declaration bundler calls. The others are the API's own and stay as they are.
  if (rest.length > 0 || Array.isArray(options)) {
    return ts.createProgram(options, ...rest);
  }

  const program = ts.createProgram({
    ...options,
    rootNames: options.rootNames.toSorted(byPath),
  });
  const errors = errorsOf(program).filter(
    ({ category }) => category === ts.DiagnosticCategory.Error,
  );

  if (errors.length > 0) {
    throw new Error(
      `No declaration is emitted from a program with type errors:\n${ts.formatDiagnostics(errors, {
        getCanonicalFileName: (name) => name,
        getCurrentDirectory: () => process.cwd(),
        getNewLine: () => "\n",
      })}`,
    );
  }

  return program;
};

module.exports = { ...ts, createProgram };
