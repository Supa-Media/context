import { describe, expect, test } from "@jest/globals";
import { withLateWords } from "../features/console/files/liveEditorWeb/lateWords";

describe("edits to words already handed to the room", () => {
  test.each([
    ["red NEW blue ALT", "NEW ALT pink"],
    ["red NEW blue yellow", "NEW pink"],
    ["red NEW blue NEXT yellow", "NEW NEXT pink"],
    ["red NEW green yellow", "NEW green pink"],
    ["green blue NEW yellow", "green NEW pink"],
  ])("a phrase replacement keeps edits inside it in both orders: %s", (edited, expected) => {
    const agreed = "red blue yellow";
    const merge = (shown: string, incoming: string) =>
      withLateWords({ agreed, shown, incoming, own: [agreed] })?.text ?? incoming;
    expect(merge("pink", edited)).toBe(expected);
    expect(merge(edited, "pink")).toBe(expected);
    for (const version of [edited, "pink"]) {
      expect(merge(expected, version)).toBe(expected);
      expect(merge(version, expected)).toBe(expected);
    }
  });

  test.each([
    ["# Trip\n", "# Trip\none two", "# Trip\none 2 two"],
    ["beta pack\n", "beta pxack\n", "beta pXack\npe63\n"],
    ["call old office\n", "call new office\n", "call newer office\n"],
  ])("an arriving edit of %s is not repeated", (agreed, shown, incoming) => {
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text ?? incoming).toBe(incoming);
  });

  test.each(["one 2 two.", "one 2 two!", "one XX two\n", "one 2 3 two", "one 2 two and three", "one 2 two\nnext"])(
    "a continuation of a shared phrase stays once in %j", (room) => {
      const agreed = "# Trip\n";
      const incoming = agreed + room;
      expect(withLateWords({ agreed, shown: agreed + "one two", incoming, own: [agreed] })?.text ?? incoming).toBe(incoming);
    },
  );

  test("similar independent phrases keep both amounts", () => {
    const agreed = "# Trip\n";
    const incoming = agreed + "payment 10 dollars";
    const shown = agreed + "pay 1 dollar";
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe(shown + " payment 10 dollars");
  });

  test("conflicting replacements keep both words distinct", () => {
    const agreed = "call old office\n";
    const incoming = "call big office\n";
    const shown = "call new office\n";
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe("call big new office\n");
  });

  test.each([
    ["1", "10", "15"],
    ["1", "15", "10"],
    ["old", "oldest", "older"],
    ["old", "new", "older"],
    ["cat", "cart", "cast"],
    ["5", "15", "50"],
    ["β", "αβ", "γβ"],
  ])("competing edits to %s retain both complete variants %s and %s", (before, local, peer) => {
    const agreed = `value ${before} here\n`;
    const shown = `value ${local} here\n`;
    const incoming = `value ${peer} here\n`;
    const merge = (visible: string, arrived: string) =>
      withLateWords({ agreed, shown: visible, incoming: arrived, own: [agreed, visible] })?.text ?? arrived;
    const combined = `value ${[local, peer].sort().join(" ")} here\n`;
    const reversed = `value ${[local, peer].sort().reverse().join(" ")} here\n`;
    expect(merge(combined, reversed)).toBe(combined);
    expect(merge(reversed, combined)).toBe(combined);
    expect(merge(shown, incoming)).toBe(combined);
    expect(merge(incoming, shown)).toBe(combined);
    for (const variant of [incoming, shown]) {
      expect(merge(variant, combined)).toBe(combined);
      expect(merge(combined, variant)).toBe(combined);
    }
  });

  test.each(["", " ", "  ", "   ", " \t", "\t", "\n", "  \n"])("replay preserves trailing spacing %j", (space) => {
    const value = (n: string) => `value ${n}${space}${space ? "here" : ""}\n`;
    const agreed = value("1"), combined = value("10 15");
    const merge = (shown: string, incoming: string) =>
      withLateWords({ agreed, shown, incoming, own: [agreed, shown] })?.text ?? incoming;
    expect(merge(value("10"), value("15"))).toBe(combined);
    for (const variant of [value("10"), value("15")]) {
      expect(merge(variant, combined)).toBe(combined);
      expect(merge(combined, variant)).toBe(combined);
    }
  });
});
