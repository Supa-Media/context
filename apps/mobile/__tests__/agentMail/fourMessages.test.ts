/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail as four messages: ask, answer, accept, update (SUPA-493), over made-up mail. The reader never picks a
 * type: the thread says how they may end it, and in a group who is tagged says who is asked.
 *
 * SABOTAGE, each confirmed to fail a case here:
 *  - answer "done" from `endsOfThread` whatever the row says, and "somebody else's to end" fails;
 *  - drop `{ update: true }` from `addressed`, and "no one" fails;
 *  - match a tag inside a longer word in `taggedIn`, and "a tag" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { addressed, askedBy, NO_ONE, repliesTo, taggedIn } from "../../../../packages/mail/screens/app/data/asking";
import { endsOfAsk, endsOfThread } from "../../../../packages/mail/screens/app/data/ends";
import type { AskRow, MessageRow } from "../../../../packages/mail/screens/app/data/types";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { ANSWER_THREADS, FINISHED_PROJECTS } from "../../../../packages/mail/screens/app/fake/answers";
import { FAKE_GROUPS, GROUP_DIRECTS, GROUP_PEOPLE, GROUP_THREADS } from "../../../../packages/mail/screens/app/fake/groups";
import { PEOPLE } from "../../../../packages/mail/screens/app/fake/people";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";

const crew = [PEOPLE.marlow!, PEOPLE.quill!, GROUP_PEOPLE.pike];

describe("who a message in a group asks", () => {
  test("a tag asks that one, in the order they are named, and not inside a longer word", () => {
    expect(taggedIn("@quill then @Marlow, is it ready?", crew)).toEqual(["quill", "marlow"]);
    expect(taggedIn("@pike's ferry", crew)).toEqual(["pike"]);
    expect(taggedIn("mail me@marlow.example, or @marlowe", crew)).toEqual([]);
  });
  test("a reply goes to whoever asked the reader, else whoever wrote last; a line of their own is nobody's", () => {
    const line = (from: string, kind: MessageRow["kind"]) => ({ message: `${from}-${kind}`, at: "", from, to: "everyone", kind, text: "", reply_to: null }) as MessageRow;
    const talk = [line("marlow", "ask"), line("quill", "note"), line("ada", "note")];
    expect(repliesTo({ waiting_on: "ada" }, talk, "ada", crew)).toBe("marlow");
    expect(repliesTo({ waiting_on: null }, talk, "ada", crew)).toBe("quill");
    expect(repliesTo({ waiting_on: null }, [line("ada", "note")], "ada", crew)).toBeNull();
    // The reader has just asked somebody: a line more is to them, whoever wrote before.
    expect(repliesTo({ waiting_on: "quill" }, [line("marlow", "note"), line("ada", "ask")], "ada", crew)).toBe("quill");
    expect(repliesTo({ waiting_on: "quill" }, [line("ada", "ask")], "ada", crew)).toBe("quill");
  });
  test("what is tagged wins over what was picked, and everyone taken off is an update", () => {
    expect(askedBy({ words: "@pike?", to: ["quill"] }, crew)).toEqual(["pike"]);
    expect(askedBy({ words: "Ready?" }, crew, { first: "marlow", one: true })).toEqual(["marlow"]);
    expect(askedBy({ words: "Ready.", to: [] }, crew, { first: "marlow" })).toEqual([]);
    expect(addressed([])).toEqual({ update: true });
    expect(addressed(["pike"])).toEqual({ to: "pike" });
  });
});

test("how a thread and an ask end is what the server says, and somebody else's to end has no way here", () => {
  expect(endsOfThread({ state: "open", ends: null })).toBeNull();
  expect(endsOfThread({ state: "open", ends: "accept" })).toBe("accept");
  expect(endsOfThread({ state: "closed", ends: "done" })).toBeNull();
  const ask = { waiting_on: "ada", from: "marlow", thread: "t" } as AskRow;
  expect(endsOfAsk(ask, "ada")).toBe("cant");
  expect(endsOfAsk({ ...ask, answer: "cant" }, "ada")).toBe("accept");
  expect(endsOfAsk({ ...ask, waiting_on: "marlow", from: "ada" }, "ada")).toBe("take_back");
  expect(endsOfAsk({ ...ask, waiting_on: "quill" }, "ada")).toBeNull();
  // The reader's own answer, which its row says is from them: whoever asked accepts it.
  expect(endsOfAsk({ ...ask, waiting_on: "marlow", from: "ada", answer: "done" }, "ada")).toBeNull();
  expect(endsOfAsk({ ...ask, settles: false }, "ada")).toBeNull();
});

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
  await act(async () => {
    Object.getOwnPropertyDescriptor(field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function show(width: number, mail: FakeMail) {
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: width > 700 && query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail), onBack: () => {} }))));
  await settle();
  return mail;
}
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const answered = () => fakeMail({ threads: ANSWER_THREADS, closed: [] });
const idOf = (words: string) => ANSWER_THREADS.find((each) => each.topic.startsWith(words))!.thread;
const rowOf = (words: string) => `agent-mail-ask-ob-${idOf(words)}`;

describe("an answer waits with whoever asked", () => {
  test("its row says what was answered, and one press accepts it", async () => {
    const mail = await show(1400, answered());
    await press("agent-mail-asks");
    expect(find(rowOf("Is the crane"))!.textContent).toContain("Marlow answered: The crane is booked");
    expect(find(rowOf("Paint the buoys"))!.textContent).toContain("Quill can’t do this: The paint");
    expect(find(`${rowOf("Is the crane")}-close`)!.textContent).toBe("Accept");
    await press(`${rowOf("Is the crane")}-close`);
    expect(find(rowOf("Is the crane"))).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("Accepted.");
    expect(mail.threads.find((each) => each.thread === idOf("Is the crane"))).toMatchObject({ closed: true, closed_by: "ada" });
  });
  test("a finished project says who marked it, and is accepted in one press; there is no box to ask again in", async () => {
    await show(1400, fakeMail({ threads: ANSWER_THREADS, pages: FINISHED_PROJECTS, closed: [] }));
    await press("agent-mail-asks");
    const row = "agent-mail-ask-ob-finished";
    expect(find(row)!.textContent).toContain("New signs for the harbor walk");
    expect(find(row)!.textContent).toContain("Marlow marked it done");
    expect(find(row)!.textContent).not.toContain("answered");
    expect(find(`${row}-answer`)).toBeNull();
    expect(find(`${row}-close`)!.textContent).toBe("Accept");
    await press(`${row}-close`);
    expect(find(row)).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("Accepted.");
  });
  test.each([1400, 390])("opened at %i, a finished project is accepted from its page, and the page goes", async (width) => {
    await show(width, fakeMail({ threads: ANSWER_THREADS, pages: FINISHED_PROJECTS, closed: [] }));
    await press("agent-mail-asks");
    await press("agent-mail-ask-ob-finished");
    expect(find("agent-mail-page")!.textContent).toContain("Marlow marked it done");
    await press("agent-mail-page-accept");
    expect(find("agent-mail-page")).toBeNull();
    expect(find("agent-mail-ask-ob-finished")).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("Accepted.");
  });
  test("a page closed from the keyboard puts the keyboard back on its row", async () => {
    await show(1400, fakeMail({ threads: ANSWER_THREADS, pages: FINISHED_PROJECTS, closed: [] }));
    await press("agent-mail-asks");
    await press("agent-mail-ask-ob-finished");
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      find("agent-mail-page-accept")!.focus();
    });
    await press("agent-mail-page-hide");
    expect(find("agent-mail-page")).toBeNull();
    expect(document.activeElement).toBe(find("agent-mail-ask-ob-finished"));
  });
  test("asked again from the row, it waits on the same one", async () => {
    const mail = await show(1400, answered());
    await press("agent-mail-asks");
    await press(`${rowOf("Paint the buoys")}-answer`);
    expect(find("agent-mail-words")!.getAttribute("aria-label")).toBe("Ask Quill again");
    await type("agent-mail-words", "Use the red from the shed.");
    await press("agent-mail-send");
    expect(find("agent-mail-ask-said")!.textContent).toBe("Asked Quill again.");
    expect(mail.threads.find((each) => each.thread === idOf("Paint the buoys"))).toMatchObject({ waiting_on: "quill" });
  });
  test("several are accepted together, and nobody is asked why", async () => {
    await show(1400, answered());
    await press("agent-mail-asks");
    await press(`${rowOf("Is the crane")}-pick`);
    await press(rowOf("Paint the buoys"));
    await press("agent-mail-picking-accept");
    expect(find("agent-mail-ask-why")).toBeNull();
    expect(find("agent-mail-ask-said")!.textContent).toBe("2 accepted.");
    expect(find(rowOf("Is the crane"))).toBeNull();
  });
});

test("Not now on several puts the keyboard back on the key that opened the box", async () => {
  await show(1400, answered());
  await press("agent-mail-asks");
  // Space, which is a checkbox's own key.
  await act(async () => void find(`${rowOf("Open the gate")}-pick`)!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
  await press("agent-mail-picking-cant");
  expect(document.activeElement).toBe(find("agent-mail-ask-why"));
  await press("agent-mail-ask-not-now");
  expect(document.activeElement).toBe(find("agent-mail-picking-cant"));
  await press("agent-mail-picking-clear");
  expect(document.activeElement).toBe(find(rowOf("Open the gate")));
});

test("an answer cut short says itself in full where the pointer rests, and one that fits doesn't", async () => {
  await show(1400, answered());
  await press("agent-mail-asks");
  const rest = async (wide: number) => {
    const drawn = [...find(rowOf("Is the crane"))!.querySelectorAll("*")].find((each) => each.children.length === 0 && each.textContent!.startsWith("Marlow answered: The crane is booked"))!;
    Object.defineProperty(drawn, "scrollWidth", { configurable: true, value: wide });
    Object.defineProperty(drawn, "clientWidth", { configurable: true, value: 100 });
    await act(async () => void drawn.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    return drawn.closest("[title]")?.getAttribute("title") ?? null;
  };
  expect(await rest(180)).toMatch(/^Marlow answered: The crane is booked/);
  expect(await rest(100)).toBeNull();
});

describe("in the thread", () => {
  const open = async (words: string, mail = answered()) => {
    await show(1400, mail);
    await press("agent-mail-asks");
    await press(rowOf(words));
    return mail;
  };
  test("an answered ask of the reader's has Accept, and its box asks again", async () => {
    await open("Is the crane");
    expect(find("agent-mail-close")!.textContent).toBe("Accept");
    expect(find("agent-mail-words")!.getAttribute("placeholder")).toBe("Ask Marlow again");
  });
  test("an ask the reader made and nobody has answered can be taken back", async () => {
    const mail = await open("Who has the spare key");
    expect(find("agent-mail-close")!.textContent).toBe("Take it back");
    await press("agent-mail-close");
    expect(find("agent-mail-ask-said")!.textContent).toBe("Taken back.");
    expect(mail.threads.find((each) => each.thread === idOf("Who has the spare key"))!.closed).toBe(true);
  });
  test("what waits on the reader takes a reason for can’t, and stays with whoever asked", async () => {
    const mail = await open("Open the gate");
    expect(find("agent-mail-close")!.textContent).toBe("Can’t do this");
    await press("agent-mail-close");
    expect(find("agent-mail-words")).toBeNull();
    await type("agent-mail-ask-why", "I am at sea until noon.");
    await press("agent-mail-ask-close");
    expect(mail.threads.find((each) => each.thread === idOf("Open the gate"))).toMatchObject({ waiting_on: "juniper", answer: "cant" });
    expect(mail.threads.find((each) => each.thread === idOf("Open the gate"))!.closed).not.toBe(true);
    expect(find("agent-mail-ask-said")!.textContent).toBe("Sent.");
  });
  test("the reason half written is there after Not now, and an empty one keeps the cursor", async () => {
    await open("Open the gate");
    await press("agent-mail-close");
    await press("agent-mail-ask-close");
    expect(document.body.textContent).toContain("Say why in a few words.");
    expect(document.activeElement).toBe(find("agent-mail-ask-why"));
    // Enter as well, which the browser's field would let go of the keyboard after.
    await act(async () => void find("agent-mail-ask-why")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await settle();
    expect(document.activeElement).toBe(find("agent-mail-ask-why"));
    await type("agent-mail-ask-why", "I am at sea");
    await press("agent-mail-close");
    expect(find("agent-mail-ask-why")).toBeNull();
    await press("agent-mail-close");
    expect((find("agent-mail-ask-why") as HTMLInputElement).value).toBe("I am at sea");
  });
});

describe("in a group", () => {
  const GROUP = "group-regatta";
  const START = GROUP_THREADS.find((each) => each.topic === "Start times")!.thread;
  const harbor = () => fakeMail({ threads: GROUP_THREADS, named: GROUP_PEOPLE, directs: GROUP_DIRECTS, groups: FAKE_GROUPS });
  test("a new topic says no one is tagged, then who is, and each tagged one gets an ask of their own", async () => {
    const mail = await show(390, harbor());
    await press(`agent-mail-chat-${GROUP}`);
    const start = [...document.querySelectorAll<HTMLElement>('[aria-label="New topic"]')][0];
    if (start !== undefined) await act(async () => void start.click());
    await settle();
    expect(find("agent-mail-ask-to-no-one")!.textContent).toBe(NO_ONE);
    await type("agent-mail-subject", "Buoys");
    await type("agent-mail-words", "@Marlow and @Quill, are the buoys out?");
    expect(find("agent-mail-ask-to-no-one")).toBeNull();
    expect(find("agent-mail-ask-to")!.textContent).toContain("Marlow and Quill");
    await press("agent-mail-send");
    await settle();
    expect(mail.threads.slice(-2).map((each) => each.waiting_on)).toEqual(["marlow", "quill"]);
  });
  test("a reply is to whoever wrote last, and with no one picked it is an update", async () => {
    const mail = await show(1400, harbor());
    await press(`agent-mail-chat-${GROUP}`);
    await press(`agent-mail-topic-${START}`);
    expect(find("agent-mail-ask-to")!.textContent).toContain("Marlow");
    await press("agent-mail-ask-to-pick");
    await press("agent-mail-ask-to-nobody");
    expect(find("agent-mail-ask-to-no-one")).not.toBeNull();
    expect(find("agent-mail-words")!.getAttribute("placeholder")).toBe("Write an update");
    await type("agent-mail-words", "Ten it stays.");
    await press("agent-mail-send");
    const held = () => mail.threads.find((each) => each.thread === START)!;
    expect(held().waiting_on).toBeNull();
    expect(held().messages.at(-1)).toMatchObject({ kind: "ack", to: "everyone" });
    // The next reply starts from whoever wrote last again.
    await type("agent-mail-words", "@pike can you bring the flags?");
    // The words name who is asked, so there is no menu beside them to say otherwise, and a second name is said not to be.
    expect(find("agent-mail-ask-to-pick")).toBeNull();
    expect(find("agent-mail-ask-to")!.textContent).toBe("To @pike");
    await type("agent-mail-words", "@pike and @quill can you bring the flags?");
    expect(find("agent-mail-ask-to")!.textContent).toBe("To @pike. A reply asks one, so Quill won’t be asked.");
    await press("agent-mail-send");
    expect(held().waiting_on).toBe("pike");
  });
});
