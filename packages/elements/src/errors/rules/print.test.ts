import { describe, expect, test } from "vite-plus/test";

import { PRINT_LENGTH_MAX, printValue } from "./print.js";

describe("printValue", () => {
  test("writes a number as JavaScript prints it, NaN and the infinities included", () => {
    expect(printValue(12.5)).toBe("12.5");
    expect(printValue(-0)).toBe("0");
    expect(printValue(Number.NaN)).toBe("NaN");
    expect(printValue(Number.POSITIVE_INFINITY)).toBe("Infinity");
    expect(printValue(Number.NEGATIVE_INFINITY)).toBe("-Infinity");
  });

  test("writes undefined and null by name, and a string in quotes", () => {
    expect(printValue(undefined)).toBe("undefined");
    expect(printValue(null)).toBe("null");
    expect(printValue('a "quoted" word')).toBe('"a \\"quoted\\" word"');
    expect(printValue(true)).toBe("true");
  });

  test("writes an object as JSON, with NaN and the infinities spelled out where JSON writes null", () => {
    expect(printValue([Number.NaN, 45, 6, 46])).toBe("[NaN,45,6,46]");
    expect(printValue({ bottom: Number.NEGATIVE_INFINITY, top: 4 })).toBe(
      '{"bottom":-Infinity,"top":4}',
    );
    expect(
      printValue([
        [6, 45],
        [7, Number.POSITIVE_INFINITY],
      ]),
    ).toBe("[[6,45],[7,Infinity]]");
  });

  test("leaves a string that spells NaN or Infinity in its quotes", () => {
    expect(printValue(["NaN", "Infinity"])).toBe('["NaN","Infinity"]');
  });

  test("writes the values JSON refuses or leaves out", () => {
    expect(printValue(12n)).toBe("12n");
    expect(printValue({ count: 12n })).toBe('{"count":12n}');
    expect(printValue(Symbol("trail"))).toBe("Symbol(trail)");
    expect(printValue(() => undefined)).toBe("a function");
    expect(printValue({ read: () => undefined, stop: Symbol("s") })).toBe(
      '{"read":a function,"stop":Symbol(s)}',
    );
  });

  test("writes an object that holds itself, once", () => {
    const ring: { name: string; self?: unknown } = { name: "ring" };
    ring.self = ring;

    expect(printValue(ring)).toBe('{"name":"ring","self":a value that holds itself}');
  });

  test("never throws: a value no string can be made of is named for what it is", () => {
    const bare: object = Object.create(null);
    const hostile = {
      toJSON: (): never => {
        throw new Error("no JSON of me");
      },
      toString: (): never => {
        throw new Error("no string of me");
      },
    };
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();

    expect(printValue(bare)).toBe("{}");
    expect(printValue(hostile)).toBe("an object that cannot be printed");
    expect(printValue(revoked.proxy)).toBe("an object that cannot be printed");
    // The same values through the conversion a message is otherwise built with.
    expect(() => String(bare)).toThrow(TypeError);
    expect(() => String(hostile)).toThrow("no string of me");
  });

  test("writes an Error as its name and message", () => {
    expect(printValue(new RangeError("out of range"))).toBe("RangeError: out of range");
  });

  test("cuts a print past its cap, and says how much it left out", () => {
    const entries = Array.from({ length: 1_000 }, (_, index) => index);
    const whole = `[${entries.join(",")}]`;
    const print = printValue(entries);

    expect(print.length).toBeLessThanOrEqual(PRINT_LENGTH_MAX);
    expect(print.startsWith(whole.slice(0, 100))).toBe(true);
    expect(print).toMatch(/… \(\d+ more characters\)$/);
    const [, left] = /\((\d+) more/.exec(print) ?? [];
    expect(print.length - `… (${left} more characters)`.length + Number(left)).toBe(whole.length);
  });

  test("cuts a print between two characters, never inside one written as a surrogate pair", () => {
    const print = printValue(`a${"\u{1F600}".repeat(PRINT_LENGTH_MAX)}`);
    const loneHigh = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u;

    expect(print).toMatch(/… \(\d+ more characters\)$/);
    expect(loneHigh.test(print.replace(/….*$/u, ""))).toBe(false);
  });

  test("writes a print at its cap whole", () => {
    const text = "a".repeat(PRINT_LENGTH_MAX - 2);

    expect(printValue(text)).toBe(`"${text}"`);
  });
});
