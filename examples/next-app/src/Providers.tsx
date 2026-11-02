"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { Mountaya } from "@mountaya/client/browser";
import { MountayaProvider } from "@mountaya/client-react";

interface ProvidersProps {
  readonly children: ReactNode;
  /** The key the server read from its environment. A publishable key is safe in a browser. */
  readonly publishableKey: string;
}

/**
 * The query cache and the browser's client, for every Client Component beneath.
 *
 * Both are built once per mount and kept in state. The client holds the same publishable key as
 * the one the server prefetches with, which is what makes the two write and read one cache
 * entry: the credential's scope is part of every query key.
 */
export const Providers = ({ children, publishableKey }: ProvidersProps) => {
  const [queryClient] = useState(() => new QueryClient());
  const [mountaya] = useState(() => new Mountaya({ credential: { publishableKey } }));

  return (
    <QueryClientProvider client={queryClient}>
      <MountayaProvider client={mountaya}>{children}</MountayaProvider>
    </QueryClientProvider>
  );
};
