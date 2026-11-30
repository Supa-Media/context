import { describe, expect, test } from "vitest";
import { toolRulesOf } from "../functions/lib/adminFns/texToolStats";

/**
 * The counts behind Tex's tool rules (`lib/adminFns/texToolStats.ts` `toolRulesOf`). Since the Tex/Context split
 * (2026-11-30) the control plane sends each failure reason with its count and rates nothing: Tex's Worker lays its own
 * rules on them (in Supa-Media/tex).
 *
 * Sabotage record: counting each reason once whatever its repeats → "every reason comes with how often it came back"
 * fails.
 */
describe("tool rule counts", () => {
  test("every reason comes with how often it came back, and nothing is rated here", () => {
    const failures = [
      { cause: "refused", why: "No note at <path>." },
      { cause: "timed_out", why: "That call took too long and was stopped." },
      { cause: "refused", why: "No note at <path>." },
      { cause: "not_offered", why: "No such tool." },
    ];
    const rules = toolRulesOf([], failures);
    expect(rules.errors).toEqual({
      whys: [
        { why: "No note at <path>.", count: 2 },
        { why: "No such tool.", count: 1 },
        { why: "That call took too long and was stopped.", count: 1 },
      ],
    });
    expect(rules.notHeld).toBe(1);
    expect(rules).not.toHaveProperty("limit");
    expect(rules).not.toHaveProperty("limits");
  });
});
