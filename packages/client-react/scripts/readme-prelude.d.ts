/**
 * Ambient scope for the README's snippets, compiled alongside them by
 * scripts/check/readme/check-readme-snippets.mjs. Nothing else reads this file.
 *
 * A README is a sequence of excerpts, and an excerpt names things the page established
 * earlier: the hooks imported in the fence above, the query client from the setup.
 * Rewriting each fence into a program that declares all of them would cost the reader far
 * more than it costs the gate, so they are declared here instead.
 *
 * Every type below is read out of this package's real exports, or out of the two peers it
 * already declares. Widening any of them to `any` would leave the gate green on exactly
 * the mistakes it exists to catch: an `error` typed `any` narrows to anything.
 */

type ReadmeHooks = typeof import("@mountaya/client-react");
type ReadmeNode = import("react").ReactNode;

/** Hooks imported once at the top of the page and used in several fences below. */
declare const useMountayaQuery: ReadmeHooks["useMountayaQuery"];
declare const useMountayaKeys: ReadmeHooks["useMountayaKeys"];

/** The error a query hands back: `MountayaError`, the family every query hook reports. */
declare const error: import("@mountaya/client").MountayaError;

/** The two subclasses the narrowing fence tests for, imported from the client package. */
declare const MountayaBillingError: typeof import("@mountaya/client").MountayaBillingError;
declare const MountayaForbiddenError: typeof import("@mountaya/client").MountayaForbiddenError;

/** The reader's own TanStack client and publishable key. */
declare const queryClient: import("@tanstack/react-query").QueryClient;
declare const publishableKey: import("@mountaya/client").PublishableCredential["publishableKey"];

/** The itinerary a fence reads outside a component of its own, by id. */
declare const itineraryId: string;

/**
 * The reader's own components. `message` is typed so the fence's optional chain is checked. One
 * notice says the key may not make the call, and the other states a fact about the organization's
 * agreement, which the host links to its own contact page.
 */
declare const Spinner: () => ReadmeNode;
declare const ErrorBanner: (props: { readonly message?: string }) => ReadmeNode;
declare const AgreementNotice: () => ReadmeNode;
declare const AccessNotice: () => ReadmeNode;
