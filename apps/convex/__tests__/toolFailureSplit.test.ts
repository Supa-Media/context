import { describe, expect, test } from "vitest";
import { failureSplitOf, toolStatsReport } from "../functions/lib/adminFns/texToolStats";
import { createUser, createWorkspace, seedGrant, setupTest } from "./fixtures.helpers";

/**
 * TOOL STATS SPLIT ITS FAILURES (2026-12-05): tex_dev `tool_stats`' `failureSplit` counts the refusals of a form this
 * turn does not hold (`not_this_turn`, or before Tex sent that cause, the sentence it was refused with) and the calls
 * to a tool or action the turn was not given (`not_offered`, `no_such_action`) apart from calls that were allowed and
 * still failed, so a read of the failures measures real ones.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record
 *
 *  1. `isNotThisTurn` without the sentence (cause only). → "a not-this-turn refusal counts apart, by its cause or by
 *     its sentence" fails (notThisTurn 1, allowedFailed 3), and the other two with it.
 *  2. `failureSplitOf` counting a not-held cause without the `else` (an old row counted twice). → "an old row …
 *     never counts twice" fails (allowedFailed -1).
 *  3. `toolStatsReport` splitting `readFailures` instead of `keptFailures`. → "the kind filter narrows the split"
 *     fails (total 3 for `fetch`).
 */

const FAILURES = [
  { cause: "not_this_turn", why: "orient isn't on this turn (a check-in reads what it was handed)." },
  { cause: "refused", why: "fetch of <path> isn't available on this turn (no reader for that id)." },
  { cause: "not_offered", why: "That is not something you were given." },
  { cause: "no_such_action", why: "write has no action <q>." },
  { cause: "timed_out", why: "That call took too long and was stopped." },
  { cause: "refused", why: "No note at <path>." },
];

describe("tool stats split their failures", () => {
  test("a not-this-turn refusal counts apart, by its cause or by its sentence", () => {
    expect(failureSplitOf(FAILURES)).toEqual({ total: 6, notThisTurn: 2, notHeld: 2, allowedFailed: 2 });
    expect(failureSplitOf([])).toEqual({ total: 0, notThisTurn: 0, notHeld: 0, allowedFailed: 0 });
  });

  test("an old row whose cause and sentence both say not held or not this turn never counts twice", () => {
    const split = failureSplitOf([
      { cause: "not_offered", why: "orient isn’t on this turn." },
      { cause: "not_this_turn", why: "send isn't available on this turn." },
    ]);
    expect(split).toEqual({ total: 2, notThisTurn: 2, notHeld: 0, allowedFailed: 0 });
    expect(split.notThisTurn + split.notHeld + split.allowedFailed).toBe(split.total);
  });

  test("the report carries the split, from the same failures as its totals, and the kind filter narrows the split", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const adaWs = await createWorkspace(t, ada, "ada", { kind: "personal" });
    const grant = await seedGrant(t, adaWs, ada, "context_texts", "hash-ada-split");
    const now = Date.now();
    const hour = Math.floor((now - 3_600_000) / 3_600_000) * 3_600_000;
    const tools = ["orient", "fetch", "fetch", "write", "browse", "fetch"];
    await t.run(async (ctx) => {
      await ctx.db.insert("agentTurns", {
        workspaceId: adaWs,
        grantId: grant,
        client: "texts",
        provider: "builtin",
        model: "@cf/fake/model",
        outcome: "answered",
        at: now - 60_000,
        ms: 1_000,
        modelMs: 800,
        toolMs: 200,
        rounds: 2,
        inputTokens: 100,
        outputTokens: 10,
        kind: "one",
        trace: [
          ...tools.map((tool) => ({ kind: "tool" as const, tool, ok: false, ms: 10 })),
          { kind: "tool" as const, tool: "fetch", ok: true, ms: 10 },
          { kind: "tool" as const, tool: "write", ok: true, ms: 10 },
        ],
      });
      for (const [index, failure] of FAILURES.entries()) {
        await ctx.db.insert("mcpToolFailures", { at: hour, day: "2026-12-05", kind: "one", tool: tools[index], ...failure });
      }
    });

    const all = await t.run(async (ctx) => await toolStatsReport(ctx, 7, now));
    expect(all.calls).toBe(8);
    expect(all.failuresTotal).toBe(6);
    expect(all.rules?.notHeld).toBe(2);
    expect(all.failureSplit).toEqual({ total: 6, notThisTurn: 2, notHeld: 2, allowedFailed: 2, allowedCalls: 4 });

    const fetch = await t.run(async (ctx) => await toolStatsReport(ctx, 7, now, { kind: "fetch" }));
    expect(fetch.calls).toBe(4);
    expect(fetch.failuresTotal).toBe(3);
    expect(fetch.failureSplit).toEqual({ total: 3, notThisTurn: 1, notHeld: 1, allowedFailed: 1, allowedCalls: 2 });
  });
});
