/**
 * @jest-environment jsdom
 */

/**
 * THE COMMENT EMAIL'S APP SIDE (projects/doc-collaboration, part 1d).
 *
 * "Email me unread comments" sits at the end of Agent Mail's tab row once the comments door says where the reader
 * stands, turns the email on or off with the device's time zone, and goes back if the door did not take it. A thread
 * shown, in Agent Mail or in the note's margin, is told to the door as read, so the email leaves it out. A comment
 * email's link, `?note=<path>&comment=<thread>`, opens the note at that thread.
 *
 * Sabotage: dropping `markRead` from the item pane fails "a comment shown in Agent Mail is read"; dropping the update
 * listener in `comments()` fails "a thread opened in the margin is read".
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useAction: () => async () => null,
  useQuery: () => [],
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => ({ accessToken: "fake-token" }),
}));

import { MailPage } from "../features/console/mailPage/MailPage";
import type { MailRoute } from "../features/console/mailPage/MailRouteContext";
import { forgetMail } from "../features/console/mailPage/useMailNotes";
import type { CommentsCall } from "../features/console/files/comments/commentsRoute";
import { deviceTimeZone, emailOn, markRead } from "../features/console/files/comments/commentsRoute";
import { comments, setActiveThread } from "../features/console/files/comments/extension";
import { onThreadShown } from "../features/console/files/comments/threadShown";
import { commentFromQuery, takeWantedThread, wantThreadIn } from "../features/console/files/comments/wantedThread";
import { one, all, press, windowOf } from "./projectPage/fixtures";

const NOTE = [
  "# Plan",
  "",
  "<!--c:k7f2-->The launch is Monday<!--/c:k7f2-->.",
  "",
  "```comments",
  'k7f2 "The launch is Monday"',
  "- 2026-12-03T14:42:00Z @john: @Nora can it move?",
  "```",
  "",
].join("\n");

const ITEM = { noteId: "n1", path: "projects/plan.md", thread: "k7f2", quote: "The launch is Monday", text: "@Nora can it move?", from: "@john", at: Date.now() - 60_000, reason: "mention", unread: true, overdue: false, via: null, textChanged: false, resolved: false };

/** A pretend comments door: the email setting, the reads it was told, and whether it takes a change. */
function door({ email = false as boolean | null, takes = true } = {}) {
  const calls: CommentsCall[] = [];
  let on = email;
  const ask = async (call: CommentsCall) => {
    calls.push(call);
    let answerEmail: unknown;
    if (call.email !== undefined) {
      if (on === null) answerEmail = undefined;
      else if (call.email.enabled === undefined) answerEmail = { enabled: on, timeZone: null };
      else if (takes) answerEmail = { enabled: (on = call.email.enabled), timeZone: call.email.timeZone ?? null };
      else answerEmail = { error: "not_changed" };
    }
    return { served: true, items: call.filter === "mail" ? [] : [ITEM], counts: { total: 1, unread: 1, overdue: 0 }, subscriptions: [], ...(answerEmail === undefined ? {} : { email: answerEmail }), ...(call.read ? { read: 1 } : {}) };
  };
  return { calls, ask };
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
};

describe("the email toggle and reads in Agent Mail", () => {
  const roots: (() => void)[] = [];
  afterEach(() => {
    for (const unmount of roots.splice(0)) unmount();
  });

  async function mount(ask: (call: CommentsCall) => Promise<unknown>) {
    forgetMail();
    windowOf(1440);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", openMail: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    const io = { read: async () => ({ text: NOTE, etag: "e", readOnly: false }), write: async () => ({}), picture: async () => null };
    const fixture = { load: async () => ({ notes: [], complete: true }), io, ask };
    await act(async () => {
      root.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture } as never));
    });
    await settle();
  }

  test("the toggle shows where the reader stands, and a press turns the email on with the device's zone", async () => {
    const { calls, ask } = door({ email: false });
    await mount(ask);
    const toggle = one("mail-comment-email");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.parentElement?.textContent).toContain("Email me unread comments");
    await press(toggle);
    await settle();
    expect(one("mail-comment-email").getAttribute("aria-checked")).toBe("true");
    const change = calls.find((call) => call.email?.enabled === true);
    expect(change?.email).toEqual({ enabled: true, ...(deviceTimeZone() === undefined ? {} : { timeZone: deviceTimeZone() }) });
  });

  test("a change the door didn't take goes back; a door with no email draws no toggle", async () => {
    const refused = door({ email: false, takes: false });
    await mount(refused.ask);
    await press(one("mail-comment-email"));
    await settle();
    expect(one("mail-comment-email").getAttribute("aria-checked")).toBe("false");
    for (const unmount of roots.splice(0)) unmount();
    await mount(door({ email: null }).ask);
    expect(all("mail-comment-email")).toHaveLength(0);
  });

  test("a comment shown in Agent Mail is read", async () => {
    const { calls, ask } = door();
    await mount(ask);
    await press(one("mail-tab-comments"));
    await press(one("comment-row-n1-k7f2"));
    await settle();
    expect(calls.filter((call) => call.read !== undefined).map((call) => call.read)).toEqual([{ path: "projects/plan.md", thread: "k7f2" }]);
  });
});

describe("reads, emails and links outside Agent Mail", () => {
  test("the door's answer says the email's state, or nothing; a read is only ever a real thread", async () => {
    expect(emailOn({ served: true, email: { enabled: true, timeZone: "Europe/London" } })).toBe(true);
    expect(emailOn({ served: true, email: { error: "not_changed" } })).toBeNull();
    expect(emailOn({ served: true })).toBeNull();
    const { calls, ask } = door();
    markRead(ask, "projects/plan.md", "k7f2");
    markRead(ask, "projects/plan.md", "not a thread!");
    markRead(ask, "", "k7f2");
    expect(calls).toEqual([{ filter: "mail", read: { path: "projects/plan.md", thread: "k7f2" } }]);
  });

  test("a thread opened in the margin is read, once, as it opens", () => {
    const shown: string[] = [];
    const stop = onThreadShown((thread) => shown.push(thread));
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = new EditorView({ parent, state: EditorState.create({ doc: NOTE, extensions: [comments({ author: () => "@nora" })] }) });
    view.dispatch({ effects: setActiveThread.of("k7f2") });
    view.dispatch({ selection: { anchor: 1 } });
    view.dispatch({ effects: setActiveThread.of(null) });
    expect(shown).toEqual(["k7f2"]);
    stop();
    view.dispatch({ effects: setActiveThread.of("k7f2") });
    expect(shown).toEqual(["k7f2"]);
    view.destroy();
    parent.remove();
  });

  test("a comment email's link names a thread, which the note opens at once it holds it", () => {
    expect(commentFromQuery("k7f2")).toBe("k7f2");
    expect(commentFromQuery(["k7f2", "zzzz"])).toBe("k7f2");
    expect(commentFromQuery("<script>")).toBeNull();
    expect(commentFromQuery(undefined)).toBeNull();
    wantThreadIn("projects/plan.md", "k7f2");
    expect(takeWantedThread("projects/other.md", () => true)).toBeNull();
    expect(takeWantedThread("projects/plan.md", (id) => NOTE.includes(`<!--c:${id}-->`))).toBe("k7f2");
    expect(takeWantedThread("projects/plan.md", () => true)).toBeNull();
  });
});
