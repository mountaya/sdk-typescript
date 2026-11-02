/**
 * The body a studio write sends, cut to the members its operation declares.
 *
 * Every request body of the contract is closed: a member its schema does not declare is a `400`
 * naming it. A write's params are typed by the generated schema, so a member the compiler sees is
 * refused at the call, but a value assembled at runtime carries whatever its source held: a record
 * read back and spread into an update, a tool input parsed by a schema that keeps unknown keys, a
 * draft that grew a field of its own. Each REST function therefore sends the declared members
 * alone, read off a table its compiler holds to the schema: a table that leaves a member out, or
 * names one the schema does not declare, does not compile.
 */

/**
 * DeclaredFields lists every member one request body declares, each once.
 *
 * `Required` so an optional member is listed as well as a required one: the table is the whole
 * schema, not what a caller usually sends.
 */
export type DeclaredFields<T> = { readonly [K in keyof Required<T>]: true };

/**
 * declaredBody copies the members a body declares out of a value, and nothing else.
 *
 * A member left `undefined` is left out, as a JSON body leaves it out, so the copy compares equal
 * to the value it was cut from wherever that value held no undeclared member.
 *
 * @param value The params the caller handed the write.
 * @param fields The members the operation's body declares.
 * @returns A new object holding the declared members of `value` that are set.
 */
export const declaredBody = <T extends object>(value: T, fields: DeclaredFields<T>): T => {
  const body: Record<string, unknown> = {};
  for (const key of Object.keys(fields)) {
    const member: unknown = Reflect.get(value, key);
    if (Object.hasOwn(value, key) && member !== undefined) {
      body[key] = member;
    }
  }

  // Each member copied is one `value` holds under a name `fields` lists, which `DeclaredFields`
  // holds to the keys of `T`, so the copy is a `T` cut to its declared members.
  return body as T;
};
