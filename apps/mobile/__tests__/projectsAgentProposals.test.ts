/**
 * Agent proposals on the Projects List (`folderPage/projects/agentProposals.ts`), behind `projects.agent-proposals`
 * (Steve Jobs, 2026-12-05). The gateway decides what is held and who may answer; these hold the app's side: what a
 * row shows, and that an Approve writes the way a person's own change does.
 *
 * Sabotage: write the proposed rank alone instead of renumbering and "an approved rank renumbers" fails; read a
 * settled record as pending and "only pending ones" fails; read every 409 as answered and "a 409 conflict" fails.
 */

import { describe, expect, test } from "@jest/globals";
import {
  alreadyHeld,
  approvePlans,
  changeWords,
  proposalCount,
  proposalFor,
  proposalWords,
  proposalsOf,
  sameAsk,
  settleAfterWrite,
  settleAnswerOf,
  type AgentProposal,
  type SettleAnswer,
} from "../features/console/files/folderPage/projects/agentProposals";
import type { RankRow, RankStamp } from "../features/console/files/folderPage/projects/rankMoves";
import { isFlagId, FLAGS } from "@context/shared/src/flags.cjs";

const row = (name: string, priority?: string): RankRow => ({
  path: `projects/${name}`,
  target: `projects/${name}/overview.md`,
  creates: false,
  properties: priority === undefined ? {} : { priority },
});
const STAMP: RankStamp = { by: "@ada", now: new Date(2026, 11, 6, 12).getTime() };

const proposal = (over: Partial<AgentProposal>): AgentProposal => ({
  id: "p_aaaaaaaaaaaa",
  path: "projects/c/overview.md",
  field: "priority",
  value: "1",
  from: "3",
  by: "Hermes",
  expiresAt: null,
  ...over,
});

function writes(planned: ReturnType<typeof approvePlans>): [string, [string, unknown][]][] {
  return planned.map((each) => {
    if (!each.ok || each.plan.steps[0]?.kind !== "set") throw new Error(each.ok ? "not a set" : each.problem);
    return [each.plan.steps[0].path, [...each.plan.steps[0].changes] as [string, unknown][]];
  });
}

describe("the flag", () => {
  test("projects.agent-proposals is a known flag, staff first", () => {
    expect(isFlagId("projects.agent-proposals")).toBe(true);
    expect((FLAGS as Record<string, { staff?: boolean }>)["projects.agent-proposals"]?.staff).toBe(true);
  });
});

describe("proposalsOf", () => {
  test("reads the route's answer and drops anything malformed or not pending", () => {
    const body = {
      proposals: [
        { id: "p_aaaaaaaaaaaa", path: "projects/c/overview.md", field: "priority", value: "1", from: "3", by: "Hermes", expires_at: 5, state: "pending" },
        { id: "p_bbbbbbbbbbbb", path: "projects/d.md", field: "owner", value: ["@bo"], from: null, by: null, state: "pending" },
        { id: "p_cccccccccccc", path: "projects/e.md", field: "status", value: "done", from: "to do", by: "Hermes", state: "declined" },
        { id: "bad", path: "projects/f.md", field: "priority", value: "2" },
        { id: "p_dddddddddddd", path: "projects/g.md", field: "title", value: "x" },
      ],
    };
    expect(proposalsOf(body).map((each) => [each.id, each.field, each.value, each.by])).toEqual([
      ["p_aaaaaaaaaaaa", "priority", "1", "Hermes"],
      ["p_bbbbbbbbbbbb", "owner", ["@bo"], null],
    ]);
    expect(proposalsOf(null)).toEqual([]);
    expect(proposalsOf({ proposals: "no" })).toEqual([]);
  });
});

describe("what a row shows", () => {
  test("one at a time, rank first, matched on the note it writes to", () => {
    const list = [proposal({ id: "p_aaaaaaaaaaab", field: "owner", value: "@bo" }), proposal({})];
    const item = { path: "projects/c", target: "projects/c/overview.md" };
    expect(proposalFor(list, item)?.field).toBe("priority");
    expect(proposalCount(list, item)).toBe(2);
    expect(proposalFor(list, { path: "projects/d", target: "projects/d/overview.md" })).toBeNull();
  });

  test("the words", () => {
    expect(proposalWords(proposal({}))).toBe("Hermes proposes rank 1");
    expect(proposalWords(proposal({ by: null, field: "owner", value: null }))).toBe("An agent proposes no owner");
    expect(changeWords({ field: "area", value: ["Finance"] })).toBe("area Finance");
  });
});

describe("approvePlans", () => {
  test("an approved rank renumbers as a drag does, every write stamped by the person", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c", "3")];
    const plans = writes(approvePlans(rows, rows[2]!, proposal({}), STAMP));
    expect(plans.map(([path, changes]) => [path, changes.find(([key]) => key === "priority")?.[1]])).toEqual([
      ["projects/c/overview.md", "1"],
      ["projects/a/overview.md", "2"],
      ["projects/b/overview.md", "3"],
    ]);
    for (const [, changes] of plans) expect(changes).toContainEqual(["ranked-by", "@ada"]);
  });

  test("a rank past the end lands last; a rank already held is refused as unchanged", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c")];
    expect(writes(approvePlans(rows, rows[2]!, proposal({ value: "9" }), STAMP)).map(([path]) => path)).toEqual(["projects/c/overview.md"]);
    const same = approvePlans(rows, rows[0]!, proposal({ value: "1" }), STAMP);
    expect(same).toEqual([{ ok: false, problem: "projects/a already has that rank." }]);
  });

  test("a rank written as the List reads it, \"#2\", is placed like \"2\"", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c", "3")];
    expect(writes(approvePlans(rows, rows[2]!, proposal({ value: "#2" }), STAMP)).map(([path]) => path)).toEqual(["projects/c/overview.md", "projects/b/overview.md"]);
  });

  test("a rank the List cannot place is refused, never written", () => {
    const rows = [row("a", "1"), row("c", "2")];
    const plans = approvePlans(rows, rows[1]!, proposal({ value: "p0" }), STAMP);
    expect(plans).toHaveLength(1);
    expect(plans[0]!.ok).toBe(false);
  });

  test("another field is one write of the value proposed", () => {
    const item = { ...row("c", "3"), properties: { priority: "3", status: "to do" } };
    expect(writes(approvePlans([item], item, proposal({ field: "status", value: "done" }), STAMP))).toEqual([
      ["projects/c/overview.md", [["status", "done"]]],
    ]);
  });
});

describe("alreadyHeld", () => {
  test("a note that already holds the value is answered without a write; any real write or other refusal is not", () => {
    const rows = [row("a", "1"), row("b", "2")];
    expect(alreadyHeld(approvePlans(rows, rows[0]!, proposal({ value: "1" }), STAMP))).toBe(true);
    const item = { ...row("c"), properties: { status: "done" } };
    expect(alreadyHeld(approvePlans([item], item, proposal({ field: "status", value: "done" }), STAMP))).toBe(true);
    expect(alreadyHeld(approvePlans(rows, rows[1]!, proposal({ value: "1" }), STAMP))).toBe(false);
    expect(alreadyHeld(approvePlans(rows, rows[1]!, proposal({ value: "p0" }), STAMP))).toBe(false);
    expect(alreadyHeld([])).toBe(false);
  });
});

describe("sameAsk", () => {
  test("a newer proposal merged into the same id is a different ask", () => {
    expect(sameAsk(proposal({ value: "3" }), proposal({ value: " 3 " }))).toBe(true);
    expect(sameAsk(proposal({ value: "3" }), proposal({ value: "2" }))).toBe(false);
    expect(sameAsk(proposal({ field: "owner", value: ["@bo"] }), proposal({ field: "owner", value: ["@bo"] }))).toBe(true);
    expect(sameAsk(proposal({ field: "owner", value: null }), proposal({ field: "owner", value: "" }))).toBe(false);
  });
});

describe("settleAfterWrite", () => {
  const answers = (...list: SettleAnswer[]) => {
    let calls = 0;
    return { settle: async () => list[Math.min(calls++, list.length - 1)]!, calls: () => calls };
  };

  test("a failure that may pass is tried once more, and only once", async () => {
    const flaky = answers({ ok: false, why: "failed" }, { ok: true, mailed: false });
    expect(await settleAfterWrite(flaky.settle)).toEqual({ ok: true, mailed: false });
    expect(flaky.calls()).toBe(2);
    const down = answers({ ok: false, why: "failed" });
    expect(await settleAfterWrite(down.settle)).toEqual({ ok: false, why: "failed" });
    expect(down.calls()).toBe(2);
  });

  test("a final answer is not retried", async () => {
    for (const why of ["answered", "forbidden", "gone"] as const) {
      const final = answers({ ok: false, why });
      expect(await settleAfterWrite(final.settle)).toEqual({ ok: false, why });
      expect(final.calls()).toBe(1);
    }
    const ok = answers({ ok: true, mailed: false });
    await settleAfterWrite(ok.settle);
    expect(ok.calls()).toBe(1);
  });
});

describe("settleAnswerOf", () => {
  test("ok, mailed or not; a 409 already answered; a 409 conflict is a retry; refusals by status", () => {
    expect(settleAnswerOf(200, { status: "declined", mailed: true })).toEqual({ ok: true, mailed: true });
    expect(settleAnswerOf(200, { status: "approved" })).toEqual({ ok: true, mailed: false });
    expect(settleAnswerOf(409, { status: "already_answered" })).toEqual({ ok: false, why: "answered" });
    expect(settleAnswerOf(409, { error: "conflict" })).toEqual({ ok: false, why: "failed" });
    expect(settleAnswerOf(403, { error: "forbidden" })).toEqual({ ok: false, why: "forbidden" });
    expect(settleAnswerOf(404, null)).toEqual({ ok: false, why: "gone" });
    expect(settleAnswerOf(null, null)).toEqual({ ok: false, why: "failed" });
  });
});
