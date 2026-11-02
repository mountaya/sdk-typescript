/**
 * What a library built on the client writes: a method's answer handed on with no return type.
 *
 * A module that emits declarations has to name every type an exported value infers, and it can
 * name a type of this package only by a name an entry point publishes. An answer the entry points
 * publish under no name of its own stops such a module from compiling (TS2883), and its author
 * annotates every export by hand.
 *
 * The module is written from the client it is given and never listed, so an operation the
 * contract adds takes its line the day the client is regenerated. It is plain text because two
 * readers compile it: the suite beside this file, against source, and the `node` leg of
 * `scripts/consumer-install.mjs`, against the declarations a tarball ships. This file holds no
 * syntax Node cannot strip, since that runner imports it as it is.
 */

/**
 * The one member of a client that holds an object and is no namespace: the transport its
 * operations are bound over, whose members are no operations and answer nothing of the contract.
 */
const TRANSPORT_MEMBER = "transport";

/**
 * boundMethodPaths walks a client's namespaces and answers the path of every method they hold,
 * such as `["studio", "itineraries", "getItinerary"]`.
 *
 * A namespace is every member of the client that holds an object, the transport apart, read off
 * the client itself and in the order of their names: a namespace the client gains is walked with
 * no line written here, and two entry points that bind the same operations answer the same paths.
 *
 * @throws where the client holds no namespace or a namespace holds no method, since a module
 *   written from nothing compiles.
 */
export const boundMethodPaths = (client: object): string[][] => {
  const paths: string[][] = [];
  const walk = (holder: object, path: readonly string[]): void => {
    for (const [name, member] of Object.entries(holder)) {
      if (typeof member === "function") {
        paths.push([...path, name]);
      } else if (typeof member === "object" && member !== null) {
        walk(member, [...path, name]);
      }
    }
  };

  let namespaces = 0;
  for (const namespace of Object.keys(client).sort()) {
    const holder: unknown = Reflect.get(client, namespace);
    if (namespace === TRANSPORT_MEMBER || typeof holder !== "object" || holder === null) {
      continue;
    }

    namespaces += 1;
    const before = paths.length;
    walk(holder, [namespace]);

    if (paths.length === before) {
      throw new Error(`The client binds no method under ${namespace}.`);
    }
  }

  if (namespaces === 0) {
    throw new Error("The client holds no namespace.");
  }

  return paths;
};

/**
 * inferredAnswersModule writes the consumer module: one exported function per bound method, which
 * takes the method's own first argument and returns its answer with no annotation.
 *
 * @param specifier The entry point the module imports `Mountaya` from.
 * @param paths The methods to hand on, as {@link boundMethodPaths} answers them.
 */
export const inferredAnswersModule = (
  specifier: string,
  paths: readonly (readonly string[])[],
): string => {
  const lines = [`import type { Mountaya } from "${specifier}";`, ""];

  for (const path of paths) {
    const method = `Mountaya${path.map((name) => `["${name}"]`).join("")}`;
    lines.push(
      `export const ${path.join("_")} = (client: Mountaya, args: Parameters<${method}>[0]) =>`,
      `  client.${path.join(".")}(args);`,
    );
  }

  return `${lines.join("\n")}\n`;
};
