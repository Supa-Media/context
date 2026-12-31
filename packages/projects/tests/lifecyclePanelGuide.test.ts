/**
 * @jest-environment jsdom
 */

/**
 * The lifecycle Status section drawn to the Context UI/UX guide (resources/design/ui-guide in @supa, draft held for
 * the owner's approval):
 *
 * - No status pills, anywhere (Sayo, 2026-12-08): the top line is plain words, never a tinted box; "side by side" is
 *   words, never a Pill; no coloured dot or ring marks a step.
 * - Due dates on lifecycle steps (Steve Jobs, 2026-12-09, guide section 7): an open step says "due 6:00 PM ET Dec 9"
 *   from the `due` column, "overdue" once past it; a done or skipped step shows no date.
 *
 * Sabotage: put `backgroundColor: colors.warnWash` back on the top line and "no tinted box" fails; return the words
 * from `dueWords` for a done step and "done steps show no date" fails; drop the New York offset in `dueMs` and the
 * EST/EDT checks fail.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { dueMs, dueWords, parseLifecycle } from "../screens/logic/lifecycle";
import { rowStepOf } from "../screens/logic/projectList";
import { STEPS_VERSIONS } from "./stepsVersions";

let roots: Root[] = [];
beforeEach(() => void jest.spyOn(Date, "now").mockReturnValue(NOON_DEC_9));
afterEach(() => {
  jest.restoreAllMocks();
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link,due";
const csv = (...rows: string[]) => parseLifecycle([HEAD, ...rows].join("\n"));
const NOON_DEC_9 = Date.UTC(2026, 11, 9, 17, 0); // 12:00 PM ET, Dec 9 2026 (EST, UTC-5)

describe("due dates on lifecycle steps", () => {
  test("reads a due time in Eastern time, winter and summer", () => {
    expect(dueMs("2026-12-09 6:00 PM ET")).toBe(Date.UTC(2026, 11, 9, 23, 0));
    expect(dueMs("2026-07-01 9:30 AM ET")).toBe(Date.UTC(2026, 6, 1, 13, 30));
    expect(dueMs("2026-12-09 12:15 AM ET")).toBe(Date.UTC(2026, 11, 9, 5, 15));
    // A bare day is due at the end of it.
    expect(dueMs("2026-12-09")).toBe(Date.UTC(2026, 11, 10, 4, 59));
    expect(dueMs("")).toBeNull();
    expect(dueMs("Friday")).toBeNull();
  });

  test("says due while there is time, overdue once past it", () => {
    const [open, late] = csv("code,Code complete,blocking,Bo,,,merged,,active,,,,2026-12-09 6:00 PM ET", "qa,QA,blocking,Bo,,,passes,,waiting,,,,2026-12-08 5:00 PM ET");
    expect(dueWords(open!, NOON_DEC_9)).toEqual({ words: "due 6:00 PM ET Dec 9", overdue: false });
    expect(dueWords(late!, NOON_DEC_9)).toEqual({ words: "overdue", overdue: true });
  });

  test("done steps show no date, and a step with no due says nothing", () => {
    const [done, skipped, none] = csv(
      "brief,Write the brief,blocking,Bo,,,all,,done,Bo,2026-12-07 9:00 AM ET,,2026-12-01 9:00 AM ET",
      "fields,Estimate,blocking,Bo,,,set,,skipped,Bo,,,2026-12-01 9:00 AM ET",
      "code,Code complete,blocking,Bo,,,merged,,active,,,,",
    );
    expect(dueWords(done!, NOON_DEC_9)).toBeNull();
    expect(dueWords(skipped!, NOON_DEC_9)).toBeNull();
    expect(dueWords(none!, NOON_DEC_9)).toBeNull();
  });
});

describe.each(STEPS_VERSIONS)("the steps, %s", (_version, LifecycleStatus) => {
  async function draw(steps: ReturnType<typeof csv>, status = ""): Promise<HTMLElement> {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(createElement(LifecycleStatus, { steps, status, me: ["Lin"], onOpen: () => {}, onApprove: () => {} }));
    });
    return container;
  }

  describe("no status pills in the Status section", () => {
    test("the top line is words with no tinted box, for every kind", async () => {
      const kinds = [
        csv('brief,Write the brief,blocking,Ada,"Lin",,all,,active,,,,'),
        csv("brief,Write the brief,blocking,Ada,,,all,,blocked,,,no quote,"),
        csv("code,Code complete,blocking,Ada,,,merged,,active,,,,"),
        csv("code,Code complete,blocking,Ada,,,merged,,done,Ada,,,"),
      ];
      for (const steps of kinds) {
        const box = await draw(steps);
        const line = box.querySelector('[data-testid^="lifecycle-blocker"]') as HTMLElement | null;
        expect(line).not.toBeNull();
        expect(getComputedStyle(line!).backgroundColor).toMatch(/^(|transparent|rgba\(0, 0, 0, 0\))$/);
      }
    });

    test("side by side is plain words, and open steps say when they are due", async () => {
      const box = await draw(
        csv(
          "code,Code complete,blocking,Ada,,,merged,,done,Ada,2026-12-08 4:00 PM ET,,2026-12-08 6:00 PM ET",
          "ux,UX review,verification,Ada,,,85,,active,,,,2026-12-09 6:00 PM ET",
          "qa,QA,verification,Ada,,,passes,,active,,,,2026-12-08 6:00 PM ET",
        ),
      );
      const side = box.querySelectorAll('[data-testid="lifecycle-side-by-side"]');
      expect(side.length).toBe(2);
      for (const each of Array.from(side)) expect(each.textContent).toBe("side by side");
      expect(box.querySelector('[data-testid="lifecycle-step-ux-due"]')?.textContent).toBe("due 6:00 PM ET Dec 9");
      expect(box.querySelector('[data-testid="lifecycle-step-qa-overdue"]')?.textContent).toBe("overdue");
      expect(box.querySelector('[data-testid="lifecycle-step-code-due"]')).toBeNull();
      expect(box.querySelector('[data-testid="lifecycle-step-code-overdue"]')).toBeNull();
    });
  });

  describe("the step track (call 1, picked 2026-12-08)", () => {
    test("every step in a row: done ones crossed out, the open one says what it needs", async () => {
      const box = await draw(
        csv(
          "brief,Write the brief,blocking,Ada,,,all,,done,Ada,2026-12-07 9:00 AM ET,,",
          'assign,Work assigned,blocking,Ada,"Lin; Grace",,named,,active,,,,',
          "code,Code complete,blocking,Ada,,,merged,,waiting,,,,",
        ),
      );
      const track = box.querySelector('[data-testid="lifecycle-track"]');
      expect(track?.textContent).toBe("Write the briefWork assigned: waiting on Lin and GraceCode complete");
      const done = box.querySelector('[data-testid="lifecycle-track-brief"]') as HTMLElement;
      expect(getComputedStyle(done).textDecorationLine || getComputedStyle(done).textDecoration).toContain("line-through");
      expect(box.querySelector('[data-testid="lifecycle-blocker-waiting"]')?.getAttribute("aria-label")).toBe("Waiting on Lin and Grace to approve work assigned");
    });
  });

  describe("the open step on a project's row", () => {
    test("says the open step as the track does; nothing once every step is done", () => {
      expect(rowStepOf([HEAD, 'brief,Write the brief,blocking,Ada,"Lin; Grace",,all,,active,,,,'].join("\n"))).toEqual({ kind: "waiting", words: "Write the brief: waiting on Lin and Grace" });
      expect(rowStepOf([HEAD, "code,Code complete,blocking,Ada,,,merged,,blocked,,,no quote,"].join("\n"))?.kind).toBe("blocked");
      expect(rowStepOf([HEAD, "code,Code complete,blocking,Ada,,,merged,,done,Ada,,,"].join("\n"))).toBeNull();
      expect(rowStepOf(null)).toBeNull();
    });
  });

  describe("Mock Verifier nits on #528", () => {
    const STEPS = () =>
      csv(
        "brief,Write the brief,blocking,Ada,,,all,,done,Ada,2026-12-07 9:00 AM ET,,",
        "fields,Estimate,blocking,Ada,,,set,,skipped,Ada,2026-12-07 9:05 AM ET,,",
        "ux,UX review,verification,Ada,,,85,,active,,,,",
        "qa,QA,verification,Ada,,,passes,,active,,,,",
      );

    test("a skipped step says Skipped, in sentence case", async () => {
      const box = await draw(STEPS());
      expect(box.querySelector('[data-testid="lifecycle-step-fields"]')?.textContent).toContain("Skipped");
    });

    test("on a phone, side by side gives its room to the owner", async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(createElement(LifecycleStatus, { steps: STEPS(), me: [], onOpen: () => {}, phone: true }));
      });
      expect(container.querySelector('[data-testid="lifecycle-side-by-side"]')).toBeNull();
      const desktop = await draw(STEPS());
      expect(desktop.querySelectorAll('[data-testid="lifecycle-side-by-side"]').length).toBe(2);
    });
  });

  describe("a parked step (Steve Jobs, t_hjjd, 2026-12-09)", () => {
    const PARKED = () =>
      csv(
        "brief,Write the brief,blocking,Ada,Lin,,all,,parked,Ada,,Dec 14 backlog review,2026-12-08 5:00 PM ET",
        "code,Code complete,blocking,Bo,,,merged,,waiting,,,,",
      );

    test("reads parked with its reason, never waiting on anyone, and holds the steps after it", async () => {
      const box = await draw(PARKED());
      expect(box.querySelector('[data-testid="lifecycle-blocker-waiting"]')?.getAttribute("aria-label")).toBe("Parked at write the brief: Dec 14 backlog review");
      expect(box.querySelector('[data-testid="lifecycle-track-brief"]')?.textContent).toBe("Write the brief: parked, Dec 14 backlog review");
      expect(box.querySelector('[data-testid="lifecycle-step-brief-parked"]')?.textContent).toBe("Parked");
      expect(box.querySelector('[data-testid="lifecycle-step-brief-overdue"]')).toBeNull();
      expect(box.querySelector('[data-testid="lifecycle-approve"]')).toBeNull();
      expect(box.textContent).not.toContain("waiting on");
    });

    test("the project's row says parked too", () => {
      expect(rowStepOf([HEAD, "brief,Write the brief,blocking,Ada,Lin,,all,,parked,Ada,,Dec 14 backlog review,"].join("\n"))).toEqual({ kind: "waiting", words: "Write the brief: parked, Dec 14 backlog review" });
    });

    test("a verification run stops at a parked step", () => {
      const run = csv("ux,UX review,verification,Ada,,,85,,active,,,,", "qa,QA,verification,Bo,,,passes,,parked,,,Dec 14,", "a11y,Accessibility,verification,Bo,,,ok,,waiting,,,,");
      expect(rowStepOf([HEAD, "ux,UX review,verification,Ada,,,85,,active,,,,", "qa,QA,verification,Bo,,,passes,,parked,,,Dec 14,"].join("\n"))?.words).toBe("UX review");
      expect(run.map((step) => step.state)).toEqual(["active", "parked", "waiting"]);
    });
  });

  describe("explicit lifecycle exceptions", () => {
    test("a failed check names the repair owner with a red status and leaves other blockers visible", async () => {
      const box = await draw(csv(
        "qa,QA,verification,Grace,Lin,,passes,,failed,,,,",
        "ux,UX review,verification,Bo,,,85,,blocked,,,Mock is missing,",
      ));
      expect(box.querySelector('[data-testid="lifecycle-track-qa"]')?.textContent).toBe("QA failed · back with Grace");
      expect(box.querySelector('[data-testid="lifecycle-track-ux"]')?.textContent).toContain("Mock is missing");
      expect(box.querySelector('[data-testid="lifecycle-step-qa"] [role="button"]')?.textContent).toBe("QA failedside by side");
      expect(box.querySelector('[data-testid="lifecycle-details-qa"]')?.textContent).toContain("Back with Grace");
      expect(box.querySelector('[data-testid="lifecycle-details-qa"]')?.textContent).not.toContain("Approvers");
      expect(box.querySelector('[data-testid="lifecycle-approve"]')).toBeNull();
    });

    test("a deferred project hides approval asks in the row and panel", async () => {
      const step = "brief,Write the brief,blocking,Ada,Lin,,,,active,,,,2026-12-08";
      const box = await draw(csv(step), "Deferred");
      expect(box.querySelector('[data-testid="lifecycle-blocker-waiting"]')?.textContent).toContain("Project deferred");
      expect(box.querySelector('[data-testid="lifecycle-approve"]')).toBeNull();
      expect(box.querySelector('[data-testid="lifecycle-step-brief-overdue"]')).toBeNull();
      expect(rowStepOf([HEAD, step].join("\n"), " Deferred "))
        .toEqual({ kind: "waiting", words: "Project deferred" });
    });

    test("a historical brief is only closed with explicit evidence on a shipped project", async () => {
      const historical = "brief,Write the brief,blocking,Bo,Lin,,,,historical,,,projects/example/release.md,";
      const live = "live,Live,blocking,Bo,,,,,done,,,projects/example/release.md,";
      const box = await draw(csv(historical, live));
      expect(box.querySelector('[data-testid="lifecycle-step-brief"]')?.textContent).toContain("Historical exception");
      const track = box.querySelector('[data-testid="lifecycle-track-brief"]')!;
      expect(getComputedStyle(track).textDecorationLine || getComputedStyle(track).textDecoration).not.toContain("line-through");
      const title = getComputedStyle(track.firstElementChild!);
      expect(title.textDecorationLine || title.textDecoration).toContain("line-through");
      expect(csv(historical)[0]?.state).toBe("waiting");
      expect(csv(historical.replace("projects/example/release.md", ""), live)[0]?.state).toBe("waiting");
    });
  });

  test("shows a blocker alongside an independent review and its evidence", async () => {
    const box = await draw(parseLifecycle([
      "id,step,type,assignee,estimate_min,state,depends_on,blocked_by,done_when,instructions,evidence",
      "access,Access,decision,@Ada,5,blocked,,Missing permissions,,,",
      "review,Review,review,subagent:cto,10,waiting,,,Tests pass,Check build,build.md",
    ].join("\n")));
    expect(box.textContent).toContain("Missing permissions");
    expect(box.querySelector('[data-testid="lifecycle-details-review"]')?.textContent).toContain("Evidence build.md");
    expect(box.textContent).toContain("CTO");
  });
});
