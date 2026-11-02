import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { Mountaya } from "@mountaya/client";
import { itineraryQueryOptions } from "@mountaya/client-react/query";

interface ItineraryRouteProps {
  readonly children: ReactNode;
  readonly itineraryId: string;
  readonly publishableKey: string;
}

/**
 * A Server Component: it reads the itinerary before the page is sent, and hands what it read to
 * the Client Components beneath it.
 */
export const ItineraryRoute = async ({
  children,
  itineraryId,
  publishableKey,
}: ItineraryRouteProps) => {
  // One query client per request, so nothing one visitor read is served to another.
  const queryClient = new QueryClient();
  // The credential the browser's client holds. Its scope is part of the key the read is cached
  // under, so the component that renders it looks up the entry this writes.
  const mountaya = new Mountaya({ credential: { publishableKey } });

  await queryClient.prefetchQuery(itineraryQueryOptions(mountaya, itineraryId));

  return <HydrationBoundary state={dehydrate(queryClient)}>{children}</HydrationBoundary>;
};
