// Work goes only to somebody mail reaches (`../rules/inbox.js`), with a small host reading of projects. The write tool's
// refusal is `apps/mcp/test/assigneeInbox.test.mjs` and `lifecycleOwners.test.mjs`. Fake values only.
//
// Sabotage: return null from `newAssignee`, or drop its comparison with `previous`; return [] from `changedOwners` → fails.
import test from "node:test";
import assert from "node:assert/strict";

import { inboxRules } from "../rules/inbox.js";

const { newAssignee, changedOwners, problem } = inboxRules({
  roots: ["projects"],
  idKey: "id",
  isProjectId: (value) => /^[A-Z]+-\d+$/.test(value ?? ""),
  projectPlace: (path, roots) => (roots.includes(path.split("/")[0]) ? { kind: "folder" } : null),
  assigneeOf: (props) => {
    const name = String(props?.assignee ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
    return ["", "unassigned", "none"].includes(name) ? null : name;
  },
  isFinished: (status) => status === "done",
  projectOfLifecycle: (path) => (/^projects\/[^_/][^/]*\/lifecycle\.csv$/.test(path) ? path.split("/")[1] : null),
});

const NOTE = "projects/demo/about.md";
const page = (assignee, more = "status: in progress") => `---\ntitle: Demo\n${assignee === null ? "" : `assignee: ${assignee}\n`}${more}\n---\n# Demo\n`;
const outside = async (names) => names.filter((name) => ["Outside Driver", "ghost"].includes(name));
const noInbox = (path, previous, next, unreached = outside) => problem({ path, previous, next }, unreached);

const SHEET = "projects/demo/lifecycle.csv";
const HEAD = "id,step,type,owner,approvers,due,state,by,at,link,approved";
const sheet = (...lines) => [HEAD, ...lines].join("\n") + "\n";
const NOBODY = new Set(["ghost bot", "claude project"]);
const unreached = async (names) => names.filter((name) => NOBODY.has(name.toLowerCase()));
const noOwner = (path, previous, next, judge) => problem({ path, previous, next, sheet: true }, judge);

test("only a new or changed holder of an open project is looked at", () => {
  assert.equal(newAssignee(NOTE, page("Wren"), page('"Outside Driver"')), "Outside Driver");
  assert.equal(newAssignee(NOTE, null, page("Wren (until Monday)")), "Wren");
  assert.equal(newAssignee(NOTE, page("ghost"), page("ghost", "status: verifying")), null, "one it already had");
  for (const nobody of [null, "", "unassigned", "none"]) assert.equal(newAssignee(NOTE, page("Wren"), page(nobody)), null, String(nobody));
  assert.equal(newAssignee(NOTE, page("Wren"), page("ghost", "status: done")), null, "finished");
  assert.equal(newAssignee("resources/how-to.md", null, page("ghost")), null, "no project");
  assert.equal(newAssignee("areas/shop/demo.md", null, page("ghost", "id: DEMO-4")), "ghost", "a project wherever it sits");
  assert.equal(newAssignee(NOTE, null, "# Demo\n\nassignee: ghost\n"), null, "in the text, not the front matter");
});

test("a new holder no mail reaches is refused, and nothing is where that can't be told", async () => {
  assert.match(await noInbox(NOTE, page("Wren"), page("Outside Driver")), /nothing was written: assignee Outside Driver has no mailbox here/);
  assert.equal(await noInbox(NOTE, page("ghost"), page("Wren")), null);
  assert.equal(await noInbox(NOTE, null, page("ghost"), async () => null), null);
  assert.equal(await noInbox(NOTE, null, page("ghost"), async () => []), null);
});

test("only open steps whose owner is new or changed are checked", () => {
  const before = sheet("brief,Brief,blocking,Ghost Bot,,,active,,,,", "qa,QA,verification,Urkel,,,waiting,,,,");
  assert.deepEqual(changedOwners(SHEET, before, before), [], "a sheet from before the rule still saves as it is");
  assert.deepEqual(changedOwners(SHEET, before, sheet("brief,Brief,blocking,Ghost Bot,,,active,,,,", "qa,QA,verification,Ghost Bot (temp),,,waiting,,,,")).map((each) => [each.id, each.names]), [["qa", ["Ghost Bot"]]]);
  assert.deepEqual(changedOwners(SHEET, null, sheet("old,Old,blocking,Ghost Bot,,,done,,,,")), [], "a closed step is not checked");
  assert.deepEqual(changedOwners("projects/demo/budget.csv", null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,")), [], "other sheets are untouched");
  assert.deepEqual(changedOwners("projects/_templates/demo/lifecycle.csv", null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,")), [], "a template's placeholders are untouched");
});

test("a new owner with no inbox is refused; one name that reaches someone is enough", async () => {
  assert.match(await noOwner(SHEET, null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,"), unreached), /nothing was written: step qa \(owner Ghost Bot\) has no inbox/);
  assert.equal(await noOwner(SHEET, null, sheet("qa,QA,verification,Ghost Bot; Urkel,,,waiting,,,,"), unreached), null);
  assert.equal(await noOwner(SHEET, null, sheet("qa,QA,verification,Urkel,,,waiting,,,,"), unreached), null);
  assert.equal(await noOwner(SHEET, null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,"), async () => null), null, "where the object can't tell, nothing is refused");
});

test("graph assignees validate named inboxes without treating positions or subagents as people", async () => {
  const csv = "id,step,type,assignee,state,depends_on,blocked_by,evidence\na,Song,work,builder,active,,,\nb,Review,review,subagent:cto,pending,a,,\nc,Book,decision,@ghost,pending,b,,\nd,Pay,decision,position:cfo,pending,c,,";
  assert.deepEqual(changedOwners(SHEET, null, csv), [{ id: "c", owner: "@ghost", names: ["ghost"] }]);
  assert.match(await noOwner(SHEET, null, csv, async names => names), /no inbox/);
  assert.deepEqual(changedOwners(SHEET, csv, csv), []);
  assert.deepEqual(changedOwners(SHEET, null, csv.replace("@ghost,pending", "@ghost,cancelled")), []);
});
