/**
 * @jest-environment jsdom
 */
/**
 * THE PAGE STATE NOTES AND MAIL KEEP IN MEMORY (SUPA-527): compose drafts, the last Mail place and scroll offsets. Each
 * entry belongs to one workspace, one clearance and one reader; a scroll offset is put back only while the content it
 * was read on is the same; and every clear of this device's copy — sign-out, account switch, leaving or losing a
 * workspace — forgets it, with a handle made before the clear writing nothing after it.
 *
 * SABOTAGE: drop the stamp check in `scroll` and the stale-content test fails; drop the `forgotten` round bump in
 * `forget` and the late-write tests fail; drop `forgetPageReturn()` from `forgetInMemory` and the sign-out test fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

jest.mock("../features/console/files/prefetchWorkspaceViews", () => ({ loadWorkspaceViews: () => Promise.resolve() }));
jest.mock("../features/console/files/workspaceViewsNow", () => ({ workspaceViewsNow: () => ({}) }));

import { NO_DRAFT } from "../../../packages/mail/screens/app/data/compose";
import { useDrafts } from "../../../packages/mail/screens/app/data/useDrafts";
import { MAIL_HOME, type MailAddress } from "../../../packages/mail/screens/page/mailAddress";
import { routeMail } from "../../../packages/mail/screens/page/MailRouteContext";
import { forgetPageReturn, forgetPageReturnExcept, forgetPageReturnOf, pageReturnFor } from "../features/console/pageReturnMemory";
import { endSession } from "../features/offline/epoch";
import { forgetSavedCopies } from "../features/offline/forget";

afterEach(() => {
  forgetPageReturn();
  void (document.body.innerHTML = "");
});

test("a scroll offset is kept per scroller and content stamp, and a stale stamp is dropped", () => {
  const page = pageReturnFor("w1", "private", "@ada");
  expect(page.scroll("note:a.md", "e1")).toBeNull();
  page.keepScroll("note:a.md", 240, "e1");
  expect(page.scroll("note:a.md", "e1")).toBe(240);
  expect(page.scroll("note:other.md", "e1")).toBeNull();
  // The note changed while it was away: the old offset pointed into other words, so it is not reused.
  expect(page.scroll("note:a.md", "e2")).toBeNull();
  expect(page.scroll("note:a.md", "e1")).toBeNull();
  page.keepScroll("note:a.md", 300, "e2");
  expect(page.scroll("note:a.md", "e2")).toBe(300);
  // Back at the top drops the entry rather than remembering zero.
  page.keepScroll("note:a.md", 0, "e2");
  expect(page.scroll("note:a.md", "e2")).toBeNull();
});

test("a cleared handle is replaced on the next call and the old one writes nothing", () => {
  const before = pageReturnFor("w-id", "private", "@ada");
  before.keepScroll("note:a.md", 100, "e1");
  forgetPageReturnOf("w-id");
  const after = pageReturnFor("w-id", "private", "@ada");
  expect(after).not.toBe(before);
  expect(after.scroll("note:a.md", "e1")).toBeNull();
  before.keepScroll("note:a.md", 200, "e1");
  expect(after.scroll("note:a.md", "e1")).toBeNull();
  after.keepScroll("note:a.md", 150, "e1");
  expect(after.scroll("note:a.md", "e1")).toBe(150);
});

test("mail drafts and the last Mail address belong to one workspace, clearance and reader alone", () => {
  const page = pageReturnFor("w2", "private", "@ada");
  // Asking again for the same scope returns the same handle until a clear ends it.
  expect(pageReturnFor("w2", "private", "@ada")).toBe(page);
  expect(pageReturnFor("w2", "team", "@ada")).not.toBe(page);
  page.keepDrafts({ "chat:c1": { subject: "", words: "half written" } });
  const last: MailAddress = { ...MAIL_HOME, note: "inbox/mail/direct/x.md", thread: "t_1" };
  page.keepAddress(last);
  const same = pageReturnFor("w2", "private", "@ada");
  expect(same.drafts()).toEqual({ "chat:c1": { subject: "", words: "half written" } });
  expect(same.address()).toEqual(last);
  // A demoted clearance, another reader and another workspace see none of it.
  expect(pageReturnFor("w2", "team", "@ada").drafts()).toBeNull();
  expect(pageReturnFor("w2", "private", "@bo").drafts()).toBeNull();
  expect(pageReturnFor("w3", "private", "@ada").drafts()).toBeNull();
  expect(pageReturnFor("w2", "team", "@ada").address()).toBeNull();
  expect(pageReturnFor("w2", "private", "@bo").address()).toBeNull();
  expect(pageReturnFor("w2", "private", "@ada").address()).toEqual(last);
});

test("signing out clears everything, and a handle made before it writes nothing after", () => {
  const before = pageReturnFor("w4", "private", "@ada");
  before.keepDrafts({ k: { subject: "s", words: "w" } });
  before.keepScroll("note:a.md", 50, "e1");
  before.keepAddress({ ...MAIL_HOME, thread: "t_9" });
  endSession();
  expect(before.drafts()).toBeNull();
  expect(before.scroll("note:a.md", "e1")).toBeNull();
  expect(before.address()).toBeNull();
  before.keepDrafts({ k: { subject: "s", words: "late" } });
  before.keepScroll("note:a.md", 90, "e1");
  before.keepAddress({ ...MAIL_HOME, thread: "t_10" });
  const after = pageReturnFor("w4", "private", "@ada");
  expect(after.drafts()).toBeNull();
  expect(after.scroll("note:a.md", "e1")).toBeNull();
  expect(after.address()).toBeNull();
});

test("leaving a workspace clears its kept pages and leaves the others; departed workspaces clear too", () => {
  const w5 = pageReturnFor("w5", "private", "@ada");
  const w6 = pageReturnFor("w6", "private", "@ada");
  w5.keepDrafts({ k: { subject: "a", words: "in w5" } });
  w6.keepDrafts({ k: { subject: "a", words: "in w6" } });
  forgetPageReturnOf("w5");
  expect(w5.drafts()).toBeNull();
  expect(pageReturnFor("w6", "private", "@ada").drafts()).not.toBeNull();
  // The handle that was open when the workspace was left puts nothing back.
  w5.keepDrafts({ k: { subject: "a", words: "late" } });
  expect(w5.drafts()).toBeNull();
  const w7 = pageReturnFor("w7", "private", "@ada");
  w7.keepDrafts({ k: { subject: "a", words: "in w7" } });
  forgetPageReturnExcept(["w6"]);
  expect(pageReturnFor("w7", "private", "@ada").drafts()).toBeNull();
  expect(pageReturnFor("w6", "private", "@ada").drafts()).not.toBeNull();
  forgetPageReturn();
  expect(pageReturnFor("w6", "private", "@ada").drafts()).toBeNull();
});

test("switching account forgets the kept pages through the offline clear", async () => {
  const page = pageReturnFor("w8", "private", "@ada");
  page.keepDrafts({ k: { subject: "s", words: "secret draft" } });
  page.keepScroll("note:a.md", 120, "e1");
  await forgetSavedCopies();
  expect(page.drafts()).toBeNull();
  expect(page.scroll("note:a.md", "e1")).toBeNull();
});

test("mail drafts come back from the kept page, blank boxes are not kept, and a sent draft drops out", async () => {
  const page = pageReturnFor("w9", "private", "@ada");
  page.keepDrafts({ "chat:one": { subject: "", words: "half typed" } });
  let box: ReturnType<typeof useDrafts> | null = null;
  const Draw = () => {
    box = useDrafts(page);
    return null;
  };
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    createRoot(host).render(createElement(Draw));
  });
  expect(box!.draftOf("chat:one").words).toBe("half typed");
  await act(async () => {
    box!.setDraft("chat:one", { subject: "", words: "more words" });
  });
  expect(page.drafts()).toEqual({ "chat:one": { subject: "", words: "more words" } });
  await act(async () => {
    box!.setDraft("chat:one", NO_DRAFT);
  });
  expect(page.drafts()).toBeNull();
  await act(async () => {
    box!.setDraft("chat:two", { subject: "", words: "" });
  });
  expect(page.drafts()).toBeNull();
});

test("leaving Mail keeps the address it was showing, including a deep link never moved", () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const page = pageReturnFor("w10", "private", "@ada");
  const deep: MailAddress = { ...MAIL_HOME, note: "inbox/mail/direct/x.md", thread: "t_9" };
  const route = routeMail(router as never, true, "w10", "supa", { me: "@ada", address: deep, pageReturn: page });
  route.closeMail();
  expect(page.address()).toEqual(deep);
  router.push.mockClear();
  const again = routeMail(router as never, false, "w10", "supa", { me: "@ada", pageReturn: page });
  again.openMail();
  expect(router.push).toHaveBeenCalledWith("/mail/supa/inbox/mail/direct/x.md?thread=t_9");
});

test("Mail opens at the address it was last showing when page return is passed, and at home without it", () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const page = pageReturnFor("w10", "private", "@ada");
  const last: MailAddress = { ...MAIL_HOME, note: "inbox/mail/direct/a.md", thread: "t_1" };
  const first = routeMail(router as never, false, "w10", "supa", { me: "@ada", pageReturn: page });
  first.go?.(last, "push");
  router.push.mockClear();
  const again = routeMail(router as never, false, "w10", "supa", { me: "@ada", pageReturn: page });
  again.openMail();
  expect(router.push).toHaveBeenCalledWith("/mail/supa/inbox/mail/direct/a.md?thread=t_1");
  // A button about one person opens Mail's home: the last conversation may be with somebody else.
  router.push.mockClear();
  again.openHome();
  expect(router.push).toHaveBeenCalledWith("/mail/supa");
  router.push.mockClear();
  const plain = routeMail(router as never, false, "w10", "supa", { me: "@ada" });
  plain.openMail();
  expect(router.push).toHaveBeenCalledWith("/mail/supa");
});
