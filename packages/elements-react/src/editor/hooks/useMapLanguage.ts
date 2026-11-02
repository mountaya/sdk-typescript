import { useEffect } from "react";

import type { MapClient } from "@mountaya/elements/map-client";
import { clampMapLanguage } from "@mountaya/elements/style";

/**
 * useMapLanguage writes the base map's label language through `client.setMapLanguage`, and
 * writes it again whenever the client or the resolved language changes.
 *
 * `language` is resolved through `clampMapLanguage`: its primary subtag (`fr-CH` labels in
 * French), and English where the tiles carry no labels in it. A client that is null writes
 * nothing, so the hook is mounted before the map is ready and takes effect once it is.
 *
 * @param client The client `<EditorMapView>` or `<ViewerMapView>` handed out, or null before it
 *   has.
 * @param language A BCP 47 tag, or `undefined` for English.
 *
 * @example
 * ```tsx
 * import type { MapClient } from "@mountaya/elements/map-client";
 * import { useMapLanguage } from "@mountaya/elements-react/editor";
 *
 * const useReaderLanguage = (client: MapClient | null, readerLanguage: string): void => {
 *   useMapLanguage(client, readerLanguage);
 * };
 * ```
 */
export const useMapLanguage = (client: MapClient | null, language: string | undefined): void => {
  const resolved = clampMapLanguage(language);

  useEffect(() => {
    if (!client) {
      return;
    }

    client.setMapLanguage(resolved);
  }, [client, resolved]);
};
