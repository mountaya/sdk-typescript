import { ItineraryMap } from "../../../ItineraryMap";
import { ItineraryRoute } from "../../../ItineraryRoute";
import { Providers } from "../../../Providers";

interface ItineraryPageProps {
  /** The route's parameters, which Next hands a page as a promise. */
  readonly params: Promise<{ readonly itineraryId: string }>;
}

/**
 * The route: a Server Component that reads the key, prefetches, and places the Client Components.
 *
 * The key is read here, on the server, at each request, and travels to the browser as a prop.
 * So one variable configures both halves, and the server's client and the browser's hold the
 * same credential by construction.
 */
const ItineraryPage = async ({ params }: ItineraryPageProps) => {
  const { itineraryId } = await params;
  const publishableKey = process.env.MOUNTAYA_PUBLISHABLE_KEY;
  if (publishableKey === undefined) {
    throw new Error("Set MOUNTAYA_PUBLISHABLE_KEY (pk_…) before starting Next.");
  }

  return (
    <Providers publishableKey={publishableKey}>
      <ItineraryRoute itineraryId={itineraryId} publishableKey={publishableKey}>
        <ItineraryMap itineraryId={itineraryId} />
      </ItineraryRoute>
    </Providers>
  );
};

export default ItineraryPage;
