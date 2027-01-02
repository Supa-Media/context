/**
 * @jest-environment jsdom
 */

/**
 * What a reply carries besides words (SUPA-290): words picked out of a message, pictures and files, and speech.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `await Promise.all(files.map(...))` dropped from the box's `go` → "sending waits for a file still uploading";
 *  2. the `failed` check dropped → "a file that did not upload holds the message, and can be tried again";
 *  3. `range.setEnd` dropped from `selectedWords` → "a selection that runs into the next message ends with the first";
 *  4. the `text/html` rule dropped from `pastedFiles` → "words copied from a sheet are pasted as words".
 */

import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { takeFiles } from "../../../../packages/mail/screens/app/data/attachments";
import { composed, quotable, quoteParts, tooLong } from "../../../../packages/mail/screens/app/data/compose";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakeFiles, FAKE_PICTURE } from "../../../../packages/mail/screens/app/fake/files";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { liveFiles } from "../../../../packages/mail/screens/app/live/liveFiles";
import { selectedWords } from "../../../../packages/mail/screens/app/parts/QuoteLayer";
import { pastedFiles } from "../../../../packages/mail/screens/app/parts/useTakesFiles";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const find = (id: string) => all(id)[0] ?? null;
const settle = (ms = 5) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function press(target: HTMLElement | null) {
  if (target === null) throw new Error("nothing to press");
  await act(async () => void target.click());
  await settle();
}
async function type(id: string, value: string) {
  const field = find(id) as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const file = (name: string, type_: string, size = 4) => new File([new Uint8Array(size)], name, { type: type_ });
/** Puts `files` on the box the way the browser does. */
async function give(on: HTMLElement, event: "paste" | "drop" | "dragover", files: File[], types: string[] = ["Files"]) {
  const sent = new Event(event, { bubbles: true, cancelable: true });
  const data = { files, types };
  Object.assign(sent, event === "paste" ? { clipboardData: data } : { dataTransfer: data });
  await act(async () => void on.dispatchEvent(sent));
  await settle();
  return sent;
}
async function select(from: Node, to: Node = from) {
  const range = document.createRange();
  range.setStart(from, 0);
  range.setEnd(to, to.childNodes.length);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  await act(async () => void document.dispatchEvent(new Event("pointerup")));
  await settle();
}
const words = () => [...host.querySelectorAll<HTMLElement>("[data-mail-words]")];

async function show(files: ReturnType<typeof fakeFiles> | null = fakeFiles()): Promise<FakeMail> {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const mail = fakeMail({ threads: FAKE_THREADS });
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { files }), onBack: () => {} }))));
  await settle();
  await press([...host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-ask-"]')].find((each) => each.textContent!.includes("Which timber"))!);
  return mail;
}
const lastSent = (mail: FakeMail) => mail.threads.find((each) => each.topic.includes("Which timber"))!.messages.at(-1)!.text;

beforeAll(() => {
  Object.assign(URL, { createObjectURL: () => "blob:here", revokeObjectURL: () => {} });
  // jsdom's Blob has no reader of its own bytes.
  Blob.prototype.arrayBuffer ??= async () => new ArrayBuffer(0);
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("words picked out of a message", () => {
  test("selecting them opens a box; what is written on them joins the reply, and goes as a quote", async () => {
    const mail = await show();
    await select(words()[0]!);
    expect(find("agent-mail-quote-box")).not.toBeNull();
    await type("agent-mail-quote-note", "On time?");
    await press(find("agent-mail-quote-add"));
    expect(find("agent-mail-quote-box")).toBeNull();
    expect(find("agent-mail-quote")!.textContent).toBe("On time?“How is the slipway plan coming along?”");
    await type("agent-mail-words", "Thanks.");
    await press(find("agent-mail-send"));
    expect(lastSent(mail)).toBe("> How is the slipway plan coming along?\n\nOn time?\n\nThanks.");
    expect(find("agent-mail-shelf")).toBeNull();
    expect(all("agent-mail-quoted").at(-1)!.textContent).toBe("How is the slipway plan coming along?");
  });
  test("several join, each comes out alone, and quotes go without any other words", async () => {
    const mail = await show();
    for (const at of [0, 1]) {
      await select(words()[at]!);
      await press(find("agent-mail-quote-add"));
    }
    expect(all("agent-mail-quote")).toHaveLength(2);
    await press(find("agent-mail-quote-out"));
    expect(all("agent-mail-quote")).toHaveLength(1);
    await press(find("agent-mail-send"));
    expect(lastSent(mail)).toMatch(/^> /);
    expect(lastSent(mail)).not.toContain("How is the slipway");
  });
  test("Escape closes the box and not the thread; what is written on it is not lost to a press elsewhere", async () => {
    await show();
    await select(words()[0]!);
    await type("agent-mail-quote-note", "Half a thought");
    document.getSelection()!.removeAllRanges();
    await act(async () => void document.dispatchEvent(new Event("pointerup")));
    await settle();
    expect((find("agent-mail-quote-note") as HTMLTextAreaElement).value).toBe("Half a thought");
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(find("agent-mail-quote-box")).toBeNull();
    expect(find("agent-mail-thread")).not.toBeNull();
  });
  test("a selection that runs into the next message ends with the first, and one outside the messages is nothing", async () => {
    await show();
    const [first, second] = words();
    await select(first!, second!);
    expect(selectedWords(host, document.getSelection())!.words).toBe("How is the slipway plan coming along?");
    await select(find("agent-mail-topics")!);
    expect(find("agent-mail-quote-box")).toBeNull();
  });
});

describe("pictures and files", () => {
  test("a pasted picture and a dropped PDF go with the message, named as the person named them", async () => {
    const files = fakeFiles();
    const mail = await show(files);
    const pasted = await give(find("agent-mail-words")!, "paste", [file("image.png", "image/png")]);
    expect(pasted.defaultPrevented).toBe(true);
    // Anywhere on the thread, so a near miss does not open the file over the page.
    const dropped = await give(find("agent-mail-log")!, "drop", [file("Budget [final].pdf", "application/pdf")]);
    expect(dropped.defaultPrevented).toBe(true);
    expect(all("agent-mail-attached")).toHaveLength(2);
    expect(files.stored.map((each) => each.type)).toEqual(["image/png", "application/pdf"]);
    await press(find("agent-mail-send"));
    expect(lastSent(mail)).toBe(`![[${files.stored[0]!.leaf}|image.png]]\n![[${files.stored[1]!.leaf}|Budget final .pdf]]`);
    expect(find("agent-mail-picture")).not.toBeNull();
    expect(find("agent-mail-file")!.textContent).toBe("Budget final .pdf");
  });
  test("sending waits for a file still uploading", async () => {
    let land = () => {};
    const mail = await show(fakeFiles({ until: new Promise<void>((done) => (land = done)) }));
    await give(find("agent-mail-words")!, "paste", [file("plan.pdf", "application/pdf")]);
    const before = lastSent(mail);
    await press(find("agent-mail-send"));
    expect(lastSent(mail)).toBe(before);
    expect(find("agent-mail-send")!.getAttribute("aria-busy")).toBe("true");
    land();
    await settle();
    expect(lastSent(mail)).toContain("|plan.pdf]]");
  });
  test("a file that did not upload holds the message, and can be tried again", async () => {
    let refuse = true;
    const good = fakeFiles();
    const mail = await show({ ...good, store: async (blob, type_) => (refuse ? { ok: false, problem: "Context is busy. Try again in a moment." } : await good.store(blob, type_)) });
    await give(find("agent-mail-words")!, "paste", [file("plan.pdf", "application/pdf")]);
    expect(find("agent-mail-attached")!.textContent).toContain("Context is busy.");
    const before = lastSent(mail);
    await press(find("agent-mail-send"));
    expect(find("agent-mail-say")!.textContent).toBe("A file didn’t upload. Try it again, or remove it to send.");
    expect(lastSent(mail)).toBe(before);
    refuse = false;
    await press(find("agent-mail-attached-retry"));
    await press(find("agent-mail-send"));
    expect(lastSent(mail)).toContain("|plan.pdf]]");
  });
  test("a file that can't be kept is named, with what to do, and the rest still join", async () => {
    await show();
    await give(find("agent-mail-words")!, "paste", [file("setup.exe", "application/x-msdownload"), file("notes.md", "")]);
    expect(find("agent-mail-say")!.textContent).toBe("setup.exe can't be attached. Save it as a PDF and try again.");
    expect(all("agent-mail-attached")).toHaveLength(1);
    const port = fakeFiles();
    expect(takeFiles([file("big.pdf", "application/pdf", 10 * 1024 * 1024 + 1)], 0, port).say).toBe("big.pdf is over 10 MB.");
    expect(takeFiles([file("eleventh.pdf", "application/pdf")], 10, port)).toEqual({ files: [], say: "A message holds 10 files." });
  });
  test("words copied from a sheet are pasted as words; a picture copied off a page is a picture", () => {
    const data = (types: string[]) => ({ files: [file("image.png", "image/png")], types }) as unknown as DataTransfer;
    expect(pastedFiles(data(["text/plain", "text/html", "Files"]))).toHaveLength(0);
    expect(pastedFiles(data(["text/html", "Files"]))).toHaveLength(1);
    expect(pastedFiles(data(["Files"]))).toHaveLength(1);
  });
  test("the attach key opens the browser's own picker at once, with no menu first", async () => {
    await show();
    const opened = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await press(find("agent-mail-attach"));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    opened.mockRestore();
  });
  test("where nothing can keep files there is no key for them, and a paste is left to the browser", async () => {
    await show(null);
    expect(find("agent-mail-attach")).toBeNull();
    expect((await give(find("agent-mail-words")!, "paste", [file("image.png", "image/png")])).defaultPrevented).toBe(false);
  });
});

describe("a message as Markdown", () => {
  test("quotes, words and files in order, and too much of it said before it is sent", () => {
    expect(composed({ subject: "", words: " Yes. ", quotes: [{ id: "1", words: "a\nb", note: "" }, { id: "2", words: "c", note: "why?" }] })).toBe("> a\n> b\n\n> c\n\nwhy?\n\nYes.");
    expect(tooLong("x".repeat(4_000))).toBeNull();
    expect(tooLong("x".repeat(4_210))).toBe("This is 4,210 characters, and a message holds 4,000. Shorten it to send.");
    expect(quotable(" One \n\n\u00a0\nTwo\r\n")).toBe("One\nTwo");
  });
  test("a quote is told from words, and never inside code", () => {
    expect(quoteParts("> a\n> b\n\nc")).toEqual([{ quote: true, text: "a\nb" }, { quote: false, text: "\nc" }]);
    expect(quoteParts("```\n> code\n```")).toEqual([{ quote: false, text: "```\n> code\n```" }]);
  });
});

describe("the gateway's own files", () => {
  const answer = (status: number, body: unknown) => ({ status, json: async () => body, blob: async () => new Blob(["x"]) }) as unknown as Response;
  test("a refused token is minted once more, and what the gateway says is shown", async () => {
    const asked: { auth: string; type: string }[] = [];
    const tokens = [] as unknown[];
    const files = liveFiles({
      url: "https://gateway.test/files/attachment",
      token: async (refresh) => (tokens.push(refresh), refresh === false ? "old" : "new"),
      fetchImpl: (async (_url: string, init: { headers: Record<string, string> }) => {
        asked.push({ auth: init.headers.authorization!, type: init.headers["content-type"]! });
        return init.headers.authorization === "Bearer old" ? answer(401, {}) : answer(415, { problem: "That kind of file can't be attached." });
      }) as unknown as typeof fetch,
    });
    expect(await files.store(new Blob(["x"]), "text/plain")).toEqual({ ok: false, problem: "That kind of file can't be attached." });
    expect(asked).toEqual([{ auth: "Bearer old", type: "text/plain" }, { auth: "Bearer new", type: "text/plain" }]);
    expect(tokens).toEqual([false, { rejected: "old" }]);
  });
  test("a file is read once however often it is drawn, and one that failed is asked for again", async () => {
    let status = 404;
    let count = 0;
    const files = liveFiles({ url: "https://gateway.test/files/attachment", token: async () => "t", fetchImpl: (async () => ((count += 1), answer(status, {}))) as unknown as typeof fetch });
    expect(await files.read("a.md", FAKE_PICTURE)).toBeNull();
    status = 200;
    await Promise.all([files.read("a.md", FAKE_PICTURE), files.read("a.md", FAKE_PICTURE)]);
    expect(await files.read("a.md", FAKE_PICTURE)).not.toBeNull();
    expect(count).toBe(2);
  });
});
