/**
 * @jest-environment jsdom
 */

/**
 * A formal position-review ask opens as a review, not as a note page (Seyi, 2026-12-29: "2 Asks don't load").
 *
 * A review ask's `note` is the review's own `rv-…` id, never a file path (`owedList.js` placeOf). The note editor
 * refuses it (`opensAsDocument` takes only .md/.csv/.html), which drew "This page didn’t load". Here clicking the ask
 * opens the review pane with the review's topic, state and decision buttons, and the rv- id is never opened as a page.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the `asksReview` branch in MailApp and "opens the review pane" fails (the rv- path goes to PagePane);
 *  - drop `reviewAsk` from MailApp's ReviewAskPane props and "opens the review pane" fails (it says unavailable).
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import type { AskRow } from "../../features/console/agentMail/data/types";
import { fakeMail, type FakeMail } from "../../features/console/agentMail/fake/api";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { ME } from "../../features/console/agentMail/fake/people";
import type { OwedAsk } from "../../features/console/mailPage/useOwed";
import type { Request } from "../../features/console/settings/organization/projectAuthority";
import { ThemeProvider } from "../../features/design/theme";

const REVIEW = "rv-6338079eed474265b8ff9096491bf11f";
const TOPIC = "Review the brief for Tex and every bot";
const ASK = "agent-mail-ask-ob-review-1";

const REVIEW_ASK: AskRow = {
  ask: "ob-review-1",
  thread: null,
  chat: null,
  title: null,
  with: [],
  note: REVIEW,
  topic: TOPIC,
  from: "pos-20",
  waiting_on: ME,
  since: "2026-06-16T15:07:00.000Z",
  due_at: null,
  overdue: false,
  approval: true,
  source: "review",
  settles: false,
};

function reviewAsk(votes: Request[]): OwedAsk {
  return async (request: Request) => {
    if (request.action === "chart") {
      return {
        version: 1,
        chart: {
          positions: [{ id: "pos-20", title: "Product lead", parent: null, actor: "steve", kind: "human" }],
        },
      };
    }
    if (request.action === "owed") {
      const counts = { open: 1, working: 0, waiting: 1, blocked: 0, overdue: 0 };
      return {
        ok: true,
        at: 1,
        positions: ["pos-20"],
        yours: [
          {
            id: "ob-review-1",
            source: "review",
            path: REVIEW,
            thread: "req-0",
            topic: TOPIC,
            position: { id: "pos-20", title: "Product lead" },
            owedBy: "you",
            handledBy: null,
            via: "holder",
            power: null,
            openedAt: 1,
            dueAt: null,
            state: "waiting",
            overdue: false,
            startedBy: null,
            mayClaim: true,
          },
        ],
        team: [],
        counts: { yours: counts, team: { open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0 } },
        more: false,
      };
    }
    if (request.action === "read") {
      return {
        ok: true,
        id: REVIEW,
        topic: TOPIC,
        status: "pending",
        revision: 1,
        holds: [],
        reserved: true,
        met: 0,
        owed: ["pos-20"],
        signers: [],
        withdrawn: null,
        policy: null,
        escalatesAt: null,
        escalated: [],
        note: "projects/coordinator-continuity/brief.md",
        thread: null,
      };
    }
    if (request.action === "vote") {
      votes.push(request);
      return { ok: true, id: REVIEW, status: "approved", holds: [], receipt: "rc-test" };
    }
    return { ok: true };
  };
}

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 10))));
async function press(id: string) {
  const node = find(id);
  if (node === null) throw new Error(`nothing to press: ${id}`);
  await act(async () => void node.click());
  await settle();
}
async function show(width: number, mail: FakeMail, ask: OwedAsk | null): Promise<void> {
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: width > 700 && query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { reviewAsk: ask }), onBack: () => {} }))));
  await settle();
  await press("agent-mail-asks");
}
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a review ask in Agent Mail", () => {
  test.each([1400, 390])("opens the review pane at width %i, never the note editor on its rv- id", async (width) => {
    const votes: Request[] = [];
    const mail = fakeMail({ pages: [REVIEW_ASK], closed: [] });
    await show(width, mail, reviewAsk(votes));
    expect(find(ASK)!.textContent).toContain(TOPIC);
    await press(ASK);
    const pane = find("review-pane");
    expect(pane).not.toBeNull();
    expect(pane!.textContent).toContain(TOPIC);
    expect(pane!.textContent).toContain("Under review · revision 1");
    expect(find("review-approve")!.textContent).toBe("Approve revision 1");
    expect(find("agent-mail-page")).toBeNull();
    expect(find("agent-mail-page-full")).toBeNull();
    expect(document.body.textContent).not.toContain("This page didn’t load");
  });

  test("the decision buttons vote on the review, then the asks list reads again", async () => {
    const votes: Request[] = [];
    const mail = fakeMail({ pages: [REVIEW_ASK], closed: [] });
    await show(1400, mail, reviewAsk(votes));
    await press(ASK);
    await press("review-approve");
    expect(votes).toHaveLength(1);
    expect(votes[0]).toMatchObject({ action: "vote", id: REVIEW, position: "pos-20", revision: 1, outcome: "approve" });
    expect(find("review-result")!.textContent).toContain("Approved revision 1");
    expect(mail.asked.filter((each) => each === "asks").length).toBeGreaterThanOrEqual(2);
  });

  test("without the review door, the ask says so plainly instead of failing to load a page", async () => {
    const mail = fakeMail({ pages: [REVIEW_ASK], closed: [] });
    await show(1400, mail, null);
    await press(ASK);
    expect(find("agent-mail-review-unavailable")).not.toBeNull();
    expect(find("agent-mail-page")).toBeNull();
    expect(document.body.textContent).not.toContain("This page didn’t load");
  });
});
