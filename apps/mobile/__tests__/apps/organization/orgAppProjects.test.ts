/**
 * Whose projects are whose on the Organization chart, from the project index's one answer.
 *
 * SABOTAGE: count parked or finished projects, fall back to the owner of one nobody has started, or answer an index that
 * could not be read as "none", and these fail.
 */
import { describe, expect, test } from "@jest/globals";
import { projectsOf, type OrgProject } from "../../../../../packages/organization/screens/app/orgProjects";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import type { OrgHolder } from "../../../../../packages/organization/screens/app/model";

const HOLDERS: OrgHolder[] = [
  { id: "bolt", name: "Bolt", kind: "bot" },
  { id: "night-watch", name: "Owl", kind: "bot" },
  { id: "acct-ada", name: "@ada", kind: "human" },
];
const HEAD = "id,step,type,state,owner,depends_on,link,note,due";
const sheet = (...rows: string[]) => ({ path: "projects/x/lifecycle.csv", own: true, etag: "1", text: [HEAD, ...rows].join("\n") });
let made = 0;
const project = (properties: Record<string, string>, more: Partial<ListNote> = {}): ListNote => ({
  path: `projects/p${(made += 1)}/about.md`,
  properties: { id: `ACME-${made}`, status: "in progress", ...properties },
  ...more,
});
const of = (notes: ListNote[], holder = "bolt"): readonly OrgProject[] => {
  const all = projectsOf(notes, HOLDERS);
  if (all.kind !== "ready") throw new Error("not read");
  return all.of.get(holder) ?? [];
};

describe("whose it is", () => {
  test("its assignee's, by the name or the id the chart knows them by", () => {
    const notes = [project({ assignee: "Bolt" }), project({ assignee: "@bolt" }), project({ assignee: "Owl" }), project({ assignee: "night-watch" }), project({ assignee: "@ada" })];
    expect([of(notes).length, of(notes, "night-watch").length, of(notes, "acct-ada").length]).toEqual([2, 2, 1]);
  });
  test("one being worked on with no assignee is its first builder's, then its owner's; one not started is nobody's", () => {
    expect(of([project({ builder: "Somebody (with Bolt)", owner: "Owl" })])).toHaveLength(1);
    expect(of([project({ assignee: "nobody", owner: "Bolt" })])).toHaveLength(1);
    expect(of([project({ status: "to do", owner: "Bolt" })])).toHaveLength(0);
    // Somebody the chart does not know has it, so nobody on the chart does.
    expect(of([project({ assignee: "Stranger", owner: "Bolt" })])).toHaveLength(0);
  });
});

describe("what counts", () => {
  test("nothing finished, put off, in the backlog, or with no project id", () => {
    const mine = { assignee: "Bolt" };
    const notes = [
      ...["finished", "done", "parked", "paused", "deferred", "backlog", "canceled"].map((status) => project({ ...mine, status })),
      project(mine, { path: "projects/backlog/later/about.md" }),
      project({ ...mine, id: "" }),
      project(mine, { lifecycle: sheet("brief,Brief,blocking,parked,Bolt,,,Not this month,") }),
      project(mine, { lifecycle: sheet("brief,Brief,blocking,done,Bolt,,,,") }),
    ];
    expect(of(notes)).toEqual([]);
  });
  test("the most urgent first, then the started", () => {
    const names = of([
      project({ assignee: "Bolt", name: "Later", priority: "P2" }),
      project({ assignee: "Bolt", name: "Waits", priority: "P1", status: "to do" }),
      project({ assignee: "Bolt", name: "Now", priority: "P1" }),
      project({ assignee: "Bolt", name: "Someday" }),
    ]).map((each) => each.name);
    expect(names).toEqual(["Now", "Waits", "Later", "Someday"]);
  });
  test("its state is its own lifecycle's, never the folder's copy", () => {
    const [blocked] = of([project({ assignee: "Bolt" }, { lifecycle: sheet("brief,Brief,blocking,done,Bolt,,,,", "code,Code,blocking,blocked,Bolt,,,No crane quote,") })]);
    expect(blocked).toMatchObject({ started: true, state: { tone: "blocked", words: "Blocked: No crane quote" } });
    const [copy] = of([project({ assignee: "Bolt", status: "to do" }, { lifecycle: { ...sheet("code,Code,blocking,blocked,Bolt,,,x,"), own: false } })]);
    expect(copy).toMatchObject({ started: false, state: { words: "Not started" } });
  });
});

test("an index that will not say is not the same as nobody having any", () => {
  expect(projectsOf(null, HOLDERS)).toEqual({ kind: "failed" });
  expect(projectsOf([], HOLDERS)).toEqual({ kind: "ready", of: new Map() });
});
