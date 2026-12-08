/**
 * A project's lifecycle.csv as the panel's Status section reads and approves it (doc projects/project-lifecycle
 * in @supa): which steps are open, the one line that says what holds it up, the row's step word, and an
 * approval written back. There is no separate approve step: approvers sit on the step they approve (Seyi, 2026-12-07).
 */
import { describe, expect, it } from "@jest/globals";
import { approveStep, blockingLine, currentSteps, lifecycleAt, lifecyclePathOf, parseLifecycle, rowStep, stepsDone } from "../features/console/files/folderPage/projects/lifecycle";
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
    expect(lifecyclePathOf("projects/rota.md", "note")).toBeNull();
    expect(shortAt("2026-12-07 10:40 AM ET")).toBe("10:40 AM Dec 7");
    expect(lifecycleAt(new Date("2026-12-07T17:17:00Z"))).toBe("2026-12-07 12:17 PM ET");
  });
});
