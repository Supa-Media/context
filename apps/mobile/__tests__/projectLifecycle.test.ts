/**
 * A project's lifecycle.csv as the panel's Status section reads it (doc projects/project-lifecycle in @supa):
 * which steps are open, the one line that says what holds it up, and steps done.
 */
import { describe, expect, it } from "@jest/globals";
import { blockingLine, currentSteps, lifecyclePathOf, parseLifecycle, stepsDone } from "../features/console/files/folderPage/projects/lifecycle";
import { shortAt } from "../features/console/files/folderPage/projects/LifecycleStatus";

const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link";
const csv = (...rows: string[]) => [HEAD, ...rows].join("\n");

describe("project lifecycle", () => {
  it("reads steps in order and leaves out rows with no id", () => {
    const steps = parseLifecycle(csv("brief,Write the brief,blocking,Ada,,,exists,,done,Ada,2026-12-03 9:10 AM ET,", ",,blocking,,,,,,,,,", "qa,QA,Verification,Grace,,,passes,,,,,"));
    expect(steps.map((step) => step.id)).toEqual(["brief", "qa"]);
    expect(steps[1]!.type).toBe("verification");
    expect(steps[1]!.state).toBe("waiting");
  });

  it("waits on the approvers who have not said yes", () => {
    const steps = parseLifecycle(csv('approve,Approve the brief,blocking,Ada,"Bo; Grace",,all,,active,,,"Bo approved; Grace waiting"'));
    expect(blockingLine(steps)).toEqual({ kind: "waiting", words: "Waiting on Grace to approve the brief" });
  });

  it("runs neighbouring verification steps side by side, and stops at a blocking step", () => {
    const steps = parseLifecycle(csv("code,Code complete,blocking,Bo,,,merged,,done,Bo,,", "ux,UX review,verification,Lint Bot,,,85,,active,,,", "qa,QA,verification,Grace,,,passes,,waiting,,,", "live,Live,blocking,Bo,,,deployed,,waiting,,,"));
    expect(currentSteps(steps).map((step) => step.id)).toEqual(["ux", "qa"]);
    expect(blockingLine(steps)?.kind).toBe("moving");
    expect(stepsDone(steps)).toEqual({ done: 1, total: 4 });
  });

  it("says blocked, and nothing once every step is done or skipped", () => {
    expect(blockingLine(parseLifecycle(csv("ready,Ready to code,blocking,Bo,,,ready,,blocked,,,waiting on the vendor")))?.kind).toBe("blocked");
    expect(blockingLine(parseLifecycle(csv("a,A,blocking,Bo,,,x,,done,,,", "b,B,blocking,Bo,,,x,,skipped,,,no need")))).toBeNull();
  });

  it("lives in a folder project's own folder, and says times short", () => {
    expect(lifecyclePathOf("projects/harbor", "folder")).toBe("projects/harbor/lifecycle.csv");
    expect(lifecyclePathOf("projects/rota.md", "note")).toBeNull();
    expect(shortAt("2026-12-07 10:40 AM ET")).toBe("10:40 AM Dec 7");
  });
});
