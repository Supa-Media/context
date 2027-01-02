/**
 * Publishing the Organization app's changes, run for real over notes kept in memory: the chart as read, the edits, the
 * plan, and every write. What must hold: nobody's note is written over unsaid, no new area lands in an old one's note,
 * and a publish that stopped can always go on.
 *
 * SABOTAGE: drop the `said` check in `runStep`, `planProblem`, or the "is it done already" reads, and these fail.
 */
import { describe, expect, test } from "@jest/globals";
import { noteProperties } from "../../../../mcp/src/lists.js";
import { forgetOrgDrafts, orgDraft, setOrgDraft } from "../../../../../packages/organization/screens/app/draft";
import { applyEdits, lostEdits, newSeatId, problemWith, type OrgEdit } from "../../../../../packages/organization/screens/app/edits";
import { areaIn, buildModel, seatIn, type OrgModel } from "../../../../../packages/organization/screens/app/model";
import { planProblem, publishPlan } from "../../../../../packages/organization/screens/app/publishPlan";
import { CHANGED, runSteps, type NoteIO } from "../../../../../packages/organization/screens/app/usePublish";
import { metricOf } from "../../../features/console/files/data/metrics";
import type { ListNote } from "../../../features/console/files/listBlock/model";

const FIRST = {
  "organization/positions/one/about.md": "---\nid: pos-1\ntitle: CEO\n---\nWhat the CEO does.\n",
  "organization/positions/two/about.md": "---\nid: pos-2\ntitle: Growth lead\nreports_to: pos-1\nactor: scout\n---\nWords.\n",
  "areas/growth/about.md": "---\narea: true\nposition: pos-2\nmetrics: [Signups · target at least 100, Churn]\n---\n\nPeople finding us.\n",
  "areas/ops/about.md": "---\narea: true\nposition: pos-1\nmetrics:\n  - Red hours · target at most 4 h\nowner: ada\n---\n",
  "data/metrics/signups.md": "---\nmetric: Signups\nformula: count(rows in product/usage)\nevery: week\n---\n",
};

/** A workspace in memory: folders move and are deleted whole, a write is refused against an old version, as the server does. */
function workspace(first: Record<string, string> = FIRST) {
  const notes = new Map(Object.entries(first).map(([path, text]) => [path, { text, etag: `${path}@1` }]));
  let n = 1;
  // As the server does: a moved note answers from its new home, and a new position gets its number.
  const moved = new Map<string, string>();
  const io: NoteIO = {
    read: async (path) => {
      const now = notes.has(path) ? path : (moved.get(path) ?? path);
      const note = notes.get(now);
      return note === undefined ? null : { path: now, ...note };
    },
    write: async (path, text, etag) => {
      if (notes.get(path)?.etag !== etag) throw new Error("conflict");
      const kept = etag === undefined && path.startsWith("organization/") ? text.replace("---\n", "---\npos: pos-9\n") : text;
      notes.set(path, { text: kept, etag: `${path}@${(n += 1)}` });
    },
    move: async (from, to) => {
      const inside = [...notes].filter(([path]) => path.startsWith(`${from}/`));
      if (inside.length === 0 || [...notes.keys()].some((path) => path.startsWith(`${to}/`))) throw new Error("no");
      for (const [path, note] of inside) {
        const now = to + path.slice(from.length);
        notes.delete(path);
        notes.set(now, note);
        moved.set(path, now);
      }
    },
    trash: async (path) => {
      const inside = [...notes.keys()].filter((each) => each.startsWith(`${path}/`));
      if (inside.length === 0) throw new Error("not there");
      inside.forEach((each) => notes.delete(each));
    },
  };
  const listed = (prefix: string): ListNote[] => [...notes].filter(([path]) => path.startsWith(prefix)).map(([path, { text }]) => ({ path, properties: noteProperties(text) as ListNote["properties"] }));
  const read = (): OrgModel => {
    const areas = listed("areas/");
    return buildModel({
      root: "areas", notes: areas, people: new Map(), live: null, metrics: listed("data/").map(metricOf),
      positions: listed("organization/").map(({ path, properties: p }) => ({
        id: String(p.id), title: String(p.title), actor: (p.actor as string) ?? null, kind: "bot", parent: (p.reports_to as string) ?? null, path, etag: notes.get(path)!.etag, noteWritable: true,
        areas: areas.filter((area) => area.properties.position === p.id).map((area) => area.path.slice(6, -9)),
      })) as never,
    });
  };
  const text = (path: string) => notes.get(path)?.text;
  return { notes, io, read, text, set: (path: string, words: string) => notes.set(path, { text: words, etag: `${path}@${(n += 1)}` }) };
}
const refusal = (base: OrgModel, ...edits: OrgEdit[]) => {
  const before = applyEdits(base, edits.slice(0, -1));
  return problemWith(before, edits[edits.length - 1]!) ?? planProblem(base, publishPlan(base, applyEdits(base, edits)));
};
const publish = (at: ReturnType<typeof workspace>, base: OrgModel, edits: OrgEdit[], over = false) => runSteps(publishPlan(base, applyEdits(base, edits)), at.io, over);

describe("a publish reads back as it was drawn", () => {
  test("a renamed area with a new metric, a new area inside it, a new position that runs it, and a position removed", async () => {
    const at = workspace();
    const base = at.read();
    const done = await publish(at, base, [
      { kind: "area.set", id: "areas/growth", name: "Reach" },
      { kind: "metric.add", id: "new:m", area: "areas/growth", name: "Visits" },
      { kind: "seat.add", id: "care-lead", title: "Care lead", parent: "pos-1", holder: null },
      { kind: "area.add", id: "new:a", name: "Care", parent: "areas/growth", seat: "care-lead" },
      { kind: "seat.remove", id: "pos-2" },
    ]);
    expect(done).toMatchObject({ left: [], said: "" });
    const now = at.read();
    expect(now.areas.map((area) => [area.id, area.parent, area.seat]).sort()).toEqual([["areas/Reach", null, "pos-1"], ["areas/Reach/Care", "areas/Reach", "care-lead"], ["areas/ops", null, "pos-1"]]);
    expect(areaIn(now, "areas/Reach")!.metrics.map((metric) => metric.name)).toEqual(["Signups", "Churn", "Visits"]);
    expect(seatIn(now, "pos-2")).toBeNull();
    // The words under the lines are nobody's to change.
    expect(at.text("areas/Reach/about.md")).toContain("People finding us.");
  });
});

describe("a name somebody else's folder has", () => {
  test("a new area never lands in the note of one just renamed or deleted", () => {
    const base = workspace().read();
    const add: OrgEdit = { kind: "area.add", id: "new:1", name: "Growth", parent: null, seat: "pos-1" };
    expect(refusal(base, { kind: "area.set", id: "areas/growth", name: "Sales" }, add)).toMatch(/already a folder called Growth/);
    expect(refusal(base, { kind: "area.remove", id: "areas/growth", whole: true }, add)).toMatch(/already a folder/);
    expect(refusal(base, { kind: "area.set", id: "areas/ops", name: "Ops2" }, { kind: "area.set", id: "areas/growth", name: "Ops" })).toMatch(/already a folder/);
    // Its own name, back again or in other capitals, is its own.
    expect(refusal(base, { kind: "area.set", id: "areas/growth", name: "GROWTH" })).toBeNull();
    expect(refusal(base, { kind: "area.set", id: "areas/growth", name: "Sales" }, { kind: "area.set", id: "areas/growth", name: "Growth" })).toBeNull();
  });

  test("a new area is refused, not merged, where a note has appeared since", async () => {
    const at = workspace();
    const base = at.read();
    at.set("areas/Care/about.md", "---\nposition: pos-2\n---\nSomebody's.\n");
    const done = await publish(at, base, [{ kind: "area.add", id: "new:1", name: "Care", parent: null, seat: "pos-1" }]);
    expect(done.said).toContain("Somebody has put a note there since.");
    expect(at.text("areas/Care/about.md")).toContain("position: pos-2");
  });

  test("a new position never takes the folder of one removed in the same draft", () => {
    const base = workspace().read();
    const now = applyEdits(base, [{ kind: "seat.remove", id: "pos-2" }]);
    expect(newSeatId([now], "Two")).toBe("two");
    expect(newSeatId([base, now], "Two")).toBe("two-2");
  });
});

describe("somebody else's change meanwhile", () => {
  const target: OrgEdit = { kind: "metric.set", id: "areas/growth#Signups", target: "at least 200" };
  test("to an area's metrics stops the publish and says so; only a second press writes over it", async () => {
    const at = workspace();
    const base = at.read();
    at.set("areas/growth/about.md", FIRST["areas/growth/about.md"].replace("Churn]", "Churn, Visits]"));
    const first = await publish(at, base, [target]);
    expect(first).toMatchObject({ changed: true });
    expect(first.said).toContain(CHANGED);
    expect(at.text("areas/growth/about.md")).toContain("Visits");
    expect((await runSteps(first.left, at.io, true)).left).toEqual([]);
    expect(areaIn(at.read(), "areas/growth")!.metrics[0]!.target).toBe("at least 200");
  });

  test("to the words or another line of the same note is kept, and stops nothing", async () => {
    const at = workspace();
    const base = at.read();
    at.set("areas/growth/about.md", FIRST["areas/growth/about.md"].replace("area: true", "area: true\nowner: grace").replace("People", "More people"));
    expect((await publish(at, base, [target])).left).toEqual([]);
    expect(at.text("areas/growth/about.md")).toMatch(/owner: grace[\s\S]*at least 200[\s\S]*More people/);
  });

  test("to a metric's own note stops it too", async () => {
    const at = workspace();
    const base = at.read();
    at.set("data/metrics/signups.md", FIRST["data/metrics/signups.md"].replace("every: week", "every: day"));
    expect((await publish(at, base, [{ kind: "metric.set", id: "areas/growth#Signups", every: "month" }])).changed).toBe(true);
  });

  test("that took away what an edit was about is counted, not called published", () => {
    const at = workspace();
    at.set("areas/growth/about.md", FIRST["areas/growth/about.md"].replace("Signups", "New people"));
    expect(lostEdits(at.read(), [target, { kind: "area.set", id: "areas/ops", name: "Operations" }])).toBe(1);
  });
});

describe("a publish that stopped", () => {
  const edits: OrgEdit[] = [
    { kind: "seat.add", id: "care-lead", title: "Care lead", parent: "pos-1", holder: null },
    { kind: "area.add", id: "new:a", name: "Care", parent: null, seat: "care-lead" },
    { kind: "metric.set", id: "areas/ops#Red hours", target: "at most 6 h" },
    { kind: "area.set", id: "areas/growth", name: "Reach" },
    { kind: "seat.remove", id: "pos-2" },
  ];
  // Every call that changes something, its answer lost once after it was done: the next press must not trip over it.
  test.each(["write", "move", "trash"] as const)("goes on after a %s whose answer was lost", async (call) => {
    const at = workspace();
    const base = at.read();
    const steps = publishPlan(base, applyEdits(base, edits));
    for (let lose = 0; lose < 4; lose += 1) {
      const each = workspace();
      let seen = 0;
      const io = { ...each.io, [call]: async (...args: [string, string, string?]) => {
        await (each.io[call] as (...a: unknown[]) => Promise<unknown>)(...args);
        if (seen++ === lose) throw new Error("the network went away");
      } } as NoteIO;
      let left = await runSteps(steps, io, false);
      if (left.left.length > 0) left = await runSteps(left.left, io, false);
      expect(left).toMatchObject({ left: [], said: "" });
      expect(each.read().areas.map((area) => area.id).sort()).toEqual(["areas/Care", "areas/Reach", "areas/ops"]);
    }
  });

  test("writes over a change only where it stopped at one, and only there", async () => {
    const at = workspace();
    const base = at.read();
    const both: OrgEdit[] = [{ kind: "seat.set", id: "pos-1", title: "Chief" }, { kind: "seat.set", id: "pos-2", title: "Lead" }];
    at.set("organization/positions/one/about.md", FIRST["organization/positions/one/about.md"].replace("CEO\n", "Boss\n"));
    at.set("organization/positions/two/about.md", FIRST["organization/positions/two/about.md"].replace("Growth lead", "Head"));
    const first = await publish(at, base, both);
    expect(first).toMatchObject({ changed: true });
    const second = await runSteps(first.left, at.io, true);
    expect(second.left).toHaveLength(1);
    expect(second.changed).toBe(true);
    expect(at.text("organization/positions/one/about.md")).toContain("Chief");
    expect(at.text("organization/positions/two/about.md")).toContain("Head");
  });
});

describe("what could never be published is refused when it is made", () => {
  const base = workspace().read();
  test("a formula no note can hold on one line", () => {
    expect(refusal(base, { kind: "metric.set", id: "areas/growth#Signups", formula: "count(a)\n/ count(b)" })).toMatch(/one line/);
  });
  test("two metrics of one name in an area", () => {
    expect(refusal(base, { kind: "metric.add", id: "new:1", area: "areas/ops", name: "churn" }, { kind: "metric.move", id: "areas/growth#Churn", to: "areas/ops" })).toMatch(/already tracks/);
    expect(refusal(base, { kind: "metric.set", id: "areas/growth#Churn", name: "signups" })).toMatch(/already tracks/);
  });
  test("a position whose areas were not all read can't be removed", () => {
    const none = { ...base, areas: [], unread: ["pos-2"] };
    expect(refusal(none, { kind: "seat.remove", id: "pos-2" })).toMatch(/could not be read/);
    const half = buildModel({ root: "areas", notes: [], people: new Map(), live: null, metrics: [], positions: [{ id: "pos-2", title: "Lead", areas: ["growth"], parent: "x" }] as never });
    expect(half.unread).toEqual(["pos-2"]);
  });
});

describe("the draft", () => {
  test("is kept for each workspace apart, and forgotten with the account", () => {
    setOrgDraft("a", () => ({ edits: [{ kind: "seat.remove", id: "pos-2" }] }));
    expect(orgDraft("a").edits).toHaveLength(1);
    expect(orgDraft("b").edits).toEqual([]);
    forgetOrgDrafts();
    expect(orgDraft("a").edits).toEqual([]);
  });
});
