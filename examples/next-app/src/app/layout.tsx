import type { Metadata } from "next";
import type { ReactNode } from "react";

import "@mountaya/elements-react/styles.css";

/** The document's title, which Next reads from this export. */
export const metadata: Metadata = { title: "Mountaya: an itinerary, prefetched on the server" };

/**
 * The root layout: the document, and the one stylesheet.
 *
 * `@mountaya/elements-react/styles.css` carries the renderer's rules and then the elements' own,
 * so it is the only stylesheet import of the application, made once, where every route passes.
 *
 * A default export because Next reads a layout and a page from one. Every other module of this
 * application exports by name.
 */
const RootLayout = ({ children }: { readonly children: ReactNode }) => (
  <html lang="en">
    <body style={{ margin: 0 }}>{children}</body>
  </html>
);

export default RootLayout;
