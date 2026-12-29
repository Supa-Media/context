/**
 * A project's lifecycle.csv as the panel's Status section reads and approves it (doc projects/project-lifecycle
 * in @supa): which steps are open, the one line that says what holds it up, the row's step word, and an
 * approval written back. There is no separate approve step: approvers sit on the step they approve (Seyi, 2026-12-07).
 */
import { describe, expect, it } from "@jest/globals";
import { approveStep, blockingLine, blockStep, currentSteps, lifecycleAt, lifecycleCandidates, lifecyclePathOf, parseLifecycle, rowStep, skipStep, startLifecycle, stepsDone, unblockStep } from "../features/console/files/folderPage/projects/lifecycle";
import { linkedFile, myApproval, shortAt } from "../features/console/files/folderPage/projects/LifecycleStatus";

const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link";
const csv = (...rows: string[]) => [HEAD, ...rows].join("\n");
const BRIEF = 'brief,Write the brief,blocking,Bo,"Lin; Grace",,all,,active,,,"projects/x/about.md (Grace approved; Lin waiting)"';

describe("project lifecycle", () => {
  it("reads steps in order and leaves out rows with no id", () => {
    const steps = parseLifecycle(csv("brief,Write the brief,blocking,Ada,,,exists,,done,Ada,2026-12-03 9:10 AM ET,", ",,blocking,,,,,,,,,", "qa,QA,Verification,Grace,,,passes,,,,,"));
    expect(steps.map((step) => step.id)).toEqual(["brief", "qa"]);
    expect(steps[1]!.type).toBe("verification");
    expect(steps[1]!.state).toBe("waiting");
  });

  it("waits on the approvers of the open step, with no approve step of its own", () => {
    const steps = parseLifecycle(csv(BRIEF, "code,Code complete,blocking,Bo,,,merged,,waiting,,,"));
    expect(blockingLine(steps)).toEqual({ kind: "waiting", words: "Waiting on Lin to approve the brief" });
    expect(rowStep(steps)).toEqual({ kind: "waiting", words: "Write the brief · 1 of 2 approvals" });
  });

  it("reads approvals from the approved column, a sheet's typed header included", () => {
    const steps = parseLifecycle(['id:text,step,type,owner,approvers,state,approved', 'qa,QA,verification,Bo,"Grace; Lin",active,@grace'].join("\n"));
    expect(steps[0]!.approved).toEqual(["Grace"]);
    expect(blockingLine(steps)?.words).toBe("Waiting on Lin to approve QA");
  });

  it("runs neighbouring verification steps side by side, with no Now: in front", () => {
    const steps = parseLifecycle(csv("code,Code complete,blocking,Bo,,,merged,,done,Bo,,", "ux,UX review,verification,Lint Bot,,,85,,active,,,", "qa,QA,verification,Grace,,,passes,,waiting,,,", "live,Live,blocking,Bo,,,deployed,,waiting,,,"));
    expect(currentSteps(steps).map((step) => step.id)).toEqual(["ux", "qa"]);
    expect(blockingLine(steps)).toEqual({ kind: "moving", words: "UX review with Lint Bot and QA with Grace, side by side" });
    expect(stepsDone(steps)).toEqual({ done: 1, total: 4 });
  });

  it("names each side-by-side step's own approvers", () => {
    const steps = parseLifecycle(csv("ux,UX review,verification,Bo,Lint Bot,,85,,active,,,", "qa,QA,verification,Bo,Grace,,passes,,active,,,"));
    expect(blockingLine(steps)?.words).toBe("Waiting on Lint Bot to approve UX review and Grace to approve QA");
  });

  it("says blocked, and nothing once every step is done or skipped", () => {
    expect(blockingLine(parseLifecycle(csv("code,Code complete,blocking,Bo,,,merged,,blocked,,,waiting on the vendor")))?.kind).toBe("blocked");
    expect(blockingLine(parseLifecycle(csv("a,A,blocking,Bo,,,x,,done,,,", "b,B,blocking,Bo,,,x,,skipped,,,no need")))).toBeNull();
  });

  it("writes one approval, and the last one finishes the step and opens the next", () => {
    const text = csv(BRIEF, "code,Code complete,blocking,Bo,,,merged,,waiting,,,");
    const once = approveStep(text, "brief", "Lin", "2026-12-07 12:17 PM ET");
    expect(once).not.toBeNull();
    const steps = parseLifecycle(once!);
    expect(steps[0]).toMatchObject({ state: "done", by: "approved by Grace and Lin", at: "2026-12-07 12:17 PM ET", approved: ["Lin", "Grace"] });
    expect(steps[1]!.state).toBe("active");
    expect(once!.split("\n")[0]).toBe(`${HEAD},approved`);
    // Again, or by someone who is not an approver, or on a step not open: nothing to write.
    expect(approveStep(once!, "brief", "Lin", "x")).toBeNull();
    expect(approveStep(text, "brief", "Grace", "x")).toBeNull();
    expect(approveStep(text, "code", "Lin", "x")).toBeNull();
  });

  it("keeps a partial approval open and quotes cells that need it", () => {
    const text = csv('brief,Write the brief,blocking,Bo,"Ada; Grace",,all,"Two pages, at most",active,,,');
    const once = approveStep(text, "brief", "@ada", "x")!;
    const step = parseLifecycle(once)[0]!;
    expect(step).toMatchObject({ state: "active", approved: ["Ada"], prompt: "Two pages, at most" });
  });

  it("matches the viewer to an approver by name or handle, and finds the step's file", () => {
    const step = parseLifecycle(csv(BRIEF))[0]!;
    expect(myApproval(step, ["@lin"])).toBe("Lin");
    expect(myApproval(step, ["Grace"])).toBeNull();
    expect(linkedFile(step.link)).toBe("projects/x/about.md");
    expect(linkedFile("no file here")).toBeNull();
  });

  it("lives in a folder project's own folder, and says times short and in Eastern time", () => {
    expect(lifecyclePathOf("projects/harbor", "folder")).toBe("projects/harbor/lifecycle.csv");
    expect(lifecyclePathOf("projects/rota.md", "note")).toBe("projects/rota.lifecycle.csv");
    expect(shortAt("2026-12-07 10:40 AM ET")).toBe("10:40 AM Dec 7");
    expect(lifecycleAt(new Date("2026-12-07T17:17:00Z"))).toBe("2026-12-07 12:17 PM ET");
  });

  it("falls back to the nearest lifecycle.csv up the tree, single-note projects included (SUPA-191 fix 2)", () => {
    expect(lifecycleCandidates("projects/harbor", "folder")).toEqual(["projects/harbor/lifecycle.csv", "projects/lifecycle.csv", "lifecycle.csv"]);
    expect(lifecycleCandidates("projects/rota.md", "note")).toEqual(["projects/rota.lifecycle.csv", "projects/lifecycle.csv", "lifecycle.csv"]);
    expect(lifecycleCandidates("projects/harbor/kitchen", "folder")).toEqual(["projects/harbor/kitchen/lifecycle.csv", "projects/harbor/lifecycle.csv", "projects/lifecycle.csv", "lifecycle.csv"]);
  });

  it("gives an archived or template project only its own copy, as projectPlace skips them", () => {
    expect(lifecycleCandidates("archive/projects/old", "folder")).toEqual(["archive/projects/old/lifecycle.csv"]);
    expect(lifecycleCandidates("Archive/projects/old.md", "note")).toEqual(["Archive/projects/old.lifecycle.csv"]);
    expect(lifecycleCandidates("projects/_templates/sample", "folder")).toEqual(["projects/_templates/sample/lifecycle.csv"]);
  });

  it("starts a project's own copy from the folder's steps: states cleared, the first step active", () => {
    const template = ["id,step,type,owner,approvers,done when", "brief,Write the brief,blocking,,Lin,all", "ux,UX review,verification,,Lint Bot,85", "qa,QA,verification,,Grace,passes"].join("\n");
    const copy = startLifecycle(template)!;
    expect(copy.split("\n")[0]).toBe("id,step,type,owner,approvers,done when,state,by,at,link,approved,note");
    const steps = parseLifecycle(copy);
    expect(steps.map((step) => step.state)).toEqual(["active", "waiting", "waiting"]);
    expect(blockingLine(steps)?.words).toBe("Waiting on Lin to approve the brief");
    // A template that already carries states (another project's copy) starts over all the same.
    const used = startLifecycle(csv("a,A,blocking,Bo,,,x,,done,Bo,2026-12-01 9:00 AM ET,p.md", "b,B,blocking,Bo,,,x,,blocked,,,vendor"))!;
    expect(parseLifecycle(used).map((step) => [step.state, step.by, step.at, step.link])).toEqual([["active", "", "", ""], ["waiting", "", "", ""]]);
    expect(startLifecycle("id,step")).toBeNull();
  });

  it("skips an open step with who, when and why, and opens the next (Dec 7 mock)", () => {
    const text = csv(BRIEF, "code,Code complete,blocking,Bo,,,merged,,waiting,,,");
    const skipped = skipStep(text, "brief", "Ada", "  no brief for a fix  ", "2026-12-09 10:00 AM ET")!;
    const steps = parseLifecycle(skipped);
    expect(steps[0]).toMatchObject({ state: "skipped", by: "Ada", at: "2026-12-09 10:00 AM ET", note: "no brief for a fix", link: "projects/x/about.md (Grace approved; Lin waiting)" });
    expect(steps[1]!.state).toBe("active");
    expect(stepsDone(steps)).toEqual({ done: 1, total: 2 });
    // A reason is required, and only the open step can be skipped.
    expect(skipStep(text, "brief", "Ada", "   ", "x")).toBeNull();
    expect(skipStep(text, "code", "Ada", "why", "x")).toBeNull();
  });

  it("marks an open step blocked with what blocks it, keeps its link, and unblocks it", () => {
    const text = csv(BRIEF, "code,Code complete,blocking,Bo,,,merged,,waiting,,,");
    const blocked = blockStep(text, "brief", "waiting on the vendor")!;
    const steps = parseLifecycle(blocked);
    expect(steps[0]).toMatchObject({ state: "blocked", note: "waiting on the vendor", link: "projects/x/about.md (Grace approved; Lin waiting)" });
    expect(blockingLine(steps)).toEqual({ kind: "blocked", words: "Blocked at write the brief: waiting on the vendor" });
    // Blocked: no approval, no skip, no second block until it is unblocked.
    expect(approveStep(blocked, "brief", "Lin", "x")).toBeNull();
    expect(skipStep(blocked, "brief", "Ada", "why", "x")).toBeNull();
    expect(blockStep(blocked, "brief", "again")).toBeNull();
    const open = parseLifecycle(unblockStep(blocked, "brief")!);
    expect(open[0]).toMatchObject({ state: "active", note: "" });
    expect(unblockStep(text, "brief")).toBeNull();
    expect(blockStep(text, "brief", "")).toBeNull();
  });
});

describe("a parked step stays parked (Bug Basher's QA on #589, t_64ug)", () => {
  const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link,approved";
  const SHEET = [HEAD, "brief,Write the brief,blocking,Ada,Lin,,all,,active,,,,", "code,Code complete,blocking,Ada,,,merged,,parked,Ada,,Dec 14 backlog review,", "live,Live,blocking,Ada,,,deployed,,waiting,,,,"].join("\n");
  const stateOf = (text: string, id: string) => parseLifecycle(text).find((step) => step.id === id)?.state;

  it("approving the step before it leaves it parked, and the steps after it waiting", () => {
    const next = approveStep(SHEET, "brief", "Lin", "2026-12-09 2:10 PM ET")!;
    expect(stateOf(next, "brief")).toBe("done");
    expect(stateOf(next, "code")).toBe("parked");
    expect(stateOf(next, "live")).toBe("waiting");
  });

  it("skipping the step before it leaves it parked, and nothing after it opens", () => {
    const next = skipStep(SHEET, "brief", "Ada", "not needed", "2026-12-09 2:10 PM ET")!;
    expect(stateOf(next, "code")).toBe("parked");
    expect(stateOf(next, "live")).toBe("waiting");
    expect(currentSteps(parseLifecycle(next)).map((step) => step.id)).toEqual(["code"]);
  });

  it("a parked step can't be skipped, blocked or approved from the panel", () => {
    const parked = skipStep(SHEET, "brief", "Ada", "x", "t")!;
    expect(skipStep(parked, "code", "Ada", "why", "t")).toBeNull();
    expect(blockStep(parked, "code", "why")).toBeNull();
    expect(approveStep(parked, "code", "Ada", "t")).toBeNull();
  });

  it("the Projects row says parked, with why, and counts no approvals", () => {
    const parked = parseLifecycle([HEAD, "brief,Write the brief,blocking,Ada,Lin,,all,,parked,Ada,,Dec 14 backlog review,", "live,Live,blocking,Ada,,,deployed,,waiting,,,,"].join("\n"));
    expect(rowStep(parked)).toEqual({ kind: "waiting", words: "Write the brief: parked, Dec 14 backlog review" });
  });
});

describe("verification outcomes", () => {
  it("routes a failed check to the builder and keeps independent blockers", () => {
    const text = [
      "id,step,type,owner,approvers,state,builder,note,waiting_on",
      "qa,QA,verification,Lead,Reviewer,failed,Builder,Tests failed,Vendor",
      "ux,UX review,verification,Designer,Peer,blocked,,Needs a recording",
      "live,Live,blocking,Lead,,waiting,,",
    ].join("\n");
    const steps = parseLifecycle(text);
    expect(steps[0]?.state).toBe("failed");
    expect(myApproval(steps[0]!, ["Reviewer"])).toBeNull();
    expect(approveStep(text, "qa", "Reviewer", "now")).toBeNull();
    expect(skipStep(text, "qa", "Lead", "test", "now")).toBeNull();
    expect(blockingLine(steps)?.words).toMatch(/QA failed.*Builder.*Vendor.*Needs a recording/);
    expect(currentSteps(steps).map(({ id }) => id)).toEqual(["qa", "ux"]);
  });

  it("shows FYI recipients separately and ignores legacy self-review placeholders", () => {
    const text = [
      "id,step,type,owner,approvers,state",
      "qa,QA,verification,Lead,Reviewer; Builder's QA subagent; Urkel/Self Review UI Subagent; Bug Basher keeps blocking power (FYI),active",
    ].join("\n");
    expect(parseLifecycle(text)[0]).toMatchObject({ approvers: ["Reviewer"], fyi: ["Bug Basher"] });
  });
});

describe("dependency-based project steps", () => {
  const header = "id,step,type,assignee,estimate_min,state,depends_on,blocked_by,done_when,instructions,evidence";
  const sheet = [
    header,
    "plan,Plan,work,builder,10,done,,,,,plan.md",
    'publish,Publish,work,builder,5,pending,"plan,review",,,,',
    "access,Access,decision,@Ada,5,blocked,,Missing permissions,,,",
    "review,Review,review,subagent:cto,15,waiting,plan,,Tests pass,Inspect build,build.md",
    "design,Design,decision,position:designer,5,active,plan,,,,",
  ].join("\n");

  it("surfaces independent steps before their dependents and preserves the proof", () => {
    const steps = parseLifecycle(sheet);
    expect(currentSteps(steps).map(s => s.id)).toEqual(["review", "design"]);
    expect(steps[3]).toMatchObject({ owner: "subagent:cto", doneWhen: "Tests pass", prompt: "Inspect build", link: "build.md" });
    expect(steps[2]?.note).toBe("Missing permissions");
    expect(blockStep(sheet, "publish", "too early")).toBeNull();
    const held = sheet.replace("5,pending,", "5,blocked,");
    expect(parseLifecycle(unblockStep(held, "publish")!)[1]?.state).toBe("pending");
    expect(parseLifecycle(startLifecycle(sheet)!).map(s => s.state)).toEqual(["ready", "pending", "blocked", "pending", "pending"]);
  });

  it("keeps edits in the original eleven columns and never claims a start", () => {
    const blocked = blockStep(sheet, "review", "No preview")!;
    expect(blocked.split("\n")[0]).toBe(header);
    expect(parseLifecycle(blocked)[3]).toMatchObject({ state: "blocked", note: "No preview", link: "build.md" });
    expect(parseLifecycle(unblockStep(blocked, "review")!)[3]).toMatchObject({ state: "ready", note: "" });
    const skipped = skipStep(sheet, "review", "Ada", "Not needed", "now")!;
    expect(skipped.split("\n")[0]).toBe(header);
    expect(parseLifecycle(skipped)[1]?.state).toBe("ready");
    expect(currentSteps(parseLifecycle(skipped)).map(s => s.id)).toEqual(["publish", "design"]);
  });
});
