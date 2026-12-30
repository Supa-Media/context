import { describe, expect, test } from "@jest/globals";
import { withLateWords } from "../features/console/files/liveEditorWeb/lateWords";

describe("edits to words already handed to the room", () => {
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
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe("call new big office\n");
  });

  test("concurrent changes to different parts of a word both survive", () => {
    const agreed = "call old office\n";
    const incoming = "call older office\n";
    const shown = "call new office\n";
    expect(withLateWords({ agreed, shown, incoming, own: [agreed] })?.text).toBe("call newer office\n");
  });
});
