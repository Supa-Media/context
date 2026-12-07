/**
 * A project's pull requests and their state from GitHub (`folderPage/projects/prState.ts`),
 * behind `projects.pr-state` (Steve Jobs, 2026-12-06), staff first until private repositories have a fallback (2026-12-07).
 *
 * Sabotage: drop the label check in `stateOf` and "a hold label is held" fails;
 * read a bare number with no `repo:` from some repository and "no repo: line" fails.
 */

import { beforeEach, describe, expect, test } from "@jest/globals";
import { forgetPrStates, prRefsOf, readPrState, stateOf, withWritten } from "../features/console/files/folderPage/projects/prState";
import { isFlagId, FLAGS } from "@context/shared/src/flags.cjs";
import { threadsOf } from "../features/console/files/folderPage/projects/projectFilters";

beforeEach(() => forgetPrStates());

describe("prRefsOf", () => {
  test("bare numbers are read in the project's repo: line; owner/repo#N stands alone; repeats go", () => {
    const plain = { written: "", mark: null };
    expect(prRefsOf({ repo: "acme/shop", prs: ["268", "#279", "other/site#5", "268"] })).toEqual([
      { repo: "acme/shop", number: 268, ...plain },
      { repo: "acme/shop", number: 279, ...plain },
      { repo: "other/site", number: 5, ...plain },
    ]);
    expect(prRefsOf({ repo: "acme/shop", prs: "#1, #2" })).toEqual([
      { repo: "acme/shop", number: 1, ...plain },
      { repo: "acme/shop", number: 2, ...plain },
    ]);
  });

  test("no repo: line leaves a bare number with no repository, never a guessed one", () => {
    expect(prRefsOf({ prs: ["12"] })).toEqual([{ repo: null, number: 12, written: "", mark: null }]);
    // Sabotage: read "shop#3" in acme/shop with no repo: line and this fails.
    expect(prRefsOf({ prs: "shop#3" })[0]?.repo).toBeNull();
  });

  test("Hermes's line: the words in brackets are the title, the last state word the mark", () => {
    // Sabotage: split inside the brackets and "status circles" loses its mark.
    const refs = prRefsOf({ repo: "acme/shop", prs: "shop#371 (status circles, merged 10:01 AM ET, live 10:07 AM ET); other/site#5 (menu screens, staging), #9 (held)" });
    expect(refs).toEqual([
      { repo: "acme/shop", number: 371, written: "Status circles", mark: "live" },
      { repo: "other/site", number: 5, written: "Menu screens", mark: "staging" },
      { repo: "acme/shop", number: 9, written: "", mark: "held" },
    ]);
    expect(prRefsOf({ prs: ["other/site#5 (on hold, pending review)"] })[0]).toMatchObject({ written: "Pending review", mark: "held" });
  });

  test("the line as projects/about.md documents it: bare words after each, entries cut at semicolons", () => {
    // Sabotage: drop the bare words and "shop#371 merged 10:01 AM ET" has no mark.
    expect(prRefsOf({ repo: "acme/shop", prs: "shop#371 merged 10:01 AM ET; other/site#5 live; #7 open, needs review" })).toEqual([
      { repo: "acme/shop", number: 371, written: "", mark: "merged" },
      { repo: "other/site", number: 5, written: "", mark: "live" },
      { repo: "acme/shop", number: 7, written: "Needs review", mark: "open" },
    ]);
    // A number inside the words is not a pull request.
    expect(prRefsOf({ repo: "acme/shop", prs: "#9 live after 2 runs" }).map((ref) => ref.number)).toEqual([9]);
  });

  test("the team's shorthand: several at once, a GitHub link, and \"in prod\" (the clean read's real lines, 2026-12-07)", () => {
    // Sabotage: drop the shorthand and "#380" and "#382" go missing.
    expect(prRefsOf({ repo: "acme/shop", prs: "shop#378/#380/#382 (403 fix, live 2:57 AM ET); other/site#5 (merged, in prod 5:40 AM ET)" })).toEqual([
      { repo: "acme/shop", number: 378, written: "403 fix", mark: "live" },
      { repo: "acme/shop", number: 380, written: "403 fix", mark: "live" },
      { repo: "acme/shop", number: 382, written: "403 fix", mark: "live" },
      { repo: "other/site", number: 5, written: "", mark: "live" },
    ]);
    expect(prRefsOf({ prs: ["https://github.com/acme/shop/pull/281"] })).toEqual([{ repo: "acme/shop", number: 281, written: "", mark: null }]);
    expect(prRefsOf({ repo: "acme/shop", prs: "#9 live after 2 runs" }).map((ref) => ref.number)).toEqual([9]);
  });
});

describe("stateOf", () => {
  test("merged, closed, held, draft and open", () => {
    expect(stateOf({ state: "closed", merged_at: "2026-12-05T10:00:00Z" })).toBe("merged");
    expect(stateOf({ state: "closed", merged_at: null })).toBe("closed");
    expect(stateOf({ state: "open", labels: [{ name: "held" }] })).toBe("held");
    expect(stateOf({ state: "open", labels: [{ name: "On Hold" }], draft: true })).toBe("held");
    expect(stateOf({ state: "open", draft: true })).toBe("draft");
    expect(stateOf({ state: "open" })).toBe("open");
  });
});

describe("readPrState", () => {
  const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

  test("reads the state and title, and keeps them five minutes", async () => {
    let calls = 0;
    const fetcher = (async (url: string) => {
      calls += 1;
      expect(url).toBe("https://api.github.com/repos/acme/shop/pulls/7");
      return { ok: true, json: async () => ({ state: "open", title: "Add the menu", labels: [] }) };
    }) as unknown as typeof fetch;
    expect(await readPrState({ repo: "acme/shop", number: 7 }, 1000, fetcher)).toEqual({ repo: "acme/shop", number: 7, state: "open", title: "Add the menu" });
    await readPrState({ repo: "acme/shop", number: 7 }, 2000, fetcher);
    expect(calls).toBe(1);
    await readPrState({ repo: "acme/shop", number: 7 }, 1000 + 5 * 60 * 1000, fetcher);
    expect(calls).toBe(2);
  });

  test("a refusal (a private repository, the hourly limit) or no repository is unknown", async () => {
    expect((await readPrState({ repo: "acme/private", number: 1 }, 0, answer({}, false))).state).toBe("unknown");
    expect((await readPrState({ repo: null, number: 1 }, 0, answer({ state: "open" }))).state).toBe("unknown");
  });
});

describe("withWritten (the private-repository fallback, Steve Jobs, 2026-12-07)", () => {
  const ref = { repo: "acme/private", number: 3, written: "menu screens", mark: "staging" as const };

  test("where GitHub would not answer, the note's title and mark stand in", () => {
    // Sabotage: return the read unchanged and a private repository is "unknown" with no title again.
    expect(withWritten({ repo: "acme/private", number: 3, state: "unknown", title: "" }, ref)).toEqual({ repo: "acme/private", number: 3, state: "staging", title: "menu screens" });
  });

  test("the note's title and a telling mark hold once GitHub answers, so the line does not change after it loads (Mock Verifier, #419)", () => {
    // Sabotage: prefer GitHub's title and the line flips from "Menu screens" to GitHub's own words.
    expect(withWritten({ repo: "acme/private", number: 3, state: "merged", title: "Menu screens v2" }, ref)).toEqual({ repo: "acme/private", number: 3, state: "staging", title: "menu screens" });
    expect(withWritten({ repo: "acme/shop", number: 4, state: "open", title: "Follow-up" }, { repo: "acme/shop", number: 4, written: "Redesign follow-up", mark: "held" })).toEqual({ repo: "acme/shop", number: 4, state: "held", title: "Redesign follow-up" });
  });

  test("GitHub's state wins where the note says less, and its title where the note wrote none", () => {
    expect(withWritten({ repo: "acme/shop", number: 4, state: "merged", title: "Follow-up" }, { repo: "acme/shop", number: 4, written: "", mark: "held" })).toEqual({ repo: "acme/shop", number: 4, state: "merged", title: "Follow-up" });
    expect(withWritten({ repo: "acme/shop", number: 5, state: "closed", title: "Old" }, { repo: "acme/shop", number: 5, written: "Old try", mark: "open" }).state).toBe("closed");
  });

  test("no words and no answer stays unknown", () => {
    expect(withWritten({ repo: null, number: 3, state: "unknown", title: "" }, { repo: null, number: 3, written: "", mark: null }).state).toBe("unknown");
  });
});

test("projects.pr-state is a flag, on for staff first", () => {
  expect(isFlagId("projects.pr-state")).toBe(true);
  expect((FLAGS as Record<string, { staff?: boolean }>)["projects.pr-state"]?.staff).toBe(true);
});

describe("a project's mail and chat threads (the approved mock's Mail and chat)", () => {
  test("each entry keeps its words, its thread id and the mail note it names", () => {
    const threads = threadsOf({ properties: { threads: ["Ada · plan sign-off (t_ab12)", "areas/ops/mail/bo.md#t_cd34", "t_ef56"] } });
    expect(threads).toEqual([
      { words: "Ada · plan sign-off", id: "t_ab12", path: null },
      { words: "areas/ops/mail/bo.md#t_cd34", id: "t_cd34", path: "areas/ops/mail/bo.md" },
      { words: "t_ef56", id: "t_ef56", path: null },
    ]);
  });

  test("a written line splits at commas, and none is an empty list", () => {
    expect(threadsOf({ properties: { threads: "t_ab12, t_cd34" } }).map((each) => each.id)).toEqual(["t_ab12", "t_cd34"]);
    expect(threadsOf({ properties: {} })).toEqual([]);
  });
});
