/**
 * Side-effect stylesheet imports, declared so the type gate can see them.
 *
 * One harness mounts published React elements, and those elements are positioned by this
 * family's own stylesheet: an absolutely-placed label with no rule behind it sits at the origin
 * along with every other one, which is a measurement of nothing dressed as a layout. Vite
 * resolves `@mountaya/elements-react/styles.css` and injects it; `tsc` has no loader for a
 * stylesheet and needs telling that the specifier is a module at all.
 *
 * Declared with no shape on purpose. The import is for its effect, nothing reads a binding off
 * it, and giving it a `default` would invite one.
 */
declare module "*.css";
