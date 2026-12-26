import { describe, expect, test } from "@jest/globals";
import { UnseenWords } from "../features/console/collaboration/unseenWords";

describe("paste before the editor redraws", () => {
  for (const shared of [false, true]) {
    for (const pasted of ["a much longer pasted sentence", "THEIR different longer paste", "a much longer paste words"]) {
      test(`${shared ? "shared" : "local"}: ${pasted}`, () => {
        const unseen = new UnseenWords();
        const base = "start\n";
        const kept = unseen.over(`${base}THEIR words`, base, `${base}mine`);
        const typed = `${base}${pasted}`;
        const result = shared ? unseen.overShared(kept, typed) : unseen.over(kept, kept, typed);
        expect(result).toContain("THEIR words");
        expect(result).toContain(pasted);
      });
    }
  }
});
