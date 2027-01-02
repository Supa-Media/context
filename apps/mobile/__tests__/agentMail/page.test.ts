/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail as a person uses it (SUPA-290), over made-up mail: what opens where, what Escape closes, what a new
 * thread needs, and that a draft is never lost.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The editor is CodeMirror, which jsdom cannot lay out; what it is handed is what this page decides.
const mockEditor = jest.fn((_props: { state: { path: string | null }; commenter?: string | null }) => null);
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: (props: never) => mockEditor(props) }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS, type FakeThread } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";
import type { MailPorts } from "../../../../packages/mail/screens/app/ports";

/** One the reader asked, answered and waiting for them. */
const ANSWERED: FakeThread = (() => {
  const timber = FAKE_THREADS.find((each) => each.topic.startsWith("Which timber"))!;
  const [first] = timber.messages;
  return { ...timber, answer: "done", messages: [{ ...first!, kind: "ask" }, { ...timber.messages.at(-1)!, kind: "reply", answer: "done" }] };
})();

let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const starting = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${id}"]`)];
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function press(target: HTMLElement | string | null | undefined) {
  const node = typeof target === "string" ? find(target) : target;
  if (!node) throw new Error(`nothing to press: ${String(target)}`);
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
const key = (node: EventTarget, name: string, more: KeyboardEventInit = {}) => act(async () => void node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })));
const topic = (words: string) => [...starting("agent-mail-topic-"), ...starting("agent-mail-ask-")].find((each) => each.textContent!.includes(words));
const value = (id: string) => (find(id) as HTMLTextAreaElement).value;

async function show(width: number, more: Parameters<typeof fakePorts>[1] = {}, mail: FakeMail = fakeMail()) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const ports: MailPorts = fakePorts(mail, more);
  const onBack = jest.fn();
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports, onBack }))));
  await settle();
  return { mail, onBack };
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

describe("on a desktop", () => {
  test("it opens on Asks, late first, with the count beside Tex", async () => {
    await show(1400, { Tex: () => null });
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 6 waiting on you");
    expect(find("agent-mail-tex")).not.toBeNull();
    const text = find("agent-mail-topics")!.textContent!;
    expect(text.indexOf("Which timber")).toBeLessThan(text.indexOf("Who opens the regatta?"));
    expect(text).toContain("Was due at noon");
    expect(text).toContain("Escalations");
    expect(find("agent-mail-rows")!.textContent).toMatch(/Your people.*Marlow.*Others.*Bram/);
  });
  test("a chat opens on its topics as an inbox; a topic takes their place, and Back or Escape returns to them", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    expect(find("agent-mail-thread")).toBeNull();
    expect(find("agent-mail-topics-tab-open")!.getAttribute("aria-selected")).toBe("true");
    const pause = () => new Promise((done) => setTimeout(done, 420));
    for (const back of [() => press("agent-mail-to-topics"), () => key(document, "Escape")]) {
      await press(topic("Winch parts"));
      expect(find("agent-mail-log")!.textContent).toContain("The winch parts came this morning");
      // One topic in focus: the others are a step back, not beside it.
      expect(topic("Which timber")).toBeUndefined();
      expect(find("agent-mail-hide")).toBeNull();
      await pause();
      await back();
      await settle();
      expect(find("agent-mail-thread")).toBeNull();
      expect(topic("Which timber")).toBeDefined();
      await pause();
    }
  });
  test("with room for an inbox, a chat with one topic still opens on its topics; a phone opens the topic", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Bram")));
    expect(find("agent-mail-thread")).toBeNull();
    expect(starting("agent-mail-topic-")).toHaveLength(1);
    await press(starting("agent-mail-topic-")[0]);
    expect(find("agent-mail-log")!.textContent).toContain("No cracks");
  });
  test("topics are picked by their boxes and marked done together; one is marked done from its own row", async () => {
    const { mail } = await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    const open = starting("agent-mail-topic-").length;
    const id = (words: string) => topic(words)!.getAttribute("data-testid")!.replace("agent-mail-topic-", "");
    await press(`agent-mail-pick-${id("Winch parts")}`);
    expect(find("agent-mail-topics-head")!.textContent).toContain("1 selected");
    // While any is picked a press on a row picks it, and opens nothing.
    await press(topic("Which timber"));
    expect(find("agent-mail-thread")).toBeNull();
    expect(find("agent-mail-topics-head")!.textContent).toContain("2 selected");
    await key(document, "Escape");
    expect(find("agent-mail-topics-head")!.textContent).not.toContain("selected");
    await press("agent-mail-topics-all");
    expect(find("agent-mail-topics-head")!.textContent).toContain(`${open} selected`);
    await press("agent-mail-topics-clear");
    await press(`agent-mail-pick-${id("Winch parts")}`);
    await press("agent-mail-topics-done");
    await settle();
    expect(mail.asked.filter((each) => each === "close")).toHaveLength(1);
    expect(topic("Winch parts")).toBeUndefined();
    // Marlow waits on the reader there: it takes a word, so its row has no key to end it.
    expect(find(`agent-mail-done-${id("Which timber")}`)).toBeNull();
    await press(`agent-mail-done-${id("Paint for")}`);
    await settle();
    expect(starting("agent-mail-topic-")).toHaveLength(open - 2);
    await press("agent-mail-topics-tab-done");
    expect(topic("Winch parts")!.textContent).toContain("Marked done by you");
    // What is done has no box and no key: a reply is what opens it again.
    expect(find(`agent-mail-pick-${id("Winch parts")}`)).toBeNull();
  });
  test("a read topic is marked unread from its own row, and picked ones together", async () => {
    const { mail } = await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    const id = (words: string) => topic(words)!.getAttribute("data-testid")!.replace("agent-mail-topic-", "");
    const isNew = (words: string) => topic(words)!.getAttribute("aria-label")!.includes("New mail");
    const read = ["Winch parts", "Which timber"].filter((each) => !isNew(each));
    expect(read.length).toBeGreaterThan(0);
    // A press focuses the key first, as a browser does.
    await act(async () => find(`agent-mail-unread-${id(read[0]!)}`)!.focus());
    await press(`agent-mail-unread-${id(read[0]!)}`);
    expect(isNew(read[0]!)).toBe(true);
    expect(mail.asked).toContain(`unread:${id(read[0]!)}`);
    // Its keys went with the press, so the row shows its time again.
    expect(find(`agent-mail-done-${id(read[0]!)}`)!.parentElement!.style.opacity || getComputedStyle(find(`agent-mail-done-${id(read[0]!)}`)!.parentElement!).opacity).toBe("0");
    // One that is unread has nothing to mark.
    expect(find(`agent-mail-unread-${id(read[0]!)}`)).toBeNull();
    // Nor has a selection of them.
    await press(`agent-mail-pick-${id(read[0]!)}`);
    expect(find("agent-mail-topics-unread")).toBeNull();
    await press("agent-mail-topics-clear");
    await press("agent-mail-topics-all");
    await press("agent-mail-topics-unread");
    expect(starting("agent-mail-topic-").every((each) => each.getAttribute("aria-label")!.includes("New mail"))).toBe(true);
    expect(find("agent-mail-topics-head")!.textContent).not.toContain("selected");
  });
  test("a second press where Mark as unread was does not open the topic, and the place goes with the pointer", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    const row = topic("Winch parts")!;
    const id = row.getAttribute("data-testid")!.replace("agent-mail-topic-", "");
    const point = (name: string) => act(async () => void row.parentElement!.dispatchEvent(new MouseEvent(name, { bubbles: true })));
    await point("pointerover");
    await press(`agent-mail-unread-${id}`);
    await press(`agent-mail-held-${id}`);
    expect(topic("Winch parts")!.getAttribute("aria-label")).toContain("New mail");
    expect(find("agent-mail-topics-head")).not.toBeNull();
    await point("pointerout");
    expect(find(`agent-mail-held-${id}`)).toBeNull();
  });
  test("a new thread takes a subject or is named by its first line, and what was written stays", async () => {
    const { mail } = await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    expect(find("agent-mail-send")!.getAttribute("aria-disabled")).toBe("true");
    expect(find("agent-mail-subject")!.getAttribute("placeholder")).toBe("Subject (optional)");
    await type("agent-mail-words", "Are we ready?");
    // Another chat and back: the draft is still there.
    await press("agent-mail-asks");
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    expect(value("agent-mail-words")).toBe("Are we ready?");
    // No subject was given (the owner made it optional on Dec 24), so the first line names the topic.
    await press("agent-mail-send");
    expect(mail.threads.at(-1)).toMatchObject({ topic: "Are we ready?" });
    expect(find("agent-mail-log")!.textContent).toContain("Sent just now to Marlow");
    // One that is given is kept.
    await press("agent-mail-to-topics");
    await press("agent-mail-new-topic");
    await type("agent-mail-subject", "Saturday");
    await type("agent-mail-words", "Bring the long rope.");
    await press("agent-mail-send");
    expect(mail.threads.at(-1)).toMatchObject({ topic: "Saturday" });
  });
  test("Enter sends an answer and Shift+Enter does not; a send that fails keeps the words", async () => {
    const { mail } = await show(1400);
    await press(topic("Which timber"));
    await type("agent-mail-words", "Larch.");
    await key(find("agent-mail-words")!, "Enter", { shiftKey: true });
    expect(mail.asked).not.toContain("reply");
    const real = mail.api.reply;
    mail.api.reply = async () => ({ ok: false, problem: "This note is locked." });
    await key(find("agent-mail-words")!, "Enter");
    await settle();
    expect(find("agent-mail-log")!.textContent).toMatch(/Larch\..*Didn’t send. This note is locked\./);
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 6 waiting on you");
    mail.api.reply = real;
    await press("agent-mail-unsent-retry");
    await settle();
    expect(find("agent-mail-log")!.textContent).toMatch(/You answered at 1:40 PM.*Larch\./);
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 5 waiting on you");
    expect(value("agent-mail-words")).toBe("");
  });
  test("a chat leads with who it is with, and the box for a new topic waits for New topic", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    expect(find("agent-mail-chat-head")!.textContent).toContain("Marlow");
    expect(find("agent-mail-words")).toBeNull();
    await press("agent-mail-new-topic");
    expect(find("agent-mail-words")!.getAttribute("placeholder")).toBe("Message Marlow");
    // The box is open, so the key that opens it has nothing left to do.
    expect(find("agent-mail-new-topic")).toBeNull();
    // Done topics sit under the stretch of days they were last written in.
    await press("agent-mail-topics-tab-done");
    expect(find("agent-mail-topics")!.textContent).toContain("This week");
    // The more key opens the same details as the name does.
    expect(find("agent-mail-details")).toBeNull();
    await press("agent-mail-chat-more");
    expect(find("agent-mail-details")).not.toBeNull();
  });
  test("a message from someone else says who wrote it, in a chat with one other too", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    await press(topic("Which timber"));
    // Others write in a chat named for one bot (an assistant answering for its person), so every message is named.
    expect(find("agent-mail-theirs")!.textContent).toContain("Marlow");
  });
  test("a long message is drawn whole, with nothing to press for the rest", async () => {
    await show(1400);
    await press(topic("Which timber"));
    const log = find("agent-mail-log")!.textContent!;
    expect(log).toContain("The new slipway plan is ready");
    expect(log).toContain("Can I order it today?");
    expect(log).not.toMatch(/Show (all|less)/);
  });
  test("done topics sit under their own tab, and marking one done says who did", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    expect(topic("Spare anchors")).toBeUndefined();
    await press("agent-mail-topics-tab-done");
    expect(topic("Spare anchors")!.textContent).toContain("Marked done by you");
    expect(topic("Rope order")!.textContent).toContain("Done after a quiet day");
    expect(topic("Winch parts")).toBeUndefined();
    await press("agent-mail-topics-tab-open");
    await press(topic("Winch parts"));
    expect(find("agent-mail-close")!.textContent).toBe("Mark done");
    await press("agent-mail-close");
    expect(find("agent-mail-thread")).toBeNull();
    expect(topic("Winch parts")).toBeUndefined();
    expect(find("agent-mail-ask-said")!.textContent).toContain("Done.");
    await press("agent-mail-topics-tab-done");
    // Past the time two presses on one topic count as a double press.
    await act(async () => void (await new Promise((done) => setTimeout(done, 450))));
    await press(topic("Winch parts"));
    expect(find("agent-mail-log")!.textContent).toContain("Marked done by you");
    expect(find("agent-mail-close")).toBeNull();
    expect(find("agent-mail-words")!.getAttribute("placeholder")).toBe("Reply to reopen");
  });
  test("Mark done goes back to the bot's other topics before the server answers, and one that would not close comes back and says so", async () => {
    const mail = fakeMail();
    let answer: (problem: string | null) => void = () => {};
    mail.api.close = () => new Promise((done) => (answer = done));
    await show(1400, {}, mail);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    await press(topic("Winch parts"));
    await press("agent-mail-close");
    expect(find("agent-mail-thread")).toBeNull();
    expect(topic("Winch parts")).toBeUndefined();
    expect(topic("Which timber")).toBeDefined();
    // The reader has gone on to Needs you: they are still told.
    await press("agent-mail-asks");
    await act(async () => answer("Someone is writing in it."));
    await settle();
    expect(find("agent-mail-not-done")!.textContent).toMatch(/“Winch parts.*” isn’t marked done: Someone is writing in it\./);
    // It stays wherever the reader goes, until they put it away.
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Juniper")));
    await press(starting("agent-mail-topic-")[0]);
    expect(find("agent-mail-not-done")).not.toBeNull();
    await press("agent-mail-not-done-ok");
    expect(find("agent-mail-not-done")).toBeNull();
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    expect(topic("Winch parts")).toBeDefined();
  });
  test("Undo after Mark done opens the topic again as it was; one with no ask in it offers none", async () => {
    // Only a server from before four messages lets the reader mark done what somebody still waits on them for.
    await show(1400, {}, fakeMail({ says: false }));
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    await press(topic("Which timber"));
    await press("agent-mail-close");
    expect(topic("Which timber")).toBeUndefined();
    await press("agent-mail-ask-undo");
    await settle();
    expect(topic("Which timber")).toBeDefined();
    expect(find("agent-mail-ask-said")!.textContent).toContain("Open again.");
    await press(topic("Winch parts"));
    await press("agent-mail-close");
    expect(find("agent-mail-ask-said")!.textContent).toBe("Done.");
  });
  test("done from the keyboard, the next topic has it, then the tabs once none is left", async () => {
    await show(1400);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    for (const [name, next] of [["Winch parts", "Paint for"], ["Paint for", "Which timber"]] as const) {
      await press(topic(name));
      await key(document, "Enter");
      await press("agent-mail-close");
      expect(document.activeElement).toBe(topic(next));
    }
    await press(topic("Which timber"));
    await press("agent-mail-close");
    await type("agent-mail-ask-why", "I am away this week.");
    await key(document, "Enter");
    await press("agent-mail-ask-close");
    // It is Marlow's to decide on now, so it stays open.
    expect(topic("Which timber")).toBeDefined();
  });
  test("the last thing on Needs you accepted still says so, over All caught up", async () => {
    await show(1400, {}, fakeMail({ threads: [ANSWERED], closed: [] }));
    await press("agent-mail-asks");
    await press(topic("Which timber"));
    expect(find("agent-mail-close")!.textContent).toBe("Accept");
    await press("agent-mail-close");
    expect(find("agent-mail-clear")).not.toBeNull();
    // Accepting is the reader's own word: nothing takes it back but a new ask.
    expect(find("agent-mail-ask-said")!.textContent).toBe("Accepted.");
  });
  test("from Needs you, Accept returns to what is left there", async () => {
    await show(1400, {}, fakeMail({ threads: FAKE_THREADS.map((each) => (each.topic === ANSWERED.topic ? ANSWERED : each)) }));
    await press("agent-mail-asks");
    await press(topic("Which timber"));
    await press("agent-mail-close");
    expect(find("agent-mail-thread")).toBeNull();
    expect(topic("Which timber")).toBeUndefined();
    expect(find("agent-mail-ask-said")!.textContent).toBe("Accepted.");
  });
  test("a page opens over its thread with comments on, the messages stay under it, and Escape goes back", async () => {
    await show(1400);
    await press(topic("Which timber"));
    const log = find("agent-mail-log");
    await press("agent-mail-page-link");
    expect(find("agent-mail-page")).not.toBeNull();
    expect(mockEditor.mock.calls.at(-1)![0]).toMatchObject({ canEdit: true, commenter: "@ada", state: { path: "projects/slipway/plan.md" } });
    expect(find("agent-mail-log")).toBe(log);
    expect(find("agent-mail-thread-log")!.getAttribute("aria-hidden")).toBe("true");
    await key(document, "Escape");
    expect(find("agent-mail-page")).toBeNull();
    expect(find("agent-mail-log")).toBe(log);
  });
  test("mail arriving in the open thread lands under a line of its own", async () => {
    const { mail } = await show(1400);
    await press(topic("Which timber"));
    await act(async () => mail.arrive(FAKE_THREADS[0]!.thread, "One more thing."));
    await settle();
    expect(find("agent-mail-new-line")!.textContent).toBe("1 new");
    expect(find("agent-mail-log")!.textContent).toMatch(/1 new.*One more thing\./);
  });
  test("details share the right side with the thread, and a file opens in the middle", async () => {
    await show(1400);
    await press(topic("Which timber"));
    await press("agent-mail-thread-who");
    expect(find("agent-mail-thread")).toBeNull();
    expect(find("agent-mail-details")!.textContent).toContain("Shipwright lead, the position");
    await press("agent-mail-file-seat-agent");
    expect(mockEditor.mock.calls.at(-1)![0].state.path).toBe("organization/positions/shipwright/agent.md");
    await key(document, "Escape");
    expect(find("agent-mail-file")).toBeNull();
    expect(find("agent-mail-details")).not.toBeNull();
    await press("bot-panel-pause");
    expect(find("agent-mail-details")!.textContent).toContain("Paused");
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    expect(find("agent-mail-topics")!.textContent).toContain("Marlow is paused. It reads this when you resume it.");
  });
  test("Team leads with what is late, opens a chat, and says both will get what is sent", async () => {
    await show(1400);
    await press("agent-mail-view-team");
    const first = starting("agent-mail-chat-")[0]!;
    expect(first.getAttribute("aria-label")).toBe("Bram and Marlow. Waiting on Bram");
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    expect(find("agent-mail")!.textContent).toMatch(/You’re reading along\. .* both get what you send\./);
    await press(first);
    expect(find("agent-mail-close")).toBeNull();
  });
  test("search finds people and lines; New message starts with everyone", async () => {
    await show(1400);
    await press("agent-mail-find");
    await type("agent-mail-q", "slipway");
    await act(async () => void (await new Promise((done) => setTimeout(done, 200))));
    expect(starting("agent-mail-hit-").length).toBeGreaterThan(1);
    await press(starting("agent-mail-hit-")[0]);
    expect(find("agent-mail-thread")).not.toBeNull();
    await press("agent-mail-new");
    await settle();
    expect(starting("agent-mail-to-").length).toBeGreaterThan(8);
    await press("agent-mail-to-wren");
    expect(find("agent-mail-topics")!.textContent).toContain("Nothing between you and Wren yet");
    expect(find("agent-mail-subject")).not.toBeNull();
  });
  test("with nothing waiting anywhere it says so", async () => {
    await show(1400, {}, fakeMail({ threads: FAKE_THREADS.map((each) => ({ ...each, waiting_on: null })), closed: [] }));
    expect(find("agent-mail-clear")!.textContent).toBe("All caught upHandled for you");
  });
});

describe("on a phone", () => {
  test("it opens on the list, and each step takes the screen with a way back", async () => {
    const { onBack } = await show(390);
    expect(find("agent-mail-topics")).toBeNull();
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    expect(find("agent-mail-list")).toBeNull();
    await press(topic("Winch parts"));
    expect(find("agent-mail-topics")).toBeNull();
    await press("agent-mail-to-topics");
    await press("agent-mail-to-list");
    // A chat with one thread goes straight back to the list.
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Bram")));
    expect(find("agent-mail-thread")).not.toBeNull();
    await press("agent-mail-to-topics");
    expect(find("agent-mail-list")).not.toBeNull();
    await press("agent-mail-back");
    expect(onBack).toHaveBeenCalledTimes(1);
  });
  test("Enter is a new line, and Search and New sit at the bottom", async () => {
    const { mail } = await show(390);
    expect(find("agent-mail-key-search")).not.toBeNull();
    await press("agent-mail-asks");
    await press(topic("Which timber"));
    await type("agent-mail-words", "Larch.");
    await key(find("agent-mail-words")!, "Enter");
    expect(mail.asked).not.toContain("reply");
  });
  test("the saved copy says it is updating, and a phone with no network says it is offline", async () => {
    const mail = fakeMail({ wait: 400 });
    await show(390, { saved: { read: () => mail.saved(), keep: () => {}, held: () => null, hold: () => {} } }, mail);
    expect(find("agent-mail-updating")!.textContent).toBe("Updating");
    await act(async () => void (await new Promise((done) => setTimeout(done, 450))));
    expect(find("agent-mail-updating")).toBeNull();
    const wide = fakeMail({ wait: 400 });
    await show(1400, { saved: { read: () => wide.saved(), keep: () => {}, held: () => null, hold: () => {} } }, wide);
    expect(find("agent-mail-foot")!.textContent).toBe("Saved copy, updating");
    await act(async () => void (await new Promise((done) => setTimeout(done, 450))));
    expect(find("agent-mail-foot")).toBeNull();
    await show(390, { offline: true });
    expect(find("agent-mail-list")!.textContent).toContain("Offline");
  });

  test("an ask made on a page is called by its page, opens it beside the list, and never leaves mail by itself", async () => {
    const mail = fakeMail();
    const asks = mail.api.asks;
    mail.api.asks = async (next) => {
      const page = await asks(next);
      return { ...page, you: [{ ...page.you[0]!, approval: false, excerpt: undefined, looked: undefined, with: [], ask: "on-page", thread: null, chat: null, note: "team/tide-logbook/about.md", topic: "", from: "", source: "comment", due_at: null, overdue: false }, { ...page.you[0]!, approval: false, excerpt: undefined, looked: undefined, with: [], ask: "given", thread: null, chat: null, note: "team/summer-plan.md", by: "assignee", topic: "", from: "", source: "comment", due_at: null, overdue: false }] };
    };
    const openFull = jest.fn();
    await show(1400, { openFull }, mail);
    const row = () => find("agent-mail-ask-on-page")!;
    expect(row().textContent).toMatch(/^Answer · Tide logbookComment/);
    expect(find("agent-mail-ask-given")!.textContent).toMatch(/^Answer · Summer plan/);
    await press(row());
    expect(openFull).not.toHaveBeenCalled();
    expect(find("agent-mail-page")!.getAttribute("aria-label")).toBe("Tide logbook");
    // Its own heading says it; the bar above does not say it again.
    expect(find("agent-mail-page")!.textContent).not.toContain("Tide logbook");
    expect(find("agent-mail-topics")).not.toBeNull();
    expect(find("agent-mail-page-back")).toBeNull();
    // Escape, X and a second press each hide it; opening a thread takes its place.
    for (const hide of [() => key(document, "Escape"), () => press("agent-mail-page-hide"), () => press(row())]) {
      await hide();
      await settle();
      expect(find("agent-mail-page")).toBeNull();
      await press(row());
      expect(find("agent-mail-page")).not.toBeNull();
    }
    await press("agent-mail-page-full");
    expect(openFull).toHaveBeenCalledWith({ path: "team/tide-logbook/about.md" });
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Bram")));
    expect(find("agent-mail-page")).toBeNull();
    await press(starting("agent-mail-topic-")[0]);
    expect(find("agent-mail-log")!.textContent).toContain("No cracks");
  });
});

describe("sent while online", () => {
  const { fakeOutbox } = require("../../../../packages/mail/screens/app/fake/ports") as typeof import("../../../../packages/mail/screens/app/fake/ports");
  const never = () => new Promise<never>(() => {});
  test("an answer is in its thread, and off Asks, before the server has answered", async () => {
    const { mail } = await show(1400);
    await press(topic("Which timber"));
    mail.api.reply = never;
    await type("agent-mail-words", "Larch.");
    await press("agent-mail-send");
    expect(value("agent-mail-words")).toBe("");
    expect(find("agent-mail-log")!.textContent).toMatch(/Sending your answer.*Larch\.Sending/);
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 5 waiting on you");
  });
  test("a new thread is open before the server has answered", async () => {
    const { mail } = await show(1400);
    mail.api.start = never;
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    await type("agent-mail-subject", "Oars");
    await type("agent-mail-words", "Two spare?");
    await press("agent-mail-send");
    expect(find("agent-mail-thread")!.textContent).toContain("Two spare?");
  });
  test("a reply that starts a thread of its own takes the page there", async () => {
    const mail = fakeMail();
    const marlow = mail.threads.find((each) => each.topic.includes("Which timber"))!;
    mail.api.reply = ({ text }) => mail.api.start({ chat: marlow.chat, topic: "Timber again", text });
    await show(1400, {}, mail);
    await press(topic("Which timber"));
    await type("agent-mail-words", "Larch.");
    await press("agent-mail-send");
    await settle();
    expect(find("agent-mail-thread")!.textContent).toContain("Timber again");
    expect(find("agent-mail-log")!.textContent!.split("Larch.")).toHaveLength(2);
  });
  test("a device that will not keep it sends it all the same", async () => {
    const mail = fakeMail();
    const full = { ...fakeOutbox(mail.api, mail.now), add: async () => { throw new Error("full"); } };
    await show(1400, { outbox: full }, mail);
    await press(topic("Which timber"));
    await type("agent-mail-words", "Larch.");
    await press("agent-mail-send");
    await settle();
    expect(find("agent-mail-log")!.textContent).toMatch(/You answered at.*Larch\./);
  });
});

describe("offline", () => {
  const { fakeOutbox } = require("../../../../packages/mail/screens/app/fake/ports") as typeof import("../../../../packages/mail/screens/app/fake/ports");
  test("an answer waits in its thread, says so, and goes once back online", async () => {
    const mail = fakeMail();
    const outbox = fakeOutbox(mail.api, mail.now);
    await show(1400, { offline: true, outbox }, mail);
    await press(topic("Which timber"));
    await type("agent-mail-words", "Larch with an oak edge.");
    await press("agent-mail-send");
    expect(mail.asked).not.toContain("reply");
    expect(value("agent-mail-words")).toBe("");
    expect(find("agent-mail-unsent")!.textContent).toBe("Waiting to send. It goes when you’re back online.");
    expect(find("agent-mail-log")!.textContent).toContain("Your answer is waiting to send");
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 5 waiting on you");
    await act(async () => outbox.online());
    await settle();
    expect(find("agent-mail-unsent")).toBeNull();
    expect(find("agent-mail-log")!.textContent!.split("Larch with an oak edge.").length).toBe(2);
    expect(outbox.get()).toEqual([]);
  });
  test("a new thread opens as it was written, and becomes the real one when it goes", async () => {
    const mail = fakeMail();
    const outbox = fakeOutbox(mail.api, mail.now);
    await show(1400, { offline: true, outbox }, mail);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    await type("agent-mail-subject", "Oars");
    await type("agent-mail-words", "Two spare?");
    await press("agent-mail-send");
    expect(find("agent-mail-thread")!.textContent).toContain("Two spare?");
    // It takes a reply once it is a thread.
    expect(find("agent-mail-thread")!.querySelector('[data-testid="agent-mail-words"]')).toBeNull();
    await act(async () => outbox.online());
    await settle();
    expect(find("agent-mail-thread")!.querySelector('[data-testid="agent-mail-words"]')).not.toBeNull();
    await press("agent-mail-to-topics");
    expect(starting("agent-mail-topic-").filter((each) => each.textContent!.includes("Oars"))).toHaveLength(1);
  });
  test("one that lands in another of the chat's notes leaves the chat on screen", async () => {
    const mail = fakeMail();
    const { start } = mail.api;
    mail.api.start = async (each) => ({ ...(await start(each)), chat: "note-in-the-bots-folder" }) as Awaited<ReturnType<typeof start>>;
    const outbox = fakeOutbox(mail.api, mail.now);
    await show(1400, { offline: true, outbox }, mail);
    await press(starting("agent-mail-chat-").find((each) => each.textContent!.includes("Marlow")));
    const topics = starting("agent-mail-topic-").length;
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    await type("agent-mail-subject", "Oars");
    await type("agent-mail-words", "Two spare?");
    await press("agent-mail-send");
    await act(async () => outbox.online());
    await settle();
    expect(find("agent-mail-thread")!.textContent).toContain("Two spare?");
    await press("agent-mail-to-topics");
    expect(starting("agent-mail-topic-")).toHaveLength(topics + 1);
  });
  test("one that is refused says why, and can be sent again or removed", async () => {
    const mail = fakeMail();
    const outbox = fakeOutbox(mail.api, mail.now);
    await show(1400, { offline: true, outbox }, mail);
    await press(topic("Which timber"));
    await type("agent-mail-words", "Larch.");
    await press("agent-mail-send");
    jest.spyOn(mail.api, "reply").mockResolvedValueOnce({ ok: false, problem: "That conversation isn’t here any more." });
    await act(async () => outbox.online());
    await settle();
    expect(find("agent-mail-log")!.textContent).toContain("Didn’t send. That conversation isn’t here any more.");
    expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 6 waiting on you");
    await press("agent-mail-unsent-retry");
    expect(find("agent-mail-unsent")).not.toBeNull();
    jest.spyOn(mail.api, "reply").mockResolvedValueOnce({ ok: false, problem: "No." });
    await act(async () => outbox.online());
    await settle();
    await press("agent-mail-unsent-drop");
    expect(find("agent-mail-log")!.textContent).not.toContain("Larch.");
  });
});
