/**
 * @jest-environment jsdom
 */

/**
 * Formal position-review asks in Agent Mail (SUPA-521): pressing one opens the review pane through
 * `project_authority`, never the page editor; no `rv-` id reaches the editor; approve votes on the revision read and
 * a retry keeps the same key; the note link only opens a readable note; refusal and permission states read plainly;
 * and the phone's Back says "Needs you".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The editor is CodeMirror, which jsdom cannot lay out; what it is handed is what this page decides.
const mockEditor = jest.fn((_props: { state: { path: string | null } }) => null);
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: (props: never) => mockEditor(props) }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { fakeReviewAuthority, reviewAskRow, type FakeReview } from "../../../../packages/mail/screens/app/fake/reviews";
import { ThemeProvider } from "../../features/design/theme";
import type { MailPorts } from "../../../../packages/mail/screens/app/ports";
import { addressOf, type Showing } from "../../../../packages/mail/screens/app/data/address";
import type { AddressPort } from "../../../../packages/mail/screens/app/data/useMailAddress";
import { mailAddressFrom, mailHref, readBack, MAIL_HOME, type MailAddress } from "../../../../packages/mail/screens/page/mailAddress";

const RV = "rv-0123456789abcdef0123456789abcdef";
const OTHER_RV = "rv-ffffffffffffffffffffffffffffffff";
const PLAN = "projects/slipway/plan.md";

let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const starting = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${id}"]`)];
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 10))));
const flush = async () => {
  await settle();
  await settle();
};
async function press(target: HTMLElement | string | null | undefined) {
  const node = typeof target === "string" ? find(target) : target;
  if (!node) throw new Error(`nothing to press: ${String(target)}`);
  await act(async () => void node.click());
  await flush();
}
const key = (node: EventTarget, name: string) => act(async () => void node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
const topic = (words: string) => starting("agent-mail-ask-").find((each) => each.textContent!.includes(words));

const review = (over: Partial<FakeReview> = {}): FakeReview => ({
  id: RV,
  topic: "Release checklist",
  revision: 4,
  owed: ["pos-2"],
  holds: ["Finance"],
  met: 1,
  signers: ["muse for pos-1"],
  position: { id: "pos-2", title: "Operations lead" },
  note: PLAN,
  thread: null,
  ...over,
});

const reviewMail = (ask = reviewAskRow(review())): FakeMail => fakeMail({ pages: [ask] });

async function show(width: number, { authority, mail = fakeMail(), more = {} }: { authority?: ReturnType<typeof fakeReviewAuthority>; mail?: FakeMail; more?: Parameters<typeof fakePorts>[1] } = {}) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const ports: MailPorts = fakePorts(mail, { Tex: () => null, ...(authority === undefined ? {} : { authority: authority.ask }), ...more });
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports, onBack: () => {} }))));
  await flush();
}
const editorPaths = () => mockEditor.mock.calls.map(([props]) => (props as { state: { path: string | null } }).state.path);

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  mockEditor.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a formal review ask", () => {
  test("pressed in Agent Mail opens the review pane, not the page editor or DidNotLoad", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    const row = topic("Release checklist");
    expect(row).toBeDefined();
    const before = getComputedStyle(row!).backgroundColor;
    await press(row);
    expect(find("review-pane")).not.toBeNull();
    expect(find("review-approve")).not.toBeNull();
    expect(find("agent-mail-page")).toBeNull();
    expect(host.textContent).not.toContain("didn’t load");
    expect(find("review-state")!.textContent).toContain("Waiting on");
    // The list row stays lit beside the pane.
    expect(getComputedStyle(topic("Release checklist")!).backgroundColor).not.toBe(before);
    // No rv- id (or anything) reached the note editor.
    expect(editorPaths().some((path) => path === RV || (path ?? "").includes("rv-"))).toBe(false);
  });

  test("approve sends a vote on the revision read, and a retry with a dropped answer keeps the same key", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    await press(topic("Release checklist"));
    authority.failNextVotes(1);
    await press("review-approve");
    expect(find("review-result")!.textContent).toBe("That didn't go through. Check the review and try again.");
    expect(authority.reviews.get(RV)!.status).toBe("pending");
    await press("review-approve");
    expect(authority.votes).toHaveLength(2);
    expect(authority.votes[0]).toEqual({ action: "vote", id: RV, position: "pos-2", revision: 4, outcome: "approve", key: expect.any(String) });
    expect(authority.votes[1]).toEqual(authority.votes[0]);
    expect(authority.reviews.get(RV)!.status).toBe("approved");
    expect(find("review-result")!.textContent).toContain("Approved revision 4");
  });

  test("request changes and decline are the same vote door on the revision read", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    await press(topic("Release checklist"));
    await press("review-changes");
    expect(authority.votes[0]).toMatchObject({ id: RV, position: "pos-2", revision: 4, outcome: "changes" });
    expect(authority.reviews.get(RV)!.status).toBe("changes-requested");
  });

  test("a reader with no seat that decides sees no buttons, and an unreadable review says it is gone", async () => {
    const notMine = fakeReviewAuthority({ reviews: [review({ position: { id: "pos-3", title: "Finance lead" } })], positions: ["pos-1"] });
    await show(1400, { authority: notMine, mail: reviewMail() });
    await press(topic("Release checklist"));
    expect(find("review-not-yours")).not.toBeNull();
    expect(find("review-approve")).toBeNull();
    expect(find("review-changes")).toBeNull();
    expect(find("review-decline")).toBeNull();

    act(() => root.unmount());
    root = createRoot(host);
    host.innerHTML = "";
    const gone = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"], gone: [RV] });
    await show(1400, { authority: gone, mail: reviewMail() });
    await press(topic("Release checklist"));
    expect(find("review-gone")).not.toBeNull();
    expect(find("review-approve")).toBeNull();
  });

  test.each(["owed", "read"])("a failed %s read allows retry without claiming the reader lost access", async (action) => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    let fail = true;
    await show(1400, { mail: reviewMail(), more: { authority: async (request) => {
      if (request.action === action && fail) throw new Error("Offline");
      return authority.ask(request);
    } } });
    await press(topic("Release checklist"));
    expect(find("review-retry")).not.toBeNull();
    expect(find("review-not-yours")).toBeNull();
    expect(find("review-gone")).toBeNull();
    expect(find("review-approve")).toBeNull();
    fail = false;
    await press("review-retry");
    expect(find("review-approve")).not.toBeNull();
  });

  test("missing authority does not present a lost review or allow decisions", async () => {
    await show(1400, { mail: reviewMail() });
    await press(topic("Release checklist"));
    expect(find("review-read-error")).not.toBeNull();
    expect(find("review-gone")).toBeNull();
    expect(find("review-approve")).toBeNull();
    await press("mail-close");
    expect(find("review-pane")).toBeNull();
  });

  test("a partial approval leaves the next position to decide, even when the refresh needs a retry", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    let failed = false;
    await show(1400, { mail: reviewMail(), more: { authority: async (request) => {
      if (request.action === "owed" && authority.votes.length && !failed) {
        failed = true;
        return { ok: true, yours: [], team: [] };
      }
      const answer = await authority.ask(request);
      if (request.action === "vote") Object.assign(authority.reviews.get(RV)!, {
        status: "pending", owed: ["pos-3"], position: { id: "pos-3", title: "Finance lead" },
      });
      return answer;
    } } });
    await press(topic("Release checklist"));
    await press("review-approve");
    expect(find("review-approve")).toBeNull();
    expect(find("review-result")!.textContent).toContain("Approved revision 4");
    await press("review-retry");
    expect(find("review-not-yours")).not.toBeNull();
    expect(find("review-approve")).toBeNull();
    expect(authority.votes).toHaveLength(1);
  });

  test("decline casts the current revision as the reader's position", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    await press(topic("Release checklist"));
    await press("review-decline");
    expect(authority.votes[0]).toMatchObject({ id: RV, position: "pos-2", revision: 4, outcome: "decline" });
    expect(find("review-approve")).toBeNull();
  });

  test("a stale vote says why from the review read again, and the pane reloads the newer revision", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    await press(topic("Release checklist"));
    // Someone else's vote moved it on while this reader had revision 4 open.
    authority.reviews.get(RV)!.revision = 5;
    await press("review-approve");
    expect(authority.votes[0]).toMatchObject({ revision: 4, position: "pos-2", outcome: "approve" });
    expect(find("review-result")!.textContent).toBe("Revision 5 is current. Read it before you decide.");
    expect(find("review-approve")!.textContent).toContain("Approve revision 5");
  });
});

describe("the note link and the address", () => {
  test("opens the readable note under review in the note pane", async () => {
    const authority = fakeReviewAuthority({ reviews: [review({ note: PLAN, thread: null })], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    await press(topic("Release checklist"));
    mockEditor.mockClear();
    const link = find("review-open-thread");
    expect(link).not.toBeNull();
    await press(link);
    expect(find("review-pane")).toBeNull();
    expect(find("agent-mail-page")).not.toBeNull();
    expect(editorPaths().at(-1)).toBe(PLAN);
  });

  test("a review with no readable note says so, and an rv- link never reaches the editor", async () => {
    const none = fakeReviewAuthority({ reviews: [review({ note: null, thread: null })], positions: ["pos-2"] });
    await show(1400, { authority: none, mail: reviewMail() });
    await press(topic("Release checklist"));
    expect(find("review-open-thread")).toBeNull();
    expect(find("review-about")!.textContent).toContain("The request names no note you can open.");

    act(() => root.unmount());
    root = createRoot(host);
    host.innerHTML = "";
    const odd = fakeReviewAuthority({ reviews: [review({ note: OTHER_RV, thread: null })], positions: ["pos-2"] });
    await show(1400, { authority: odd, mail: reviewMail() });
    await press(topic("Release checklist"));
    mockEditor.mockClear();
    await press(find("review-open-thread"));
    expect(find("review-pane")).not.toBeNull();
    expect(find("agent-mail-page")).toBeNull();
    expect(editorPaths()).toEqual([]);
  });

  test("a review ask writes an address that reloads into the review pane (or its gone state), never the editor", async () => {
    // The page's own address of a review ask: addressOf → readBack, as written to the browser.
    const showing: Showing = { view: "inbox", place: { kind: "asks" }, open: null, asked: { ask: `page:${RV}`, page: { path: RV, href: "", title: "Review" } }, page: null, find: null };
    const written = addressOf(showing, {} as never, false)!;
    expect(written).toEqual({ ...MAIL_HOME, view: "asks", note: RV });
    expect(readBack(written)).toEqual(written);
    expect(readBack({ ...MAIL_HOME, view: "asks", note: `${RV}.md` })).toEqual(written);
    expect(mailAddressFrom({ view: "asks", note: [RV] })).toEqual(written);

    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    const pushed: MailAddress[] = [];
    const port: AddressPort & { pushed: MailAddress[] } = { current: MAIL_HOME, pushed, go: (to) => { pushed.push(to); port.current = to; } };
    await show(1400, { authority, mail: reviewMail(), more: { address: port } });
    await press(topic("Release checklist"));
    expect(find("review-pane")).not.toBeNull();
    // What the page pushed is the rv- id with no .md appended, and the browser URL it makes.
    expect(port.pushed.at(-1)).toEqual(written);
    const url = mailHref("harbor", port.pushed.at(-1)!);
    expect(url).toBe(`/mail/harbor/${RV}?view=asks`);
    // A fresh browser reload reads the address from that URL's path segments and query, as the router does.
    const [pathname, query = ""] = url.split("?");
    const reloaded = mailAddressFrom({ ...Object.fromEntries(new URLSearchParams(query)), note: pathname!.split("/").slice(3).map(decodeURIComponent) });
    expect(reloaded).toEqual(written);

    act(() => root.unmount());
    root = createRoot(host);
    host.innerHTML = "";
    mockEditor.mockClear();
    const gone = fakeReviewAuthority({ reviews: [], positions: [], gone: [RV] });
    await show(1400, { authority: gone, mail: reviewMail(), more: { address: { current: reloaded, go: () => {} } } });
    await flush();
    expect(find("review-pane")).not.toBeNull();
    expect(find("review-gone")).not.toBeNull();
    expect(find("agent-mail-page")).toBeNull();
    expect(editorPaths().some((path) => path === RV || (path ?? "").includes("rv-"))).toBe(false);
  });
});

describe("closing and the phone", () => {
  test("Escape and Close return to the Needs you list", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(1400, { authority, mail: reviewMail() });
    await press(topic("Release checklist"));
    expect(find("review-pane")).not.toBeNull();
    await key(document, "Escape");
    await flush();
    expect(find("review-pane")).toBeNull();
    expect(topic("Release checklist")).toBeDefined();
    await press(topic("Release checklist"));
    await press("mail-close");
    expect(find("review-pane")).toBeNull();
    expect(topic("Release checklist")).toBeDefined();
  });

  test("on a phone it is the whole screen, with Back to Needs you and no Answer or Done", async () => {
    const authority = fakeReviewAuthority({ reviews: [review()], positions: ["pos-2"] });
    await show(390, { authority, mail: reviewMail() });
    await press("agent-mail-asks");
    await press(topic("Release checklist"));
    expect(find("review-pane")).not.toBeNull();
    const back = find("mail-back");
    expect(back).not.toBeNull();
    expect(back!.getAttribute("aria-label")).toBe("Back to Needs you");
    expect(find("mail-close")).toBeNull();
    expect(find("review-pane")!.textContent).not.toMatch(/\b(Answer|Done)\b/);
    await press("mail-back");
    expect(find("review-pane")).toBeNull();
    expect(topic("Release checklist")).toBeDefined();
  });
});
