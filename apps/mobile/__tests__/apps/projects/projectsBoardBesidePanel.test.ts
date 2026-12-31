/**
 * @jest-environment jsdom
 */

/**
 * Three findings of the Dec 7 UI diff audit on Projects, with Steve Jobs's scope yes (2026-12-07):
 *
 * - A-H21: a Board with more columns than its room (beside the open panel) gives every column one width so the
 *   room ends at a column's edge and the rest scroll in sideways, as the List fits beside the panel (#431); never a
 *   column cut mid-card.
 * - A-P19: the lifecycle's waiting box draws the phone's layout at every width: the words and Open brief on one
 *   line, Approve on its own line under them.
 *
 * Sabotage: return null from `cutColumnWidth` and the "ends at a column's edge" checks fail; put Approve back in
 * the words' line and "Approve under the words" fails.
 */

import { afterEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cutColumnWidth } from "../../../features/console/files/folderPage/boardLayout";
import { STEPS_VERSIONS } from "@context/projects/tests/stepsVersions";
import { parseLifecycle } from "@context/projects/screens/logic/lifecycle";

const MIN = 200;
const GAP = 16;

describe("A-H21: a Board with more columns than room", () => {
  test("every column fits: the columns share the room as before", () => {
    expect(cutColumnWidth(1000, 4, MIN, GAP)).toBeNull();
    expect(cutColumnWidth(4 * MIN + 3 * GAP, 4, MIN, GAP)).toBeNull();
  });

  test("too many: one width, and the room ends at a column's edge", () => {
    for (const room of [560, 624, 700, 812, 1013]) {
      const width = cutColumnWidth(room, 6, MIN, GAP);
      expect(width).not.toBeNull();
      expect(width!).toBeGreaterThanOrEqual(MIN);
      const shown = Math.floor((room + GAP) / (width! + GAP));
      // The shown columns and their gaps fill the room to within a pixel of rounding, so nothing is cut mid-card.
      expect(room - (shown * width! + (shown - 1) * GAP)).toBeLessThan(shown);
      expect(room - (shown * width! + (shown - 1) * GAP)).toBeGreaterThanOrEqual(0);
    }
  });

  test("before the room is measured, nothing is fixed", () => {
    expect(cutColumnWidth(0, 6, MIN, GAP)).toBeNull();
  });
});

let roots: Root[] = [];
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link";
describe.each(STEPS_VERSIONS)("the steps, %s", (_version, LifecycleStatus) => {
  const STEPS = parseLifecycle([HEAD, 'brief,Write the brief,blocking,Ada,"Ada; Grace",,all,,active,,,projects/harbor/kitchen-plan.md'].join("\n"));

  async function draw(me: readonly string[]): Promise<HTMLElement> {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(createElement(LifecycleStatus, { steps: STEPS, me, onOpen: () => {}, onApprove: () => {} }));
    });
    return container;
  }

  describe("A-P19: the lifecycle's waiting box", () => {
    test("Approve under the words, Open brief on their line", async () => {
      const box = await draw(["Grace"]);
      const approveRow = box.querySelector('[data-testid="lifecycle-approve-row"]');
      const open = box.querySelector('[data-testid="lifecycle-open"]');
      expect(approveRow).not.toBeNull();
      expect(open).not.toBeNull();
      // Open shares a line with the words; Approve is in a row of its own, not that line.
      expect(approveRow!.contains(open)).toBe(false);
      const line = box.querySelector('[data-testid="lifecycle-blocker-line"]');
      expect(line!.contains(open)).toBe(true);
      expect(line!.textContent).toContain("waiting on");
      expect(line!.contains(box.querySelector('[data-testid="lifecycle-approve"]'))).toBe(false);
    });

    test("a member, who has no Approve, sees the one line", async () => {
      const box = await draw(["Lin"]);
      expect(box.querySelector('[data-testid="lifecycle-approve-row"]')).toBeNull();
      expect(box.querySelector('[data-testid="lifecycle-open"]')).not.toBeNull();
    });
  });

  describe("SUPA-191 fix 2: a project with no lifecycle of its own", () => {
    const FOLDER = parseLifecycle(
      ["id,step,type,owner,approvers,done when", "brief,Write the brief,blocking,,Lin,all", "code,Code complete,blocking,,,merged"].join("\n"),
    );

    async function drawFrom(props: Record<string, unknown>): Promise<HTMLElement> {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(createElement(LifecycleStatus, { steps: FOLDER, onOpen: () => {}, from: "projects/lifecycle.csv", ...props }));
      });
      return container;
    }

    test("shows the folder's steps as not started, with Start lifecycle for a member", async () => {
      let started = 0;
      const box = await drawFrom({ me: ["Lin"], onStart: () => (started += 1), onApprove: () => {} });
      expect(box.textContent).toContain("Not started · steps from projects/lifecycle.csv");
      expect(box.textContent).toContain("Steps");
      expect(box.textContent).toContain("0 of 2 done");
      // Nothing is open, so nobody is asked to approve and no step offers Skip.
      expect(box.querySelector('[data-testid="lifecycle-approve"]')).toBeNull();
      expect(box.querySelector('[data-testid="lifecycle-skip"]')).toBeNull();
      const start = box.querySelector('[data-testid="lifecycle-start"]') as HTMLElement;
      await act(async () => start.click());
      expect(started).toBe(1);
    });

    test("a visitor sees it not started, with nothing to press", async () => {
      const box = await drawFrom({});
      expect(box.textContent).toContain("Not started");
      expect(box.querySelector('[data-testid="lifecycle-start"]')).toBeNull();
    });
  });

  describe("Skip and Blocked on the open step (the Dec 7 mock)", () => {
    async function drawActs(steps = STEPS): Promise<{ box: HTMLElement; calls: string[] }> {
      const calls: string[] = [];
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(
          createElement(LifecycleStatus, {
            steps,
            me: ["Lin"],
            onOpen: () => {},
            onSkip: async (_step: unknown, reason: string) => (calls.push(`skip:${reason}`), true),
            onBlock: async (_step: unknown, reason: string) => (calls.push(`block:${reason}`), true),
            onUnblock: () => calls.push("unblock"),
          }),
        );
      });
      return { box: container, calls };
    }

    test("Skip asks why before it saves", async () => {
      const { box, calls } = await drawActs();
      await act(async () => (box.querySelector('[data-testid="lifecycle-skip"]') as HTMLElement).click());
      expect(box.querySelector('[data-testid="lifecycle-ask-skip"]')).not.toBeNull();
      expect((box.querySelector("input") as HTMLInputElement).placeholder).toBe("Why skip it? (required)");
      expect(calls).toEqual([]);
    });

    test("Blocked asks what blocks it; a blocked step offers Unblock", async () => {
      const { box } = await drawActs();
      await act(async () => (box.querySelector('[data-testid="lifecycle-block"]') as HTMLElement).click());
      expect((box.querySelector("input") as HTMLInputElement).placeholder).toBe("What blocks it?");
      const blocked = parseLifecycle(
        ["id,step,type,owner,approvers,done when,state,note", "brief,Write the brief,blocking,Ada,Lin,all,blocked,vendor late"].join("\n"),
      );
      const drawn = await drawActs(blocked);
      expect(drawn.box.textContent).toContain("Write the brief: blocked, vendor late");
      expect(drawn.box.textContent).toContain("Blocked by vendor late");
      await act(async () => (drawn.box.querySelector('[data-testid="lifecycle-unblock"]') as HTMLElement).click());
      expect(drawn.calls).toEqual(["unblock"]);
    });
  });
});
