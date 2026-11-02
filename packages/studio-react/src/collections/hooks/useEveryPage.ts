import { useEffect } from "react";

/** The members of a listing's read {@link useEveryPage} drives. */
export interface PagedListing {
  readonly fetchNextPage: () => Promise<unknown>;
  readonly hasNextPage: boolean;
  readonly isError: boolean;
  readonly isFetchingNextPage: boolean;
}

/**
 * useEveryPage reads a listing to its last page, one page after the other, for a surface that
 * shows every row at once: a picker offers every collection a reader may file into, and one cut
 * at the first page would hide the rest with nothing to say so.
 *
 * It asks for the next page once the last one has landed, and stops at the page that names no
 * next one and at a page whose read failed, which the listing's own `isError` reports.
 *
 * @param listing The listing's read, as a listing hook of `@mountaya/client-react` answers it.
 */
export const useEveryPage = ({
  fetchNextPage,
  hasNextPage,
  isError,
  isFetchingNextPage,
}: PagedListing): void => {
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) {
      // The read's own state reports a failure; there is nothing to hold here.
      void fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isError, isFetchingNextPage]);
};
