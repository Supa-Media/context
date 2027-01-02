/** "None yet" is said only when it is known. Settings said it for two seconds to somebody with apps connected. */
import { describe, expect, test } from "@jest/globals";
import { grantsKnown } from "../../features/console/liveConsole/grantsKnown";
import { consoleStats } from "../../features/console/liveConsole/derive";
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

  // Sabotage: the tile drawn whatever `grantsListed` says → this fails.
  test("the console's count of apps is absent, not zero, until they are listed", () => {
    const labels = (listed: boolean) => consoleStats([], null, [], [], listed).map((stat) => stat.label);
    expect(labels(false)).toEqual(["in your context"]);
    expect(labels(true)).toEqual(["in your context", "AI clients connected"]);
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
