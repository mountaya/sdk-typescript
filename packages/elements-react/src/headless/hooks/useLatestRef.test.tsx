import { act, cleanup, render, renderHook } from "@testing-library/react";
import { type RefObject, Suspense, startTransition, useState } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { useLatestRef } from "./useLatestRef.js";

afterEach(cleanup);

test("carries the value on the first render", () => {
  const { result } = renderHook(() => useLatestRef("first"));

  expect(result.current.current).toBe("first");
});

test("a closure built once reads the latest value", () => {
  const { rerender, result } = renderHook(({ value }) => useLatestRef(value), {
    initialProps: { value: "first" },
  });

  // The seam is built from the FIRST render's ref and never rebuilt, which is
  // exactly how a session observer or a conversation host holds it.
  const ref = result.current;
  const read = (): string => ref.current;

  rerender({ value: "second" });

  expect(read()).toBe("second");
});

test("keeps one ref identity across renders", () => {
  const { rerender, result } = renderHook(({ value }) => useLatestRef(value), {
    initialProps: { value: 1 },
  });

  const first = result.current;
  rerender({ value: 2 });

  // A stable identity is what lets a memoized callback read the ref without
  // listing the value it mirrors as a dependency.
  expect(result.current).toBe(first);
});

test("leaves the committed value in place when a render is thrown away", async () => {
  // A transition whose render suspends is never committed: the UI on screen is still the one
  // the earlier value drew, so a handler fired against it reads that value.
  const seen: { ref: RefObject<string> | null } = { ref: null };
  let suspend = false;
  const never = new Promise<never>(() => {});

  const Suspends = () => {
    if (suspend) {
      throw never;
    }

    return null;
  };

  const Reader = ({ value }: { readonly value: string }) => {
    seen.ref = useLatestRef(value);

    return (
      <Suspense fallback={null}>
        <Suspends />
      </Suspense>
    );
  };

  const Host = () => {
    const [value, setValue] = useState("committed");

    return (
      <>
        <button
          onClick={() => {
            suspend = true;
            startTransition(() => setValue("discarded"));
          }}
          type="button"
        >
          change
        </button>
        <Reader value={value} />
      </>
    );
  };

  const view = render(<Host />);

  await act(async () => {
    view.getByRole("button", { name: "change" }).click();
  });

  expect(seen.ref?.current).toBe("committed");
});
