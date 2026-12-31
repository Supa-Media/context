/**
 * @jest-environment jsdom
 */

/**
 * The rebuilt lifecycle steps draw what the old ones do, element for element, step by step, and read and save the same
 * files: in the panel, and on a Board card. It goes when the old ones go (SUPA-542).
 *
 * Sabotage: change a word, a size, a tone, a detail, what a press opens or what is saved in `PanelSteps.tsx`,
 * `StepLine.tsx`, `StepTrack.tsx`, `logic/stepWords.ts` or `logic/useLifecycleSheet.ts` and a case fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FolderAppViews, FolderListSource, NoInbox, SheetHost } from "@context/sdk/folder";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { projectsRebuilt, projectsViews } from "../screens";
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

type Steps = FolderAppViews["panel"]["Steps"];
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

/** Everything one version draws, reads, saves and opens while `steps` are taken: a testID pressed (`id=words` the one that says so), `project name` opened in the same panel, `elsewhere state` for the brief saved by somebody else, `wait` for a slow save, or `type words`, `enter` and `escape` in the reason box. */
async function walked(Steps: Steps, { files, me = ["Lin"], status = "in progress", phone = false, kind = "folder", noInbox, refuse, slow = false, meanwhile, noHost = false }: Setting, steps: readonly string[]) {
  forgetFreshLifecycleReads();
  const asked: unknown[] = [];
  const read = { ...files };
  const held = { ...files };
  const heard = new Set<() => void>();
  const source = {
    readBody: async (path: string) => (asked.push(["read", path]), read[path] === undefined ? null : { text: read[path]!, encrypted: false }),
    list: async () => ({ notes: [], complete: true }),
    get: async () => null,
    subscribe: (hear: () => void) => (heard.add(hear), () => void heard.delete(hear)),
  } as unknown as FolderListSource;
  const host: SheetHost = {
    me,
    io: {
      read: async (path) => {
        asked.push(["read fresh", path]);
        Object.assign(held, meanwhile);
        if (held[path] === undefined) throw new Error("There is no such file.");
        return { text: held[path]!, etag: `"${held[path]!.length}"` };
      },
      write: async (path, text, etag) => {
        asked.push(["saved", path, text, etag]);
        if (slow) await new Promise((done) => setTimeout(done, 40));
        if (refuse !== undefined) throw refuse;
        held[path] = text;
      },
    },
    ...(noInbox === undefined ? {} : { noInbox: async (path: string) => (asked.push(["asked", path]), noInbox) }),
  };
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  // One element a line, so a failure names the one that differs; the old section set a gap of nothing.
  const now = () => box.innerHTML.replaceAll(" r-gap-1jnkns4", "").replaceAll("><", ">\n<");
  const props = (name: string) => ({
    host: noHost ? undefined : host,
    source,
    item: { path: kind === "folder" ? `projects/${name}` : `projects/${name}.md`, kind, status },
    onOpen: (path: string) => void asked.push(["opened", path]),
    onEdit: (path: string) => void asked.push(["edited", path]),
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

test.each(CASES)("the panel: %s", async (_name, setting, steps, seen) => {
  const old = await walked(projectsViews.panel.Steps, setting, steps);
  expect(seen.filter((words) => !old.drawn.join("").includes(words))).toEqual([]);
  const rebuilt = await walked(projectsRebuilt.panel.Steps, setting, steps);
  expect(rebuilt.drawn).toEqual(old.drawn);
  expect(rebuilt.asked).toEqual(old.asked);
});

test("nothing with no steps anywhere, and nothing with no host", async () => {
  const settings: Setting[] = [{ files: {} }, { files: { [OWN]: "id,step" } }, { files: { [OWN]: RUN }, noHost: true }];
  for (const setting of settings) {
    const old = await walked(projectsViews.panel.Steps, setting, []);
    expect(old.drawn).toEqual([""]);
    expect(await walked(projectsRebuilt.panel.Steps, setting, [])).toEqual(old);
  }
});

test("a Board card's track", () => {
  const drawn = (CardSteps: FolderAppViews["board"]["CardSteps"], card: object | null) => {
    const box = document.createElement("div");
    const root = createRoot(box);
    act(() => root.render(createElement(CardSteps, { card })));
    const html = box.innerHTML.replaceAll("><", ">\n<");
    act(() => root.unmount());
    return html;
  };
  const cards = [RUN, GRAPH, one("blocked", "Vendor late"), one("parked"), one("failed"), sheet("live,Live,blocking,Bo,,,,,done,Bo,,x.md,,,,,,,", "brief,Write the brief,blocking,Bo,,,,,historical,,,x.md,,,,,,,")]
    .flatMap((text) => [true, false].map((own) => ({ steps: parseLifecycle(text), own })));
  for (const card of [null, { steps: [], own: true }, ...cards]) expect(drawn(projectsRebuilt.board.CardSteps, card)).toBe(drawn(projectsViews.board.CardSteps, card));
  expect(drawn(projectsViews.board.CardSteps, cards[0]!)).toContain("UX review");
  expect(drawn(projectsViews.board.CardSteps, null)).toBe("");
});
