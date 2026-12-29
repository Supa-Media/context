/**
 * @jest-environment jsdom
 */

/**
 * A formal position-review ask opens the review pane (SUPA-516, SUPA-521): its question, state and decide buttons,
 * read and voted through `project_authority`, instead of sending its `rv-` id to the page editor.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the review branch in `MailApp.pressAsk` and clicking the ask opens `agent-mail-page` (a note editor);
 *  - drop the `owed` read for the reader's positions and no Approve button is drawn;
 *  - send the vote without the revision read and the vote assertion fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import type { AskRow } from "../../features/console/agentMail/data/types";
import { fakeMail } from "../../features/console/agentMail/fake/api";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import type { Request as AuthorityRequest } from "../../features/console/settings/organization/projectAuthority";
import { ThemeProvider } from "../../features/design/theme";

const REVIEW_ID = "rv-6338079eed474265b8ff9096491bf11f";
const REVIEW_ASK: AskRow = {
  ask: "ob-review-1",
  thread: null,
  chat: null,
  note: REVIEW_ID,
  topic: "Review the launch brief",
  from: "juniper",
  waiting_on: "pos-2",
  since: "2026-06-16T15:52:00.000Z",
  due_at: null,
  overdue: false,
  approval: true,
  source: "review",
  settles: false,
  with: [],
};

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function press(id: string) {
  const node = find(id);
  if (node === null) throw new Error(`nothing to press: ${id}`);
  await act(async () => void node.click());
  await settle();
}

async function show() {
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const votes: AuthorityRequest[] = [];
  let status = "pending";
  const authority = async (request: AuthorityRequest): Promise<unknown> => {
    if (request.action === "owed")
      return { ok: true, yours: [], team: [], counts: { yours: { open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0 }, team: { open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0 } }, more: false, positions: ["pos-2"] };
    if (request.action === "read")
      return { ok: true, id: REVIEW_ID, topic: "Review the launch brief", status, revision: 2, holds: [], reserved: false, met: 0, owed: ["pos-2"], signers: [], withdrawn: null, policy: null, escalatesAt: null, escalated: [], note: "projects/agent-mail-review-ask-pane/brief.md", thread: null };
    if (request.action === "vote") {
      votes.push(request);
      status = "approved";
      return { ok: true };
    }
    return { ok: true };
  };
  const mail = fakeMail({ pages: [REVIEW_ASK] });
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { authority }), onBack: () => {} }))));
  await settle();
  return votes;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a review ask", () => {
  test("opens the review pane, never the note editor with its rv- id", async () => {
    await show();
    await press(`agent-mail-ask-${REVIEW_ASK.ask}`);
    expect(find("agent-mail-page")).toBeNull();
    expect(find("review-pane")).not.toBeNull();
    expect(find("review-state")!.textContent).toContain("Waiting on");
    expect(find("review-approve")).not.toBeNull();
    expect(find("review-changes")).not.toBeNull();
    expect(find("review-decline")).not.toBeNull();
  });
  test("voting sends the revision read and the reader's seat, then shows the decided state", async () => {
    const votes = await show();
    await press(`agent-mail-ask-${REVIEW_ASK.ask}`);
    await press("review-approve");
    expect(votes).toEqual([expect.objectContaining({ action: "vote", id: REVIEW_ID, position: "pos-2", revision: 2, outcome: "approve" })]);
    expect(find("review-state")!.textContent).toContain("Approved · revision 2");
  });
});
