/** "None yet" is said only when it is known. Settings said it for two seconds to somebody with apps connected. */
import { describe, expect, test } from "@jest/globals";
import { grantsKnown } from "../../features/console/liveConsole/grantsKnown";
import { settingsPreview } from "../../features/console/settings/previews";
import type { ConsoleData } from "../../features/console/types";

const shown = (data: Partial<ConsoleData>) => settingsPreview("integrations", { loading: false, clients: [], ...data } as ConsoleData);

describe("how many apps are connected", () => {
  test("nothing is said until every workspace has answered", () => {
    expect(shown({ clientsKnown: false })).toBeNull();
    expect(shown({ clientsKnown: true })).toBe("None");
    // A console that never says (the demo) is as it was.
    expect(shown({})).toBe("None");
  });

  test("known means every workspace answered, by its list or by its query", () => {
    const none = new Map<string, unknown>();
    expect(grantsKnown(undefined, none, {})).toBe(false);
    expect(grantsKnown(["a", "b"], none, { "grants:a": [] })).toBe(false);
    expect(grantsKnown(["a", "b"], new Map([["b", []]]), { "grants:a": [] })).toBe(true);
    expect(grantsKnown([], none, {})).toBe(true);
  });

  // A failed question is not the answer "none".
  test("a workspace that could not be asked is not known", () => {
    expect(grantsKnown(["a"], new Map(), { "grants:a": new Error("no") })).toBe(false);
  });
});
