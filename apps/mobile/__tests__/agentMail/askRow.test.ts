/**
 * @jest-environment jsdom
 */

/**
 * Answering and closing an ask right where it sits in the Asks list (`agentMail/parts/AskRow.tsx`, SUPA-292).
 *
 * Sabotage, each confirmed to fail a case here:
 *  - send a close with no reason and "needs a reason" fails;
 *  - leave the settled ask in `settled` (`data/store.ts`) and "closes with a reason" fails;
 *  - drop the drafts from `useAskActs` and "words half written" fails;
 *  - ignore `settles` and "a review" fails;
 *  - offer Answer whatever `by` says and "a page given to somebody" fails;
 *  - drop `next` from `useAskActs` and "the keyboard's place" fails;
 *  - leave `later` out of the counts' parts, or `putting` out of `readAsks`, and "put off" fails;
 *  - drop the timer in `MailApp` and "comes back" fails;
 *  - drop the move back in `putOff` and "one the server would not put off" fails.
 *  - stop reading on in `whole`, or read a refresh one page far (`readAsks`), and "Select all takes" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { mineGroups } from "../../features/console/agentMail/data/words";
import { interactionOf } from "@context/sdk";
import { MailStore } from "../../features/console/agentMail/data/store";
import { MailApp } from "../../features/console/agentMail/MailApp";
import { fakeMail, type FakeMail } from "../../features/console/agentMail/fake/api";
import { FAKE_NOW, FAKE_THREADS, type FakeThread } from "../../features/console/agentMail/fake/mail";
import { ME } from "../../features/console/agentMail/fake/people";
import { fieldTime } from "../../features/console/agentMail/data/later";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { ThemeProvider } from "../../features/design/theme";

const MARLOW = FAKE_THREADS.find((each) => each.topic.startsWith("Which timber"))!.chat;
const BRAM = FAKE_THREADS.find((each) => each.topic.startsWith("Who opens"))!;
const ASK = `agent-mail-ask-ob-${BRAM.thread}`;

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
async function type(id: string, value: string) {
  const field = find(id) as HTMLInputElement | HTMLTextAreaElement;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const key = (id: string, name: string) => act(async () => void find(id)!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

async function show(pointer: boolean, mail: FakeMail = fakeMail()) {
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: pointer && query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: pointer ? 1400 : 390 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail), onBack: () => {} }))));
  await settle();
  if (!pointer) await press("agent-mail-asks");
  return mail;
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

describe("with a pointer", () => {
  test("hover leaves the original time in layout while showing actions", async () => {
    await show(true);
    const item = find(ASK)!;
    const before = item.textContent;
    const stamp = item.lastElementChild!;
    const size = getComputedStyle(stamp).minWidth;
    await act(async () => void item.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    expect(item.textContent).toBe(before);
    expect(getComputedStyle(stamp).opacity).toBe("0");
    expect(getComputedStyle(stamp).minWidth).toBe(size);
  });
  test("what the reader can't do is answered with why from its row: it leaves the list, the count drops, and the line says who was told", async () => {
    const mail = await show(true);
    await press(`${ASK}-close`);
    expect(document.activeElement).toBe(find("agent-mail-ask-why"));
    expect(find(`${ASK}-box`)!.textContent).toContain("Juniper reads this.");
    await type("agent-mail-ask-why", "Tansy opens it");
    const told: (boolean | undefined)[] = [];
    const real = mail.api.closeAsks;
    mail.api.closeAsks = (ids, reason, cant) => (told.push(cant), real(ids, reason, cant));
    // It leaves as the close is answered, not when the list has been read again.
    mail.api.asks = () => new Promise(() => {});
    await press("agent-mail-ask-close");
    expect(find(ASK)).toBeNull();
    // The answer waits on Juniper now, so there is nothing to undo.
    expect(find("agent-mail-ask-said")!.textContent).toBe("Answered Juniper.");
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 5 waiting on you");
    expect(mail.threads.find((each) => each.thread === BRAM.thread)!.messages.at(-1)).toMatchObject({ kind: "reply", answer: "cant", text: "Tansy opens it" });
    expect(told).toEqual([true]);
  });
  test("an answer in a comment, which has no topic here, is accepted from its row", async () => {
    const mail = fakeMail();
    const [asks, closed]: [typeof mail.api.asks, [string[], string, boolean | undefined][]] = [mail.api.asks, []];
    let gone = false;
    mail.api.asks = async (...args) => {
      const page = await asks(...args);
      return { ...page, you: page.you.flatMap((each) => (`agent-mail-ask-${each.ask}` !== ASK ? [each] : gone ? [] : [{ ...each, thread: null, chat: null, source: "comment", from: ME, answer: "done" as const }])) };
    };
    mail.api.closeAsks = async (ids, reason, cant) => {
      closed.push([[...ids], reason, cant]);
      gone = closed.length > 1;
      return { ok: true, results: ids.map((ask) => ({ ask, outcome: gone ? "closed" : "refused", ref: null, told: false, problem: gone ? null : "the page could not be read" })) };
    };
    await show(true, mail);
    expect(find(`${ASK}-close`)!.textContent).toBe("Accept");
    await press(`${ASK}-close`);
    expect(document.body.textContent).toContain("isn’t accepted: the page could not be read");
    await press(`${ASK}-close`);
    expect(closed[1]).toEqual([[ASK.slice("agent-mail-ask-".length)], "Accepted", false]);
    expect(find("agent-mail-ask-said")!.textContent).toBe("Accepted.");
  });
  test("an ask says what the assistant made of it, and one that waits on somebody else says nothing of theirs", async () => {
    await show(true);
    const row = (looked: (each: FakeThread) => boolean) => find(`agent-mail-ask-ob-${FAKE_THREADS.find(looked)!.thread}`)!;
    const left = row((each) => each.looked != null);
    expect(left.textContent).toContain("Left for you by Juniper: it moves the opening day");
    // Assistant advice is secondary to the question.
    const lead = [...left.querySelectorAll<HTMLElement>("*")].filter((each) => each.textContent!.includes("Left for you by")).at(-1)!;
    const why = [...left.querySelectorAll<HTMLElement>("*")].filter((each) => each.textContent!.startsWith("it moves the opening day")).at(-1)!;
    expect(getComputedStyle(why).color).toBe(getComputedStyle(lead).color);
    expect(getComputedStyle(why).fontSize).toBe(getComputedStyle(lead).fontSize);
    expect(left.getAttribute("aria-label")).toContain("Left for you by Juniper: it moves the opening day");
    expect(row((each) => each.looked === null).textContent).not.toContain("Assistant hasn’t looked yet");
  });
  test("an approval says so on its row and to a screen reader, and an ordinary ask does not", async () => {
    await show(true);
    const approval = find(`agent-mail-ask-ob-${FAKE_THREADS.find((each) => each.approval)!.thread}`)!;
    expect(approval.textContent).toContain("Approve · ");
    expect(approval.getAttribute("aria-label")).toContain("Approve · ");
    expect(find(ASK)!.textContent).not.toContain("Approve · ");
  });
  test("a lead sees the chain and resolves the original ask with a reason", async () => {
    const mail = fakeMail();
    const read = mail.api.asks;
    mail.api.asks = async next => {
      const page = await read(next);
      return { ...page, directs: [{ ...page.directs[0]!, ask: "raised", approval: false, settles: true, escalation: ["Nori", "Pax", "Chief"], escalatedToMe: true }] };
    };
    const close = jest.spyOn(mail.api, "closeAsks");
    await show(true, mail);
    expect(find("agent-mail-ask-raised")!.textContent).toContain("Escalated · Nori → Pax → Chief");
    await press("agent-mail-ask-raised-close");
    await type("agent-mail-ask-why", "Shipped");
    await press("agent-mail-ask-close");
    expect(close.mock.calls[0]?.slice(0, 2)).toEqual([["raised"], "Shipped"]);
  });
  test("a close needs a reason, and one that fails keeps the words and says why", async () => {
    const mail = await show(true);
    await press(`${ASK}-close`);
    await press("agent-mail-ask-close");
    expect(find(`${ASK}-box`)!.textContent).toContain("Say why in a few words.");
    expect(mail.asked).not.toContain("closeAsks");
    mail.api.closeAsks = async (asks) => ({ ok: true, results: asks.map((ask) => ({ ask, outcome: "refused", ref: null, told: false, problem: "This note is locked." })) });
    await type("agent-mail-ask-why", "Old");
    await press("agent-mail-ask-close");
    expect(find(`${ASK}-box`)!.textContent).toContain("This note is locked.");
    expect((find("agent-mail-ask-why") as HTMLInputElement).value).toBe("Old");
    mail.api.closeAsks = async () => { throw new Error("no answer"); };
    await press("agent-mail-ask-close");
    expect(find(`${ASK}-box`)!.textContent).toContain("That didn’t close. Try again in a moment.");
    expect(find(ASK)).not.toBeNull();
  });
  test("an ask is answered from its row", async () => {
    const mail = await show(true);
    await press(`${ASK}-answer`);
    expect(document.activeElement).toBe(find("agent-mail-words"));
    await type("agent-mail-words", "Put Tansy down.");
    await key("agent-mail-words", "Enter");
    await settle();
    // It is Juniper's to accept now, and nothing the reader can end.
    expect(find(ASK)!.textContent).toContain("Waiting for Juniper to accept");
    expect(find(`${ASK}-close`)).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("Answered Juniper.");
    expect(mail.threads.find((each) => each.thread === BRAM.thread)!.messages.at(-1)).toMatchObject({ kind: "reply", text: "Put Tansy down." });
  });
  test("an answered ask is gone before the server has answered; one it refuses is back, its box open with the words and why", async () => {
    const mail = await show(true);
    let refuse = () => {};
    mail.api.answerAsk = (ask) => new Promise((done) => (refuse = () => done({ ok: true, results: [{ ask, outcome: "refused", ref: null, told: false, problem: "This note is locked." }] })));
    await press(`${ASK}-answer`);
    await type("agent-mail-words", "Put Tansy down.");
    await key("agent-mail-words", "Enter");
    expect(find(ASK)).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("Answering Juniper.");
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 5 waiting on you");
    await act(async () => refuse());
    await settle();
    expect(find(`${ASK}-box`)!.textContent).toContain("This note is locked.");
    expect((find("agent-mail-words") as HTMLInputElement).value).toBe("Put Tansy down.");
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 6 waiting on you");
  });
  test("one refused while another box is open leaves that box, and the line says so", async () => {
    const mail = await show(true);
    let refuse = () => {};
    mail.api.closeAsks = (asks) => new Promise((done) => (refuse = () => done({ ok: true, results: asks.map((ask) => ({ ask, outcome: "refused", ref: null, told: false, problem: "This note is locked." })) })));
    await press(`${ASK}-close`);
    await type("agent-mail-ask-why", "Old");
    await press("agent-mail-ask-close");
    const other = [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-ask-ob-"][data-testid$="-answer"]')][0]!.dataset.testid!;
    await press(other);
    await type("agent-mail-words", "Half");
    await act(async () => refuse());
    await settle();
    expect((find("agent-mail-words") as HTMLInputElement).value).toBe("Half");
    expect(find(`${ASK}-box`)).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toContain("wasn’t answered: This note is locked.");
    await press(`${ASK}-close`);
    expect((find("agent-mail-ask-why") as HTMLInputElement).value).toBe("Old");
  });
  test("words half written are there after Escape and after a look at a chat", async () => {
    await show(true);
    await press(`${ASK}-close`);
    await type("agent-mail-ask-why", "Half a rea");
    await key("agent-mail-ask-why", "Escape");
    expect(find(`${ASK}-box`)).toBeNull();
    await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-chat-"]')!.dataset.testid!);
    await press("agent-mail-asks");
    await press(`${ASK}-close`);
    expect((find("agent-mail-ask-why") as HTMLInputElement).value).toBe("Half a rea");
  });
  test("with its thread open beside the list there is one place to answer: the thread's own box", async () => {
    await show(true);
    await press(`${ASK}-answer`);
    await press(ASK);
    expect(document.querySelectorAll('[data-testid="agent-mail-words"]')).toHaveLength(1);
    expect(find(`${ASK}-answer`)).toBeNull();
    // The narrow row keeps its title: what else it takes is in its menu, and none of its keys is solid.
    expect(find(`${ASK}-close`)).toBeNull();
    await press(`${ASK}-more`);
    expect(find(`${ASK}-close`)).not.toBeNull();
  });
  test("the keyboard's place is kept: the key it pressed after Escape, the next row after a close", async () => {
    await show(true);
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-ask-ob-"]')].map((each) => each.dataset.testid!).filter((id) => !/-(answer|close|when|pick|more|box)$/.test(id));
    const after = rows()[rows().indexOf(ASK) + 1]!;
    find(`${ASK}-close`)!.focus();
    await key(`${ASK}-close`, "Enter");
    await press(`${ASK}-close`);
    await key("agent-mail-ask-why", "Escape");
    await settle();
    expect(document.activeElement).toBe(find(`${ASK}-close`));
    await press(`${ASK}-close`);
    await type("agent-mail-ask-why", "Old");
    await press("agent-mail-ask-close");
    expect(document.activeElement).toBe(find(after));
  });
  test.each([true, false])("an assignment leads with the full decision and can be answered in place (pointer=%s)", async (pointer) => {
    const mail = fakeMail();
    const read = mail.api.asks;
    const question = "Should we revive FaceTime meetings or archive the project?";
    const topic = "Meetings: " + question;
    mail.api.asks = async (next) => {
      const had = await read(next);
      const one = { ...had.you[0]!, source: "comment" as const, thread: null, chat: null, approval: false, note: "projects/meetings/about.md", from: "", excerpt: undefined };
      const decision = { ...one, ask: "question", topic, interaction: interactionOf({ ask: "question", key: "assignee", topic, request: question }), by: "assignee" as const, looked: { name: "Juniper", why: "I suggest archiving." } };
      const finished = { ...one, ask: "complete", answer: "done" as const, by: "finished" as const, topic: "Verify the new dock" };
      const stale = { ...decision, ask: "old", note: "projects/scoped-identities/about.md", interaction: interactionOf({ ask: "old", key: "assignee", request: "none — You already responded." }), topic: "Scoped identities: none — You already responded." };
      return { ...had, you: [stale, finished, decision], counts: { ...had.counts, you: 3 } };
    };
    const close = jest.spyOn(mail.api, "closeAsks");
    await show(pointer, mail);
    const id = "agent-mail-ask-question";
    const list = find("agent-mail-topics")!.textContent!;
    expect(list.indexOf("Your turn")).toBeGreaterThanOrEqual(0);
    expect(list.indexOf(question)).toBeLessThan(list.indexOf("Verify the new dock"));
    expect(list.indexOf("You already responded.")).toBeGreaterThan(list.indexOf("Verify the new dock"));
    expect(find("agent-mail-ask-old")!.textContent).toContain("You already responded.");
    expect(find("agent-mail-ask-old")!.textContent).not.toContain("I suggest archiving.");
    if (pointer) expect(find("agent-mail-ask-old-close")!.textContent).toBe("Done");
    expect(find(id)!.textContent).toContain("Decide · " + question);
    expect(find(id)!.getAttribute("aria-label")).toContain("Decide · " + question);
    expect(find(id)!.textContent!.indexOf(question)).toBeLessThan(find(id)!.textContent!.indexOf("I suggest archiving."));
    expect(find(id)!.textContent).not.toContain("Assigned to you");
    if (!pointer) await press(id + "-more");
    expect(find(id + "-close")!.textContent).toContain("Answer");
    await press(id + "-close");
    expect(find("agent-mail-ask-why")!.getAttribute("aria-label")).toBe("Your answer");
    await type("agent-mail-ask-why", "Keep it parked.");
    await press("agent-mail-ask-close");
    expect(close).toHaveBeenCalledWith(["question"], "Keep it parked.", false);
  });
  test("a review is opened, not closed: its row has neither action", async () => {
    const mail = fakeMail();
    const read = mail.api.asks;
    mail.api.asks = async (next) => {
      const had = await read(next);
      return { ...had, you: had.you.map((each) => ({ ...each, settles: false })) };
    };
    await show(true, mail);
    expect(find(ASK)).not.toBeNull();
    expect(find(`${ASK}-close`)).toBeNull();
  });
});

describe("undo", () => {
  const listed = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-ask-ob-"]')].map((each) => each.dataset.testid!).filter((id) => !/-(answer|close|when|pick|more|box)$/.test(id));
  /** Asks made on a page have nowhere to answer: they are done, which can be undone. */
  const pages = () => {
    const mail = fakeMail();
    const read = mail.api.asks;
    mail.api.asks = async (next) => {
      const had = await read(next);
      return { ...had, you: had.you.map((each) => ({ ...each, by: "assignee" as const })) };
    };
    return show(true, mail);
  };
  const closeOne = async () => {
    await press(`${ASK}-close`);
    await type("agent-mail-ask-why", "Not needed");
    await press("agent-mail-ask-close");
  };
  test("a close is undone from its own line, and the row is back before the server has answered", async () => {
    const mail = await pages();
    const before = listed();
    await closeOne();
    expect(find(ASK)).toBeNull();
    const real = mail.api.reopenAsks;
    let answer = () => {};
    mail.api.reopenAsks = async (refs) => (await new Promise<void>((resolve) => (answer = resolve)), real(refs));
    await press("agent-mail-ask-undo");
    // A read meanwhile does not take it away again.
    await act(async () => mail.push({ t: "back" }));
    expect(listed().sort()).toEqual([...before].sort());
    expect(find("agent-mail-ask-undo")).toBeNull();
    await act(async () => answer());
    expect(listed().sort()).toEqual([...before].sort());
    expect(find("agent-mail-ask-said")!.textContent).toBe("Open again.");
  });
  test("several closed together open together, and one that would not says why and goes again", async () => {
    const mail = await pages();
    const [first] = listed().filter((id) => id !== ASK) as [string];
    await press(`${ASK}-pick`);
    await press(first);
    await press("agent-mail-picking-close");
    await type("agent-mail-ask-why", "All stale");
    await press("agent-mail-ask-close");
    const real = mail.api.reopenAsks;
    mail.api.reopenAsks = async (refs) => {
      const done = await real(refs.slice(1));
      return done.ok ? { ok: true, results: [{ ask: refs[0]!, outcome: "refused", ref: null, told: false, problem: "This note is locked." }, ...done.results] } : done;
    };
    await press("agent-mail-ask-undo");
    expect([find(ASK), find(first)].filter((row) => row !== null)).toHaveLength(1);
    expect(find("agent-mail-ask-said")!.textContent).toBe("1 open again. One stayed closed: This note is locked.");
  });
  test("an answer has no undo", async () => {
    await show(true);
    await press(`${ASK}-answer`);
    await type("agent-mail-words", "Juniper does");
    await key("agent-mail-words", "Enter");
    expect(find("agent-mail-ask-said")!.textContent).not.toBeNull();
    expect(find("agent-mail-ask-undo")).toBeNull();
  });
});

describe("several at once", () => {
  const asks = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-ask-ob-"]')].map((each) => each.dataset.testid!).filter((id) => !/-(answer|close|when|pick|more|box)$/.test(id));
  test("one mark starts picking, then a press on a row picks it, and one reason closes them all", async () => {
    const mail = await show(true);
    const [first, second] = asks().filter((id) => id !== ASK) as [string, string];
    await press(`${ASK}-pick`);
    await press(first);
    expect(find("agent-mail-thread")).toBeNull();
    await press(second);
    await press(second);
    expect(find("agent-mail-picking")!.textContent).toContain("2 selected");
    await press("agent-mail-picking-cant");
    await type("agent-mail-ask-why", "All stale");
    await press("agent-mail-ask-close");
    expect(mail.asked.filter((each) => each === "closeAsks")).toHaveLength(1);
    expect([ASK, first].map((id) => find(`${id}-close`))).toEqual([null, null]);
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 4 waiting on you");
    expect(find(second)).not.toBeNull();
    expect(find("agent-mail-picking")).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("2 answered. Whoever asked was told why.");
  });
  test("Select all takes the asks that were not read yet too, and a refresh keeps them all", async () => {
    const mail = fakeMail();
    const whole = mail.api.asks;
    const reads: (string | null | undefined)[] = [];
    // Two asks a page, as a list longer than a page arrives.
    mail.api.asks = async (next) => {
      reads.push(next);
      const all = await whole();
      const firstRow = all.you[0]!;
      all.you = [...all.you, { ...firstRow, ask: "separate-acceptance", answer: "done", by: "finished" }, { ...firstRow, ask: "withdrawn", by: "assignee", interaction: interactionOf({ ask: "withdrawn", key: "assignee", request: "None" }) }];
      const flat = (["you", "directs", "team"] as const).flatMap((of) => all[of].map((row) => ({ of, row })));
      const from = Number(next ?? 0);
      const rows = (of: string) => flat.slice(from, from + 2).filter((each) => each.of === of).map((each) => each.row);
      return { ...all, you: rows("you"), directs: rows("directs"), team: rows("team"), next: from + 2 < flat.length ? String(from + 2) : null };
    };
    await show(true, mail);
    const yours = mineGroups((await whole()).you).answers.filter((each) => each.settles !== false).length;
    expect(yours).toBeGreaterThan(2);
    const [first] = asks() as [string];
    await press(`${first}-pick`);
    await press("agent-mail-select-all");
    for (let turn = 0; turn < 6; turn += 1) await settle();
    expect(reads.at(-1)).not.toBeNull();
    expect(find("agent-mail-picking")!.textContent).toContain(`${yours} selected`);
    await act(async () => mail.push({ t: "back" }));
    for (let turn = 0; turn < 6; turn += 1) await settle();
    expect(find("agent-mail-picking")!.textContent).toContain(`${yours} selected`);
  });
  test("one that would not close stays picked and says why; Escape lets them all go", async () => {
    const mail = await show(true);
    const real = mail.api.closeAsks;
    mail.api.closeAsks = async (ids, reason) => {
      const locked = `ob-${BRAM.thread}`;
      const done = await real(ids.filter((id) => id !== locked), reason);
      return done.ok ? { ok: true, results: [...done.results, { ask: locked, outcome: "refused", ref: null, told: false, problem: "This note is locked." }] } : done;
    };
    await press(`${ASK}-pick`);
    await press("agent-mail-select-all");
    const count = document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length;
    await press("agent-mail-picking-cant");
    await type("agent-mail-ask-why", "All stale");
    await press("agent-mail-ask-close");
    expect(find("agent-mail-picking-problem")!.textContent).toBe(`${count - 1} answered. One not answered: This note is locked.`);
    expect(find(`${ASK}-pick`)!.getAttribute("aria-checked")).toBe("true");
    // Tried again with the words already written.
    await press("agent-mail-picking-cant");
    expect((find("agent-mail-ask-why") as HTMLInputElement).value).toBe("All stale");
    await key("agent-mail-ask-why", "Escape");
    await key("agent-mail", "Escape");
    expect(find("agent-mail-picking")).toBeNull();
  });
  test("the rows are gone and the count is down before the server has answered, and a read meanwhile brings none back", async () => {
    const mail = await show(true);
    const real = mail.api.closeAsks;
    let answer = () => {};
    mail.api.closeAsks = async (ids, reason) => (await new Promise<void>((resolve) => (answer = resolve)), real(ids, reason));
    const [first] = asks().filter((id) => id !== ASK) as [string];
    await press(`${ASK}-pick`);
    await press(first);
    await press("agent-mail-picking-cant");
    await type("agent-mail-ask-why", "All stale");
    await press("agent-mail-ask-close");
    expect([find(ASK), find(first)]).toEqual([null, null]);
    expect(find("agent-mail-ask-said")!.textContent).toBe("Answering 2.");
    await act(async () => mail.push({ t: "back" }));
    expect([find(ASK), find(first)]).toEqual([null, null]);
    await act(async () => answer());
    expect(find("agent-mail-ask-said")!.textContent).toBe("2 answered. Whoever asked was told why.");
  });
  test("where nothing closed, every row is back, still picked, with the reason said", async () => {
    const mail = await show(true);
    mail.api.closeAsks = async () => ({ ok: false, problem: "Mail is busy. Try again in a moment." });
    const before = asks();
    const [first] = before.filter((id) => id !== ASK) as [string];
    await press(`${ASK}-pick`);
    await press(first);
    await press("agent-mail-picking-cant");
    await type("agent-mail-ask-why", "All stale");
    await press("agent-mail-ask-close");
    expect(asks()).toEqual(before);
    expect(find("agent-mail-picking")!.textContent).toContain("2 not answered: Mail is busy. Try again in a moment.2 selected");
  });
  test("letting the last one go puts the reason box away, so the next pick starts at the bar", async () => {
    await show(true);
    await press(`${ASK}-pick`);
    await press("agent-mail-picking-cant");
    await press(ASK);
    expect(find("agent-mail-picking")).toBeNull();
    await press(`${ASK}-pick`);
    expect(find("agent-mail-ask-why")).toBeNull();
    expect(find("agent-mail-picking-cant")).not.toBeNull();
  });
  test("more than one call holds are closed fifty at a time", async () => {
    const mail = fakeMail();
    const sizes: number[] = [];
    mail.api.closeAsks = async (ids) => (sizes.push(ids.length), { ok: true, results: ids.map((ask) => ({ ask, outcome: "closed", ref: ask, told: true, problem: null })) });
    const done = await new MailStore(mail.api, null, null, "ada").closeAsks(Array.from({ length: 120 }, (_, n) => `ob-${n}`), "Old");
    expect(sizes).toEqual([50, 50, 20]);
    expect(done.ok && done.results.length).toBe(120);
  });
});

test("on a phone the row's key opens both, and the box is under the row", async () => {
  await show(false);
  expect(find(`${ASK}-close`)).toBeNull();
  await press(`${ASK}-more`);
  await press(`${ASK}-close`);
  await type("agent-mail-ask-why", "Tansy opens it");
  await press("agent-mail-ask-close");
  expect(find(ASK)!.textContent).toContain("Waiting for Juniper to accept");
  expect(find("agent-mail-ask-said")!.textContent).toBe("Answered Juniper.");
});

describe("Later", () => {
  const pause = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  const heads = () => [...find("agent-mail-topics")!.querySelectorAll('[role="heading"]')].map((each) => each.textContent!.replace(/\s+/g, " ")).filter((each) => each !== "Needs you");
  const tomorrow = () => { const day = new Date(FAKE_NOW); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 9).getTime(); };
  const put = async (which = "later:tomorrow") => {
    // Beside an open thread the row's keys are in its menu.
    if (find(`${ASK}-when`) === null) await press(`${ASK}-more`);
    await press(`${ASK}-when`);
    await press(`menu-item-${which}`);
  };
  test("one put off leaves Your turn and the count at once, says when it comes back, and Undo brings it back", async () => {
    const mail = await show(true);
    const told: unknown[] = [];
    const later = mail.api.later;
    const chat = () => find(`agent-mail-chat-${BRAM.chat}`)!.getAttribute("aria-label");
    expect(chat()).toContain("Waiting on you");
    mail.api.later = async (...said) => (told.push(said), await later(...said));
    await put();
    expect(told).toEqual([[[`ob-${BRAM.thread}`], tomorrow()]]);
    expect(heads()).toEqual(["Your turn 2", "Escalations 3"]);
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 5 waiting on you");
    expect(find(ASK)!.textContent).toContain("Comes back tomorrow at 9:00 AM.");
    expect(find("agent-mail-ask-said")!.textContent).toBe("Comes back tomorrow at 9:00 AM.Undo");
    expect(chat()).not.toContain("Waiting on you");
    await press(ASK);
    expect(find("agent-mail-log")!.textContent).toContain("Comes back tomorrow at 9:00 AM.");
    expect(find("agent-mail-log")!.textContent).not.toContain("Waiting on you");
    await press("agent-mail-ask-undo");
    expect(chat()).toContain("Waiting on you");
    expect(heads()).toEqual(["Your turn 3", "Escalations 3"]);
    expect(told).toHaveLength(2);
    // Put off again, its own menu brings it back too.
    await put();
    await put("later:back");
    expect(heads()[0]).toBe("Your turn 3");
  });
  test("a read that left before it was put off doesn't bring it back, and one the server would not put off returns with why", async () => {
    const mail = await show(true);
    let answer = (_: string | null) => {};
    mail.api.later = () => new Promise((done) => (answer = done));
    let reads = 0;
    const list = mail.api.asks;
    mail.api.asks = async (next) => ((reads += 1), await list(next));
    await put();
    expect(find(`agent-mail-chat-${BRAM.chat}`)!.getAttribute("aria-label")).not.toContain("Waiting on you");
    await act(async () => mail.push({ t: "asks", counts: { you: 2, directs: 2, team: 1 } }));
    await settle();
    expect(reads).toBeGreaterThan(0);
    expect(heads()[1]).toBe("Escalations 3");
    await act(async () => answer("That isn't waiting on you any more."));
    await settle();
    expect(heads()[0]).toBe("Your turn 3");
    expect(find("agent-mail-ask-said")!.textContent).toContain("That isn't waiting on you any more.");
  });
  test("a time of one's own is picked under the row, and one already past is refused", async () => {
    await show(true);
    await put("custom");
    expect((find("agent-mail-ask-when") as HTMLInputElement).type).toBe("datetime-local");
    await type("agent-mail-ask-when", "2020-01-01T09:00");
    expect(find("agent-mail-ask-later")!.getAttribute("aria-disabled")).toBe("true");
    const day = new Date(FAKE_NOW + 10 * 86_400_000);
    await type("agent-mail-ask-when", `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}T15:30`);
    await press("agent-mail-ask-later");
    expect(find(ASK)!.textContent).toContain("at 3:30 PM.");
  });
  test("it comes back by itself when its time has come", async () => {
    const mail = await show(true);
    const real = mail.api.asks;
    let back = false;
    mail.api.asks = async (next) => {
      const page = await real(next);
      const row = page.you.find((each) => each.thread === BRAM.thread)!;
      return back ? page : { ...page, you: page.you.filter((each) => each !== row), later: [{ ...row, back_at: new Date(FAKE_NOW - 950).toISOString() }], counts: { ...page.counts, you: 2 } };
    };
    await act(async () => mail.push({ t: "asks", counts: { you: 2, directs: 2, team: 1 } }));
    await settle();
    expect(heads()[1]).toBe("Escalations 3");
    back = true;
    let chats = 0;
    const list = mail.api.chats;
    mail.api.chats = async (...asked) => ((chats += 1), await list(...asked));
    await pause(1_500);
    expect(heads()[0]).toBe("Your turn 3");
    expect(chats).toBeGreaterThan(0);
  });
  test("a topic that is the reader's turn has Later on its row, and says when it is back; any other has none", async () => {
    await show(true);
    const mine = FAKE_THREADS.filter((each) => each.chat === MARLOW && each.waiting_on === ME && each.closed !== true);
    const other = FAKE_THREADS.find((each) => each.chat === MARLOW && each.waiting_on !== ME && each.closed !== true)!;
    const [one] = mine as [FakeThread];
    await press(`agent-mail-chat-${MARLOW}`);
    expect(find(`agent-mail-later-${other.thread}`)).toBeNull();
    // Mark done is last on one nobody owes anything in; one that waits on the reader takes a word, so its row has none.
    const keys = (thread: string) => [...find(`agent-mail-pick-${thread}`)!.nextElementSibling!.children].map((each) => (each as HTMLElement).dataset.testid?.replace(`-${thread}`, "").replace("agent-mail-", ""));
    expect(keys(one.thread).at(-1)).toBe("later");
    expect([...keys(one.thread), ...keys(other.thread)]).not.toContain(undefined);
    expect(keys(other.thread).at(-1)).toBe("done");
    await press(`agent-mail-later-${one.thread}`);
    const item = find("menu-item-later:tomorrow")!;
    await act(async () => void item.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    await press("menu-item-later:tomorrow");
    // The menu went from under the pointer, so the row's keys go too.
    expect(getComputedStyle(find(`agent-mail-later-${one.thread}`)!.parentElement!).opacity).toBe("0");
    const row = () => find(`agent-mail-topic-${one.thread}`)!.textContent;
    expect(row()).toContain("Comes back tomorrow at 9:00 AM.");
    // The line at the foot says so with Undo, as on Needs you, and the topic no longer leads the list.
    expect(find("agent-mail-ask-said")!.textContent).toBe("Comes back tomorrow at 9:00 AM.Undo");
    await press("agent-mail-ask-undo");
    expect(row()).not.toContain("Comes back");
    await press(`agent-mail-later-${one.thread}`);
    await press("menu-item-later:tomorrow");
    // The bar has it only while everything picked is their turn.
    await press(`agent-mail-pick-${one.thread}`);
    expect(find("agent-mail-topics-later")).not.toBeNull();
    await press(`agent-mail-pick-${other.thread}`);
    expect(find("agent-mail-topics-later")).toBeNull();
    await press(`agent-mail-pick-${other.thread}`);
    await press("agent-mail-topics-later");
    await press("menu-item-custom");
    await type("agent-mail-ask-when", fieldTime(FAKE_NOW + 3 * 86_400_000));
    await press("agent-mail-ask-later");
    expect(find("agent-mail-ask-when")).toBeNull();
    expect(row()).not.toContain("tomorrow");
    // The line is that chat's: Needs you and any other chat don't say it.
    expect(find("agent-mail-ask-said")).not.toBeNull();
    await press("agent-mail-asks");
    expect(find("agent-mail-ask-said")).toBeNull();
    await press(`agent-mail-chat-${BRAM.chat}`);
    expect(find("agent-mail-ask-said")).toBeNull();
    await press(`agent-mail-chat-${MARLOW}`);
    await press(`agent-mail-later-${one.thread}`);
    await press("menu-item-later:back");
    expect(row()).not.toContain("Comes back");
  });
});
