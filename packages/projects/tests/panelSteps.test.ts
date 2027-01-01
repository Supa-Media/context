/**
 * @jest-environment jsdom
 */

/**
 * A project panel's steps, step by step: what they say, which files they read, and what a press saves or opens. A save
 * must carry the version it read, or it would write over what somebody else saved meanwhile.
 *
 * Sabotage: drop the etag, the second read, a refusal's words or a saved field in `logic/useLifecycleSheet.ts`, or what
 * a press opens in `PanelSteps.tsx` or `StepLine.tsx`, and a case fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FolderAppViews, FolderListSource, NoInbox, SheetHost } from "@context/sdk/folder";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { projectsViews } from "../screens";
import { parseLifecycle } from "../screens/logic/lifecycle";
import { forgetFreshLifecycleReads } from "../screens/logic/useNearestLifecycle";

const NOW = Date.UTC(2026, 11, 9, 17, 0);
beforeEach(() => void jest.useFakeTimers({ now: NOW, doNotFake: ["setTimeout", "setImmediate", "queueMicrotask", "nextTick", "performance"] }));
afterEach(() => {
  jest.useRealTimers();
  document.body.innerHTML = "";
});

const OWN = "projects/harbor/lifecycle.csv";
const FOLDER = "projects/lifecycle.csv";
const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link,due,approved,note,waiting_on,fyi,builder";
const sheet = (...rows: string[]) => [HEAD, ...rows].join("\n");
const RUN = sheet(
  "brief,Write the brief,blocking,Ada,Lin,resources/brief.md (the form),Lin says yes,Read the notes first,done,Ada,2026-12-07 9:00 AM ET,projects/harbor/about.md,,,,,,,",
  "fields,Estimate,blocking,Ada,,,set,,skipped,Ada,2026-12-07 9:05 AM ET,,,,No budget line,,,,",
  "mock,Mock,blocking,Ada,,,drawn,,skipped,Ada,,no need,,,,,,,",
  `ux,UX review,verification,Bo,"Lint Bot; Grace; Builder's QA subagent",,85,,active,,,mocks/harbor.md (v2),2026-12-09 6:00 PM ET,Lint Bot,,,Dev; Lin,Bo,`,
  "qa,QA,verification,Ada,Lin,,passes,,active,,,,2026-12-08 6:00 PM ET,,,,,,",
  "live,Live,blocking,,,,deployed,,waiting,,,,2026-12-12,,,,,,",
);
const one = (state: string, more = "") => sheet(`brief,Write the brief,blocking,Ada,Lin,,all,,${state},,,projects/harbor/about.md,,,${more},,,Bo`, "code,Code complete,blocking,Bo,,,merged,,waiting,,,,,,,,,,");
const GRAPH = [
  "id,step,type,assignee,estimate_min,state,depends_on,blocked_by,done_when,instructions,evidence",
  "access,Access,decision,@Ada,5,blocked,,Missing permissions,Keys are in,,",
  "build,Build,work,builder,40,waiting,access,,Tests pass,Start small,",
  "review,Review,review,subagent:cto,10,waiting,,,Tests pass,Check build,build.md",
  "sign,Sign off,review,position:night-lead,10,waiting,build,,Signed,,",
  "old,Old plan,work,builder,10,cancelled,,,,,",
  "first,First cut,work,builder,10,done,,,,,cut.md",
].join("\n");

const Steps: FolderAppViews["panel"]["Steps"] = projectsViews.panel.Steps;
interface Setting {
  readonly files: Record<string, string>;
  readonly me?: readonly string[];
  readonly status?: string;
  readonly phone?: boolean;
  readonly kind?: "folder" | "note";
  readonly noInbox?: readonly NoInbox[] | null;
  /** What saving answers in place of a yes. */
  readonly refuse?: Error;
  /** Saving takes longer than a press does. */
  readonly slow?: boolean;
  /** The files somebody else saved after the panel read them. */
  readonly meanwhile?: Record<string, string>;
  readonly noHost?: boolean;
}

/** What a save changed, in the sheet's own words. */
const changes = (from: string | undefined, to: string) => (from === undefined ? `${to.split("\n").length} new lines` : to.split("\n").filter((line, at) => line !== "" && line !== from.split("\n")[at]).join(" / "));

/** Everything the panel draws, saves and opens, saves and opens while `steps` are taken: a testID pressed (`id=words` the one that says so), `project name` opened in the same panel, `elsewhere state` for the brief saved by somebody else, `wait` for a slow save, or `type words`, `enter` and `escape` in the reason box. */
async function walked({ files, me = ["Lin"], status = "in progress", phone = false, kind = "folder", noInbox, refuse, slow = false, meanwhile, noHost = false }: Setting, steps: readonly string[]) {
  forgetFreshLifecycleReads();
  const asked: string[] = [];
  const read = { ...files };
  const held = { ...files };
  const heard = new Set<() => void>();
  const source = {
    readBody: async (path: string) => (read[path] === undefined ? null : { text: read[path]!, encrypted: false }),
    list: async () => ({ notes: [], complete: true }),
    get: async () => null,
    subscribe: (hear: () => void) => (heard.add(hear), () => void heard.delete(hear)),
  } as unknown as FolderListSource;
  const host: SheetHost = {
    me,
    io: {
      read: async (path) => {
        Object.assign(held, meanwhile);
        if (held[path] === undefined) throw new Error("There is no such file.");
        return { text: held[path]!, etag: `"${held[path]!.length}"` };
      },
      write: async (path, text, etag) => {
        // As the store does: only over the version that was read, and a new file only where there is none.
        const over = held[path] === undefined ? undefined : `"${held[path]!.length}"`;
        asked.push(`${etag === over ? "saved" : "saved over another version of"} ${path}: ${changes(held[path], text)}`);
        if (slow) await new Promise((done) => setTimeout(done, 40));
        if (refuse !== undefined) throw refuse;
        held[path] = text;
      },
    },
    ...(noInbox === undefined ? {} : { noInbox: async (path: string) => noInbox }),
  };
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  const now = () => box.innerHTML;
  const props = (name: string) => ({
    host: noHost ? undefined : host,
    source,
    item: { path: kind === "folder" ? `projects/${name}` : `projects/${name}.md`, kind, status },
    onOpen: (path: string) => void asked.push(`opened ${path}`),
    onEdit: (path: string) => void asked.push(`edited ${path}`),
    phone,
  });
  await act(async () => root.render(createElement(Steps, props("harbor"))));
  await settle();
  const drawn = [now()];
  for (const step of steps) {
    const field = box.querySelector("input");
    if (step.startsWith("type ")) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, step.slice(5));
      act(() => void field!.dispatchEvent(new Event("input", { bubbles: true })));
    } else if (step === "wait") {
      await act(async () => void (await new Promise((done) => setTimeout(done, 60))));
    } else if (step.startsWith("project ")) {
      await act(async () => root.render(createElement(Steps, props(step.slice(8)))));
    } else if (step.startsWith("elsewhere ")) {
      read[OWN] = held[OWN] = one(step.slice(10));
      await act(async () => heard.forEach((hear) => hear()));
    } else if (step === "enter" || step === "escape") {
      await act(async () => void field!.dispatchEvent(new KeyboardEvent("keydown", { key: step === "enter" ? "Enter" : "Escape", bubbles: true })));
    } else {
      const [id, words = ""] = step.split("=");
      const found = [...box.querySelectorAll<HTMLElement>(id === "link" ? '[role="link"]' : id === "step" ? '[data-testid^="lifecycle-step-"] > [role="button"]' : `[data-testid="${id}"]`)].find((node) => node.textContent!.includes(words));
      if (found === undefined) throw new Error(`nothing to press for ${step}`);
      await act(async () => found.click());
    }
    await settle();
    drawn.push(now());
  }
  act(() => root.unmount());
  box.remove();
  return { drawn, asked };
}

const EVERY = ["brief", "fields", "mock", "ux", "qa", "live"];
const LINE: Record<string, string> = { brief: "Write the brief", fields: "Estimate", mock: "Mock", ux: "UX review", qa: "QA", live: "Live" };
/** What each case saved and opened, in order; a case not here did neither. */
const DID: Record<string, readonly string[]> = {
  "a run, every step opened": [
    "edited projects/harbor/lifecycle.csv",
    "opened mocks/harbor.md",
    "opened resources/brief.md",
  ],
  "approved by the one asked": ["saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,done,approved by Lin,2026-12-09 12:00 PM ET,projects/harbor/about.md,,Lin,,,,Bo / code,Code complete,blocking,Bo,,,merged,,active,,,,,,,,,,"],
  "approved, and the save refused": ["saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,done,approved by Lin,2026-12-09 12:00 PM ET,projects/harbor/about.md,,Lin,,,,Bo / code,Code complete,blocking,Bo,,,merged,,active,,,,,,,,,,"],
  "skipped with a reason": ["saved projects/harbor/lifecycle.csv: ux,UX review,verification,Bo,Lint Bot; Grace; Builder's QA subagent,,85,,skipped,Lin,2026-12-09 12:00 PM ET,mocks/harbor.md (v2),2026-12-09 6:00 PM ET,Lint Bot,No longer needed,,Dev; Lin,Bo,"],
  "Enter pressed again while it saves": ["saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,blocked,,,projects/harbor/about.md,,,Vendor late,,,Bo"],
  "marked blocked, then unblocked": [
    "saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,blocked,,,projects/harbor/about.md,,,Vendor late,,,Bo",
    "saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,active,,,projects/harbor/about.md,,,,,,Bo",
  ],
  "skipped, and the save refused": ["saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,skipped,Lin,2026-12-09 12:00 PM ET,projects/harbor/about.md,,,Not needed,,,Bo / code,Code complete,blocking,Bo,,,merged,,active,,,,,,,,,,"],
  "started from the folder's steps": [
    "edited projects/lifecycle.csv",
    "saved projects/harbor/lifecycle.csv: 8 new lines",
    "edited projects/harbor/lifecycle.csv",
  ],
  "started, and the save refused": ["saved projects/harbor/lifecycle.csv: 8 new lines"],
  "steps that depend on others": [
    "opened cut.md",
    "edited projects/harbor/activity.csv",
  ],
  "names with no inbox": ["saved projects/harbor/lifecycle.csv: ux,UX review,verification,Bo,Lint Bot; Grace; Builder's QA subagent,,85,,active,,,mocks/harbor.md (v2),2026-12-09 6:00 PM ET,Lint Bot,,,Dev; Lin,Bo, / qa,QA,verification,Ada,Lin,,passes,,done,approved by Lin,2026-12-09 12:00 PM ET,,2026-12-08 6:00 PM ET,Lin,,,,,"],
  "another project in the same panel, and back": ["saved projects/quay/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,done,approved by Lin,2026-12-09 12:00 PM ET,projects/harbor/about.md,,Lin,,,,Bo / code,Code complete,blocking,Bo,,,merged,,active,,,,,,,,,,"],
  "approved, then another project with the very same sheet": ["saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,done,approved by Lin,2026-12-09 12:00 PM ET,projects/harbor/about.md,,Lin,,,,Bo / code,Code complete,blocking,Bo,,,merged,,active,,,,,,,,,,"],
  "saved by somebody else while it is open": ["saved projects/harbor/lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,active,,,projects/harbor/about.md,,,,,,Bo"],
  "a project in one note": ["saved projects/harbor.lifecycle.csv: brief,Write the brief,blocking,Ada,Lin,,all,,done,approved by Lin,2026-12-09 12:00 PM ET,projects/harbor/about.md,,Lin,,,,Bo / code,Code complete,blocking,Bo,,,merged,,active,,,,,,,,,,"],
};
const CASES: [string, Setting, readonly string[], readonly string[]][] = [
  ["a run, every step opened", { files: { [OWN]: RUN } }, [...EVERY.map((id) => `step=${LINE[id]}`), "lifecycle-edit", "lifecycle-open", "step=Write the brief", "link=resources/brief.md"], ["overdue", "due 6:00 PM ET Dec 9", "side by side", "Lint Bot ✓, Grace", "Why skipped", "FYI", "Self-review", "3 of 6 done"]],
  ["approved by the one asked", { files: { [OWN]: one("active") } }, ["lifecycle-approve"], ["Open brief ↗", "approved by Lin"]],
  ["approved, but it had moved on", { files: { [OWN]: one("active") }, meanwhile: { [OWN]: one("done") } }, ["lifecycle-approve"], ["Already approved"]],
  ["approved, and the save refused", { files: { [OWN]: one("active") }, refuse: new Error("no") }, ["lifecycle-approve"], ["Couldn't approve"]],
  ["skipped with a reason", { files: { [OWN]: RUN } }, ["lifecycle-skip", "enter", "escape", "lifecycle-skip", "type No longer needed", "enter"], ["Why skip it?", "Enter to save"]],
  ["Enter pressed again while it saves", { files: { [OWN]: one("active") }, slow: true }, ["lifecycle-block", "type Vendor late", "enter", "enter", "wait"], ["Blocked by"]],
  ["marked blocked, then unblocked", { files: { [OWN]: one("active") } }, ["lifecycle-block", "type Vendor late", "enter", "lifecycle-unblock", "lifecycle-block"], ["What blocks it?", "Blocked by", "Vendor late"]],
  ["skipped, and the save refused", { files: { [OWN]: one("active") }, refuse: new Error("no") }, ["lifecycle-skip", "type Not needed", "enter"], ["Couldn't skip"]],
  ["started from the folder's steps", { files: { [FOLDER]: RUN }, noInbox: [{ step: "ux", name: "Grace" }] }, ["step=QA", "lifecycle-edit", "lifecycle-start", "lifecycle-edit"], ["Not started · steps from projects/lifecycle.csv", "0 of 6 done"]],
  ["started, but somebody else had", { files: { [FOLDER]: RUN }, meanwhile: { [OWN]: RUN } }, ["lifecycle-start"], ["has its own lifecycle now"]],
  ["started, and the save refused", { files: { [FOLDER]: RUN }, refuse: new Error("no") }, ["lifecycle-start"], ["Couldn't start the lifecycle"]],
  ["not started and parked", { files: { [FOLDER]: RUN }, status: "Parked" }, [], ["Project parked"]],
  ["parked", { files: { [OWN]: RUN }, status: "parked" }, ["step=QA"], ["Project parked"]],
  ["a parked step", { files: { [OWN]: one("parked", "Dec 14 review") } }, [], ["Why parked"]],
  ["a failed step", { files: { [OWN]: one("failed", "Two tests") } }, [], ["Back with", "Failure"]],
  ["a step held for somebody else", { files: { [OWN]: one("active").replace(",,,Bo\n", ",Grace,,Bo\n") } }, [], ["Waiting on Grace for", "Waiting on </span>"]],
  ["every step closed", { files: { [OWN]: sheet("live,Live,blocking,Bo,,,,,done,Bo,,projects/harbor/about.md,,,,,,,", "brief,Write the brief,blocking,Bo,Lin,,,,historical,,,projects/harbor/about.md,,,Before the rule,,,,") } }, ["step=Live", "step=Write the brief"], ["Every step is closed", "Historical exception"]],
  ["steps that depend on others", { files: { [OWN]: GRAPH } }, ["step=Access", "step=Build", "step=Sign", "step=Old", "step=First", "link=cut.md", "lifecycle-history"], ["CTO subagent", "night lead", "Missing permissions", "Depends on", "Evidence", "Cancelled"]],
  ["steps that depend on others, not started", { files: { [FOLDER]: GRAPH } }, [], ["Not started"]],
  ["a failed step that depends on others", { files: { [OWN]: GRAPH.replace("subagent:cto,10,waiting", "subagent:cto,10,failed") } }, ["step=Review"], ["Back with"]],
  ["names with no inbox", { files: { [OWN]: RUN }, noInbox: [{ step: "ux", name: "Grace" }, { step: "qa", name: "Lin" }, { step: "live", name: "Bo" }] }, ["lifecycle-approve"], ["Step waits on Grace, who has no inbox"]],
  ["names with no inbox that can't be asked", { files: { [OWN]: RUN }, noInbox: null }, [], []],
  ["a phone", { files: { [OWN]: RUN }, phone: true }, ["lifecycle-block", "escape", "step=UX review"], ["Lint Bot"]],
  ["somebody who may only read", { files: { [OWN]: RUN }, me: [] }, ["step=QA"], []],
  ["somebody who may only read, not started", { files: { [FOLDER]: RUN }, me: [] }, [], ["Not started"]],
  ["another project in the same panel, and back", { files: { [OWN]: RUN, "projects/quay/lifecycle.csv": one("active"), [FOLDER]: RUN } }, ["step=QA", "project quay", "lifecycle-approve", "project shed", "project harbor"], ["Not started", "approved by Lin"]],
  ["approved, then another project with the very same sheet", { files: { [OWN]: one("active"), "projects/quay/lifecycle.csv": one("active") } }, ["lifecycle-approve", "project quay"], []],
  ["saved by somebody else while it is open", { files: { [OWN]: one("active") } }, ["elsewhere blocked", "lifecycle-unblock", "elsewhere done", "elsewhere active"], ["Unblock"]],
  ["a project in one note", { files: { "projects/harbor.lifecycle.csv": one("active") }, kind: "note" }, ["lifecycle-approve"], []],
];

test.each(CASES)("the panel: %s", async (name, setting, steps, seen) => {
  const { drawn, asked } = await walked(setting, steps);
  expect(seen.filter((words) => !drawn.join("").includes(words))).toEqual([]);
  expect(asked).toEqual(DID[name] ?? []);
});

test("nothing with no steps anywhere, and nothing with no host", async () => {
  const settings: Setting[] = [{ files: {} }, { files: { [OWN]: "id,step" } }, { files: { [OWN]: RUN }, noHost: true }];
  for (const setting of settings) expect(await walked(setting, [])).toEqual({ drawn: [""], asked: [] });
});

test("a Board card's track says its open step, and nothing with no steps", () => {
  const drawn = (card: object | null) => {
    const box = document.createElement("div");
    const root = createRoot(box);
    act(() => root.render(createElement(projectsViews.board.CardSteps, { card })));
    const words = box.textContent;
    act(() => root.unmount());
    return words;
  };
  expect(drawn({ steps: parseLifecycle(RUN), own: true })).toContain("UX review");
  expect(drawn({ steps: [], own: true })).toBe("");
  expect(drawn(null)).toBe("");
});
