// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";

import { useMapLanguage } from "./useMapLanguage.js";

// A fake client that records only the languages setMapLanguage is called with; the hook touches no
// other command, so the rest of the surface is omitted and the value is cast through unknown the
// same way the map's own suites fake a map.
const fakeClient = (languages: string[]): MapClient =>
  ({
    setMapLanguage: (language: string) => {
      languages.push(language);
    },
  }) as unknown as MapClient;

test("setMapLanguage is called with the given language once a client is live", () => {
  const languages: string[] = [];

  renderHook(() => useMapLanguage(fakeClient(languages), "fr"));

  expect(languages).toEqual(["fr"]);
});

test("a language change re-pushes the new language to the client", () => {
  const languages: string[] = [];
  const client = fakeClient(languages);

  const { rerender } = renderHook(
    ({ language }: { language: string | undefined }) => useMapLanguage(client, language),
    { initialProps: { language: "fr" as string | undefined } },
  );

  // The host reflects a preferences change onto the hook; the hook reflects it onto the map
  // without any read of its own.
  rerender({ language: "ja" });

  expect(languages).toEqual(["fr", "ja"]);
});

test("a missing language falls back to en", () => {
  const languages: string[] = [];

  renderHook(() => useMapLanguage(fakeClient(languages), undefined));

  // The host drops an unrecognized language before it reaches here, so an absent language is
  // the reachable case; it clamps to the default.
  expect(languages).toEqual(["en"]);
});

test("a null client defers the language push until a client is provided", () => {
  const languages: string[] = [];

  const { rerender } = renderHook(
    ({ client }: { client: MapClient | null }) => useMapLanguage(client, "de"),
    { initialProps: { client: null as MapClient | null } },
  );

  // With no client the hook holds the push; nothing is sent.
  expect(languages).toEqual([]);

  rerender({ client: fakeClient(languages) });

  // Once a client arrives the clamped language is pushed.
  expect(languages).toEqual(["de"]);
});
